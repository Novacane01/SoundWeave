#!/usr/bin/env python3
"""Build SoundWeave's CC0-licensed Open Catalog (catalog/open_catalog.db.gz).

Data sources (100% CC0 Public Domain — MetaBrainz Foundation):
  1. MusicBrainz JSON artist dump (`artist.tar.xz` -> `mbdump/artist`)
  2. ListenBrainz artist popularity (`POST /1/popularity/artist` batch API,
     or a local ListenBrainz popularity JSONL/CSV/TSV dump)

Usage (turnkey download + build top 100,000 global artists):
    python scripts/build_open_catalog.py --download --top-n 100000

Usage (offline with pre-downloaded dumps):
    python scripts/build_open_catalog.py \\
        --mb-artists path/to/artist.tar.xz \\
        --lb-popularity path/to/lb_artist_popularity.jsonl \\
        --top-n 100000 \\
        --output catalog/open_catalog.db.gz
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import os
import re
import sqlite3
import sys
import tarfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

import httpx

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.db import OPEN_CATALOG_SCHEMA_SQL, fold_artist_key  # noqa: E402
from app.popularity import listenbrainz_listeners_to_popularity  # noqa: E402
from app.taxonomy import classify_artist_genres  # noqa: E402

MB_JSON_DUMPS_BASE = "https://data.metabrainz.org/pub/musicbrainz/data/json-dumps"
LISTENBRAINZ_ARTIST_POP_URL = "https://api.listenbrainz.org/1/popularity/artist"
USER_AGENT = "SoundWeaveCatalogBuilder/1.0 (CC0 open music catalog; https://github.com/soundweave)"
EMPTY_OVERRIDES: Dict[str, object] = {"tag_to_broad": {}, "artist_overrides": {}, "ignored_tags": []}


def _normalize_key(text: Optional[str]) -> Optional[str]:
    if not text:
        return None
    cleaned = re.sub(r"\s+", " ", text.strip().lower())
    return cleaned or None


def _extract_mb_bio(rec: Dict[str, Any]) -> Tuple[Optional[str], Optional[str], Optional[str], Optional[str]]:
    artist_type = rec.get("type") or None
    area = ((rec.get("begin-area") or {}).get("name")) or ((rec.get("area") or {}).get("name"))
    country = rec.get("country")
    origin_parts = [p for p in (area, country) if p and p != area]
    origin = ", ".join([area] + origin_parts) if area else (country or None)

    life = rec.get("life-span") or {}
    begin = (life.get("begin") or "")[:4]
    end = (life.get("end") or "")[:4]
    ended = bool(life.get("ended"))
    active_years = None
    if begin:
        if ended and end:
            active_years = f"{begin}–{end}"
        elif ended:
            active_years = f"{begin}–ended"
        else:
            active_years = f"{begin}–present"

    disambiguation = rec.get("disambiguation") or None
    return artist_type, origin, active_years, disambiguation


def _extract_tags(rec: Dict[str, Any]) -> List[str]:
    weighted: Dict[str, int] = {}
    for bucket in (rec.get("genres") or [], rec.get("tags") or []):
        for item in bucket:
            if not isinstance(item, dict):
                continue
            name = (item.get("name") or "").strip().lower()
            if not name:
                continue
            cnt = int(item.get("count", 1) or 0)
            if cnt < 0:
                continue
            weighted[name] = max(weighted.get(name, 0), cnt)
    ordered = sorted(weighted.items(), key=lambda kv: (-kv[1], kv[0]))
    return [name for name, _ in ordered[:12]]


def _extract_aliases(rec: Dict[str, Any]) -> List[str]:
    out: List[str] = []
    for al in rec.get("aliases") or []:
        if not isinstance(al, dict):
            continue
        if al.get("ended"):
            continue
        name = (al.get("name") or "").strip()
        if not name or len(name) > 120:
            continue
        out.append(name)
    return out


def _iter_mb_artist_records(path: Path) -> Iterator[Dict[str, Any]]:
    name_low = path.name.lower()
    if name_low.endswith(".tar.xz") or name_low.endswith(".tar.gz") or name_low.endswith(".tar"):
        mode = "r:xz" if name_low.endswith(".xz") else ("r:gz" if name_low.endswith(".gz") else "r:")
        with tarfile.open(path, mode) as tf:
            for member in tf:
                if not member.isfile():
                    continue
                if member.name.endswith("/artist") or member.name == "artist":
                    fobj = tf.extractfile(member)
                    if fobj is None:
                        continue
                    for raw_line in fobj:
                        line = raw_line.strip()
                        if not line:
                            continue
                        try:
                            yield json.loads(line)
                        except Exception:
                            continue
                    return
        raise RuntimeError(f"Could not find 'mbdump/artist' inside {path}")

    opener = gzip.open if name_low.endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except Exception:
                continue


def _load_lb_popularity_file(path: Path) -> Dict[str, int]:
    """Load {artist_mbid: unique_listener_count} from a local JSONL/CSV/TSV file."""
    counts: Dict[str, int] = {}
    name_low = path.name.lower()
    opener = gzip.open if name_low.endswith(".gz") else open

    if ".jsonl" in name_low or name_low.endswith(".json") or name_low.endswith(".json.gz"):
        with opener(path, "rt", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except Exception:
                    continue
                mbid = row.get("artist_mbid") or row.get("mbid")
                users = row.get("total_user_count")
                if users is None:
                    users = row.get("user_count", row.get("listeners"))
                if mbid and users is not None:
                    counts[str(mbid)] = max(counts.get(str(mbid), 0), int(users))
        return counts

    delim = "\t" if ".tsv" in name_low else ","
    with opener(path, "rt", encoding="utf-8", newline="") as fh:
        reader = csv.DictReader(fh, delimiter=delim)
        for row in reader:
            mbid = row.get("artist_mbid") or row.get("mbid")
            users = row.get("total_user_count") or row.get("user_count") or row.get("listeners")
            if mbid and users is not None and str(users).strip().isdigit():
                counts[str(mbid).strip()] = max(counts.get(str(mbid).strip(), 0), int(str(users).strip()))
    return counts


def download_latest_mb_artist_dump(cache_dir: Path) -> Path:
    cache_dir.mkdir(parents=True, exist_ok=True)
    with httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=60.0, follow_redirects=True) as client:
        latest_resp = client.get(f"{MB_JSON_DUMPS_BASE}/LATEST")
        latest_resp.raise_for_status()
        latest_tag = latest_resp.text.strip()
        target = cache_dir / f"artist-{latest_tag}.tar.xz"
        if target.exists() and target.stat().st_size > 10_000_000:
            print(f"[OpenCatalog] Using cached MusicBrainz dump: {target}")
            return target

        url = f"{MB_JSON_DUMPS_BASE}/{latest_tag}/artist.tar.xz"
        tmp = target.with_suffix(".xz.part")
        print(f"[OpenCatalog] Downloading {url} ...")
        with client.stream("GET", url) as resp:
            resp.raise_for_status()
            total = int(resp.headers.get("content-length") or 0)
            downloaded = 0
            last_report = 0
            with tmp.open("wb") as out:
                for chunk in resp.iter_bytes(chunk_size=1024 * 1024):
                    out.write(chunk)
                    downloaded += len(chunk)
                    if downloaded - last_report >= 25 * 1024 * 1024:
                        pct = f" ({downloaded / total * 100:.1f}%)" if total else ""
                        print(f"  downloaded {downloaded / (1024 * 1024):.1f} MB{pct}")
                        last_report = downloaded
        os.replace(tmp, target)
        print(f"[OpenCatalog] Saved {target} ({target.stat().st_size / (1024 * 1024):.1f} MB)")
        return target


def fetch_lb_popularity_via_api(mbids: List[str], batch_size: int = 500) -> Dict[str, int]:
    """Batch-score candidate MusicBrainz artist MBIDs via ListenBrainz CC0 popularity API."""
    counts: Dict[str, int] = {}
    total_batches = (len(mbids) + batch_size - 1) // batch_size
    print(f"[OpenCatalog] Scoring {len(mbids):,} candidate artists via ListenBrainz API ({total_batches} batches)...")

    with httpx.Client(headers={"User-Agent": USER_AGENT, "Accept": "application/json"}, timeout=30.0) as client:
        for b_idx in range(total_batches):
            chunk = mbids[b_idx * batch_size : (b_idx + 1) * batch_size]
            for attempt in range(3):
                try:
                    resp = client.post(LISTENBRAINZ_ARTIST_POP_URL, json={"artist_mbids": chunk})
                    if resp.status_code == 200:
                        for item in resp.json():
                            if isinstance(item, dict) and item.get("artist_mbid") and item.get("total_user_count") is not None:
                                counts[item["artist_mbid"]] = int(item["total_user_count"])
                        break
                    if resp.status_code == 429:
                        wait_s = float(resp.headers.get("X-RateLimit-Reset-In", "2"))
                        time.sleep(min(max(wait_s, 1.0), 10.0))
                        continue
                    break
                except Exception:
                    time.sleep(1.5 * (attempt + 1))

            if (b_idx + 1) % 25 == 0 or b_idx + 1 == total_batches:
                print(f"  scored batch {b_idx + 1}/{total_batches} ({len(counts):,} artists with listener counts)")
            time.sleep(0.05)

    return counts


def build_open_catalog(
    mb_artists_path: Path,
    output_path: Path,
    lb_popularity_path: Optional[Path] = None,
    top_n: int = 100_000,
) -> Dict[str, Any]:
    """Parse MusicBrainz + ListenBrainz CC0 data and emit gzipped SQLite Open Catalog."""
    lb_counts: Optional[Dict[str, int]] = None
    if lb_popularity_path is not None:
        print(f"[OpenCatalog] Loading ListenBrainz popularity from {lb_popularity_path} ...")
        lb_counts = _load_lb_popularity_file(lb_popularity_path)
        print(f"[OpenCatalog] Loaded {len(lb_counts):,} ListenBrainz artist popularity rows.")

    print(f"[OpenCatalog] Streaming MusicBrainz artist dump {mb_artists_path} ...")
    candidates: List[Dict[str, Any]] = []
    scanned = 0

    for rec in _iter_mb_artist_records(mb_artists_path):
        scanned += 1
        mbid = rec.get("id")
        name = (rec.get("name") or "").strip()
        if not mbid or not name:
            continue
        artist_key = _normalize_key(name)
        if not artist_key:
            continue

        raw_tags = _extract_tags(rec)

        if lb_counts is not None:
            listeners = lb_counts.get(mbid, 0)
            # Keep artists that have either ListenBrainz listeners or tags when building small fixtures
            if listeners <= 0 and not raw_tags:
                continue
        else:
            # When using live ListenBrainz batch API, pre-filter to artists with genres/tags or ratings
            rating_votes = int(((rec.get("rating") or {}).get("votes-count")) or 0)
            if not raw_tags and rating_votes <= 0:
                continue
            listeners = 0

        artist_type, origin, active_years, disambiguation = _extract_mb_bio(rec)
        aliases = _extract_aliases(rec)
        candidates.append({
            "artist_key": artist_key,
            "mbid": mbid,
            "artist_name": name,
            "raw_tags": raw_tags,
            "lb_listeners": listeners,
            "artist_type": artist_type,
            "origin": origin,
            "active_years": active_years,
            "disambiguation": disambiguation,
            "aliases": aliases,
        })
        if scanned % 500_000 == 0:
            print(f"  scanned {scanned:,} MB artists ({len(candidates):,} candidates)...")

    print(f"[OpenCatalog] Scanned {scanned:,} MB artists -> {len(candidates):,} candidates.")

    if lb_counts is None and candidates:
        api_counts = fetch_lb_popularity_via_api([c["mbid"] for c in candidates])
        for c in candidates:
            c["lb_listeners"] = api_counts.get(c["mbid"], 0)

    # Resolve artist_key collisions: highest ListenBrainz listener count wins (tie-break: more tags)
    best_by_key: Dict[str, Dict[str, Any]] = {}
    for c in candidates:
        k = c["artist_key"]
        prev = best_by_key.get(k)
        if prev is None or (c["lb_listeners"], len(c["raw_tags"])) > (prev["lb_listeners"], len(prev["raw_tags"])):
            best_by_key[k] = c

    # Rank globally by ListenBrainz unique listeners descending and cap at top_n
    ranked = sorted(
        best_by_key.values(),
        key=lambda x: (-int(x["lb_listeners"]), -len(x["raw_tags"]), x["artist_key"]),
    )[:top_n]

    canonical_keys = {r["artist_key"] for r in ranked}
    alias_rows: Dict[str, str] = {}

    artist_rows = []
    for r in ranked:
        ak = r["artist_key"]
        cleaned_tags, broad_genres, primary_genre = classify_artist_genres(
            ak, r["raw_tags"], overrides=EMPTY_OVERRIDES
        )
        listeners = int(r["lb_listeners"])
        pop = listenbrainz_listeners_to_popularity(listeners) if listeners > 0 else None

        artist_rows.append((
            ak,
            r["mbid"],
            r["artist_name"],
            json.dumps(cleaned_tags),
            json.dumps(broad_genres),
            primary_genre,
            pop,
            listeners if listeners > 0 else None,
            r["artist_type"],
            r["origin"],
            r["active_years"],
            r["disambiguation"],
        ))

        # Accent-folded alias for canonical name
        folded_self = fold_artist_key(r["artist_name"])
        if folded_self and folded_self != ak and folded_self not in canonical_keys and folded_self not in alias_rows:
            alias_rows[folded_self] = ak

        # MusicBrainz aliases (both normalized and accent-folded); higher-ranked artists claim first
        for al_name in r["aliases"]:
            al_norm = _normalize_key(al_name)
            for candidate_al in (al_norm, fold_artist_key(al_name)):
                if (
                    candidate_al
                    and candidate_al != ak
                    and candidate_al not in canonical_keys
                    and candidate_al not in alias_rows
                ):
                    alias_rows[candidate_al] = ak

    output_path.parent.mkdir(parents=True, exist_ok=True)
    raw_sqlite_path = output_path.with_suffix(".raw.db")
    if raw_sqlite_path.exists():
        raw_sqlite_path.unlink()

    conn = sqlite3.connect(str(raw_sqlite_path))
    try:
        conn.executescript(OPEN_CATALOG_SCHEMA_SQL)
        conn.executemany(
            """
            INSERT INTO catalog_artists (
                artist_key, mbid, artist_name, raw_genres_json, broad_genres_json,
                primary_broad_genre, popularity, lb_listeners, artist_type, origin,
                active_years, disambiguation
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            artist_rows,
        )
        conn.executemany(
            "INSERT INTO catalog_artist_aliases (alias_key, artist_key) VALUES (?, ?)",
            list(alias_rows.items()),
        )
        now_iso = datetime.now(timezone.utc).isoformat()
        conn.executemany(
            "INSERT OR REPLACE INTO catalog_meta (key, value) VALUES (?, ?)",
            [
                ("generated_at", now_iso),
                ("artist_count", str(len(artist_rows))),
                ("alias_count", str(len(alias_rows))),
                ("license", "CC0-1.0 (MusicBrainz + ListenBrainz)"),
            ],
        )
        conn.commit()
        conn.execute("ANALYZE;")
        conn.execute("VACUUM;")
    finally:
        conn.close()

    tmp_gz = output_path.with_suffix(".gz.tmp")
    with raw_sqlite_path.open("rb") as src, gzip.open(tmp_gz, "wb", compresslevel=9) as dst:
        while True:
            chunk = src.read(1024 * 1024)
            if not chunk:
                break
            dst.write(chunk)
    os.replace(tmp_gz, output_path)
    raw_bytes = raw_sqlite_path.stat().st_size
    raw_sqlite_path.unlink(missing_ok=True)
    gz_bytes = output_path.stat().st_size

    summary = {
        "artist_count": len(artist_rows),
        "alias_count": len(alias_rows),
        "raw_mb": round(raw_bytes / (1024 * 1024), 2),
        "gz_mb": round(gz_bytes / (1024 * 1024), 2),
        "output": str(output_path),
    }
    print(
        f"[OpenCatalog] Done! {summary['artist_count']:,} artists, {summary['alias_count']:,} aliases -> "
        f"{output_path} ({summary['gz_mb']} MB gzipped / {summary['raw_mb']} MB uncompressed)"
    )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Build SoundWeave CC0 Open Catalog from MusicBrainz + ListenBrainz.")
    parser.add_argument("--download", action="store_true", help="Download latest MusicBrainz artist.tar.xz automatically.")
    parser.add_argument("--mb-artists", type=Path, default=None, help="Path to local MusicBrainz artist.tar.xz or JSONL dump.")
    parser.add_argument("--lb-popularity", type=Path, default=None, help="Optional local ListenBrainz artist popularity JSONL/CSV/TSV (if omitted, uses ListenBrainz batch API).")
    parser.add_argument("--top-n", type=int, default=100_000, help="Maximum number of top global artists to include (default: 100000).")
    parser.add_argument("--cache-dir", type=Path, default=ROOT_DIR / ".cache" / "open_catalog", help="Cache directory for downloaded dumps.")
    parser.add_argument("--output", type=Path, default=ROOT_DIR / "catalog" / "open_catalog.db.gz", help="Output gzipped SQLite path.")
    args = parser.parse_args()

    mb_path = args.mb_artists
    if mb_path is None:
        if not args.download:
            parser.error("Pass either --download or --mb-artists <path>.")
        mb_path = download_latest_mb_artist_dump(args.cache_dir)

    build_open_catalog(
        mb_artists_path=mb_path,
        output_path=args.output,
        lb_popularity_path=args.lb_popularity,
        top_n=max(1, args.top_n),
    )


if __name__ == "__main__":
    main()
