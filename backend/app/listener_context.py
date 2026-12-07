import re
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Iterator, Optional

_USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,31}$")

_current_listener_id: ContextVar[Optional[str]] = ContextVar("soundweave_listener_id", default=None)
_current_listener_admin: ContextVar[bool] = ContextVar("soundweave_listener_admin", default=True)


def sanitize_username(username: str) -> str:
    norm = (username or "").strip().lower()
    if not _USERNAME_RE.match(norm):
        raise ValueError(
            "Username must be 2–32 characters using lowercase letters, digits, hyphens, or underscores."
        )
    return norm


def get_current_listener_id() -> Optional[str]:
    return _current_listener_id.get()


def get_current_listener_scope() -> str:
    lid = _current_listener_id.get()
    return f"user:{lid}" if lid else "local"


def is_current_listener_admin() -> bool:
    return _current_listener_admin.get()


@contextmanager
def listener_scope_context(username: Optional[str], *, is_admin: bool = True) -> Iterator[None]:
    norm = sanitize_username(username) if username else None
    t_id = _current_listener_id.set(norm)
    t_adm = _current_listener_admin.set(bool(is_admin))
    try:
        yield
    finally:
        _current_listener_id.reset(t_id)
        _current_listener_admin.reset(t_adm)
