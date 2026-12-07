import json
import re
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from . import config
from .config import GENRE_OVERRIDES_PATH
from .db import db_session
from .listener_context import get_current_listener_id

BROAD_GENRES: List[str] = [
    "Indie & Alternative",
    "Rock",
    "Pop",
    "Hip-Hop & Rap",
    "Electronic",
    "R&B & Soul",
    "Jazz",
    "Metal",
    "Punk & Post-Punk",
    "Folk & Country",
    "Funk & Disco",
    "Experimental & Avant-Garde",
    "Classical & Instrumental",
    "Blues & Reggae",
    "Latin & World",
    "Soundtrack & Score",
]

DEFAULT_NOISE_TAGS = {
    "seen live",
    "favorites",
    "favourites",
    "favorite",
    "favourite",
    "my favorite",
    "awesome",
    "love",
    "loved",
    "beautiful",
    "cool",
    "good",
    "amazing",
    "best",
    "spotify",
    "all",
    "music",
    "albums i own",
    "under 2000 listeners",
    "female vocalists",
    "male vocalists",
    "female vocalist",
    "male vocalist",
    "singer",
    "vocal",
    "band",
    "bands",
    "american",
    "british",
    "english",
    "french",
    "german",
    "canadian",
    "australian",
    "swedish",
    "japanese",
    "korean",
    "usa",
    "uk",
    "us",
    "england",
    "france",
    "california",
    "new york",
    "london",
    "paris",
    "check out",
    "to listen",
    "chill",
    "chillout",
    "mellow",
    "happy",
    "sad",
    "energetic",
    "party",
    "workout",
    "study",
    "sleep",
    "summer",
    "winter",
    "night",
    "driving",
}

YEAR_TAG_RE = re.compile(r"^(\d{2}s|\d{4}s?|\d{2}'s)$")

# Ordered rules: more specific subgenre patterns checked before general ones
BROAD_GENRE_RULES: List[Tuple[str, List[str]]] = [
    ("Metal", [
        "metal", "djent", "grindcore", "deathcore", "metalcore", "sludge",
        "doom", "thrash", "blackgaze", "nu-metal", "heavy",
    ]),
    ("Punk & Post-Punk", [
        "punk", "hardcore", "emo", "screamo", "post-punk", "post punk",
        "shoegaze", "no wave", "new wave", "goth", "coldwave", "darkwave",
        "ska", "grunge", "riot grrrl",
    ]),
    ("Hip-Hop & Rap", [
        "hip hop", "hip-hop", "rap", "trap", "drill", "boom bap", "grime",
        "phonk", "lo-fi beats", "instrumental hip hop", "turntablism",
        "gangsta", "conscious hip", "plugg", "cloud rap",
    ]),
    ("Electronic", [
        "electronic", "edm", "dance", "house", "techno", "trance", "dubstep",
        "drum and bass", "dnb", "jungle", "ambient", "idm", "synthwave",
        "vaporwave", "chillwave", "downtempo", "trip hop", "trip-hop",
        "electro", "breakbeat", "garage", "uk garage", "hyperpop",
        "glitch", "acid", "minimal", "industrial", "ebm", "big beat",
        "future bass", "lofi", "lo-fi", "electronica", "synth", "chiptune",
    ]),
    ("Jazz", [
        "jazz", "bebop", "bossa nova", "swing", "fusion", "hard bop",
        "cool jazz", "free jazz", "nu jazz", "smooth jazz", "big band",
        "ragtime", "manouche", "gypsy jazz",
    ]),
    ("R&B & Soul", [
        "r&b", "rnb", "soul", "motown", "neo soul", "neo-soul",
        "contemporary r", "quiet storm", "gospel", "urban", "doo-wop",
    ]),
    ("Funk & Disco", [
        "funk", "disco", "boogie", "p-funk", "nu-disco", "nu disco",
        "french touch", "groove", "city pop",
    ]),
    ("Experimental & Avant-Garde", [
        "avant", "experimental", "zeuhl", "rio", "noise", "krautrock",
        "math rock", "math-rock", "mathcore", "microtonal", "musique concrete",
        "free improvisation", "drone", "minimalism", "art rock", "progressive",
        "prog", "psychedelic", "psych", "post-rock", "post rock", "zolo",
    ]),
    ("Indie & Alternative", [
        "indie", "alternative", "alt-", "alt ", "dream pop", "bedroom pop",
        "chamber pop", "twee", "jangle", "britpop", "lo-fi indie",
        "slacker", "surf", "garage rock", "midwest", "modern rock",
        "stomp and holler", "indietronica",
    ]),
    ("Folk & Country", [
        "folk", "country", "americana", "bluegrass", "singer-songwriter",
        "singer songwriter", "singer/songwriter", "acoustic", "roots", "celtic",
        "alt-country", "outlaw country", "indie folk", "freak folk", "anti-folk", "ballad",
    ]),
    ("Classical & Instrumental", [
        "classical", "orchestra", "symphony", "baroque", "romantic",
        "opera", "piano", "violin", "cello", "chamber", "choral",
        "neoclassical", "modern classical", "contemporary classical",
        "instrumental", "solo piano", "guitar",
    ]),
    ("Blues & Reggae", [
        "blues", "reggae", "dub", "dancehall", "rocksteady", "roots reggae",
        "delta blues", "chicago blues", "electric blues", "blues rock",
    ]),
    ("Latin & World", [
        "latin", "reggaeton", "salsa", "bachata", "cumbia", "tango",
        "flamenco", "mpb", "samba", "afrobeat", "afropop", "afro",
        "world", "balkan", "middle eastern", "arabic", "indian", "bollywood",
        "chanson", "k-pop", "j-pop", "j-rock", "c-pop", "cantopop",
        "mandopop", "mariachi", "corrido", "regional mexican", "tropicalia",
    ]),
    ("Soundtrack & Score", [
        "soundtrack", "score", "ost", "video game", "vgm", "anime",
        "disney", "musical", "broadway", "film", "cinema", "movie",
        "show tunes", "theatrical", "game",
    ]),
    ("Rock", [
        "rock", "classic rock", "hard rock", "soft rock", "southern rock",
        "glam", "stoner", "arena rock", "heartland", "british invasion",
        "boogie rock", "aor", "pop rock", "rockabilly", "rock and roll",
    ]),
    ("Pop", [
        "pop", "dance pop", "electropop", "synthpop", "synth-pop",
        "teen pop", "boy band", "girl group", "bubblegum", "europop",
        "art pop", "baroque pop", "power pop", "mainstream", "adult contemporary",
    ]),
]


def _overrides_path() -> Path:
    listener_id = get_current_listener_id()
    if listener_id:
        return Path(config.USERS_DIR) / listener_id / "genre_overrides.json"
    return Path(GENRE_OVERRIDES_PATH)


def load_overrides() -> Dict[str, object]:
    path = _overrides_path()
    if not path.exists():
        default = {
            "tag_to_broad": {},
            "artist_overrides": {},
            "ignored_tags": [],
        }
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(default, indent=2), encoding="utf-8")
        return default
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return {
            "tag_to_broad": {str(k).lower().strip(): str(v) for k, v in data.get("tag_to_broad", {}).items()},
            "artist_overrides": {str(k).lower().strip(): list(v) for k, v in data.get("artist_overrides", {}).items()},
            "ignored_tags": [str(t).lower().strip() for t in data.get("ignored_tags", [])],
        }
    except Exception:
        return {"tag_to_broad": {}, "artist_overrides": {}, "ignored_tags": []}


def save_overrides(overrides: Dict[str, object]) -> Dict[str, object]:
    clean = {
        "tag_to_broad": {str(k).lower().strip(): str(v).strip() for k, v in overrides.get("tag_to_broad", {}).items() if str(k).strip() and str(v).strip()},
        "artist_overrides": {
            str(k).lower().strip(): [str(g).strip() for g in v if str(g).strip()]
            for k, v in overrides.get("artist_overrides", {}).items()
            if str(k).strip() and v
        },
        "ignored_tags": sorted({str(t).lower().strip() for t in overrides.get("ignored_tags", []) if str(t).strip()}),
    }
    path = _overrides_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clean, indent=2), encoding="utf-8")
    reapply_taxonomy_to_db(clean)
    return clean


def clean_raw_tags(tags: List[str], overrides: Optional[Dict[str, object]] = None) -> List[str]:
    if overrides is None:
        overrides = load_overrides()
    ignored = DEFAULT_NOISE_TAGS | set(overrides.get("ignored_tags", []))
    seen = set()
    cleaned: List[str] = []
    for t in tags:
        if not t:
            continue
        norm = re.sub(r"\s+", " ", str(t).strip().lower())
        if len(norm) < 2 or len(norm) > 48:
            continue
        if norm in ignored or YEAR_TAG_RE.match(norm):
            continue
        if norm not in seen:
            seen.add(norm)
            cleaned.append(norm)
    return cleaned


def map_tag_to_broad(tag: str, overrides: Optional[Dict[str, object]] = None) -> Optional[str]:
    if overrides is None:
        overrides = load_overrides()
    norm = str(tag).strip().lower()
    tag_map: Dict[str, str] = overrides.get("tag_to_broad", {})  # type: ignore[assignment]
    if norm in tag_map:
        return tag_map[norm]
    for broad, keywords in BROAD_GENRE_RULES:
        for kw in keywords:
            if kw in norm:
                return broad
    return None


def filter_subgenres_for_broad(
    raw_tags: List[str],
    parent_genre: str,
    overrides: Optional[Dict[str, object]] = None,
    limit: int = 2,
) -> List[str]:
    """Return up to `limit` subgenre tags that map directly to `parent_genre`."""
    return [tag for tag in raw_tags if map_tag_to_broad(tag, overrides) == parent_genre][:limit]


def classify_artist_genres(
    artist_key: str,
    raw_tags: List[str],
    overrides: Optional[Dict[str, object]] = None,
) -> Tuple[List[str], List[str], Optional[str]]:
    """Return (cleaned_raw_tags, broad_genres, primary_broad_genre)."""
    if overrides is None:
        overrides = load_overrides()
    cleaned = clean_raw_tags(raw_tags, overrides)

    artist_overrides: Dict[str, List[str]] = overrides.get("artist_overrides", {})  # type: ignore[assignment]
    if artist_key.lower() in artist_overrides:
        broads = artist_overrides[artist_key.lower()]
        return cleaned, broads, broads[0] if broads else None

    counts: Dict[str, int] = {}
    first_pos: Dict[str, int] = {}
    for idx, tag in enumerate(cleaned):
        broad = map_tag_to_broad(tag, overrides)
        if broad:
            counts[broad] = counts.get(broad, 0) + 1
            if broad not in first_pos:
                first_pos[broad] = idx

    if not counts:
        if cleaned:
            return cleaned, ["Other"], "Other"
        return cleaned, [], None

    ranked = sorted(counts.keys(), key=lambda g: (-counts[g], first_pos[g]))
    broad_genres = ranked[:3]
    return cleaned, broad_genres, broad_genres[0]


def reapply_taxonomy_to_db(overrides: Optional[Dict[str, object]] = None) -> int:
    """Layer personal genre_overrides.json rules into Personal Store without mutating Open Catalog."""
    from datetime import datetime, timezone
    from .db import resolve_artists

    if overrides is None:
        overrides = load_overrides()

    artist_overrides: Dict[str, List[str]] = overrides.get("artist_overrides", {})  # type: ignore[assignment]
    tag_to_broad: Dict[str, str] = overrides.get("tag_to_broad", {})  # type: ignore[assignment]
    ignored_tags: List[str] = overrides.get("ignored_tags", [])  # type: ignore[assignment]
    has_global_rules = bool(tag_to_broad or ignored_tags)

    now_iso = datetime.now(timezone.utc).isoformat()
    with db_session() as conn:
        # Clear existing personal overrides and rebuild cleanly from current rules
        conn.execute("DELETE FROM main.artist_genre_overrides")

        candidate_keys = set(artist_overrides.keys())
        if has_global_rules:
            for r in conn.execute(
                "SELECT DISTINCT artist_key FROM streams WHERE media_type = 'music' AND artist_key IS NOT NULL"
            ).fetchall():
                candidate_keys.add(r["artist_key"])
            for r in conn.execute("SELECT artist_key FROM rtcache.rt_artist_metadata").fetchall():
                candidate_keys.add(r["artist_key"])

        if not candidate_keys:
            return 0

        # Resolve underlying metadata (Runtime Cache + Open Catalog, since personal overrides were just cleared)
        base_meta = resolve_artists(conn, candidate_keys)
        batch = []
        for ak in sorted(candidate_keys):
            base = base_meta.get(ak)
            raw_tags = list(base["raw_genres"]) if base else []
            cleaned, broads, primary = classify_artist_genres(ak, raw_tags, overrides)

            is_explicit = ak in artist_overrides
            base_primary = base.get("primary_broad_genre") if base else None
            base_broads = base.get("broad_genres", []) if base else []
            base_raw = base.get("raw_genres", []) if base else []

            if is_explicit or primary != base_primary or broads != base_broads or cleaned != base_raw:
                batch.append(
                    (
                        ak,
                        json.dumps(cleaned),
                        json.dumps(broads),
                        primary,
                        now_iso,
                    )
                )

        if batch:
            conn.executemany(
                """
                INSERT OR REPLACE INTO main.artist_genre_overrides (
                    artist_key, raw_genres_json, broad_genres_json, primary_broad_genre, updated_at
                ) VALUES (?, ?, ?, ?, ?)
                """,
                batch,
            )
        return len(batch)
