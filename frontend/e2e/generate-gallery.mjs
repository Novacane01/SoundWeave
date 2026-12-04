import fs from "node:fs";
import path from "node:path";

const AUDIT_ROOT = path.resolve(process.cwd(), "test-results", "visual-audit");
const MANIFEST_ROOT = path.join(AUDIT_ROOT, "manifest");
const VIEWPORT_ORDER = ["1080p-150pct", "1080p-125pct", "1080p-100pct", "1440p-100pct"];

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function loadRecords() {
  if (!fs.existsSync(MANIFEST_ROOT)) {
    console.error(`No manifest directory found at ${MANIFEST_ROOT}. Run Playwright visual tests first.`);
    process.exit(1);
  }
  const records = [];
  for (const vpDir of fs.readdirSync(MANIFEST_ROOT)) {
    const fullVp = path.join(MANIFEST_ROOT, vpDir);
    if (!fs.statSync(fullVp).isDirectory()) continue;
    for (const file of fs.readdirSync(fullVp)) {
      if (!file.endsWith(".json")) continue;
      const raw = fs.readFileSync(path.join(fullVp, file), "utf-8");
      records.push(JSON.parse(raw));
    }
  }
  return records;
}

const records = loadRecords();
const viewports = Array.from(new Set(records.map((r) => r.viewportKey))).sort((a, b) => {
  const ia = VIEWPORT_ORDER.indexOf(a);
  const ib = VIEWPORT_ORDER.indexOf(b);
  return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
});

const scenarioMap = new Map();
for (const r of records) {
  if (!scenarioMap.has(r.scenarioId)) {
    scenarioMap.set(r.scenarioId, {
      scenarioId: r.scenarioId,
      title: r.title,
      group: r.group,
      byViewport: {},
    });
  }
  scenarioMap.get(r.scenarioId).byViewport[r.viewportKey] = r;
}

const scenarios = Array.from(scenarioMap.values()).sort((a, b) =>
  a.scenarioId.localeCompare(b.scenarioId)
);

const totalChecks = records.length;
const passedChecks = records.filter((r) => r.passed).length;
const failedChecks = totalChecks - passedChecks;
const categoryCounts = {};
for (const r of records) {
  for (const v of r.violations || []) {
    categoryCounts[v.category] = (categoryCounts[v.category] || 0) + 1;
  }
}

const summary = {
  generatedAt: new Date().toISOString(),
  totalChecks,
  passedChecks,
  failedChecks,
  viewports,
  categoryCounts,
  failures: records
    .filter((r) => !r.passed)
    .map((r) => ({
      scenarioId: r.scenarioId,
      title: r.title,
      viewportKey: r.viewportKey,
      viewportLabel: r.viewportLabel,
      metrics: r.metrics,
      violations: r.violations,
    })),
};

fs.writeFileSync(path.join(AUDIT_ROOT, "summary.json"), JSON.stringify(summary, null, 2), "utf-8");

const groups = Array.from(new Set(scenarios.map((s) => s.group)));

const scenarioRowsHtml = scenarios
  .map((s) => {
    const anyFail = viewports.some((vp) => s.byViewport[vp] && !s.byViewport[vp].passed);
    const cardsHtml = viewports
      .map((vp) => {
        const rec = s.byViewport[vp];
        if (!rec) {
          return `<div class="vp-card missing"><div class="vp-head">${escapeHtml(vp)}</div><div class="empty">Not captured</div></div>`;
        }
        const statusCls = rec.passed ? "pass" : "fail";
        const m = rec.metrics;
        const metricBadges = [
          `main ${m.mainClientWidth}×${m.mainClientHeight}`,
          m.isScrollable ? `scrollH ${m.mainScrollHeight}px` : "fits fold",
          m.filterBarHeight ? `filterBar ${m.filterBarHeight}px` : null,
          m.graphHudGapPx !== null && m.graphHudGapPx !== undefined ? `HUD gap ${m.graphHudGapPx}px` : null,
          m.timeMachineOverflowPx !== null && m.timeMachineOverflowPx !== undefined
            ? `TM overflow ${m.timeMachineOverflowPx}px`
            : null,
        ]
          .filter(Boolean)
          .map((t) => `<span class="metric">${escapeHtml(t)}</span>`)
          .join("");

        const violationsHtml =
          rec.violations.length > 0
            ? `<ul class="violations">${rec.violations
                .map(
                  (v) =>
                    `<li><span class="cat">[${escapeHtml(v.category)}]</span> ${escapeHtml(v.message)}</li>`
                )
                .join("")}</ul>`
            : "";

        return `
        <div class="vp-card ${statusCls}">
          <div class="vp-head">
            <span class="vp-name">${escapeHtml(rec.viewportLabel)}</span>
            <span class="badge ${statusCls}">${rec.passed ? "PASS" : `${rec.violations.length} ISSUE${rec.violations.length === 1 ? "" : "S"}`}</span>
          </div>
          <div class="metrics-row">${metricBadges}</div>
          <div class="img-wrap">
            <img
              class="shot"
              data-fold="${escapeHtml(rec.foldScreenshot)}"
              data-full="${escapeHtml(rec.fullScreenshot || rec.foldScreenshot)}"
              data-has-full="${rec.fullScreenshot ? "1" : "0"}"
              src="${escapeHtml(rec.foldScreenshot)}"
              alt="${escapeHtml(s.title)} — ${escapeHtml(rec.viewportLabel)}"
              loading="lazy"
            />
          </div>
          ${violationsHtml}
        </div>`;
      })
      .join("\n");

    return `
    <section class="scenario" data-group="${escapeHtml(s.group)}" data-failed="${anyFail ? "1" : "0"}">
      <div class="scenario-head">
        <div>
          <span class="group-tag">${escapeHtml(s.group)}</span>
          <h2>${escapeHtml(s.title)}</h2>
          <span class="sid">${escapeHtml(s.scenarioId)}</span>
        </div>
        <span class="badge ${anyFail ? "fail" : "pass"}">${anyFail ? "HAS ISSUES" : "ALL 4 PASS"}</span>
      </div>
      <div class="vp-grid">${cardsHtml}</div>
    </section>`;
  })
  .join("\n");

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>SoundWeave Multi-Scale Visual Audit Gallery</title>
  <style>
    :root {
      --bg: #080b0f;
      --surface: #111822;
      --border: rgba(255,255,255,0.1);
      --text: #f1f5f9;
      --muted: #94a3b8;
      --pass: #1ed760;
      --fail: #fb7185;
      --accent: #38bdf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 24px 60px;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(8,11,15,0.92);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
      margin: -20px -24px 20px;
      padding: 14px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    h1 { margin: 0; font-size: 18px; }
    .sub { color: var(--muted); font-size: 12px; margin-top: 2px; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    button {
      background: #18202c;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 6px 11px;
      font-size: 12px;
      cursor: pointer;
    }
    button.active {
      background: rgba(30,215,96,0.16);
      border-color: rgba(30,215,96,0.5);
      color: var(--pass);
    }
    .stats { display: flex; gap: 10px; font-size: 12px; align-items: center; }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
    }
    .badge.pass { background: rgba(30,215,96,0.16); color: var(--pass); }
    .badge.fail { background: rgba(251,113,133,0.18); color: var(--fail); }
    .scenario {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px 16px;
      margin-bottom: 18px;
    }
    .scenario.hidden { display: none; }
    .scenario-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
      gap: 12px;
    }
    .scenario-head h2 { display: inline; font-size: 15px; margin: 0 8px; }
    .group-tag {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--accent);
      background: rgba(56,189,248,0.12);
      padding: 2px 7px;
      border-radius: 99px;
    }
    .sid { color: var(--muted); font-family: monospace; font-size: 11px; }
    .vp-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }
    @media (max-width: 1200px) {
      .vp-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    .vp-card {
      background: #0c1118;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .vp-card.fail { border-color: rgba(251,113,133,0.45); }
    .vp-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11.5px;
      font-weight: 600;
    }
    .metrics-row { display: flex; flex-wrap: wrap; gap: 4px; }
    .metric {
      font-family: monospace;
      font-size: 10px;
      color: var(--muted);
      background: rgba(255,255,255,0.04);
      padding: 2px 5px;
      border-radius: 4px;
    }
    .img-wrap {
      border-radius: 6px;
      overflow: hidden;
      border: 1px solid rgba(255,255,255,0.08);
      background: #05070a;
      max-height: 360px;
      overflow-y: auto;
    }
    .shot { width: 100%; height: auto; display: block; cursor: zoom-in; }
    .violations {
      margin: 0;
      padding-left: 16px;
      font-size: 11px;
      color: #fecdd3;
      line-height: 1.45;
    }
    .violations .cat { color: var(--fail); font-family: monospace; font-weight: 600; }
    #lightbox {
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.88);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 100;
      padding: 24px;
      cursor: zoom-out;
    }
    #lightbox.open { display: flex; }
    #lightbox img {
      max-width: 96vw;
      max-height: 94vh;
      border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.2);
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>SoundWeave Multi-Scale Visual Audit Gallery</h1>
      <div class="sub">Generated ${escapeHtml(summary.generatedAt)} · ${totalChecks} checks (${passedChecks} passed, ${failedChecks} with issues)</div>
    </div>
    <div class="controls">
      <button id="modeFold" class="active">First Fold (Viewport)</button>
      <button id="modeFull">Full Content (Expanded)</button>
      <button id="filterAll" class="active">All (${scenarios.length})</button>
      <button id="filterFail">Issues Only (${scenarios.filter((s) => viewports.some((vp) => s.byViewport[vp] && !s.byViewport[vp].passed)).length})</button>
      ${groups.map((g) => `<button class="group-btn" data-group="${escapeHtml(g)}">${escapeHtml(g)}</button>`).join("")}
    </div>
  </header>

  <main>${scenarioRowsHtml}</main>

  <div id="lightbox"><img src="" alt="Zoomed screenshot" /></div>

  <script>
    let shotMode = "fold";
    let filterMode = "all";
    let activeGroup = null;

    function refreshShots() {
      document.querySelectorAll("img.shot").forEach((img) => {
        img.src = shotMode === "full" ? img.dataset.full : img.dataset.fold;
      });
      document.getElementById("modeFold").classList.toggle("active", shotMode === "fold");
      document.getElementById("modeFull").classList.toggle("active", shotMode === "full");
    }

    function refreshFilter() {
      document.querySelectorAll(".scenario").forEach((sec) => {
        const isFail = sec.dataset.failed === "1";
        const grp = sec.dataset.group;
        let show = true;
        if (filterMode === "fail" && !isFail) show = false;
        if (activeGroup && grp !== activeGroup) show = false;
        sec.classList.toggle("hidden", !show);
      });
      document.getElementById("filterAll").classList.toggle("active", filterMode === "all" && !activeGroup);
      document.getElementById("filterFail").classList.toggle("active", filterMode === "fail" && !activeGroup);
      document.querySelectorAll(".group-btn").forEach((b) => {
        b.classList.toggle("active", activeGroup === b.dataset.group);
      });
    }

    document.getElementById("modeFold").onclick = () => { shotMode = "fold"; refreshShots(); };
    document.getElementById("modeFull").onclick = () => { shotMode = "full"; refreshShots(); };
    document.getElementById("filterAll").onclick = () => { filterMode = "all"; activeGroup = null; refreshFilter(); };
    document.getElementById("filterFail").onclick = () => { filterMode = "fail"; activeGroup = null; refreshFilter(); };
    document.querySelectorAll(".group-btn").forEach((btn) => {
      btn.onclick = () => {
        activeGroup = activeGroup === btn.dataset.group ? null : btn.dataset.group;
        filterMode = "all";
        refreshFilter();
      };
    });

    const lb = document.getElementById("lightbox");
    const lbImg = lb.querySelector("img");
    document.addEventListener("click", (e) => {
      if (e.target.matches("img.shot")) {
        lbImg.src = e.target.src;
        lb.classList.add("open");
      }
    });
    lb.onclick = () => lb.classList.remove("open");
  </script>
</body>
</html>`;

const outHtml = path.join(AUDIT_ROOT, "index.html");
fs.writeFileSync(outHtml, html, "utf-8");
console.log(`Visual audit gallery written to: ${outHtml}`);
console.log(`Summary: ${passedChecks}/${totalChecks} passed, ${failedChecks} with issues.`);
if (Object.keys(categoryCounts).length > 0) {
  console.log("Violation counts by category:", categoryCounts);
}
