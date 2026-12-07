import hashlib
import json
import threading
from collections import OrderedDict
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Optional, Tuple

from .db import db_session
from .listener_context import get_current_listener_scope

DATA_VERSION_KEY = "analytics_data_version"
MAX_MEMORY_ENTRIES = 128
MAX_DISK_ENTRIES = 250


class AnalyticsCache:
    """Two-tier (in-memory LRU + persistent SQLite) analytics cache keyed by listener scope & data_version."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._mem: "OrderedDict[Tuple[str, int, str], Dict[str, Any]]" = OrderedDict()
        self._versions: Dict[str, int] = {}

    def get_data_version(self) -> int:
        scope = get_current_listener_scope()
        with self._lock:
            cached = self._versions.get(scope)
            if cached is not None:
                return cached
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
            self._versions[scope] = ver
            return ver

    def bump_data_version(self, clear_disk: bool = True) -> int:
        scope = get_current_listener_scope()
        current = self.get_data_version()
        next_ver = current + 1
        with db_session() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
                (DATA_VERSION_KEY, str(next_ver)),
            )
            if clear_disk:
                conn.execute(
                    "DELETE FROM analytics_cache WHERE cache_key LIKE ? AND data_version < ?",
                    (f"{scope}:%", next_ver),
                )
        with self._lock:
            self._versions[scope] = next_ver
            for k in [key for key in self._mem.keys() if key[0] == scope]:
                self._mem.pop(k, None)
        return next_ver

    @staticmethod
    def make_key(endpoint: str, params: Dict[str, Any], scope: Optional[str] = None) -> str:
        active_scope = scope or get_current_listener_scope()
        canonical = json.dumps(params, sort_keys=True, separators=(",", ":"), default=str)
        digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:32]
        return f"{active_scope}:{endpoint}:{digest}"

    def _mem_get(self, scope: str, version: int, key: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            val = self._mem.get((scope, version, key))
            if val is not None:
                self._mem.move_to_end((scope, version, key))
            return val

    def _mem_set(self, scope: str, version: int, key: str, payload: Dict[str, Any]) -> None:
        with self._lock:
            cur_ver = self._versions.get(scope)
            if cur_ver is not None and version != cur_ver:
                return
            self._mem[(scope, version, key)] = payload
            self._mem.move_to_end((scope, version, key))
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
        scope = get_current_listener_scope()
        version = self.get_data_version()
        cache_key = self.make_key(endpoint, params, scope=scope)

        if not refresh:
            mem_hit = self._mem_get(scope, version, cache_key)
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
                    self._mem_set(scope, version, cache_key, payload)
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
            self._mem_set(scope, version, cache_key, payload)

        return payload, False, latest_ver

    def stats(self) -> Dict[str, Any]:
        scope = get_current_listener_scope()
        version = self.get_data_version()
        with self._lock:
            mem_entries = sum(1 for k in self._mem.keys() if k[0] == scope)
        with db_session() as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(payload_json)), 0) AS bytes
                FROM analytics_cache
                WHERE cache_key LIKE ? AND data_version = ?
                """,
                (f"{scope}:%", version),
            ).fetchone()
        return {
            "data_version": version,
            "memory_entries": mem_entries,
            "disk_entries": row["cnt"] or 0,
            "disk_bytes": row["bytes"] or 0,
        }


analytics_cache = AnalyticsCache()
