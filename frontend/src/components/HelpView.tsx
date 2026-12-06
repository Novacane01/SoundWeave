import React from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  BookOpen,
  Clock,
  Compass,
  Database,
  Flame,
  Home,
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
  { id: "help-home", label: "Home / Recent" },
  { id: "help-recommendations", label: "Recommendations" },
  { id: "help-time-machine", label: "Time Machine" },
  { id: "help-filters", label: "Global Filter Bar" },
  { id: "help-overview", label: "Rankings & Stats" },
  { id: "help-genres", label: "Genre Evolution" },
  { id: "help-graph", label: "Relationship Graph Lab" },
  { id: "help-habits", label: "Habits & Behavior" },
  { id: "help-datasets", label: "Datasets & Spotify" },
];

export const HelpView: React.FC<HelpViewProps> = ({ onNavigateTab }) => {
  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 1200, width: "100%", margin: "0 auto" }}>
      {/* Hero / Intro */}
      <div
        className="card"
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--accent-border)",
        }}
      >
        <div className="card-header" style={{ marginBottom: 10 }}>
          <div>
            <h2
              className="card-title"
              style={{ fontSize: 20, fontFamily: "var(--font-display)", gap: 9 }}
            >
              <BookOpen size={20} color="var(--accent)" /> Help Me — SoundWeave Guide
            </h2>
            <p className="card-sub" style={{ fontSize: 13, marginTop: 4, maxWidth: 780 }}>
              An overview of every Listening and Analytics view, interactive shortcut, slider, toggle, and the logic behind
              recommendations, smart rankings, uniqueness scores, genre timelines, habits, and relationship graphs.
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
              <MousePointerClick size={16} color="var(--accent)" /> What&apos;s Accessible &amp; Interactive
            </h3>
            <p className="card-sub">
              Many charts, tables, and graph elements are clickable — here&apos;s everything you can interact with directly.
            </p>
          </div>
        </div>

        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">Listening vs. Analytics Workspace</div>
            <div className="help-item-desc">
              The sidebar is split into <strong>Listening</strong> (<em>Home / Recent</em>, <em>Recommendations</em>, and{" "}
              <em>Time Machine</em>, focused on what you&apos;re playing now, discovering new music, and revisiting past
              eras) and <strong>Analytics</strong> (
              <em>Rankings &amp; Stats</em>, <em>Genre Evolution</em>, <em>Graph Lab</em>, and <em>Habits</em>, with the
              full Global Filter Bar and Live / All-Time scope switcher).
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Command Palette (Cmd/Ctrl + K)</div>
            <div className="help-item-desc">
              Press <code className="mono">⌘K</code> / <code className="mono">Ctrl+K</code> (or click{" "}
              <strong>Command Palette…</strong> in the sidebar) from any view to open the zero-animation{" "}
              <strong>Command Palette</strong>. Jump straight to any of the nine views, search across artists, tracks,
              albums, and genres (ignoring temporary date filters) to open the <strong>Entity Drawer</strong> in place,
              or trigger global actions like switching <strong>Listening Scope</strong> (synced across Analytics &amp;
              Listening tabs), switching datasets, toggling playback filters, resetting filters, or refreshing cache.
              Brand-new Live Spotify entities not yet in your Static Export open in a lightweight drawer with bio info
              and a direct Spotify link.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Entity Drawer</div>
            <div className="help-item-desc">
              Click any recent album/artist/track on <strong>Home</strong>, any row in <strong>Rankings &amp; Stats</strong>,{" "}
              <strong>Zero-Skip Gems</strong>, <strong>Most Skipped</strong>, <strong>Forgotten Favorites</strong>, or the{" "}
              <strong>Full Timeline →</strong> button in Graph Lab to open a slide-over panel with monthly timelines, peak
              month, genre tags, top tracks/artists, and session companions played within ±20 minutes.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Click-to-Filter &amp; Drill-Down</div>
            <div className="help-item-desc">
              On <strong>Rankings &amp; Stats</strong>, clicking any bar in <em>Broad Genre Distribution</em> filters by
              that genre. On <strong>Genre Evolution</strong>, clicking any broad genre card drills straight into its
              subgenres over time, and clicking <em>Inspect</em> opens that genre in the Entity Drawer.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">30-Second Audio Previews &amp; Local Privacy</div>
            <div className="help-item-desc">
              Every recommendation card with a preview button plays an inline 30-second sample via Deezer with a floating
              player dock. All streaming history, Saved Crate bookmarks, dismissed picks, enriched metadata, and Spotify
              OAuth tokens stay strictly on your machine in your local Personal Store (<code className="mono">data/personal.db</code>).
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Reading Badges: Green vs. Grey Pills</span>
              <span style={{ display: "inline-flex", gap: 4 }}>
                <span className="pill pill-emerald" style={{ fontSize: 10, padding: "1px 6px" }}>Primary / Live</span>
                <span className="pill" style={{ fontSize: 10, padding: "1px 6px" }}>Info / Alt</span>
              </span>
            </div>
            <div className="help-item-desc">
              <strong>Green pills</strong> mark primary/default highlights, live or active states (<em>Live Spotify</em>,{" "}
              <em>Active</em>, <em>New to you</em>, <em>Peak</em>). <strong>Grey pills</strong> indicate neutral metadata
              (dates, counts, UTC) or secondary/alternative modes — they aren&apos;t disabled buttons.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Colored Genres vs. Greyed-Out Genres</span>
              <span style={{ display: "inline-flex", gap: 4 }}>
                <span
                  className="pill"
                  style={{ fontSize: 10, padding: "1px 6px", color: "var(--accent-cyan)", borderColor: "rgba(95, 168, 211, 0.45)" }}
                >
                  Broad
                </span>
                <span className="pill" style={{ fontSize: 10, padding: "1px 6px", color: "var(--text-muted)" }}>
                  #subgenre
                </span>
              </span>
            </div>
            <div className="help-item-desc">
              Each of SoundWeave&apos;s <strong>16 broad genres</strong> has a consistent signature color across charts
              and pills. <strong>Grey tags</strong> beside them (like <code className="mono">#shoegaze</code> on Home or
              raw tags in the Entity Drawer) are finer-grained subgenres; <strong>grey &ldquo;Unclassified&rdquo; /
              &ldquo;Other&rdquo;</strong> labels mean an artist hasn&apos;t been enriched yet (or sits in the chart tail).
              In Live Rankings, clicking a genre bar also fades non-selected bars to show the active filter.
            </div>
          </div>
        </div>
      </section>

      {/* 2. Home / Recent */}
      <section id="help-home" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Home size={16} color="var(--accent)" /> Home / Recent
            </h3>
            <p className="card-sub">
              Your default Spotify-home-style landing screen showing what you&apos;ve been listening to right now.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("home")}>
            Open Home <ArrowRight size={13} />
          </button>
        </div>

        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">Jump Back In Hero</div>
            <div className="help-item-desc">
              Highlights your <strong>Now Playing</strong> track (when Live Spotify is connected and playing) or{" "}
              <strong>Last Played Track</strong> side-by-side with your <strong>Last Album</strong>, complete with recent
              tracks heard from that album and direct <em>Open in Spotify</em> / <em>History</em> shortcuts.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Recent Albums, Artists &amp; Plays</div>
            <div className="help-item-desc">
              Browse deduplicated <strong>Recent Albums</strong> and <strong>Recent Artists</strong> shelves ordered by
              recency, plus your chronological <strong>Recent Plays</strong> timeline. Click any item present in your
              export to open its full listening history in the Entity Drawer.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Live Recent vs. Static Export &amp; Current Vibe</div>
            <div className="help-item-desc">
              Defaults to <strong>Live Recent</strong> whenever Spotify is connected (automatically archiving plays into
              your <strong>Personal Store</strong>) and falls back cleanly to the latest window of your <strong>Static Export</strong>. The{" "}
              <strong>Your Current Vibe</strong> strip summarizes your recent genre blend and links directly to{" "}
              <strong>Recommendations</strong>.
            </div>
          </div>
        </div>
      </section>

      {/* 3. Recommendations */}
      <section id="help-recommendations" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Compass size={16} color="var(--accent-cyan)" /> Recommendations
            </h3>
            <p className="card-sub">
              Personalized new music discovery across Tracks, Artists, and Albums — zero API keys required out of the box.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("recommendations")}>
            Open Recommendations <ArrowRight size={13} />
          </button>
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: "var(--text-primary)" }}>
          The 3 Discovery Shelves
        </div>
        <div className="help-item-list" style={{ marginBottom: 14 }}>
          <div className="help-item">
            <div className="help-item-title">
              <span>On Your Vibe</span>
              <span className="pill pill-emerald">Current Rotation</span>
            </div>
            <div className="help-item-desc">
              Seeds from your most recent artists (Live Recent or latest Static Export window) to surface brand-new
              similar artists, tracks, and albums. Enable <strong>Allow deep cuts by known artists</strong> to also weave
              in unheard tracks and albums from artists you already listen to.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Outside Your Vibe</span>
              <span className="pill">Genre Wildcard</span>
            </div>
            <div className="help-item-desc">
              Picks a contrasting genre outside your current top rotation (for example, throwing you Jazz or Electronic
              when you&apos;ve been heavy on Indie). Use the dropdown or <strong>Try another genre</strong> button right
              on the shelf to explore a different detour anytime.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Past Genre Throwback</span>
              <span className="pill">Dormant Era</span>
            </div>
            <div className="help-item-desc">
              Detects genres you loved earlier in your history (or 12-month vs. 4-week drop-off) that have gone quiet
              recently. Combines brand-new discoveries in that dormant genre with 1–2 clearly badged{" "}
              <strong>From your vault</strong> rediscoveries from your own history.
            </div>
          </div>
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: "var(--text-primary)" }}>
          Engine, Variety Rules &amp; Interactive Controls
        </div>
        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">Zero-Key Deezer + Optional Last.fm Boost</div>
            <div className="help-item-desc">
              Powered by Deezer&apos;s free public API (related artists, top tracks/albums, genre charts, and 30-second
              audio previews). If you add a free <strong>Last.fm API key</strong> in Datasets &amp; Spotify, similarity
              matching automatically blends in Last.fm&apos;s community taste graph too.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">1 Song per Artist &amp; Entity Filtering</div>
            <div className="help-item-desc">
              Each shelf is strictly limited to <strong>at most one track per artist</strong> so lists stay fresh and
              varied (an album or artist card from the same artist can still appear alongside it). Use{" "}
              <strong>All Mix | Tracks | Artists | Albums</strong> at the top to browse everything or focus on one format.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Saved Crate, Dismiss &amp; Shuffle</div>
            <div className="help-item-desc">
              Click <strong>Save</strong> on any card to bookmark it into your persistent <strong>Saved Crate</strong>{" "}
              (with playable 30s previews). Click <strong>×</strong> to dismiss items you aren&apos;t feeling — dismissed
              picks stay hidden across refreshes until you click <em>Restore dismissed</em>. Click{" "}
              <strong>Shuffle Picks</strong> to rotate seeds for a fresh set.
            </div>
          </div>
        </div>
      </section>

      {/* 4. Time Machine */}
      <section id="help-time-machine" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Clock size={16} color="#f59e0b" /> Time Machine
            </h3>
            <p className="card-sub">
              A chronological listening carousel that travels from your earliest period to your most recent, pairing each
              era&apos;s top music with 30-second Audio Previews and dynamic album-art atmosphere.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("time_machine")}>
            Open Time Machine <ArrowRight size={13} />
          </button>
        </div>

        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">
              <span>Tracks, Artists &amp; Genres Tabs</span>
              <span className="pill">Static Export</span>
            </div>
            <div className="help-item-desc">
              Switch between your <strong>#1 Track</strong>, <strong>#1 Artist</strong>, or <strong>#1 Genre</strong> for
              every period while keeping your exact spot on the timeline. In <em>Artists</em> and <em>Genres</em> modes,
              each Period Card also highlights and previews the representative track you played most for that artist or
              genre during that era. Powered by your Static Export (music plays ≥ 30s, excluding skips).
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Granularity, Ranking &amp; Empty Periods</div>
            <div className="help-item-desc">
              Toggle between <strong>Month</strong> (default), <strong>Quarter</strong>, and <strong>Year</strong> buckets
              ordered <strong>Oldest → Newest</strong>; periods with zero qualifying plays are skipped automatically. Switch{" "}
              <strong>Ranked by</strong> between <em>Listening Time</em> (default) and <em>Play Count</em> without losing
              your current period.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Navigation &amp; Scrubber Controls</div>
            <div className="help-item-desc">
              Browse Period Cards by scrolling horizontally (or <code className="mono">Shift + Wheel</code>) over the sleeve
              carousel, clicking flanking sleeves, dragging the bottom scrubber slider, clicking any tick on the period/year
              legend, or pressing <code className="mono">←</code> / <code className="mono">→</code> arrow keys.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">
              <span>Audio Previews &amp; Journey Mode</span>
              <span className="pill pill-emerald">Space to Play/Pause</span>
            </div>
            <div className="help-item-desc">
              Settling on a Period Card fades in its 30-second Deezer <strong>Audio Preview</strong> (consecutive{" "}
              <code className="mono">#1</code> streaks show a streak badge and keep the preview playing seamlessly without
              restarting). Hit <strong>Play Journey</strong> (or press <code className="mono">Space</code>) to auto-advance
              through your history at <strong>8s</strong>, <strong>10s</strong>, <strong>15s</strong>, or{" "}
              <strong>Full 30s</strong> per period; any manual scrub, click, or key press pauses Journey Mode.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Liner-Note Dossier &amp; Deep Inspection</div>
            <div className="help-item-desc">
              Each era displays listening hours, plays, share of the period, top genre, and the <strong>#2–#5 runners-up</strong>{" "}
              right beside it. Click the center sleeve, headline, or any runner-up to open its full history in the{" "}
              <strong>Entity Inspector Drawer</strong>.
            </div>
          </div>
        </div>
      </section>

      {/* 5. Global Filter Bar */}
      <section id="help-filters" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <SlidersHorizontal size={16} color="var(--accent)" /> Global Filter Bar &amp; Analytics Scope
            </h3>
            <p className="card-sub">
              Pinned at the top of all Analytics views (hidden on Listening tabs so Home, Recommendations &amp; Time Machine
              stay uncluttered).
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

      {/* 5. Rankings & Stats */}
      <section id="help-overview" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <BarChart3 size={16} color="var(--accent-cyan)" /> Rankings &amp; Stats
            </h3>
            <p className="card-sub">
              Defaults to Last 12 Months (Live Spotify when connected) with one-click switching to All-Time Export —
              housing all KPIs, Release Decade Spread, Taste Uniqueness, and Smart Rankings.
            </p>
          </div>
          <button className="btn" onClick={() => onNavigateTab("overview")}>
            Open Rankings &amp; Stats <ArrowRight size={13} />
          </button>
        </div>

        <div className="help-item-list" style={{ marginBottom: 12 }}>
          <div className="help-item">
            <div className="help-item-title">KPIs, Volume &amp; Genre Charts</div>
            <div className="help-item-desc">
              In <strong>Last 12 Months (Live)</strong> mode, switch between 4 Weeks, 6 Months, and 12 Months with trend
              arrows comparing your recent pulse against your 12-month baseline. In <strong>All-Time Export</strong> mode,
              explore total listening hours, longest streak, monthly volume (Hours / Plays / Unique Artists), and broad
              genre distribution.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Release Decade Spread &amp; Taste Uniqueness</div>
            <div className="help-item-desc">
              <strong>Release Decade Spread</strong> charts which eras your music comes from in both Live and Static
              Export modes (Hours or Plays). <strong>Taste Uniqueness</strong> scores your listening 0–100 by blending{" "}
              <strong>75% artist obscurity</strong> (inverted global popularity via on-the-fly Deezer or Spotify, with offline ListenBrainz CC0 fallback) and{" "}
              <strong>25% broad genre diversity entropy</strong>, surfacing your Hidden Gems vs. Mainstream Staples.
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
              <Network size={16} color="var(--accent)" /> Relationship Graph Lab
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
              <span>Shared Genres</span>
              <span className="pill pill-emerald">Default</span>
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

          <div className="help-item">
            <div className="help-item-title">
              <span>Intentional Transitions (Static Export)</span>
              <span className="pill">Directed Lift</span>
            </div>
            <div className="help-item-desc">
              Collapses consecutive plays of the same entity into runs and records a directed{" "}
              <code className="mono">A → B</code> transition between immediately adjacent runs within the{" "}
              <strong>Session Gap</strong> whenever you entered <code className="mono">B</code> outside of shuffle.{" "}
              <strong>Deliberate Picks</strong> (default in <em>Tune</em>) counts active selections (click, play,
              replay), while <strong>All Non-Shuffle</strong> adds queued tracks, ordered playlists, and Next skips.{" "}
              <strong>Focus View</strong> arranges neighbors into <strong>Played Before</strong> (left) and{" "}
              <strong>Chose Next</strong> (right) flow wings. Each transition displays three distinct metrics:
              <ul style={{ margin: "6px 0 6px 18px", padding: 0, lineHeight: 1.55 }}>
                <li>
                  <strong>Count (<code className="mono">N×</code>):</strong> Exact number of times you intentionally
                  switched from <code className="mono">A</code> directly to <code className="mono">B</code>.
                </li>
                <li>
                  <strong>Switch Rate (<code className="mono">P(B | A)</code>):</strong> Shown as the right-hand{" "}
                  <code className="mono">%</code> in the <strong>Graph Inspector</strong>&apos;s <em>Links</em> tab — the share of all
                  intentional switches leaving <code className="mono">A</code> that went to <code className="mono">B</code>{" "}
                  (outbound shares from <code className="mono">A</code> always sum to ≤ 100%).
                </li>
                <li>
                  <strong>Directed Lift (<code className="mono">N× lift</code>) &amp; Normalized Edge Strength:</strong>{" "}
                  Lift measures how much more often you choose <code className="mono">B</code> after{" "}
                  <code className="mono">A</code> compared to <code className="mono">B</code>&apos;s overall frequency,
                  so signature taste shifts stand out over globally top-played artists. SoundWeave rescales every
                  edge&apos;s lift score relative to the single strongest edge in the current graph onto a{" "}
                  <code className="mono">0.00–1.00</code> (<code className="mono">0%–100%</code>) <strong>Strength</strong>{" "}
                  scale that controls line thickness and pruning:
                </li>
              </ul>
              <div className="help-formula">
                score(A → B) = (count(A → B) / √((out_A + 2) × (in_B + 2))) × ln(1 + count(A → B))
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
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: "var(--text-primary)" }}>
          Nodes, Clusters, Physics &amp; Sliders
        </div>
        <div className="help-item-list">
          <div className="help-item">
            <div className="help-item-title">Node Size &amp; Clusters</div>
            <div className="help-item-desc">
              Node radius scales with the square root of plays (<code className="mono">5.5 + √(plays / max) × 16.5</code>)
              so visual area reflects volume without hiding smaller nodes. <strong>Clusters</strong> are tightly
              connected neighborhoods detected via deterministic <strong>Weighted Label Propagation</strong> — sonic
              pockets in <em>Genres</em>, listening-mood neighborhoods in <em>Transitions</em>, or time-period pockets in{" "}
              <em>Era</em>. Each cluster is named by its top two anchor nodes with its dominant broad genre and size
              underneath across both Listening Scopes.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Top Nodes, Min Plays &amp; Edge Min (Normalized Edge Strength)</div>
            <div className="help-item-desc">
              <strong>Top Nodes</strong> (20–150) caps how many most-played nodes enter the graph. <strong>Min Plays</strong>{" "}
              filters out rarely played items. <strong>Edge Min</strong> (<code className="mono">0.04–0.75</code>) is a
              cutoff on <strong>Normalized Edge Strength</strong> (<code className="mono">0.00–1.00</code>, where{" "}
              <code className="mono">1.00</code> is the strongest edge in the active view): lowering it reveals subtle,
              occasional bridges between clusters, while raising it prunes weaker links so only your strongest signature
              connections remain. Each node is also capped at its top 6 strongest edges to prevent hairballs.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Session Gap, Intent Strictness, Color Mode &amp; Year Animation</div>
            <div className="help-item-desc">
              <strong>Session Gap</strong> (5–90m) and <strong>Transition Intent</strong> (<em>Deliberate Picks</em> vs.{" "}
              <em>All Non-Shuffle</em>) control how consecutive runs connect in <strong>Transitions</strong> mode.{" "}
              <strong>Color: Cluster vs. Genre</strong> switches node colors between detected communities and primary
              broad genre. <strong>Animate</strong> steps year-by-year through your history (automatically halving{" "}
              <em>Min Plays</em> down to at least 2 so single-year graphs stay rich).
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
              minutes into one continuous sitting, summing their total play durations.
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
              <Database size={16} color="var(--accent-cyan)" /> Datasets, Metadata Enrichment &amp; Spotify OAuth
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
              <span>Open Metadata Enrichment</span>
              <Sparkles size={13} color="var(--accent)" />
            </div>
            <div className="help-item-desc">
              Spotify&apos;s raw JSON export does not include genres or release years. SoundWeave pairs a bundled CC0{" "}
              <strong>Open Catalog</strong> (top global artists from MusicBrainz + ListenBrainz) with an open-only
              enrichment runner for long-tail artists and tracks using <strong>MusicBrainz</strong> (genres, bios,
              durations, release years) and <strong>ListenBrainz</strong> (CC0 artist &amp; track popularity), cached
              locally in your disposable <strong>Runtime Cache</strong>.
            </div>
          </div>

          <div className="help-item">
            <div className="help-item-title">Batch Sliders (Max Artists &amp; Tracks)</div>
            <div className="help-item-desc">
              <strong>Max artists/run</strong> (25–600) and <strong>Max tracks/run</strong> (0–600) cap how many
              unseeded items are queried in a single run so enrichment stays responsive and respectful of API rate limits.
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
