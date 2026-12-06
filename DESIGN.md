---
name: SoundWeave
description: Listening Booth — a warm matte charcoal Dual-Mode music listening & analytics studio
colors:
  studio-emerald: "#34c77b"
  studio-emerald-hover: "#42d689"
  studio-emerald-ink: "#08170e"
  focus-mint: "#68dfa0"
  charcoal-ground: "#0e0d0c"
  charcoal-canvas: "#11100e"
  charcoal-rail: "#151412"
  charcoal-surface: "#171513"
  charcoal-elevated: "#221f1c"
  charcoal-hover: "#2a2622"
  ivory-primary: "#f5f1ea"
  ivory-secondary: "#bab3a8"
  ivory-muted: "#968e83"
  ivory-input-border: "#736c63"
  studio-sky: "#5fa8d3"
  studio-amber: "#e0a448"
  studio-rose: "#f07d8b"
  studio-violet: "#b57edc"
typography:
  display:
    fontFamily: '"Source Serif 4", Georgia, serif'
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline:
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  title:
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  body:
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0.06em"
  mono:
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace'
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  xs: "4px"
  sm: "7px"
  md: "10px"
  lg: "14px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "16px"
  lg: "22px"
components:
  button-primary:
    backgroundColor: "{colors.studio-emerald}"
    textColor: "{colors.studio-emerald-ink}"
    rounded: "{rounded.sm}"
    padding: "7px 14px"
  button-primary-hover:
    backgroundColor: "{colors.studio-emerald-hover}"
    textColor: "{colors.studio-emerald-ink}"
  button-default:
    backgroundColor: "{colors.charcoal-elevated}"
    textColor: "{colors.ivory-primary}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  card:
    backgroundColor: "{colors.charcoal-surface}"
    textColor: "{colors.ivory-primary}"
    rounded: "{rounded.lg}"
    padding: "16px 18px"
  input:
    backgroundColor: "{colors.charcoal-elevated}"
    textColor: "{colors.ivory-primary}"
    rounded: "{rounded.sm}"
    padding: "6px 10px"
  nav-item-active:
    backgroundColor: "{colors.charcoal-elevated}"
    textColor: "{colors.ivory-primary}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
---

# Design System: SoundWeave

## Overview

**Creative North Star: "Listening Booth"**

SoundWeave is a local-first music listening and analytics studio that pairs tactile warmth with analytical clarity. The system operates in a **Dual-Mode** dark-only warm matte charcoal palette (`color-scheme: dark`):

- **Experience Surfaces** (*Home / Recent*, *Recommendations*, *Time Machine*, *Relationship Graph Lab*) lead with album sleeves, liner-note editorial serif headlines (`Source Serif 4`), and subtle cover-derived atmosphere while keeping controls crisp and restrained.
- **Operate Surfaces** (*Rankings & Stats*, *Genre Evolution*, *Habits & Behavior*, *Datasets & Spotify*, *Global Filter Bar*, *Entity Inspector Drawer*) prioritize high data density, tabular mono numbers (`JetBrains Mono`), clean hairline rules, and effortless scanability across 4 desktop display scales (`1280×620 @ 1.5×`, `1536×750 @ 1.25×`, `1920×960 @ 1×`, `2560×1320 @ 1×`) plus a `<1040px` narrow/tablet fallback.

SoundWeave explicitly rejects cold blue-slate obsidian (`#080b0f`), frosted glassmorphism (`backdrop-filter: blur`), neon emerald-to-cyan gradients, eyebrow kickers above headings, and nested card-inside-card chrome.

**Key Characteristics:**
- Warm matte charcoal surface ramp (`#0e0d0c` → `#151412` → `#171513` → `#221f1c`) paired with warm ivory inks (`#f5f1ea`, `#bab3a8`, `#968e83`).
- Every text pair meets or exceeds WCAG 2.2 AA (`≥4.5:1`), every interactive input/focus boundary meets `≥3:1`, and dynamically extracted cover accents pass through `ensureReadableOnDark()`.
- Headless accessible overlays powered by `@base-ui/react` (`Dialog`, `AlertDialog`, `Tooltip`) and `sonner` toasts, styled with semantic CSS tokens and pure CSS transitions (ADR-0004).

## Colors

A warm, low-glare matte charcoal palette anchored by one calm studio emerald accent so album artwork and genre charts carry the chromatic signal.

### Primary
- **Studio Emerald** (`#34c77b`, `--accent`): Sole primary CTA fill, live connection indicators, active audio progress bars, and active sidebar indicator bar (`8.25:1` on surface). Paired with **Deep Pine Ink** (`#08170e`, `--accent-ink`, `8.43:1` on emerald).
- **Studio Emerald Hover** (`#42d689`, `--accent-hover`): Hover state for primary buttons on fine-pointer devices (`@media (hover: hover)`).
- **Focus Mint** (`#68dfa0`, `--focus-ring`): 2px `:focus-visible` keyboard focus outline with 2px offset.

### Neutral
- **Charcoal Ground** (`#0e0d0c`, `--bg-ground`): App shell background and recessed canvas base.
- **Charcoal Rail** (`#151412`, `--bg-rail`): Persistent left navigation sidebar, sticky filter bar, and narrow-viewport top bar.
- **Charcoal Surface** (`#171513`, `--bg-surface`): Primary cards, Entity Drawer, Graph Inspector Right Rail, and dialogs.
- **Charcoal Elevated** (`#221f1c`, `--bg-elevated`): Buttons, inputs, segmented controls, and popover surfaces (`#2a2622` on hover).
- **Ivory Primary** (`#f5f1ea`, `--ink-primary`): Headings, primary labels, active tabs (`16.89:1` on ground).
- **Ivory Secondary** (`#bab3a8`, `--ink-secondary`): Subtitles, body copy, table secondary cells (`8.68:1` on surface).
- **Ivory Muted** (`#968e83`, `--ink-muted`): Captions, timestamps, axis ticks, `"Unclassified"` chart fallback (`5.58:1` on surface, `5.13:1` on elevated).
- **Input Border** (`#736c63`, `--border-input`): Visible field boundaries on text inputs, selects, and checkboxes (`≥3.2:1` against `#221f1c`).

### Semantic & Data Visualization
- **Studio Sky** (`#5fa8d3`, `--accent-cyan`): Secondary chart series, info banners, and cross-link highlights.
- **Studio Amber** (`#e0a448`, `--accent-amber`): Vault/throwback badges, streaks, and shuffle series.
- **Studio Rose** (`#f07d8b`, `--accent-rose`): Destructive actions, skip rates, and `.error-banner` alerts (`#f8b4bc` ink).
- **Studio Violet** (`#b57edc`, `--accent-violet`): Secondary categorical series and catalog breadth indicators.
- **Chart Tokens (`frontend/src/colors.ts`)**: All Recharts views share `CHART_TOOLTIP_STYLE` (`#1c1a17` surface, warm hairline border), `CHART_AXIS_TICK` (`#968e83`), `CHART_GRID_STROKE` (`rgba(245, 241, 234, 0.06)`), and `ensureReadableOnDark(hex, bg, minRatio)` for clamping dark cover/genre accents before rendering text.

## Typography

Three purpose-built typefaces with strict role separation (all loaded in `frontend/index.html`, `Space Grotesk` retired):

- **Editorial Serif (`Source Serif 4`, `--font-serif`)**: Reserved for Experience headlines — *Home / Recent* (`Jump Back In`, featured track title) and *Time Machine* (era title, period centerpiece, watermark year).
- **UI Sans (`Inter`, `--font-sans`)**: All navigation, Operate headings, cards, tables, controls, and descriptions.
- **Numeric Mono (`JetBrains Mono`, `--font-mono`, `font-variant-numeric: tabular-nums`)**: Counts, hours, percentages, dates, durations, ranks, and graph match weights so updating metrics never jitter horizontally.

Scale uses `rem` tokens (`--text-xs: 0.75rem` through `--text-hero: 1.875rem`) with unitless line-heights (`1.15–1.55`) so browser zoom scales proportionally.

## Layout

- **App Shell (`.app-shell`)**: Fixed `252px` left sidebar + fluid main column (`grid-template-columns: 252px minmax(0, 1fr)`, `height: 100dvh`).
- **Four Desktop Presets (ADR-0002)**: Verified via Playwright across `1280×620 @ 1.5×`, `1536×750 @ 1.25×`, `1920×960 @ 1×`, and `2560×1320 @ 1×` with zero horizontal overflow, zero clipping, and viewport-fit integrity on *Time Machine* and *Relationship Graph Lab*.
- **Narrow / Tablet Fallback (`≤1040px`)**: Left sidebar collapses into a sticky `.mobile-nav-bar` with a Base UI slide-over `.nav-drawer-panel`; multi-column grids (`.grid-2`, `.grid-3`, `.booth-deck`, `.booth-split`, `.tm-dossier-inner`) stack to single column; `.kpi-grid` adapts from a single 7-column row (`≥1441px`, `minmax(158px, 1fr)`) → 4 columns (`≤1440px`) → 2 columns (`≤1040px`).
- **Relationship Graph Lab — Right Rail**: Full-bleed HTML5 Canvas stage sits in a horizontal flex shell alongside a collapsible docked `<aside className="graph-inspector-rail">` (`clamp(296px, 30vw, 356px)` expanded, `48px` collapsed). Canvas `ResizeObserver` resizes automatically as the rail toggles; PiP Minimap anchors cleanly bottom-right (`14px` inset).
- **Data Tables**: Wrapped in `.table-scroll` (`overflow-x: auto`) with `text-align: end` numeric columns and keyboard-focusable `<button className="row-action-btn">` cells.

## Elevation & Depth

SoundWeave is **tonally layered**, not shadowed-and-blurred:
- Surface hierarchy is communicated through subtle matte charcoal luminance steps (`#0e0d0c` → `#151412` → `#171513` → `#221f1c`) and `1px` warm ivory hairline borders (`rgba(245, 241, 234, 0.085)` to `0.22`).
- Structural drop shadows (`--shadow-popover`, `--shadow-drawer`) are reserved strictly for floating overlays: Base UI dialogs, drawers, tooltips, Sonner toasts, Graph Lab popovers, and the Preview Dock.
- Zero `backdrop-filter: blur` across the application.

## Shapes

Restrained studio geometry:
- `--radius-xs` (`4px`): Heatmap cells, compact badges.
- `--radius-sm` (`7px`): Buttons, inputs, selects, sidebar nav items, inner list rows.
- `--radius-md` (`10px`): KPI cards, nested banners, minimap, tooltips.
- `--radius-lg` (`14px`): Primary cards, modal dialogs, Graph Lab stage shell.
- `999px`: Status pills, audio preview chips, year scrubber capsule.
- `50%`: Artist avatars, Graph Lab circular Node Artwork, play buttons.

## Components

- **Overlays & Primitives (`@base-ui/react` v1.9.0)**:
  - `EntityDrawer` (`Dialog.Root` + `Dialog.Backdrop` + `Dialog.Popup`): Slide-over inspector with focus trap, Escape handling (`document.body.dataset.modalOpen`), `overscroll-behavior: contain`, and retryable error banner.
  - `ConfirmDialog` (`AlertDialog.Root`): Destructive confirmation modal (`Disconnect Spotify`, `Restore N dismissed`).
  - `Tooltip` & `InfoTip` (`Tooltip.Provider` + `Tooltip.Root`): Shared hover delay group, origin-aware scale/opacity transitions, instant switching (`[data-instant]`), and native `<button>` triggers.
- **Navigation Rail (`Sidebar` & Mobile Drawer)**: `252px` matte Charcoal Rail (`--bg-rail`) anchored by the centered transparent SoundWeave woven lockup (clickable home return), `Command Palette…` trigger, integrated Dataset Profile control, hairline-separated nav groups with a left-edge Studio Emerald active indicator bar, and a single unified Studio Status footer (Spotify profile/live dot + plain-language artist tagging status). Narrow viewports (`≤1040px`) render the transparent icon mark in `.mobile-nav-bar` alongside a Base UI slide-over `.nav-drawer-panel`.
- **Feedback (`sonner`)**: Root `<Toaster position="bottom-right" theme="dark" />` styled to match matte charcoal surfaces; carries Undo actions on Recommendation Dismiss / Saved Crate removal and error feedback on background refreshes/mutations.
- **Buttons**: Only one `.btn-primary` per toolbar/card context; secondary toggles use calm active border/tint (`--accent-soft` + `--accent-border`). Tactile `:not(:disabled):active` press feedback (`scale(0.96)`, `150ms`), hover styles gated behind `@media (hover: hover) and (pointer: fine)`.
- **Motion**: Custom `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`; zero `transition: all`; Base UI `[data-starting-style]` / `[data-ending-style]` hooks for interruptible CSS transitions; `@media (prefers-reduced-motion: reduce)` honored in CSS and Canvas/Time Machine JS animations.

## Do's and Don'ts

- **Do** keep Data & Catalog storage terminology (*Personal Store*, *Open Catalog*, *Runtime Cache*) inside *Datasets & Spotify* and *Help Me*; use plain listener-facing copy everywhere else and refer to the workspace tab as **Datasets & Spotify**.
- **Do** use native `<button type="button">` for interactive rows, cards, heatmap cells, and sleeves, and never nest a `<button>` (including `<InfoTip />`) inside another `<button>`.
- **Do** clamp any cover- or genre-extracted accent color with `ensureReadableOnDark()` before using it for text.
- **Do** pair `font-variant-numeric: tabular-nums` (`.mono`) on all live counters, durations, and numeric table columns.
- **Don't** introduce cold slate backgrounds (`#080b0f`, `#0f1520`), `backdrop-filter: blur`, `transition: all`, gradient headings, or eyebrow kickers above headings.
- **Don't** put competing `.btn-primary` buttons side-by-side in the same toolbar or card.
- **Don't** let global `Escape` listeners fire while `document.body.dataset.modalOpen === "true"`.

### Recorded Taste Rules

- **Warm matte charcoal Dual-Mode ("Listening Booth") — never cold blue-slate or glassmorphism.**
  Why: Balances editorial listening atmosphere (`Source Serif 4`, album sleeves) with crisp, glare-free analytical legibility (`Inter`, `JetBrains Mono`) without `#080b0f` coldness or `backdrop-filter: blur` haze.
  <!-- 2026-12-05: "keep listening booth" -->
- **Secondary canvas inspectors dock as a collapsible right rail (`clamp(296px, 30vw, 356px)` expanded, `48px` collapsed), never a bottom horizontal deck.**
  Why: Preserves vertical canvas height and unifies vertical tab reading rhythm with `EntityDrawer`.
  <!-- 2026-12-05: "keep Right Rail" -->
- **Route all overlays through `@base-ui/react` (`Dialog`, `AlertDialog`, `Tooltip`) and transient feedback through `sonner` — never hand-roll modal backdrops, tooltips, or custom toast divs.**
  Why: Guarantees WCAG 2.2 focus trapping, Escape stacking, and consistent interruptible CSS transitions (ADR-0004).
  <!-- 2026-12-05: confirmed in deep-grill -->
- **Keep storage terms (*Personal Store*, *Open Catalog*, *Runtime Cache*) inside *Datasets & Spotify* and *Help Me* only; never expose `"SQLite"`, `"ms_played"`, or engine version strings in listener-facing views.**
  Why: Matches `GLOSSARY.md`'s audience boundary and keeps listener views plain-language.
  <!-- 2026-12-05: confirmed in deep-grill -->
