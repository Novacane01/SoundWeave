import hashlib
import json
import threading
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Optional, Tuple

from .db import db_session

DATA_VERSION_KEY = "analytics_data_version"
MAX_MEMORY_ENTRIES = 128
MAX_DISK_ENTRIES = 250


class AnalyticsCache:
    """Two-tier (in-memory LRU + persistent SQLite) analytics cache keyed by data_version."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._mem: "OrderedDict[Tuple[int, str], Dict[str, Any]]" = OrderedDict()
        self._version: Optional[int] = None

    def get_data_version(self) -> int:
        with self._lock:
            if self._version is not None:
                return self._version
        with db_session() as conn:
            row = conn.execute(
                "SELECT value FROM app_settings WHERE key = ?",
                (DATA_VERSION_KEY,),
            ).fetchone()
            if row:
                try:
                    ver = int(row["value"])
                except (TypeError, ValueError):
                    ver = 1
            else:
                ver = 1
                conn.execute(
                    "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
                    (DATA_VERSION_KEY, str(ver)),
                )
        with self._lock:
            self._version = ver
            return ver

    def bump_data_version(self, clear_disk: bool = True) -> int:
        current = self.get_data_version()
        next_ver = current + 1
        with db_session() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
                (DATA_VERSION_KEY, str(next_ver)),
            )
            if clear_disk:
                conn.execute("DELETE FROM analytics_cache WHERE data_version < ?", (next_ver,))
        with self._lock:
            self._version = next_ver
            self._mem.clear()
        return next_ver

    @staticmethod
    def make_key(endpoint: str, params: Dict[str, Any]) -> str:
        canonical = json.dumps(params, sort_keys=True, separators=(",", ":"), default=str)
        digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:32]
        return f"{endpoint}:{digest}"

    def _mem_get(self, version: int, key: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            val = self._mem.get((version, key))
            if val is not None:
                self._mem.move_to_end((version, key))
            return val

    def _mem_set(self, version: int, key: str, payload: Dict[str, Any]) -> None:
        with self._lock:
            # Avoid caching stale data if version advanced concurrently
            if self._version is not None and version != self._version:
                return
            self._mem[(version, key)] = payload
            self._mem.move_to_end((version, key))
            while len(self._mem) > MAX_MEMORY_ENTRIES:
                self._mem.popitem(last=False)

    def get_or_compute(
        self,
        endpoint: str,
        dataset_id: Optional[int],
        params: Dict[str, Any],
        compute_fn: Callable[[], Dict[str, Any]],
        refresh: bool = False,
    ) -> Tuple[Dict[str, Any], bool, int]:
        version = self.get_data_version()
        cache_key = self.make_key(endpoint, params)

        if not refresh:
            mem_hit = self._mem_get(version, cache_key)
            if mem_hit is not None:
                return mem_hit, True, version

            with db_session() as conn:
                row = conn.execute(
                    """
                    SELECT payload_json
                    FROM analytics_cache
                    WHERE cache_key = ? AND data_version = ?
                    """,
                    (cache_key, version),
                ).fetchone()
                if row:
                    payload = json.loads(row["payload_json"])
                    now_iso = datetime.now(timezone.utc).isoformat()
                    conn.execute(
                        "UPDATE analytics_cache SET updated_at = ? WHERE cache_key = ?",
                        (now_iso, cache_key),
                    )
                    self._mem_set(version, cache_key, payload)
                    return payload, True, version

        payload = compute_fn()

        # Only persist if data_version did not advance while we were computing
        latest_ver = self.get_data_version()
        if latest_ver == version:
            now_iso = datetime.now(timezone.utc).isoformat()
            payload_json = json.dumps(payload, separators=(",", ":"))
            with db_session() as conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO analytics_cache
                        (cache_key, endpoint, dataset_id, data_version, payload_json, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (cache_key, endpoint, dataset_id, version, payload_json, now_iso),
                )
                # Keep SQLite cache table bounded to MAX_DISK_ENTRIES most recent rows
                conn.execute(
                    """
                    DELETE FROM analytics_cache
                    WHERE cache_key NOT IN (
                        SELECT cache_key
                        FROM analytics_cache
                        ORDER BY updated_at DESC
                        LIMIT ?
                    )
                    """,
                    (MAX_DISK_ENTRIES,),
                )
            self._mem_set(version, cache_key, payload)

        return payload, False, latest_ver

    def stats(self) -> Dict[str, Any]:
        version = self.get_data_version()
        with self._lock:
            mem_entries = len(self._mem)
        with db_session() as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(payload_json)), 0) AS bytes
                FROM analytics_cache
                WHERE data_version = ?
                """,
                (version,),
            ).fetchone()
        return {
            "data_version": version,
            "memory_entries": mem_entries,
            "disk_entries": row["cnt"] or 0,
            "disk_bytes": row["bytes"] or 0,
        }


analytics_cache = AnalyticsCache()
