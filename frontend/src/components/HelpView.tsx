import React from "react";
import {
  Activity,
  ArrowRight,
  BookOpen,
  Compass,
  Database,
  Flame,
  LayoutDashboard,
  MousePointerClick,
  Network,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import type { TabId } from "./Sidebar";

interface HelpViewProps {
  onNavigateTab: (tab: TabId) => void;
}

const SECTIONS = [
  { id: "help-quickstart", label: "Quick Start & Interactions" },
  { id: "help-filters", label: "Global Filter Bar" },
  { id: "help-overview", label: "Overview & Smart Rankings" },
  { id: "help-genres", label: "Genre Evolution" },
  { id: "help-graph", label: "Relationship Graph Lab" },
  { id: "help-habits", label: "Habits & Behavior" },
  { id: "help-datasets", label: "Datasets & Enrichment" },
];

export const HelpView: React.FC<HelpViewProps> = ({ onNavigateTab }) => {
  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 1120 }}>
      {/* Hero / Intro */}
      <div
        className="card"
        style={{
          background:
            "linear-gradient(135deg, rgba(30, 215, 96, 0.08) 0%, rgba(18, 24, 33, 0.9) 48%, rgba(56, 189, 248, 0.07) 100%)",
          borderColor: "rgba(30, 215, 96, 0.25)",
        }}
      >
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div>
            <h2
              className="card-title"
              style={{ fontSize: 20, fontFamily: "var(--font-display)", gap: 9 }}
            >
              <BookOpen size={20} color="#1ed760" /> Help Me — Sonograph Studio Guide
            </h2>
            <p className="card-sub" style={{ fontSize: 13, marginTop: 4, maxWidth: 780 }}>
              An overview of every workspace view, interactive shortcut, slider, toggle, and the math behind how rankings,
              genre timelines, behavioral habits, and relationship graphs are calculated.
            </p>
          </div>
          <span className="pill pill-emerald">Tip: Hover any ? icon or control for quick hints</span>
        </div>

        <div className="help-toc">
          {SECTIONS.map((s) => (
            <button key={s.id} className="help-toc-btn" onClick={() => scrollTo(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. Quick Start & Accessible Interactions */}
      <section id="help-quickstart" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <MousePointerClick size={16} color="#1ed760" /> What&apos;s Accessible &amp; Interactive
            </h3>
            <p className="card-sub">
              Many charts, tables, and graph elements are clickable — here&apos;s everything you can interact with directly.
            </p>
          </div>
        </div>

        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">Entity Inspector Drawer</div>
            <div className="help-item-desc">
              Click any row in <strong>Smart Rankings</strong>, <strong>Zero-Skip Gems</strong>, <strong>Most Skipped</strong>,{" "}
              <strong>Forgotten Favorites</strong>, or the <strong>Full Timeline →</strong> button in Graph Lab to open a
              slide-over panel with monthly timelines, peak month, genre tags, top tracks/artists, and session companions
              played within ±20 minutes.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Click-to-Filter &amp; Drill-Down</div>
            <div className="help-item-desc">
              On <strong>Overview</strong>, clicking any bar in <em>Broad Genre Distribution</em> sets the global Genre
              filter. On <strong>Genre Evolution</strong>, clicking any broad genre card drills straight into its subgenres
              over time, and clicking <em>Inspect</em> opens that genre in the Entity Drawer.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Interactive Force Graph Canvas</div>
            <div className="help-item-desc">
              In <strong>Relationship Graph Lab</strong>, drag any node to reposition it, drag empty space to pan, scroll
              to zoom, click a node to highlight its neighborhood and inspect its strongest links, or click any cluster in
              the right sidebar to isolate that community.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Multi-Dataset &amp; Local Privacy</div>
            <div className="help-item-desc">
              Switch profiles anytime from the top-left <strong>Dataset Profile</strong> selector. All streaming history,
              enriched metadata, and Spotify OAuth tokens live strictly in your local SQLite database (
              <code className="mono">data/spotify_stats.db</code>).
            </div>
          </div>
        </div>
      </section>

      {/* 2. Global Filter Bar */}
      <section id="help-filters" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <SlidersHorizontal size={16} color="#1ed760" /> Global Filter Bar
            </h3>
            <p className="card-sub">
              Always pinned at the top of the studio — every change slices all analytics views consistently.
            </p>
          </div>
        </div>

        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">
              <span>From / To Date Window</span>
              <span className="pill mono">UTC</span>
            </div>
            <div className="help-item-desc">
              Restricts all queries to streams between <code className="mono">From 00:00:00Z</code> and{" "}
              <code className="mono">To 23:59:59Z</code>. Defaults to the full span of the active dataset.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Min Play Slider</span>
              <span className="pill mono">Default: 30s</span>
            </div>
            <div className="help-item-desc">
              Drops streams shorter than the chosen duration (<code className="mono">ms_played &gt;= minSeconds × 1000</code>).
              30 seconds mirrors Spotify&apos;s own stream threshold and filters out accidental clicks or quick previews.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Include Skipped</span>
              <span className="pill">Off by default</span>
            </div>
            <div className="help-item-desc">
              When unchecked, plays flagged as <code className="mono">skipped = 1</code> are excluded from play counts and
              charts. <strong>Note:</strong> Skip Rate KPIs and Skip Leaderboards always inspect <em>all</em> attempts
              (ignoring Min Play and Include Skipped) so skip percentages stay accurate.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Mode (All / Intentional / Shuffle)</span>
            </div>
            <div className="help-item-desc">
              Filters using Spotify&apos;s shuffle telemetry: <strong>Intentional only</strong> keeps plays where{" "}
              <code className="mono">shuffle = 0</code> (albums, queues, deliberate picks), while <strong>Shuffle only</strong>{" "}
              keeps <code className="mono">shuffle = 1</code>.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Broad Genre &amp; Media Types</span>
            </div>
            <div className="help-item-desc">
              Filter to a single broad genre (e.g., <em>Indie &amp; Alternative</em> or <em>Unclassified</em>) and toggle
              which media types are included (<strong>Music</strong>, <strong>Podcast</strong>, <strong>Audiobook</strong>,{" "}
              <strong>Video</strong>). At least one media type stays active.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Refresh vs. Reset</span>
            </div>
            <div className="help-item-desc">
              <strong>Refresh</strong> clears cached backend &amp; browser analytics and recomputes fresh from SQLite (handy
              after enrichment or edits). <strong>Reset</strong> restores all top-bar filters back to the dataset&apos;s
              defaults.
            </div>
          </div>
        </div>
      </section>

      {/* 3. Overview & Smart Rankings */}
      <section id="help-overview" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <LayoutDashboard size={16} color="#38bdf8" /> Overview &amp; Smart Rankings
            </h3>
            <p className="card-sub">
              High-level telemetry, monthly volume, broad genre mix, and customizable ranking formulas.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("overview")}>
            Open Overview <ArrowRight size={13} />
          </button>
        </div>

        <div className="help-item-list" style={{ marginBottom: 12 }}>
          <div className="help-item">
            <div className="help-item-title">KPI Summary Cards</div>
            <div className="help-item-desc">
              <strong>Listening Time</strong> sums <code className="mono">ms_played</code> and divides by active listening
              days for your daily average. <strong>Longest Streak</strong> counts the longest run of consecutive calendar
              days with ≥ 1 qualifying stream. <strong>Genre Coverage</strong> shows the share of streams whose artist has
              a mapped broad genre.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Listening Volume &amp; Genre Charts</div>
            <div className="help-item-desc">
              Switch the monthly area chart between <strong>Hours</strong>, <strong>Plays</strong>, and{" "}
              <strong>Unique Artists</strong>. The horizontal bar chart ranks your top 10 classified broad genres by hours
              (click any bar to filter the whole dashboard by that genre).
            </div>
          </div>
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: "var(--text-primary)" }}>
          Smart Rankings Formulas &amp; Sliders
        </div>
        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">
              <span>Intensity Score</span>
              <span className="pill pill-emerald">Anti-age bias</span>
            </div>
            <div className="help-item-desc">
              Raw play counts favor artists you&apos;ve had in your library for 8 years over a recent obsession. Intensity
              divides plays by the item&apos;s active library span (floored at 14 days / 1 month) raised to the{" "}
              <strong>Age-in-library penalty</strong> slider (0.00–1.00):
              <div className="help-formula">
                intensity = plays / max(1, span_days / 30) ^ span_penalty
              </div>
              At <code className="mono">0.00</code> it equals raw plays; at <code className="mono">0.55</code> (default) it
              balances longevity with bursts; at <code className="mono">1.00</code> it ranks by plays per month.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Album Depth &amp; Plays/Track</span>
              <span className="pill">Albums only</span>
            </div>
            <div className="help-item-desc">
              <strong>Album Depth</strong> rewards albums you listen to deeply across many tracks rather than 1-track
              singles played on repeat:
              <div className="help-formula">
                album_depth = plays × log₂(1 + unique_tracks) / (unique_tracks ^ 0.35)
              </div>
              <strong>Plays/Track</strong> is the simple ratio <code className="mono">plays / unique_tracks</code>,
              showing average replay density per heard track. Use <strong>Min plays</strong> to filter out low-sample
              outliers.
            </div>
          </div>
        </div>
      </section>

      {/* 4. Genre Evolution */}
      <section id="help-genres" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Activity size={16} color="#a855f7" /> Genre Evolution
            </h3>
            <p className="card-sub">
              Tracks how your musical taste shifts across years, quarters, or months — both broadly and by subgenre.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("genres")}>
            Open Genre Evolution <ArrowRight size={13} />
          </button>
        </div>

        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">Broad vs. Subgenres (No Double-Counting)</div>
            <div className="help-item-desc">
              <strong>Broad</strong> maps each artist&apos;s raw tags into 16 curated broad genres (using rule matching plus
              your custom overrides). <strong>Subgenres</strong> shows granular tags like <em>shoegaze</em> or{" "}
              <em>math rock</em>. To prevent inflating total hours, an artist&apos;s listening time is split evenly across
              their top 2 subgenre tags:
              <div className="help-formula">tag_hours = artist_hours / min(2, num_tags)</div>
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Streamgraph vs. Stacked Hours vs. 100% Share</div>
            <div className="help-item-desc">
              <strong>Streamgraph</strong> uses a <code className="mono">wiggle</code> baseline offset to center bands
              organically so rising/falling eras stand out visually. <strong>Stacked Hours</strong> anchors at zero to show
              true cumulative volume. <strong>100% Share</strong> normalizes every time bucket to 100% so quiet and busy
              listening periods are directly comparable.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Granularity, Top Genres &amp; Unclassified</div>
            <div className="help-item-desc">
              Switch buckets between <strong>Year</strong>, <strong>Quarter</strong> (<code className="mono">YYYY-Qn</code>),
              and <strong>Month</strong>. The <strong>Top genres</strong> slider (4–16) sets how many top genres get their
              own colored band before the tail is grouped into <em>Other</em>. Toggle <strong>Show unclassified streams</strong>{" "}
              to see how much of your timeline still lacks genre tags.
            </div>
          </div>
        </div>
      </section>

      {/* 5. Relationship Graph Lab */}
      <section id="help-graph" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Network size={16} color="#1ed760" /> Relationship Graph Lab
            </h3>
            <p className="card-sub">
              Interactive force-directed network of your artists, tracks, or genres — with automatic cluster detection and
              year-by-year animation.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("graph")}>
            Open Graph Lab <ArrowRight size={13} />
          </button>
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: "var(--text-primary)" }}>
          How Edges (Connections) Are Calculated
        </div>
        <div className="help-item-list" style={{ marginBottom: 14 }}>
          <div className="help-item">
            <div className="help-item-title">
              <span>Session Co-listening</span>
              <span className="pill pill-emerald">Default</span>
            </div>
            <div className="help-item-desc">
              Scans your chronological stream history and looks up to <strong>4 plays ahead</strong> within the{" "}
              <strong>Session Gap</strong> window. Back-to-back plays earn <code className="mono">+2.0</code>; plays 2–4
              steps apart earn <code className="mono">+1/offset</code> (0.5, 0.33, 0.25). Raw scores are normalized by the
              geometric mean of both nodes&apos; play counts (so mega-popular artists don&apos;t dominate everything) and
              scaled to <code className="mono">0–1</code>:
              <div className="help-formula">
                lift(u, v) = session_score(u, v) / √(plays_u × plays_v)
              </div>
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Era Co-occurrence</span>
              <span className="pill">Cosine Similarity</span>
            </div>
            <div className="help-item-desc">
              Builds a monthly play-count vector for each node across your entire date range and computes cosine similarity.
              Items that peaked during the exact same months of your life connect strongly, even if you never played them
              back-to-back:
              <div className="help-formula">
                sim(u, v) = (vec_u · vec_v) / (‖vec_u‖ × ‖vec_v‖)
              </div>
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Shared Genres</span>
              <span className="pill">Tag Overlap</span>
            </div>
            <div className="help-item-desc">
              For Artists &amp; Tracks, computes weighted cosine similarity over genre tags (raw subgenres weighted{" "}
              <code className="mono">2×</code>, broad genres weighted <code className="mono">1×</code>). In{" "}
              <strong>Genres</strong> node mode, connects genres that co-occur on the same artists using Ochiai similarity:
              <div className="help-formula">
                sim(g₁, g₂) = |artists(g₁) ∩ artists(g₂)| / √(|g₁| × |g₂|)
              </div>
            </div>
          </div>
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: "var(--text-primary)" }}>
          Nodes, Clusters, Physics &amp; Sliders
        </div>
        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">Node Size &amp; Community Clusters</div>
            <div className="help-item-desc">
              Node radius scales with the square root of plays (<code className="mono">5.5 + √(plays / max) × 16.5</code>)
              so visual area reflects volume without hiding smaller nodes. Clusters are found using deterministic{" "}
              <strong>Weighted Label Propagation</strong> — each node iteratively adopts the cluster label with the highest
              total edge weight among its neighbors.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Top Nodes, Min Plays &amp; Edge Threshold</div>
            <div className="help-item-desc">
              <strong>Top Nodes</strong> (20–150) caps how many most-played nodes enter the graph. <strong>Min Plays</strong>{" "}
              filters out rarely played items. <strong>Edge Threshold</strong> (0.04–0.75) hides weaker links; raising it
              sharpens tight sub-clusters, while lowering it reveals looser bridges. Each node is capped at its top 6
              strongest edges to prevent hairballs.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Session Gap, Color Mode &amp; Year Animation</div>
            <div className="help-item-desc">
              <strong>Session Gap</strong> (5–90m) defines how long a pause breaks a listening session (used in Session
              Co-listening mode). <strong>Color: Cluster vs. Genre</strong> switches node colors between detected
              communities and primary broad genre. <strong>Animate</strong> steps year-by-year through your history
              (automatically halving <em>Min Plays</em> down to at least 2 so single-year graphs stay rich).
            </div>
          </div>
        </div>
      </section>

      {/* 6. Habits & Behavior */}
      <section id="help-habits" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Flame size={16} color="#f59e0b" /> Habits &amp; Behavior
            </h3>
            <p className="card-sub">
              Circadian rhythms, continuous listening sessions, discovery rate, skip behavior, and forgotten favorites.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("habits")}>
            Open Habits <ArrowRight size={13} />
          </button>
        </div>

        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">Circadian Heatmap &amp; Listening Sessions</div>
            <div className="help-item-desc">
              The 24 × 7 heatmap groups streams by <strong>UTC hour</strong> and day of week, scaling emerald brightness
              relative to your single busiest cell. <strong>Sessions</strong> group consecutive streams separated by ≤ 30
              minutes into one continuous sitting, summing their <code className="mono">ms_played</code> durations.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Artist Discovery vs. Returning</div>
            <div className="help-item-desc">
              For every calendar year, an artist is counted as <strong>New</strong> in the very first year they appear in
              your filtered slice, and <strong>Returning</strong> in every later year you play them again.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Skip Leaderboards &amp; Forgotten Favorites</div>
            <div className="help-item-desc">
              <strong>Zero-Skip Gems</strong> lists your most-played tracks with ≥ 15 attempts and ≤ 8% skip rate.{" "}
              <strong>Most Skipped</strong> requires ≥ 12 attempts. <strong>Forgotten Favorites</strong> finds tracks with
              ≥ 15 plays that haven&apos;t been played in the final 365 days of your dataset.
            </div>
          </div>
        </div>
      </section>

      {/* 7. Datasets, Enrichment & Taxonomy */}
      <section id="help-datasets" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Database size={16} color="#38bdf8" /> Datasets, Metadata Enrichment &amp; Spotify OAuth
            </h3>
            <p className="card-sub">
              Importing Spotify Extended Streaming History, filling missing genres/art, and customizing genre roll-ups.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("datasets")}>
            Open Datasets &amp; Spotify <ArrowRight size={13} />
          </button>
        </div>

        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">
              <span>Hybrid Metadata Enrichment</span>
              <Sparkles size={13} color="#1ed760" />
            </div>
            <div className="help-item-desc">
              Spotify&apos;s raw JSON export does not include genres, album art, or release years. The enrichment runner
              prioritizes your most-played untagged artists first and combines 4 sources: <strong>Spotify Web API</strong>{" "}
              (portraits, album art, durations, release years), <strong>MusicBrainz</strong> (free subgenres),{" "}
              <strong>iTunes Catalog</strong> (free, fast genre fill), and optional <strong>Last.fm</strong> (rich community
              tags). Results are cached globally across all datasets.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Batch Sliders (Max Artists &amp; Tracks)</div>
            <div className="help-item-desc">
              <strong>Max artists/run</strong> (25–600) and <strong>Max Spotify tracks</strong> (50–1,500) cap how many
              uncached items are queried in a single run so enrichment stays responsive and respectful of API rate limits.
              You can re-run anytime to pick up where you left off.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Editable Genre Taxonomy</span>
              <Compass size={13} color="#a855f7" />
            </div>
            <div className="help-item-desc">
              Add custom tag rules (e.g., <code className="mono">math rock → Experimental &amp; Avant-Garde</code>) or
              override any artist&apos;s broad genre directly. Changes save to{" "}
              <code className="mono">data/genre_overrides.json</code> and immediately recompute genre mappings across the
              entire database.
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
