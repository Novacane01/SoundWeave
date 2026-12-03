import io
import json
import re
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from .config import DEFAULT_HISTORY_DIR
from .db import db_session

AUDIO_VIDEO_FILE_RE = re.compile(r"Streaming_History_(Audio|Video).*\.json$", re.IGNORECASE)
GENERIC_HISTORY_RE = re.compile(r"(Streaming_History|endsong).*\.json$", re.IGNORECASE)


def normalize_key(text: Optional[str]) -> Optional[str]:
    if not text:
        return None
    cleaned = re.sub(r"\s+", " ", text.strip().lower())
    return cleaned or None


def normalize_platform(raw: Optional[str]) -> str:
    if not raw:
        return "Unknown"
    low = raw.lower()
    if "ios" in low or "iphone" in low or "ipad" in low:
        return "iOS"
    if "android" in low:
        return "Android"
    if "windows" in low or "win32" in low:
        return "Windows"
    if "osx" in low or "mac" in low:
        return "macOS"
    if "web" in low or "chrome" in low or "firefox" in low:
        return "Web Player"
    if "linux" in low:
        return "Linux"
    if "cast" in low or "sonos" in low or "speaker" in low or "tv" in low or "ps4" in low or "ps5" in low or "xbox" in low:
        return "TV / Console / Cast"
    return raw[:24]


def parse_timestamp(ts_str: str) -> Optional[Tuple[int, int, str, int, int]]:
    if not ts_str:
        return None
    try:
        s = ts_str.replace("Z", "+00:00")
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        epoch = int(dt.timestamp())
        # weekday(): Monday=0 .. Sunday=6
        return epoch, dt.year, f"{dt.year:04d}-{dt.month:02d}", dt.hour, dt.weekday()
    except Exception:
        return None


def extract_track_id(uri: Optional[str]) -> Optional[str]:
    if not uri or not isinstance(uri, str):
        return None
    parts = uri.split(":")
    if len(parts) == 3 and parts[1] == "track":
        return parts[2]
    return None


def classify_media_type(record: Dict[str, Any], is_video_file: bool) -> str:
    if is_video_file:
        return "video"
    if record.get("audiobook_title") or record.get("audiobook_uri"):
        return "audiobook"
    if record.get("episode_name") or record.get("spotify_episode_uri"):
        return "podcast"
    if record.get("master_metadata_track_name") or record.get("spotify_track_uri"):
        return "music"
    return "other"


def record_to_row(dataset_id: int, rec: Dict[str, Any], is_video_file: bool) -> Optional[Tuple[Any, ...]]:
    ts = rec.get("ts")
    parsed = parse_timestamp(ts) if isinstance(ts, str) else None
    if not parsed:
        return None
    epoch, year, year_month, hour, dow = parsed

    media_type = classify_media_type(rec, is_video_file)
    track_name = rec.get("master_metadata_track_name")
    artist_name = rec.get("master_metadata_album_artist_name")
    album_name = rec.get("master_metadata_album_album_name")
    track_uri = rec.get("spotify_track_uri")
    track_id = extract_track_id(track_uri)

    artist_key = normalize_key(artist_name)
    track_key = f"{artist_key}:::{normalize_key(track_name)}" if artist_key and normalize_key(track_name) else None
    album_key = f"{artist_key}:::{normalize_key(album_name)}" if artist_key and normalize_key(album_name) else None

    ms_played = int(rec.get("ms_played") or 0)
    shuffle = 1 if rec.get("shuffle") else 0
    # Spotify sometimes omits `skipped` in older exports; infer from reason_end when null
    skipped_raw = rec.get("skipped")
    reason_end = rec.get("reason_end")
    if skipped_raw is None:
        skipped = 1 if reason_end in ("fwdbtn", "backbtn") else 0
    else:
        skipped = 1 if skipped_raw else 0

    offline = 1 if rec.get("offline") else 0
    incognito = 1 if rec.get("incognito_mode") else 0

    return (
        dataset_id,
        ts,
        epoch,
        year,
        year_month,
        hour,
        dow,
        ms_played,
        media_type,
        track_name,
        artist_name,
        album_name,
        track_uri,
        track_id,
        artist_key,
        track_key,
        album_key,
        rec.get("episode_name"),
        rec.get("episode_show_name"),
        rec.get("audiobook_title"),
        rec.get("reason_start"),
        reason_end,
        shuffle,
        skipped,
        offline,
        incognito,
        rec.get("conn_country"),
        normalize_platform(rec.get("platform")),
    )


INSERT_STREAM_SQL = """
INSERT INTO streams (
    dataset_id, ts, ts_epoch, year, year_month, hour, day_of_week,
    ms_played, media_type, track_name, artist_name, album_name,
    track_uri, track_id, artist_key, track_key, album_key,
    episode_name, episode_show_name, audiobook_title,
    reason_start, reason_end, shuffle, skipped, offline, incognito_mode,
    conn_country, platform
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
"""


def _unique_dataset_name(conn, base_name: str) -> str:
    base = re.sub(r"[^a-zA-Z0-9 _\-().]", "", base_name).strip() or "Spotify Dataset"
    existing = {r["name"] for r in conn.execute("SELECT name FROM datasets").fetchall()}
    if base not in existing:
        return base
    idx = 2
    while f"{base} ({idx})" in existing:
        idx += 1
    return f"{base} ({idx})"


def ingest_json_streams(
    dataset_name: str,
    file_entries: Iterable[Tuple[str, bytes]],
    source_type: str = "upload",
) -> Dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    with db_session() as conn:
        final_name = _unique_dataset_name(conn, dataset_name)
        cur = conn.execute(
            "INSERT INTO datasets (name, source_type, created_at) VALUES (?, ?, ?)",
            (final_name, source_type, now_iso),
        )
        dataset_id = cur.lastrowid

        batch: List[Tuple[Any, ...]] = []
        total_rows = 0
        music_rows = 0
        min_ts: Optional[str] = None
        max_ts: Optional[str] = None
        seen_artists: Dict[str, str] = {}
        files_parsed = 0

        for filename, raw_bytes in file_entries:
            low_name = filename.lower()
            if not low_name.endswith(".json"):
                continue
            is_video = "video" in low_name
            try:
                payload = json.loads(raw_bytes.decode("utf-8"))
            except Exception:
                continue
            if not isinstance(payload, list):
                continue
            files_parsed += 1
            for rec in payload:
                if not isinstance(rec, dict):
                    continue
                row = record_to_row(dataset_id, rec, is_video)
                if not row:
                    continue
                batch.append(row)
                total_rows += 1
                if row[8] == "music":
                    music_rows += 1
                ts_val = row[1]
                if min_ts is None or ts_val < min_ts:
                    min_ts = ts_val
                if max_ts is None or ts_val > max_ts:
                    max_ts = ts_val
                if row[14] and row[10] and row[14] not in seen_artists:
                    seen_artists[row[14]] = row[10]
                if len(batch) >= 5000:
                    conn.executemany(INSERT_STREAM_SQL, batch)
                    batch.clear()

        if batch:
            conn.executemany(INSERT_STREAM_SQL, batch)
            batch.clear()

        if total_rows == 0:
            conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
            raise ValueError("No valid Spotify Extended Streaming History JSON records were found.")

        conn.execute(
            """
            UPDATE datasets
            SET total_rows = ?, music_rows = ?, min_ts = ?, max_ts = ?
            WHERE id = ?
            """,
            (total_rows, music_rows, min_ts, max_ts, dataset_id),
        )

        # Ensure artist_metadata has stub rows for new artists (without overwriting enriched ones)
        if seen_artists:
            conn.executemany(
                """
                INSERT OR IGNORE INTO artist_metadata (artist_key, artist_name)
                VALUES (?, ?)
                """,
                list(seen_artists.items()),
            )

        return {
            "id": dataset_id,
            "name": final_name,
            "source_type": source_type,
            "created_at": now_iso,
            "total_rows": total_rows,
            "music_rows": music_rows,
            "min_ts": min_ts,
            "max_ts": max_ts,
            "files_parsed": files_parsed,
        }


def ingest_from_folder(folder: Path, dataset_name: str = "My Spotify History") -> Dict[str, Any]:
    json_files = sorted(
        p for p in folder.rglob("*.json")
        if AUDIO_VIDEO_FILE_RE.search(p.name) or GENERIC_HISTORY_RE.search(p.name)
    )
    if not json_files:
        json_files = sorted(folder.rglob("*.json"))
    entries = ((p.name, p.read_bytes()) for p in json_files)
    return ingest_json_streams(dataset_name, entries, source_type="local_folder")


def ingest_from_uploads(dataset_name: str, uploaded_files: List[Tuple[str, bytes]]) -> Dict[str, Any]:
    extracted: List[Tuple[str, bytes]] = []
    for fname, content in uploaded_files:
        if fname.lower().endswith(".zip"):
            with zipfile.ZipFile(io.BytesIO(content)) as zf:
                for info in zf.infolist():
                    if info.is_dir():
                        continue
                    base = Path(info.filename).name
                    if base.lower().endswith(".json") and not base.startswith("._"):
                        extracted.append((base, zf.read(info.filename)))
        elif fname.lower().endswith(".json"):
            extracted.append((Path(fname).name, content))
    return ingest_json_streams(dataset_name, extracted, source_type="upload")


def ensure_default_dataset() -> Optional[Dict[str, Any]]:
    with db_session() as conn:
        existing = conn.execute("SELECT COUNT(*) AS c FROM datasets").fetchone()["c"]
        if existing > 0:
            return None
    if DEFAULT_HISTORY_DIR.exists():
        return ingest_from_folder(DEFAULT_HISTORY_DIR, dataset_name="My Spotify History (2014-2025)")
    return None
