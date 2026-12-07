import React, { useEffect, useMemo, useState } from "react";
import { ExternalLink, Globe, MapPin, RefreshCw, Sparkles } from "lucide-react";
import { api } from "../api";
import { colorForGenre, ensureReadableOnDark, hexToRgba } from "../colors";
import type { EntityDetail, EntityExternalInfo } from "../types";

export interface EntityInfoTabProps {
  entityType: "artist" | "track" | "album" | "genre";
  entityKey: string;
  title: string;
  subtitle?: string;
  primaryGenre?: string;
  genres?: string[];
  plays?: number;
  hours?: number;
  firstYear?: number;
  lastYear?: number;
  degree?: number;
  neighborLabels?: string[];
  detail: EntityDetail | null;
  showLiveSpotify?: boolean;
  layout: "horizontal" | "vertical";
  accent?: string;
  onClickGenre?: (genre: string) => void;
}

function popularityTier(pop: number | null | undefined): string | null {
  if (pop === null || pop === undefined) return null;
  if (pop >= 78) return `Mainstream (${pop}/100)`;
  if (pop >= 55) return `Well-Known (${pop}/100)`;
  if (pop >= 32) return `Indie / Niche (${pop}/100)`;
  return `Deep Cut (${pop}/100)`;
}

export const EntityInfoTab: React.FC<EntityInfoTabProps> = ({
  entityType,
  entityKey,
  title,
  subtitle = "",
  primaryGenre,
  genres = [],
  plays,
  hours,
  firstYear,
  lastYear,
  degree,
  neighborLabels = [],
  detail,
  showLiveSpotify = false,
  layout,
  accent,
  onClickGenre,
}) => {
  const [extInfo, setExtInfo] = useState<EntityExternalInfo | null>(null);
  const [loadingExt, setLoadingExt] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const prevTargetRef = React.useRef<string>("");

  useEffect(() => {
    if (!entityKey || !title) {
      setExtInfo(null);
      return;
    }
    const targetId = `${entityType}::${entityKey}::${title}`;
    const isTargetChange = prevTargetRef.current !== targetId;
    prevTargetRef.current = targetId;
    if (isTargetChange) {
      setExtInfo(null);
    }
    const shouldRefresh = !isTargetChange && refreshNonce > 0;

    let active = true;
    setLoadingExt(true);
    api
      .getEntityExternalInfo({
        entityType,
        key: entityKey,
        title,
        subtitle,
        refresh: shouldRefresh,
      })
      .then((res) => {
        if (active) setExtInfo(res);
      })
      .catch(() => {
        if (active) setExtInfo(null);
      })
      .finally(() => {
        if (active) setLoadingExt(false);
      });
    return () => {
      active = false;
    };
  }, [entityType, entityKey, title, subtitle, refreshNonce]);

  const resolvedPrimaryGenre = detail?.primary_genre || primaryGenre || "Unclassified";
  const resolvedAccent =
    accent ||
    (resolvedPrimaryGenre && resolvedPrimaryGenre !== "Unclassified"
      ? colorForGenre(resolvedPrimaryGenre)
      : "#34c77b");
  const readableAccent = ensureReadableOnDark(resolvedAccent, "#171513", 4.6);

  const displaySources = useMemo(() => {
    if (!extInfo?.sources?.length) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const src of extInfo.sources) {
      const label = src === "Open Catalog" ? "MusicBrainz" : src;
      if (!seen.has(label)) {
        seen.add(label);
        out.push(label);
      }
    }
    return out;
  }, [extInfo?.sources]);
  const resolvedGenres = useMemo(() => {
    const merged = new Set<string>();
    for (const g of detail?.broad_genres || []) if (g) merged.add(g);
    for (const g of detail?.raw_genres || []) if (g) merged.add(g);
    for (const g of genres) if (g) merged.add(g);
    merged.delete(resolvedPrimaryGenre);
    return Array.from(merged).slice(0, 7);
  }, [detail, genres, resolvedPrimaryGenre]);

  const resolvedPopularity = detail?.popularity ?? null;
  const popBadge = popularityTier(resolvedPopularity);

  const notes = useMemo(() => {
    const list: string[] = [];
    if (resolvedPrimaryGenre && resolvedPrimaryGenre !== "Unclassified") {
      list.push(`Primary genre family: ${resolvedPrimaryGenre}.`);
    }
    if (extInfo?.artist_type && extInfo.origin) {
      list.push(`${extInfo.artist_type} from ${extInfo.origin}${extInfo.active_years ? ` (${extInfo.active_years})` : ""}.`);
    } else if (extInfo?.origin) {
      list.push(`Origin: ${extInfo.origin}${extInfo.active_years ? ` · Active ${extInfo.active_years}` : ""}.`);
    } else if (extInfo?.active_years) {
      list.push(`Active career span: ${extInfo.active_years}.`);
    }
    if (popBadge) {
      list.push(`Global reach: ${popBadge}.`);
    }
    if (neighborLabels.length > 0) {
      list.push(`Closely connected in your graph with ${neighborLabels.slice(0, 3).join(", ")}.`);
    } else if (typeof degree === "number" && degree > 0) {
      list.push(`Connected to ${degree} strong neighbor${degree === 1 ? "" : "s"} in your current graph.`);
    }
    if (extInfo?.similar_artists && extInfo.similar_artists.length > 0) {
      list.push(`Similar artists (Last.fm): ${extInfo.similar_artists.slice(0, 4).join(", ")}.`);
    }
    if (detail?.peak_month) {
      list.push(`Peaked in your listening during ${detail.peak_month} (${detail.peak_month_plays} plays).`);
    }
    if (list.length === 0) {
      list.push("Run Open Metadata Enrichment in Datasets & Spotify to unlock richer subgenre & popularity notes.");
    }
    return list;
  }, [resolvedPrimaryGenre, extInfo, popBadge, neighborLabels, degree, detail]);

  const entityHeading =
    entityType === "genre"
      ? "Genre"
      : entityType === "track"
      ? "Track"
      : entityType === "album"
      ? "Album"
      : "Artist";

  const bioBlock = (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minHeight: 0, overflowY: "auto" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <span
          style={{
            fontSize: 10,
            textTransform: "uppercase",
            letterSpacing: "0.08em",
            color: readableAccent,
            fontWeight: 700,
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <Globe size={11} />
          {displaySources.length > 0
            ? `${displaySources.join(" + ")}${extInfo?.cached ? " · Cached" : ""}`
            : loadingExt
            ? "Fetching encyclopedic bio..."
            : `${entityHeading} Overview`}
        </span>
        <button
          type="button"
          className="btn"
          onClick={() => setRefreshNonce((n) => n + 1)}
          disabled={loadingExt}
          aria-label="Refresh external info"
          title="Refresh cached external info"
          style={{ padding: "2px 6px", fontSize: 10.5 }}
        >
          <RefreshCw size={10} className={loadingExt ? "spin-icon" : undefined} />
        </button>
      </div>

      {loadingExt && !extInfo ? (
        <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>
          Looking up {title} via Wikipedia &amp; MusicBrainz...
        </div>
      ) : extInfo?.summary ? (
        <p style={{ fontSize: 12, lineHeight: 1.52, margin: 0, color: "var(--text-primary)" }}>
          {extInfo.summary}
        </p>
      ) : (
        <p style={{ fontSize: 12, lineHeight: 1.5, margin: 0, color: "var(--text-secondary)" }}>
          {extInfo?.offline_fallback
            ? "Offline or external encyclopedia unreachable — showing your local SoundWeave profile."
            : `No encyclopedic summary found for "${title}". Showing your personal SoundWeave listening profile and links below.`}
        </p>
      )}

      {(extInfo?.origin || extInfo?.active_years || extInfo?.short_description) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 2 }}>
          {extInfo.origin && (
            <span className="pill" style={{ fontSize: 10.5 }}>
              <MapPin size={10} /> {extInfo.origin}
            </span>
          )}
          {extInfo.active_years && (
            <span className="pill" style={{ fontSize: 10.5 }}>
              Active {extInfo.active_years}
            </span>
          )}
          {extInfo.short_description && !extInfo.origin && (
            <span className="pill" style={{ fontSize: 10.5 }}>
              {extInfo.short_description}
            </span>
          )}
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: "auto", paddingTop: 4 }}>
        {extInfo?.links.wikipedia && (
          <a
            href={extInfo.links.wikipedia}
            target="_blank"
            rel="noreferrer"
            className="btn"
            style={{ fontSize: 11, padding: "4px 9px", textDecoration: "none" }}
          >
            <ExternalLink size={11} /> Wikipedia
          </a>
        )}
        {extInfo?.links.spotify && (
          <a
            href={extInfo.links.spotify}
            target="_blank"
            rel="noreferrer"
            className="btn"
            style={{ fontSize: 11, padding: "4px 9px", textDecoration: "none" }}
          >
            <ExternalLink size={11} /> Spotify
          </a>
        )}
        {extInfo?.links.musicbrainz && (
          <a
            href={extInfo.links.musicbrainz}
            target="_blank"
            rel="noreferrer"
            className="btn"
            style={{ fontSize: 11, padding: "4px 9px", textDecoration: "none" }}
          >
            <ExternalLink size={11} /> MusicBrainz
          </a>
        )}
        {extInfo?.links.lastfm && (
          <a
            href={extInfo.links.lastfm}
            target="_blank"
            rel="noreferrer"
            className="btn"
            style={{ fontSize: 11, padding: "4px 9px", textDecoration: "none" }}
          >
            <ExternalLink size={11} /> Last.fm
          </a>
        )}
      </div>
    </div>
  );

  const notesBlock = (
    <div
      style={{
        overflowY: "auto",
        padding: "9px 11px",
        borderRadius: 10,
        background: "rgba(255,255,255,0.028)",
        border: "1px solid var(--border-subtle)",
        display: "flex",
        flexDirection: "column",
        gap: 5,
      }}
    >
      <div
        className="nav-section-label"
        style={{ padding: 0, marginBottom: 2, display: "flex", alignItems: "center", gap: 5 }}
      >
        <Sparkles size={11} color={readableAccent} /> {entityHeading} Notes
      </div>
      {notes.map((note, idx) => (
        <div key={idx} style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
          • {note}
        </div>
      ))}
    </div>
  );

  const resolvedHours = detail?.hours ?? hours;
  const resolvedPlays = detail?.plays ?? plays;
  const eraLabel =
    detail?.first_played && detail?.last_played
      ? `${detail.first_played.slice(0, 4)}–${detail.last_played.slice(0, 4)}`
      : firstYear && lastYear
      ? `${firstYear}–${lastYear}`
      : "—";

  const statsAndGenresBlock = (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, overflowY: "auto" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
        {resolvedPrimaryGenre && resolvedPrimaryGenre !== "Unclassified" && (
          <button
            type="button"
            className="pill"
            onClick={() => onClickGenre?.(resolvedPrimaryGenre)}
            style={{
              cursor: onClickGenre ? "pointer" : "default",
              borderColor: colorForGenre(resolvedPrimaryGenre),
              color: ensureReadableOnDark(colorForGenre(resolvedPrimaryGenre), "#171513", 4.6),
              background: "rgba(255,255,255,0.03)",
              fontSize: 11,
            }}
          >
            {resolvedPrimaryGenre}
          </button>
        )}
        {resolvedGenres.map((g) =>
          onClickGenre ? (
            <button
              key={g}
              type="button"
              className="pill"
              onClick={() => onClickGenre(g)}
              style={{
                fontSize: 10.5,
                cursor: "pointer",
                background: "rgba(245, 241, 234, 0.03)",
              }}
            >
              {g}
            </button>
          ) : (
            <span key={g} className="pill" style={{ fontSize: 10.5 }}>
              {g}
            </span>
          )
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, marginTop: "auto" }}>
        <div className="kpi-card" style={{ padding: 7 }}>
          <div className="kpi-label">{showLiveSpotify && !detail ? "Score" : "Hours"}</div>
          <div className="kpi-value" style={{ fontSize: 14 }}>
            {showLiveSpotify && !detail
              ? (resolvedPlays ?? 0).toLocaleString()
              : resolvedHours !== undefined
              ? `${resolvedHours}h`
              : "—"}
          </div>
        </div>
        <div className="kpi-card" style={{ padding: 7 }}>
          <div className="kpi-label">{resolvedPopularity !== null ? "Popularity" : "Skip %"}</div>
          <div className="kpi-value" style={{ fontSize: 14 }}>
            {resolvedPopularity !== null
              ? `${resolvedPopularity}`
              : detail
              ? `${Math.round(detail.skip_rate * 100)}%`
              : "—"}
          </div>
        </div>
        <div className="kpi-card" style={{ padding: 7 }}>
          <div className="kpi-label">Era</div>
          <div className="kpi-value" style={{ fontSize: 12.5 }}>{eraLabel}</div>
        </div>
      </div>
    </div>
  );

  if (layout === "horizontal") {
    return (
      <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1.05fr 1fr", gap: 14, height: "100%" }}>
        {bioBlock}
        {notesBlock}
        {statsAndGenresBlock}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div
        style={{
          padding: 12,
          borderRadius: 10,
          background: hexToRgba(resolvedAccent, 0.06),
          border: `1px solid ${hexToRgba(resolvedAccent, 0.28)}`,
        }}
      >
        {bioBlock}
      </div>
      {notesBlock}
      {statsAndGenresBlock}
    </div>
  );
};
