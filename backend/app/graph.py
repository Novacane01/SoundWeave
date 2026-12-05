import json
import math
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional, Tuple

from .analytics import FilterParams, build_where_clause
from .artwork import build_artwork_url
from .db import am_expr, artist_meta_joins, db_session, resolve_artists


def _label_propagation_communities(
    node_ids: List[str],
    edges: List[Dict[str, Any]],
    max_iter: int = 20,
) -> Dict[str, int]:
    """Deterministic weighted label propagation for fast community detection."""
    adj: Dict[str, List[Tuple[str, float]]] = defaultdict(list)
    for e in edges:
        adj[e["source"]].append((e["target"], e["weight"]))
        adj[e["target"]].append((e["source"], e["weight"]))

    labels = {nid: idx for idx, nid in enumerate(node_ids)}
    # Order nodes by descending weighted degree for stability
    ordered = sorted(node_ids, key=lambda n: -sum(w for _, w in adj[n]))

    for _ in range(max_iter):
        changed = False
        for n in ordered:
            nbrs = adj.get(n)
            if not nbrs:
                continue
            scores: Dict[int, float] = defaultdict(float)
            for nb, w in nbrs:
                scores[labels[nb]] += w
            best_label = min(scores.keys(), key=lambda l: (-scores[l], l))
            if best_label != labels[n]:
                labels[n] = best_label
                changed = True
        if not changed:
            break

    # Renumber communities 0..K-1 sorted by descending size
    counts = Counter(labels.values())
    remap = {old: idx for idx, (old, _) in enumerate(counts.most_common())}
    return {nid: remap[lbl] for nid, lbl in labels.items()}


def build_relationship_graph(
    f: FilterParams,
    node_type: str = "artist",       # artist | track | genre
    edge_mode: str = "session",      # session | era | genre
    top_n: int = 75,
    min_plays: int = 5,
    min_edge_weight: float = 0.12,
    session_gap_minutes: int = 30,
    max_edges_per_node: int = 6,
) -> Dict[str, Any]:
    where_sql, params, needs_join = build_where_clause(f)
    join_sql = artist_meta_joins("s.artist_key")

    # 1. Aggregate candidate nodes using compact tuple scans (no wide metadata repeated per stream)
    node_plays: Counter = Counter()
    node_ms: Dict[str, int] = defaultdict(int)
    node_meta: Dict[str, Dict[str, Any]] = {}
    node_months: Dict[str, Counter] = defaultdict(Counter)
    node_min_year: Dict[str, int] = {}
    node_max_year: Dict[str, int] = {}
    node_tags: Dict[str, Counter] = defaultdict(Counter)
    node_artists_set: Dict[str, set] = defaultdict(set)  # for genre-mode shared artist calculation
    stream_seq: List[Tuple[int, str]] = []  # (ts_epoch, node_id)

    with db_session() as conn:
        # Available years for playback scrubber
        yr_rows = conn.execute(
            "SELECT DISTINCT year FROM streams WHERE dataset_id = ? AND media_type = 'music' ORDER BY year",
            (f.dataset_id,),
        ).fetchall()
        available_years = [r["year"] for r in yr_rows]

        cur = conn.cursor()
        cur.row_factory = None

        if node_type == "genre":
            # Pre-resolve metadata ONCE per unique artist present in this dataset's streams
            artist_genres: Dict[str, Tuple[Optional[str], List[str], List[str], Optional[str]]] = {}
            ds_artists = cur.execute(
                """
                SELECT DISTINCT s.artist_key, MAX(s.artist_name)
                FROM streams s
                WHERE s.dataset_id = ? AND s.media_type = 'music' AND s.artist_key IS NOT NULL
                GROUP BY s.artist_key
                """,
                (f.dataset_id,),
            ).fetchall()
            ds_name_map = {ak: aname for ak, aname in ds_artists if ak}
            resolved_map = resolve_artists(conn, ds_name_map.keys())
            for ak, meta in resolved_map.items():
                primary = meta.get("primary_broad_genre")
                broads = meta.get("broad_genres") or []
                raws = meta.get("raw_genres") or []
                g_list = raws[:2] if len(raws) >= 1 else ([primary] if primary else [])
                if g_list:
                    img_url = build_artwork_url("artist", ds_name_map.get(ak) or meta.get("artist_name"))
                    artist_genres[ak] = (primary, broads, g_list, img_url)

            genre_artist_plays: Dict[str, Counter] = defaultdict(Counter)

            rows = cur.execute(
                f"""
                SELECT s.ts_epoch, s.year, s.year_month, s.ms_played, s.artist_key
                FROM streams s
                {join_sql if needs_join else ""}
                WHERE {where_sql} AND s.artist_key IS NOT NULL
                ORDER BY s.ts_epoch
                """,
                params,
            ).fetchall()

            for ts_epoch, yr, ym, ms_played, artist_key in rows:
                info = artist_genres.get(artist_key)
                if info is None:
                    continue
                primary, broads, g_list, _img_url = info
                for g in g_list:
                    node_plays[g] += 1
                    node_ms[g] += ms_played
                    node_months[g][ym] += 1
                    node_artists_set[g].add(artist_key)
                    genre_artist_plays[g][artist_key] += 1
                    if g not in node_meta:
                        node_meta[g] = {
                            "label": g,
                            "sublabel": primary or (broads[0] if broads else "Genre"),
                            "primary_genre": primary or g,
                            "genres": broads[:3],
                            "image_url": None,
                            "image_urls": [],
                            "min_year": yr,
                            "max_year": yr,
                        }
                    else:
                        if yr < node_meta[g]["min_year"]:
                            node_meta[g]["min_year"] = yr
                        if yr > node_meta[g]["max_year"]:
                            node_meta[g]["max_year"] = yr
                stream_seq.append((ts_epoch, g_list[0]))

            eligible = [nid for nid, c in node_plays.most_common() if c >= min_plays][:top_n]
            eligible_set = set(eligible)

            # Populate up to 4 locally cached top-artist portraits per eligible genre for 2x2 mosaic rendering
            for g in eligible:
                imgs: List[str] = []
                for ak, _cnt in genre_artist_plays[g].most_common(12):
                    info = artist_genres.get(ak)
                    url = info[3] if info else None
                    if url and url not in imgs:
                        imgs.append(url)
                        if len(imgs) >= 4:
                            break
                if g in node_meta:
                    node_meta[g]["image_urls"] = imgs
                    node_meta[g]["image_url"] = imgs[0] if imgs else None

        else:
            key_col = "track_key" if node_type == "track" else "artist_key"
            rows = cur.execute(
                f"""
                SELECT s.ts_epoch, s.year, s.year_month, s.ms_played, s.{key_col}
                FROM streams s
                {join_sql if needs_join else ""}
                WHERE {where_sql} AND s.{key_col} IS NOT NULL
                ORDER BY s.ts_epoch
                """,
                params,
            ).fetchall()

            for ts_epoch, yr, ym, ms_played, nid in rows:
                node_plays[nid] += 1
                node_ms[nid] += ms_played
                node_months[nid][ym] += 1
                prev_min = node_min_year.get(nid)
                if prev_min is None or yr < prev_min:
                    node_min_year[nid] = yr
                prev_max = node_max_year.get(nid)
                if prev_max is None or yr > prev_max:
                    node_max_year[nid] = yr
                stream_seq.append((ts_epoch, nid))

            eligible = [nid for nid, c in node_plays.most_common() if c >= min_plays][:top_n]
            eligible_set = set(eligible)

            # Hydrate names, genres, and artwork ONLY for the top eligible nodes (<= 200)
            if eligible:
                placeholders = ",".join("?" for _ in eligible)
                if node_type == "track":
                    meta_rows = conn.execute(
                        f"""
                        WITH t_info AS (
                            SELECT
                                s.track_key AS nid,
                                MAX(s.track_name) AS track_name,
                                MAX(s.artist_name) AS artist_name,
                                MAX(s.artist_key) AS artist_key
                            FROM streams s
                            WHERE s.dataset_id = ? AND s.track_key IN ({placeholders})
                            GROUP BY s.track_key
                        )
                        SELECT
                            t.nid,
                            t.track_name,
                            t.artist_name,
                            {am_expr("primary_broad_genre")} AS primary_broad_genre,
                            {am_expr("broad_genres_json")} AS broad_genres_json,
                            {am_expr("raw_genres_json")} AS raw_genres_json
                        FROM t_info t
                        {artist_meta_joins("t.artist_key")}
                        """,
                        [f.dataset_id] + eligible,
                    ).fetchall()
                    for r in meta_rows:
                        nid = r["nid"]
                        raws = json.loads(r["raw_genres_json"] or "[]") if r["raw_genres_json"] else []
                        broads = json.loads(r["broad_genres_json"] or "[]") if r["broad_genres_json"] else []
                        node_meta[nid] = {
                            "label": r["track_name"] or nid,
                            "sublabel": r["artist_name"] or "",
                            "primary_genre": r["primary_broad_genre"] or "Unclassified",
                            "genres": raws[:6] if raws else broads[:3],
                            "broad_genres": broads,
                            "image_url": build_artwork_url("track", r["track_name"], r["artist_name"]),
                            "min_year": node_min_year[nid],
                            "max_year": node_max_year[nid],
                        }
                        for tag in raws[:8]:
                            node_tags[nid][tag] += 2
                        for bg in broads[:3]:
                            node_tags[nid][f"broad:{bg}"] += 1
                else:
                    meta_rows = conn.execute(
                        f"""
                        WITH a_info AS (
                            SELECT s.artist_key AS nid, MAX(s.artist_name) AS artist_name
                            FROM streams s
                            WHERE s.dataset_id = ? AND s.artist_key IN ({placeholders})
                            GROUP BY s.artist_key
                        )
                        SELECT
                            a.nid,
                            a.artist_name,
                            {am_expr("primary_broad_genre")} AS primary_broad_genre,
                            {am_expr("broad_genres_json")} AS broad_genres_json,
                            {am_expr("raw_genres_json")} AS raw_genres_json
                        FROM a_info a
                        {artist_meta_joins("a.nid")}
                        """,
                        [f.dataset_id] + eligible,
                    ).fetchall()
                    for r in meta_rows:
                        nid = r["nid"]
                        raws = json.loads(r["raw_genres_json"] or "[]") if r["raw_genres_json"] else []
                        broads = json.loads(r["broad_genres_json"] or "[]") if r["broad_genres_json"] else []
                        node_meta[nid] = {
                            "label": r["artist_name"] or nid,
                            "sublabel": r["primary_broad_genre"] or "Unclassified",
                            "primary_genre": r["primary_broad_genre"] or "Unclassified",
                            "genres": raws[:6] if raws else broads[:3],
                            "broad_genres": broads,
                            "image_url": build_artwork_url("artist", r["artist_name"] or nid),
                            "min_year": node_min_year[nid],
                            "max_year": node_max_year[nid],
                        }
                        for tag in raws[:8]:
                            node_tags[nid][tag] += 2
                        for bg in broads[:3]:
                            node_tags[nid][f"broad:{bg}"] += 1

            # Defensive fallback in case any eligible node lacked a metadata row
            for nid in eligible:
                if nid not in node_meta:
                    node_meta[nid] = {
                        "label": nid,
                        "sublabel": "Unclassified",
                        "primary_genre": "Unclassified",
                        "genres": [],
                        "broad_genres": [],
                        "image_url": None,
                        "min_year": node_min_year.get(nid, 0),
                        "max_year": node_max_year.get(nid, 0),
                    }

    # 2. Compute edges according to edge_mode
    raw_edges: List[Tuple[str, str, float, int, str]] = []  # (u, v, norm_weight, raw_count, reason)

    if edge_mode == "session":
        gap_sec = max(60, session_gap_minutes * 60)
        pair_score: Dict[Tuple[str, str], float] = defaultdict(float)
        pair_direct: Counter = Counter()

        # Filter stream sequence to eligible nodes, while keeping real timestamps
        n_seq = len(stream_seq)
        for i in range(n_seq):
            t_i, u = stream_seq[i]
            if u not in eligible_set:
                continue
            # Look ahead up to 4 plays within the same session
            for offset in range(1, 5):
                j = i + offset
                if j >= n_seq:
                    break
                t_j, v = stream_seq[j]
                if t_j - t_i > gap_sec:
                    break
                if v == u or v not in eligible_set:
                    continue
                pair = (u, v) if u < v else (v, u)
                bonus = 2.0 if offset == 1 else (1.0 / offset)
                pair_score[pair] += bonus
                if offset == 1:
                    pair_direct[pair] += 1

        if pair_score:
            # Normalize by geometric mean of plays (cosine-like lift)
            scored = []
            max_lift = 0.0
            for (u, v), sc in pair_score.items():
                if sc < 1.5:
                    continue
                lift = sc / math.sqrt(node_plays[u] * node_plays[v])
                if lift > max_lift:
                    max_lift = lift
                scored.append((u, v, lift, int(round(sc)), pair_direct[(u, v)]))
            if max_lift > 0:
                for u, v, lift, sc_int, direct in scored:
                    w = min(1.0, lift / max_lift)
                    if w >= min_edge_weight:
                        ctx = f"{direct} direct transitions, {sc_int} session links" if direct else f"{sc_int} same-session plays"
                        raw_edges.append((u, v, w, sc_int, ctx))

    elif edge_mode == "era":
        # Cosine similarity over monthly listening profiles
        norms: Dict[str, float] = {}
        for nid in eligible:
            vec = node_months[nid]
            norms[nid] = math.sqrt(sum(c * c for c in vec.values())) or 1.0

        for i in range(len(eligible)):
            u = eligible[i]
            vec_u = node_months[u]
            for j in range(i + 1, len(eligible)):
                v = eligible[j]
                vec_v = node_months[v]
                dot = 0.0
                best_m = None
                best_prod = 0
                for m, cu in vec_u.items():
                    cv = vec_v.get(m)
                    if cv:
                        prod = cu * cv
                        dot += prod
                        if prod > best_prod:
                            best_prod = prod
                            best_m = m
                if dot <= 0:
                    continue
                sim = dot / (norms[u] * norms[v])
                if sim >= min_edge_weight:
                    ctx = f"Peaked together around {best_m}" if best_m else "Shared listening era"
                    raw_edges.append((u, v, sim, int(round(sim * 100)), ctx))

    elif edge_mode == "genre":
        if node_type == "genre":
            # Connect genres that co-occur on the same artists
            for i in range(len(eligible)):
                u = eligible[i]
                su = node_artists_set[u]
                if not su:
                    continue
                for j in range(i + 1, len(eligible)):
                    v = eligible[j]
                    sv = node_artists_set[v]
                    if not sv:
                        continue
                    inter = len(su & sv)
                    if inter == 0:
                        continue
                    sim = inter / math.sqrt(len(su) * len(sv))
                    if sim >= min_edge_weight:
                        raw_edges.append((u, v, min(1.0, sim), inter, f"{inter} shared artists"))
        else:
            # Weighted cosine similarity on artist/track genre tags
            norms = {}
            for nid in eligible:
                vec = node_tags[nid]
                norms[nid] = math.sqrt(sum(w * w for w in vec.values())) if vec else 0.0

            for i in range(len(eligible)):
                u = eligible[i]
                if norms[u] == 0:
                    continue
                vec_u = node_tags[u]
                for j in range(i + 1, len(eligible)):
                    v = eligible[j]
                    if norms[v] == 0:
                        continue
                    vec_v = node_tags[v]
                    shared = []
                    dot = 0.0
                    for tag, wu in vec_u.items():
                        wv = vec_v.get(tag)
                        if wv:
                            dot += wu * wv
                            if not tag.startswith("broad:"):
                                shared.append(tag)
                    if dot <= 0:
                        continue
                    sim = dot / (norms[u] * norms[v])
                    if sim >= min_edge_weight:
                        label_tags = ", ".join(shared[:3]) if shared else node_meta[u]["primary_genre"]
                        raw_edges.append((u, v, min(1.0, sim), len(shared) or 1, f"Shared: {label_tags}"))

    # Prune to top max_edges_per_node per endpoint so graph stays readable and fast
    raw_edges.sort(key=lambda e: -e[2])
    deg_cap: Counter = Counter()
    final_edges: List[Dict[str, Any]] = []
    for u, v, w, rc, ctx in raw_edges:
        if deg_cap[u] >= max_edges_per_node and deg_cap[v] >= max_edges_per_node:
            continue
        deg_cap[u] += 1
        deg_cap[v] += 1
        final_edges.append({
            "source": u,
            "target": v,
            "weight": round(float(w), 3),
            "raw_count": rc,
            "context": ctx,
        })

    communities = _label_propagation_communities(eligible, final_edges)
    degree_count: Counter = Counter()
    for e in final_edges:
        degree_count[e["source"]] += 1
        degree_count[e["target"]] += 1

    # Name each community by its dominant genre or top hub node
    comm_nodes: Dict[int, List[str]] = defaultdict(list)
    for nid in eligible:
        comm_nodes[communities.get(nid, 0)].append(nid)

    community_summaries = []
    for cid, members in sorted(comm_nodes.items()):
        genres_c = Counter(
            node_meta[m]["primary_genre"]
            for m in members
            if node_meta[m]["primary_genre"] and node_meta[m]["primary_genre"] != "Unclassified"
        )
        top_member = max(members, key=lambda m: node_plays[m])
        top_genre = genres_c.most_common(1)[0][0] if genres_c else None
        cname = f"{top_genre} ({node_meta[top_member]['label']})" if top_genre else f"Cluster: {node_meta[top_member]['label']}"
        community_summaries.append({
            "id": cid,
            "name": cname,
            "size": len(members),
            "top_node": node_meta[top_member]["label"],
        })

    nodes_out = []
    for nid in eligible:
        meta = node_meta[nid]
        peak_m, _ = node_months[nid].most_common(1)[0] if node_months[nid] else (None, 0)
        nodes_out.append({
            "id": nid,
            "label": meta["label"],
            "sublabel": meta["sublabel"],
            "plays": node_plays[nid],
            "hours": round(node_ms[nid] / 3600000.0, 2),
            "primary_genre": meta["primary_genre"],
            "genres": meta["genres"],
            "community": communities.get(nid, 0),
            "degree": degree_count[nid],
            "first_year": meta["min_year"],
            "last_year": meta["max_year"],
            "peak_month": peak_m,
            "image_url": meta["image_url"],
            "image_urls": meta.get("image_urls") or ([meta["image_url"]] if meta.get("image_url") else []),
        })

    return {
        "node_type": node_type,
        "edge_mode": edge_mode,
        "nodes": nodes_out,
        "edges": final_edges,
        "communities": community_summaries,
        "available_years": available_years,
        "stats": {
            "node_count": len(nodes_out),
            "edge_count": len(final_edges),
            "community_count": len(community_summaries),
            "needs_genre_enrichment": (
                (node_type == "genre" or edge_mode == "genre") and len(final_edges) == 0
            ),
        },
    }
