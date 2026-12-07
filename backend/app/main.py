import json
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Literal, Optional
from urllib.parse import urlencode

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel

from . import auth as auth_mod
from .config import FRONTEND_DIST_DIR, get_public_origin
from .listener_context import is_current_listener_admin, listener_scope_context

from .analytics import (
    FilterParams,
    get_entity_detail,
    get_entity_timeline_slice,
    get_genre_timeline,
    get_habits,
    get_overview,
    get_rankings,
    get_time_machine,
    hydrate_entity_detail_deezer_popularity,
    hydrate_overview_deezer_popularity,
    search_entities,
)
from .artwork import resolve_artwork_with_meta
from .audio_preview import get_graph_audio_preview
from .cache import analytics_cache
from .db import am_expr, artist_meta_joins, db_session, init_db
from .enrichment import enrichment_manager, get_public_settings, save_settings
from .entity_info import get_entity_external_info
from .graph import build_relationship_graph
from .home import get_home_recent
from .ingest import ensure_default_dataset, ingest_from_uploads
from .recommendations import (
    clear_dismissed_feedback,
    delete_recommendation_feedback,
    get_recommendations,
    list_saved_recommendations,
    save_recommendation_feedback,
)
from .spotify_auth import (
    SpotifyAuthError,
    create_authorization_url,
    disconnect_account,
    get_connection_status,
    handle_oauth_callback,
    refresh_access_token,
)
from .spotify_live import (
    get_live_genre_timeline,
    get_live_graph,
    get_live_habits,
    get_live_overview,
)
from .taxonomy import BROAD_GENRES, load_overrides, reapply_taxonomy_to_db, save_overrides


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    if not auth_mod.is_hosted_mode():
        ensure_default_dataset()
        reapply_taxonomy_to_db()
    yield


app = FastAPI(
    title="SoundWeave API",
    version="1.0.0",
    lifespan=lifespan,
)

def _allowed_cors_origins() -> List[str]:
    origins = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ]
    pub = get_public_origin()
    if pub and pub not in origins:
        origins.append(pub)
    return origins


app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_cors_origins(),
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Cache", "X-Data-Version"],
)

_PUBLIC_API_PATHS = frozenset({
    "/api/health",
    "/api/auth/status",
    "/api/auth/login",
    "/api/auth/logout",
})


@app.middleware("http")
async def hosted_mode_auth_middleware(request: Request, call_next):
    path = request.url.path
    if not auth_mod.is_hosted_mode() or not path.startswith("/api/"):
        return await call_next(request)

    if path in _PUBLIC_API_PATHS or request.method == "OPTIONS":
        return await call_next(request)

    token = request.cookies.get(auth_mod.SESSION_COOKIE_NAME)
    user = auth_mod.verify_session_token(token)
    if not user:
        if path == "/api/spotify/callback":
            origin = get_public_origin() or ""
            err_q = urlencode({
                "spotify_auth": "error",
                "spotify_error": "Session expired. Please sign in and try connecting Spotify again.",
            })
            return RedirectResponse(url=f"{origin}/?{err_q}", status_code=302)
        return JSONResponse({"detail": "Authentication required."}, status_code=401)

    request.state.user = user
    with listener_scope_context(user["username"], is_admin=bool(user.get("is_admin"))):
        return await call_next(request)


def _parse_filters(
    dataset_id: int,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    min_seconds: int = 30,
    include_skipped: bool = False,
    shuffle_mode: str = "all",
    media_types: str = "music",
    broad_genre: Optional[str] = None,
) -> FilterParams:
    mtypes = [m.strip() for m in media_types.split(",") if m.strip()] or ["music"]
    return FilterParams(
        dataset_id=dataset_id,
        start_date=start_date or None,
        end_date=end_date or None,
        min_seconds=max(0, min_seconds),
        include_skipped=include_skipped,
        shuffle_mode=shuffle_mode,
        media_types=mtypes,
        broad_genre=broad_genre or None,
    )


@app.get("/api/health")
def health() -> Dict[str, Any]:
    if auth_mod.is_hosted_mode():
        return {"status": "ok", "hosted_mode": True}
    return {"status": "ok", "hosted_mode": False, "data_version": analytics_cache.get_data_version()}


# ── Hosted Mode Authentication ────────────────────────────────────────────────

class LoginBody(BaseModel):
    username: str
    password: str


def _cookie_is_secure(request: Request) -> bool:
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").split(",")[0].strip().lower()
    return proto == "https"


@app.get("/api/auth/status")
def api_auth_status(request: Request) -> Dict[str, Any]:
    if not auth_mod.is_hosted_mode():
        return {
            "hosted_mode": False,
            "authenticated": True,
            "user": None,
        }
    token = request.cookies.get(auth_mod.SESSION_COOKIE_NAME)
    user = auth_mod.verify_session_token(token)
    return {
        "hosted_mode": True,
        "authenticated": user is not None,
        "user": user,
    }


@app.post("/api/auth/login")
def api_auth_login(body: LoginBody, request: Request, response: Response) -> Dict[str, Any]:
    if not auth_mod.is_hosted_mode():
        raise HTTPException(status_code=400, detail="Hosted Mode authentication is not enabled.")
    user = auth_mod.authenticate_user(body.username, body.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid username or passphrase.")
    session_token = auth_mod.create_session_token(user["username"])
    response.set_cookie(
        key=auth_mod.SESSION_COOKIE_NAME,
        value=session_token,
        max_age=auth_mod.SESSION_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=_cookie_is_secure(request),
        path="/",
    )
    return {"hosted_mode": True, "authenticated": True, "user": user}


@app.post("/api/auth/logout")
def api_auth_logout(response: Response) -> Dict[str, Any]:
    response.delete_cookie(key=auth_mod.SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@app.get("/api/cache/status")
def api_cache_status() -> Dict[str, Any]:
    return analytics_cache.stats()


@app.post("/api/cache/refresh")
def api_cache_refresh() -> Dict[str, Any]:
    analytics_cache.bump_data_version(clear_disk=True)
    return analytics_cache.stats()


# ── Datasets ──────────────────────────────────────────────────────────────────

@app.get("/api/datasets")
def list_datasets() -> Dict[str, Any]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, name, source_type, created_at, total_rows, music_rows, min_ts, max_ts
            FROM datasets
            ORDER BY id ASC
            """
        ).fetchall()
    return {
        "datasets": [dict(r) for r in rows],
        "data_version": analytics_cache.get_data_version(),
    }


@app.post("/api/datasets/upload")
async def upload_dataset(
    name: str = Form("Uploaded Spotify History"),
    files: List[UploadFile] = File(...),
) -> Dict[str, Any]:
    if not files:
        raise HTTPException(status_code=400, detail="Please upload at least one .json or .zip file.")
    payloads = []
    for f in files:
        content = await f.read()
        payloads.append((f.filename or "upload.json", content))
    try:
        ds = ingest_from_uploads(name, payloads)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    with db_session() as conn:
        conn.execute("DELETE FROM app_settings WHERE key = 'auto_ingest_suppressed'")
    new_ver = analytics_cache.bump_data_version(clear_disk=True)
    return {"dataset": ds, "data_version": new_ver}


@app.delete("/api/datasets/{dataset_id}")
def delete_dataset(dataset_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Dataset not found")
        remaining = conn.execute("SELECT COUNT(*) AS c FROM datasets").fetchone()["c"]
        if remaining == 0:
            conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('auto_ingest_suppressed', '1')"
            )
    new_ver = analytics_cache.bump_data_version(clear_disk=True)
    return {"deleted": dataset_id, "remaining": remaining, "data_version": new_ver}


# ── Analytics & Visualizations ────────────────────────────────────────────────

def _filter_cache_dict(f: FilterParams) -> Dict[str, Any]:
    return {
        "dataset_id": f.dataset_id,
        "start_date": f.start_date,
        "end_date": f.end_date,
        "min_seconds": f.min_seconds,
        "include_skipped": f.include_skipped,
        "shuffle_mode": f.shuffle_mode,
        "media_types": sorted(f.media_types),
        "broad_genre": f.broad_genre,
    }


def _serve_cached(
    response: Response,
    endpoint: str,
    dataset_id: int,
    params: Dict[str, Any],
    compute_fn,
    refresh: bool = False,
) -> Dict[str, Any]:
    payload, hit, ver = analytics_cache.get_or_compute(
        endpoint=endpoint,
        dataset_id=dataset_id,
        params=params,
        compute_fn=compute_fn,
        refresh=refresh,
    )
    response.headers["X-Cache"] = "HIT" if hit else "MISS"
    response.headers["X-Data-Version"] = str(ver)
    return payload


@app.get("/api/analytics/overview")
def api_overview(
    response: Response,
    dataset_id: int = Query(...),
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    min_seconds: int = 30,
    include_skipped: bool = False,
    shuffle_mode: str = "all",
    media_types: str = "music",
    broad_genre: Optional[str] = None,
    refresh: bool = False,
) -> Dict[str, Any]:
    f = _parse_filters(dataset_id, start_date, end_date, min_seconds, include_skipped, shuffle_mode, media_types, broad_genre)
    cached_payload = _serve_cached(
        response,
        endpoint="overview",
        dataset_id=dataset_id,
        params=_filter_cache_dict(f),
        compute_fn=lambda: get_overview(f),
        refresh=refresh,
    )
    return hydrate_overview_deezer_popularity(cached_payload)


@app.get("/api/analytics/rankings")
def api_rankings(
    response: Response,
    dataset_id: int = Query(...),
    entity: str = Query("tracks"),
    metric: str = Query("plays"),
    span_penalty: float = Query(0.5, ge=0.0, le=1.2),
    min_plays: int = Query(3, ge=1),
    limit: int = Query(40, ge=5, le=200),
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    min_seconds: int = 30,
    include_skipped: bool = False,
    shuffle_mode: str = "all",
    media_types: str = "music",
    broad_genre: Optional[str] = None,
    refresh: bool = False,
) -> Dict[str, Any]:
    f = _parse_filters(dataset_id, start_date, end_date, min_seconds, include_skipped, shuffle_mode, media_types, broad_genre)
    params = {
        **_filter_cache_dict(f),
        "entity": entity,
        "metric": metric,
        "span_penalty": span_penalty,
        "min_plays": min_plays,
        "limit": limit,
    }
    return _serve_cached(
        response,
        endpoint="rankings",
        dataset_id=dataset_id,
        params=params,
        compute_fn=lambda: get_rankings(f, entity=entity, metric=metric, span_penalty=span_penalty, min_plays=min_plays, limit=limit),
        refresh=refresh,
    )


@app.get("/api/analytics/genre-timeline")
def api_genre_timeline(
    response: Response,
    dataset_id: int = Query(...),
    granularity: str = Query("quarter"),
    level: str = Query("broad"),
    parent_genre: Optional[str] = None,
    top_n: int = Query(10, ge=3, le=20),
    value_mode: str = Query("hours"),
    include_unclassified: bool = False,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    min_seconds: int = 30,
    include_skipped: bool = False,
    shuffle_mode: str = "all",
    media_types: str = "music",
    refresh: bool = False,
) -> Dict[str, Any]:
    f = _parse_filters(dataset_id, start_date, end_date, min_seconds, include_skipped, shuffle_mode, media_types)
    params = {
        **_filter_cache_dict(f),
        "granularity": granularity,
        "level": level,
        "parent_genre": parent_genre or None,
        "top_n": top_n,
        "value_mode": value_mode,
        "include_unclassified": include_unclassified,
    }
    return _serve_cached(
        response,
        endpoint="genre-timeline",
        dataset_id=dataset_id,
        params=params,
        compute_fn=lambda: get_genre_timeline(
            f,
            granularity=granularity,
            level=level,
            parent_genre=parent_genre or None,
            top_n=top_n,
            value_mode=value_mode,
            include_unclassified=include_unclassified,
        ),
        refresh=refresh,
    )


@app.get("/api/analytics/time-machine")
def api_time_machine(
    response: Response,
    dataset_id: int = Query(...),
    entity: Literal["track", "artist", "genre"] = Query("track"),
    granularity: Literal["month", "quarter", "year"] = Query("month"),
    metric: Literal["hours", "plays"] = Query("hours"),
    min_seconds: int = 30,
    include_skipped: bool = False,
    media_types: str = "music",
    refresh: bool = False,
) -> Dict[str, Any]:
    f = _parse_filters(
        dataset_id=dataset_id,
        min_seconds=min_seconds,
        include_skipped=include_skipped,
        media_types=media_types,
    )
    params = {
        **_filter_cache_dict(f),
        "entity": entity,
        "granularity": granularity,
        "metric": metric,
    }
    return _serve_cached(
        response,
        endpoint="time-machine",
        dataset_id=dataset_id,
        params=params,
        compute_fn=lambda: get_time_machine(f, granularity=granularity, metric=metric, entity=entity),
        refresh=refresh,
    )


@app.get("/api/analytics/habits")
def api_habits(
    response: Response,
    dataset_id: int = Query(...),
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    min_seconds: int = 30,
    include_skipped: bool = False,
    shuffle_mode: str = "all",
    media_types: str = "music",
    broad_genre: Optional[str] = None,
    refresh: bool = False,
) -> Dict[str, Any]:
    f = _parse_filters(dataset_id, start_date, end_date, min_seconds, include_skipped, shuffle_mode, media_types, broad_genre)
    return _serve_cached(
        response,
        endpoint="habits",
        dataset_id=dataset_id,
        params=_filter_cache_dict(f),
        compute_fn=lambda: get_habits(f),
        refresh=refresh,
    )


@app.get("/api/analytics/graph")
def api_graph(
    response: Response,
    dataset_id: int = Query(...),
    node_type: str = Query("artist"),
    edge_mode: str = Query("genre"),
    intent_mode: str = Query("deliberate", pattern="^(deliberate|non_shuffle)$"),
    top_n: int = Query(75, ge=15, le=200),
    min_plays: int = Query(5, ge=1),
    min_edge_weight: float = Query(0.12, ge=0.01, le=0.95),
    session_gap_minutes: int = Query(30, ge=5, le=180),
    max_edges_per_node: int = Query(6, ge=2, le=15),
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    min_seconds: int = 30,
    include_skipped: bool = False,
    shuffle_mode: str = "all",
    media_types: str = "music",
    broad_genre: Optional[str] = None,
    refresh: bool = False,
) -> Dict[str, Any]:
    f = _parse_filters(dataset_id, start_date, end_date, min_seconds, include_skipped, shuffle_mode, media_types, broad_genre)
    normalized_edge_mode = "transition" if edge_mode == "session" else edge_mode
    params = {
        **_filter_cache_dict(f),
        "node_type": node_type,
        "edge_mode": normalized_edge_mode,
        "intent_mode": intent_mode if normalized_edge_mode == "transition" else "none",
        "top_n": top_n,
        "min_plays": min_plays,
        "min_edge_weight": min_edge_weight,
        "session_gap_minutes": session_gap_minutes,
        "max_edges_per_node": max_edges_per_node,
        "v": 3,
    }
    return _serve_cached(
        response,
        endpoint="graph",
        dataset_id=dataset_id,
        params=params,
        compute_fn=lambda: build_relationship_graph(
            f,
            node_type=node_type,
            edge_mode=normalized_edge_mode,
            top_n=top_n,
            min_plays=min_plays,
            min_edge_weight=min_edge_weight,
            session_gap_minutes=session_gap_minutes,
            max_edges_per_node=max_edges_per_node,
            intent_mode=intent_mode,
        ),
        refresh=refresh,
    )


@app.get("/api/analytics/search")
def api_search_entities(
    dataset_id: int = Query(...),
    q: str = Query(""),
    entity_type: str = Query("all", pattern="^(all|artist|track|album|genre)$"),
    limit: int = Query(6, ge=1, le=25),
) -> Dict[str, Any]:
    return search_entities(dataset_id=dataset_id, q=q, entity_type=entity_type, limit=limit)


@app.get("/api/analytics/entity")
def api_entity_detail(
    response: Response,
    dataset_id: int = Query(...),
    entity_type: str = Query("artist"),
    key: str = Query(...),
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    min_seconds: int = 30,
    include_skipped: bool = False,
    shuffle_mode: str = "all",
    media_types: str = "music",
    refresh: bool = False,
) -> Dict[str, Any]:
    f = _parse_filters(dataset_id, start_date, end_date, min_seconds, include_skipped, shuffle_mode, media_types)
    params = {
        **_filter_cache_dict(f),
        "entity_type": entity_type,
        "key": key,
        "v": 2,
    }
    cached_payload = _serve_cached(
        response,
        endpoint="entity",
        dataset_id=dataset_id,
        params=params,
        compute_fn=lambda: get_entity_detail(f, entity_type=entity_type, key=key),
        refresh=refresh,
    )
    return hydrate_entity_detail_deezer_popularity(cached_payload)


@app.get("/api/analytics/entity/timeline-slice")
def api_entity_timeline_slice(
    response: Response,
    dataset_id: int = Query(...),
    entity_type: str = Query("artist"),
    key: str = Query(...),
    slice_start: str = Query(...),
    slice_end: str = Query(...),
    include_timeline: bool = Query(True),
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    min_seconds: int = 30,
    include_skipped: bool = False,
    shuffle_mode: str = "all",
    media_types: str = "music",
    refresh: bool = False,
) -> Dict[str, Any]:
    f = _parse_filters(dataset_id, start_date, end_date, min_seconds, include_skipped, shuffle_mode, media_types)
    params = {
        **_filter_cache_dict(f),
        "entity_type": entity_type,
        "key": key,
        "slice_start": slice_start,
        "slice_end": slice_end,
        "include_timeline": include_timeline,
    }
    return _serve_cached(
        response,
        endpoint="entity_timeline_slice",
        dataset_id=dataset_id,
        params=params,
        compute_fn=lambda: get_entity_timeline_slice(
            f,
            entity_type=entity_type,
            key=key,
            slice_start=slice_start,
            slice_end=slice_end,
            include_timeline=include_timeline,
        ),
        refresh=refresh,
    )


@app.get("/api/entity/info")
def api_entity_external_info(
    entity_type: str = Query("artist"),
    key: str = Query(...),
    title: str = Query(...),
    subtitle: str = Query(""),
    refresh: bool = False,
) -> Dict[str, Any]:
    return get_entity_external_info(
        entity_type=entity_type,
        entity_key=key,
        title=title,
        subtitle=subtitle,
        refresh=refresh,
    )


@app.get("/api/graph/preview")
def api_graph_audio_preview(
    entity_type: str = Query("artist"),
    key: str = Query(...),
    title: str = Query(...),
    subtitle: str = Query(""),
    dataset_id: Optional[int] = None,
    refresh: bool = False,
) -> Dict[str, Any]:
    return get_graph_audio_preview(
        entity_type=entity_type,
        entity_key=key,
        title=title,
        subtitle=subtitle,
        dataset_id=dataset_id,
        refresh=refresh,
    )


@app.get("/api/artwork/image")
def api_artwork_image(
    type: str = Query("artist", pattern="^(artist|album|track)$"),
    name: str = Query(..., min_length=1),
    artist: str = Query(""),
) -> Response:
    url, definitive = resolve_artwork_with_meta(entity_type=type, name=name, artist=artist)
    if not url:
        cache_header = "public, max-age=300" if definitive else "no-store"
        return Response(status_code=404, headers={"Cache-Control": cache_header})
    return RedirectResponse(
        url=url,
        status_code=302,
        headers={"Cache-Control": "public, max-age=21600"},
    )


# ── Enrichment & Settings ─────────────────────────────────────────────────────

class SettingsUpdate(BaseModel):
    spotify_client_id: Optional[str] = None
    spotify_client_secret: Optional[str] = None
    lastfm_api_key: Optional[str] = None


class EnrichmentStartRequest(BaseModel):
    dataset_id: Optional[int] = None
    providers: List[str] = ["musicbrainz", "listenbrainz"]
    max_artists: int = 120
    max_tracks: int = 300
    retry_untagged: bool = False


@app.get("/api/settings")
def api_get_settings() -> Dict[str, Any]:
    return {"settings": get_public_settings()}


@app.put("/api/settings")
def api_put_settings(body: SettingsUpdate) -> Dict[str, Any]:
    if auth_mod.is_hosted_mode() and not is_current_listener_admin():
        raise HTTPException(
            status_code=403,
            detail="Only the host admin can modify server API settings in Hosted Mode.",
        )
    updated = save_settings(body.model_dump())
    return {"settings": updated}


@app.get("/api/enrichment/status")
def api_enrichment_status() -> Dict[str, Any]:
    return enrichment_manager.status()


@app.post("/api/enrichment/start")
def api_enrichment_start(body: EnrichmentStartRequest) -> Dict[str, Any]:
    return enrichment_manager.start(
        dataset_id=body.dataset_id,
        providers=body.providers,
        max_artists=max(10, min(2000, body.max_artists)),
        max_tracks=max(0, min(5000, body.max_tracks)),
        retry_untagged=bool(body.retry_untagged),
    )


@app.post("/api/enrichment/stop")
def api_enrichment_stop() -> Dict[str, Any]:
    return enrichment_manager.stop()


# ── Spotify Account OAuth (PKCE) ──────────────────────────────────────────────

class SpotifyAuthStartBody(BaseModel):
    frontend_origin: Optional[str] = None


@app.get("/api/spotify/status")
def api_spotify_status(verify: bool = False) -> Dict[str, Any]:
    return get_connection_status(verify=verify)


@app.post("/api/spotify/auth/start")
def api_spotify_auth_start(body: Optional[SpotifyAuthStartBody] = None) -> Dict[str, Any]:
    try:
        origin = body.frontend_origin if body else None
        return create_authorization_url(frontend_origin=origin)
    except SpotifyAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/callback")
def api_spotify_callback(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
) -> RedirectResponse:
    frontend_origin, ok, err_msg = handle_oauth_callback(code=code, state=state, error=error)
    if ok:
        target = f"{frontend_origin}/?{urlencode({'spotify_auth': 'success'})}"
    else:
        target = f"{frontend_origin}/?{urlencode({'spotify_auth': 'error', 'spotify_error': err_msg})}"
    return RedirectResponse(url=target, status_code=302)


@app.post("/api/spotify/auth/refresh")
def api_spotify_auth_refresh() -> Dict[str, Any]:
    try:
        return refresh_access_token(verify_profile=True)
    except SpotifyAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/spotify/disconnect")
def api_spotify_disconnect() -> Dict[str, Any]:
    return disconnect_account()


@app.get("/api/spotify/live/overview")
def api_spotify_live_overview(
    time_range: str = Query("long_term"),
    dataset_id: Optional[int] = Query(None),
    refresh: bool = Query(False),
) -> Dict[str, Any]:
    try:
        return get_live_overview(
            time_range=time_range,
            dataset_id=dataset_id,
            refresh=refresh,
        )
    except SpotifyAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/live/genres")
def api_spotify_live_genres(
    level: str = Query("broad"),
    parent_genre: Optional[str] = Query(None),
    top_n: int = Query(10, ge=3, le=20),
    value_mode: str = Query("share"),
    include_unclassified: bool = Query(False),
    refresh: bool = Query(False),
) -> Dict[str, Any]:
    try:
        return get_live_genre_timeline(
            level=level,
            parent_genre=parent_genre or None,
            top_n=top_n,
            value_mode=value_mode,
            include_unclassified=include_unclassified,
            refresh=refresh,
        )
    except SpotifyAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/live/graph")
def api_spotify_live_graph(
    node_type: str = Query("artist"),
    edge_mode: str = Query("genre"),
    top_n: int = Query(65, ge=15, le=150),
    min_edge_weight: float = Query(0.14, ge=0.01, le=0.95),
    session_gap_minutes: int = Query(30, ge=5, le=180),
    max_edges_per_node: int = Query(6, ge=2, le=15),
    refresh: bool = Query(False),
) -> Dict[str, Any]:
    try:
        return get_live_graph(
            node_type=node_type,
            edge_mode=edge_mode,
            top_n=top_n,
            min_edge_weight=min_edge_weight,
            session_gap_minutes=session_gap_minutes,
            max_edges_per_node=max_edges_per_node,
            refresh=refresh,
        )
    except SpotifyAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/spotify/live/habits")
def api_spotify_live_habits(
    dataset_id: Optional[int] = Query(None),
    refresh: bool = Query(False),
) -> Dict[str, Any]:
    try:
        return get_live_habits(dataset_id=dataset_id, refresh=refresh)
    except SpotifyAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ── Genre Taxonomy & Editable Overrides ───────────────────────────────────────

class GenreOverridesBody(BaseModel):
    tag_to_broad: Dict[str, str] = {}
    artist_overrides: Dict[str, List[str]] = {}
    ignored_tags: List[str] = []


@app.get("/api/genres/taxonomy")
def api_get_taxonomy(dataset_id: Optional[int] = None) -> Dict[str, Any]:
    overrides = load_overrides()
    top_artists = []
    p_genre = am_expr("primary_broad_genre")
    b_genres = am_expr("broad_genres_json")
    r_genres = am_expr("raw_genres_json")
    a_src = am_expr("source")
    with db_session() as conn:
        if dataset_id:
            rows = conn.execute(
                f"""
                WITH ds_artists AS (
                    SELECT s.artist_key, MAX(s.artist_name) AS artist_name, COUNT(s.id) AS plays
                    FROM streams s
                    WHERE s.dataset_id = ? AND s.media_type = 'music' AND s.artist_key IS NOT NULL
                    GROUP BY s.artist_key
                    ORDER BY plays DESC
                    LIMIT 100
                )
                SELECT a.artist_key, a.artist_name,
                       {p_genre} AS primary_broad_genre,
                       {b_genres} AS broad_genres_json,
                       {r_genres} AS raw_genres_json,
                       {a_src} AS source,
                       a.plays
                FROM ds_artists a
                {artist_meta_joins("a.artist_key")}
                ORDER BY a.plays DESC
                """,
                (dataset_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT artist_key, artist_name, primary_broad_genre,
                       broad_genres_json, raw_genres_json, 'open_catalog' AS source, 0 AS plays
                FROM catalog.catalog_artists
                ORDER BY COALESCE(popularity, 0) DESC, artist_name ASC
                LIMIT 100
                """
            ).fetchall()
        for r in rows:
            top_artists.append({
                "artist_key": r["artist_key"],
                "artist_name": r["artist_name"],
                "primary_broad_genre": r["primary_broad_genre"] or "Unclassified",
                "broad_genres": json.loads(r["broad_genres_json"] or "[]"),
                "raw_genres": json.loads(r["raw_genres_json"] or "[]"),
                "source": r["source"],
                "plays": r["plays"],
            })
    return {
        "broad_genres": BROAD_GENRES,
        "overrides": overrides,
        "artists": top_artists,
    }


@app.put("/api/genres/taxonomy")
def api_put_taxonomy(body: GenreOverridesBody) -> Dict[str, Any]:
    saved = save_overrides(body.model_dump())
    new_ver = analytics_cache.bump_data_version(clear_disk=True)
    return {"overrides": saved, "broad_genres": BROAD_GENRES, "data_version": new_ver}


# ── Listening Home & Recommendations ──────────────────────────────────────────

class RecommendationFeedbackBody(BaseModel):
    item_key: str
    entity_type: str = "track"
    action: str  # "saved" | "dismissed"
    title: str
    subtitle: Optional[str] = ""
    album_name: Optional[str] = None
    image_url: Optional[str] = None
    preview_url: Optional[str] = None
    spotify_url: Optional[str] = None
    genre: Optional[str] = None
    reason: Optional[str] = None
    shelf: Optional[str] = None
    novelty: Optional[str] = None


@app.get("/api/listening/home")
def api_listening_home(
    response: Response,
    dataset_id: Optional[int] = Query(None),
    source: str = Query("auto"),
    refresh: bool = Query(False),
) -> Dict[str, Any]:
    payload = get_home_recent(dataset_id=dataset_id, source=source, refresh=refresh)
    response.headers["X-Cache"] = "HIT" if payload.get("from_cache") else "MISS"
    response.headers["X-Data-Version"] = str(analytics_cache.get_data_version())
    return payload


@app.get("/api/recommendations")
def api_recommendations(
    response: Response,
    dataset_id: Optional[int] = Query(None),
    source: str = Query("auto"),
    allow_known_deep_cuts: bool = Query(False),
    wildcard_genre: Optional[str] = Query(None),
    throwback_genre: Optional[str] = Query(None),
    seed_offset: int = Query(0, ge=0, le=100),
    refresh: bool = Query(False),
) -> Dict[str, Any]:
    payload = get_recommendations(
        dataset_id=dataset_id,
        source=source,
        allow_known_deep_cuts=allow_known_deep_cuts,
        wildcard_genre=wildcard_genre or None,
        throwback_genre=throwback_genre or None,
        seed_offset=seed_offset,
        refresh=refresh,
    )
    response.headers["X-Cache"] = "HIT" if payload.get("from_cache") else "MISS"
    response.headers["X-Data-Version"] = str(analytics_cache.get_data_version())
    return payload


@app.get("/api/recommendations/saved")
def api_recommendations_saved() -> Dict[str, Any]:
    return {"items": list_saved_recommendations()}


@app.post("/api/recommendations/feedback")
def api_recommendations_feedback(body: RecommendationFeedbackBody) -> Dict[str, Any]:
    try:
        return save_recommendation_feedback(body.model_dump(), action=body.action)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/recommendations/feedback/{item_key:path}")
def api_delete_recommendation_feedback(item_key: str) -> Dict[str, Any]:
    return delete_recommendation_feedback(item_key)


@app.delete("/api/recommendations/dismissed")
def api_clear_dismissed_recommendations() -> Dict[str, Any]:
    return clear_dismissed_feedback()


# ── Built Frontend SPA Serving (Docker / Single-Process Mode) ─────────────────

@app.get("/{full_path:path}", include_in_schema=False)
def serve_frontend_spa(full_path: str) -> Response:
    if full_path == "api" or full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not Found")

    dist_root = FRONTEND_DIST_DIR.resolve()
    index_file = dist_root / "index.html"
    if not dist_root.is_dir() or not index_file.is_file():
        raise HTTPException(status_code=404, detail="Frontend build not found. Run `npm --prefix frontend run build` or start Vite dev server.")

    if full_path:
        try:
            candidate = (dist_root / full_path).resolve()
            candidate.relative_to(dist_root)
            if candidate.is_file():
                headers = (
                    {"Cache-Control": "public, max-age=31536000, immutable"}
                    if full_path.startswith("assets/")
                    else {"Cache-Control": "public, max-age=3600"}
                )
                return FileResponse(candidate, headers=headers)
        except ValueError:
            raise HTTPException(status_code=404, detail="Not Found")

    return FileResponse(index_file, headers={"Cache-Control": "no-cache"})
