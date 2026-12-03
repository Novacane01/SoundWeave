from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = ROOT_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

DB_PATH = DATA_DIR / "spotify_stats.db"
GENRE_OVERRIDES_PATH = DATA_DIR / "genre_overrides.json"
DEFAULT_HISTORY_DIR = ROOT_DIR / "Spotify Extended Streaming History"
