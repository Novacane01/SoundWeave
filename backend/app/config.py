import os
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = Path(os.environ.get("SOUNDWEAVE_DATA_DIR", str(ROOT_DIR / "data")))
DATA_DIR.mkdir(parents=True, exist_ok=True)
CATALOG_DIR = ROOT_DIR / "catalog"
FRONTEND_DIST_DIR = ROOT_DIR / "frontend" / "dist"

# Legacy single-file database path (migrated automatically on first boot)
LEGACY_DB_PATH = DATA_DIR / "spotify_stats.db"

# Three-tier SQLite storage:
# 1. Personal Store (gitignored): listening history, datasets, OAuth tokens, API keys, overrides
PERSONAL_DB_PATH = DATA_DIR / "personal.db"
# 2. Runtime Cache (gitignored, safely wipeable): open-licensed misses & derived caches
RUNTIME_CACHE_DB_PATH = DATA_DIR / "runtime_cache.db"
# 3. Open Catalog (read-only SQLite extracted from committed catalog/open_catalog.db.gz)
OPEN_CATALOG_SEED_PATH = CATALOG_DIR / "open_catalog.db.gz"
OPEN_CATALOG_DB_PATH = DATA_DIR / "open_catalog.db"

# Backwards-compatible alias for Personal Store
DB_PATH = PERSONAL_DB_PATH

GENRE_OVERRIDES_PATH = DATA_DIR / "genre_overrides.json"
DEFAULT_HISTORY_DIR = ROOT_DIR / "Spotify Extended Streaming History"

# Hosted Mode storage (gitignored; only active when Hosted Mode is enabled)
USERS_DIR = DATA_DIR / "users"
USERS_CONFIG_PATH = DATA_DIR / "users.json"


def normalize_origin(raw: Optional[str], *, allow_non_loopback_http: bool = False) -> Optional[str]:
    """Normalize an HTTP(S) origin string (`scheme://host[:port]`) or return None if invalid."""
    text = (raw or "").strip().strip('"').strip("'").strip().rstrip("/")
    if not text:
        return None
    if "://" not in text and "." in text and not text.startswith("/"):
        text = f"https://{text}"
    try:
        parsed = urlparse(text)
    except Exception:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    if (
        not allow_non_loopback_http
        and parsed.scheme == "http"
        and parsed.hostname not in ("localhost", "127.0.0.1", "::1")
    ):
        return None
    port_part = f":{parsed.port}" if parsed.port else ""
    host = f"[{parsed.hostname}]" if parsed.hostname == "::1" else parsed.hostname
    return f"{parsed.scheme}://{host}{port_part}"


def get_public_origin() -> Optional[str]:
    """Return normalized SOUNDWEAVE_PUBLIC_ORIGIN if configured with a valid scheme & host."""
    return normalize_origin(os.environ.get("SOUNDWEAVE_PUBLIC_ORIGIN"))
