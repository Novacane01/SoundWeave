import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

export type ViolationSeverity = "error" | "warning";

export interface LayoutViolation {
  category:
    | "horizontal-overflow"
    | "clipped-control"
    | "overlap"
    | "viewport-fit"
    | "chart-canvas"
    | "runtime-error";
  severity: ViolationSeverity;
  message: string;
  details?: Record<string, unknown>;
}

export interface LayoutMetrics {
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  docScrollWidth: number;
  mainScrollWidth: number;
  mainClientWidth: number;
  mainScrollHeight: number;
  mainClientHeight: number;
  isScrollable: boolean;
  sidebarWidth: number;
  filterBarHeight: number;
  rechartsCount: number;
  canvasCount: number;
  graphHudGapPx?: number | null;
  timeMachineOverflowPx?: number | null;
}

export interface CaptureRecord {
  scenarioId: string;
  title: string;
  group: string;
  viewportKey: string;
  viewportLabel: string;
  width: number;
  height: number;
  dpr: number;
  foldScreenshot: string;
  fullScreenshot: string | null;
  metrics: LayoutMetrics;
  violations: LayoutViolation[];
  passed: boolean;
  capturedAt: string;
}

export interface RuntimeErrorTracker {
  pageErrors: string[];
  consoleErrors: string[];
  failedRequests: string[];
  reset: () => void;
  drainViolations: () => LayoutViolation[];
}

export const AUDIT_ROOT = path.resolve(process.cwd(), "test-results", "visual-audit");

export function attachRuntimeErrorTracker(page: Page): RuntimeErrorTracker {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];

  page.on("pageerror", (err) => {
    pageErrors.push(err.message || String(err));
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  page.on("requestfailed", (req) => {
    const failure = req.failure()?.errorText || "request failed";
    // Ignore benign aborted requests from quick tab switches or audio cancel
    if (failure.includes("ERR_ABORTED")) return;
    failedRequests.push(`${req.method()} ${req.url()} (${failure})`);
  });

  page.on("response", (res) => {
    if (res.status() >= 400) {
      failedRequests.push(`HTTP ${res.status()} ${res.request().method()} ${res.url()}`);
    }
  });

  return {
    pageErrors,
    consoleErrors,
    failedRequests,
    reset() {
      pageErrors.length = 0;
      consoleErrors.length = 0;
      failedRequests.length = 0;
    },
    drainViolations(): LayoutViolation[] {
      const violations: LayoutViolation[] = [];
      for (const msg of pageErrors) {
        violations.push({ category: "runtime-error", severity: "error", message: `Uncaught page error: ${msg}` });
      }
      for (const msg of consoleErrors) {
        violations.push({ category: "runtime-error", severity: "error", message: `Console error: ${msg}` });
      }
      for (const msg of failedRequests) {
        violations.push({ category: "runtime-error", severity: "error", message: `Failed request: ${msg}` });
      }
      pageErrors.length = 0;
      consoleErrors.length = 0;
      failedRequests.length = 0;
      return violations;
    },
  };
}

export interface AuditCheckOptions {
  /** True for viewport-locked screens (Time Machine, Relationship Graph Lab) */
  expectViewportFit?: boolean;
  /** True when inspecting Relationship Graph Lab stage */
  checkGraphStage?: boolean;
  /** True when inspecting Time Machine stage */
  checkTimeMachine?: boolean;
  /** True when EntityDrawer should be open and verified */
  expectDrawerOpen?: boolean;
  /** True if scrollable full-content capture should be taken when content exceeds fold */
  captureFullContent?: boolean;
}

/**
 * Runs programmatic layout & visual invariants in the live DOM, captures both
 * the viewport-height fold screenshot and (for scrollable views) an expanded
 * full-content screenshot, and writes structured metadata for the HTML gallery.
 */
export async function auditAndCapture(
  page: Page,
  tracker: RuntimeErrorTracker,
  meta: {
    scenarioId: string;
    title: string;
    group: string;
    viewportKey: string;
    viewportLabel: string;
  },
  options: AuditCheckOptions = {}
): Promise<CaptureRecord> {
  // Let animations/charts settle cleanly
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
  await page.waitForTimeout(250);

  const domAudit = await page.evaluate((opts) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const violations: Array<{
      category: string;
      severity: "error" | "warning";
      message: string;
      details?: Record<string, unknown>;
    }> = [];

    const isVisible = (el: Element | null): el is HTMLElement => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0.5 && rect.height > 0.5;
    };

    const rectOverlapArea = (a: DOMRect, b: DOMRect): number => {
      const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      return x * y;
    };

    // 1. Document-level horizontal overflow
    const docScrollWidth = document.documentElement.scrollWidth;
    if (docScrollWidth > vw + 2) {
      violations.push({
        category: "horizontal-overflow",
        severity: "error",
        message: `Document overflows horizontally: scrollWidth=${docScrollWidth}px > viewport=${vw}px (+${docScrollWidth - vw}px)`,
        details: { docScrollWidth, vw },
      });
    }

    // 2. Sidebar visibility & non-clipping
    const sidebar = document.querySelector<HTMLElement>(".sidebar");
    let sidebarWidth = 0;
    if (!sidebar || !isVisible(sidebar)) {
      violations.push({
        category: "clipped-control",
        severity: "error",
        message: "Sidebar is hidden or collapsed (width=0)",
      });
    } else {
      const sRect = sidebar.getBoundingClientRect();
      sidebarWidth = Math.round(sRect.width);
      if (sidebarWidth < 180) {
        violations.push({
          category: "clipped-control",
          severity: "error",
          message: `Sidebar width too narrow: ${sidebarWidth}px`,
        });
      }
      if (sidebar.scrollWidth > sidebar.clientWidth + 2) {
        violations.push({
          category: "horizontal-overflow",
          severity: "error",
          message: `Sidebar overflows horizontally (${sidebar.scrollWidth}px > ${sidebar.clientWidth}px)`,
        });
      }
      // Check if sidebar navigation items are clipped inside the scrollable nav region
      const navItems = Array.from(sidebar.querySelectorAll<HTMLElement>(".nav-item"));
      const sidebarFooter = sidebar.querySelector<HTMLElement>(".sidebar-footer");
      const footerTop = sidebarFooter ? sidebarFooter.getBoundingClientRect().top : vh;
      const clippedNavs = navItems
        .filter((item) => item.getBoundingClientRect().bottom > footerTop + 2)
        .map((item) => item.textContent?.trim() || "nav");
      if (clippedNavs.length > 0) {
        violations.push({
          category: "clipped-control",
          severity: "error",
          message: `Sidebar navigation clips ${clippedNavs.length} item(s) above footer at ${vw}×${vh}: ${clippedNavs.join(", ")}`,
        });
      }
    }

    // 3. Main scroll container overflow check
    const mainScroll = document.querySelector<HTMLElement>(".main-scroll");
    let mainScrollWidth = 0;
    let mainClientWidth = 0;
    let mainScrollHeight = 0;
    let mainClientHeight = 0;
    if (mainScroll) {
      mainScrollWidth = Math.round(mainScroll.scrollWidth);
      mainClientWidth = Math.round(mainScroll.clientWidth);
      mainScrollHeight = Math.round(mainScroll.scrollHeight);
      mainClientHeight = Math.round(mainScroll.clientHeight);
      if (mainScrollWidth > mainClientWidth + 3) {
        violations.push({
          category: "horizontal-overflow",
          severity: "error",
          message: `Main content overflows horizontally: scrollWidth=${mainScrollWidth}px > clientWidth=${mainClientWidth}px (+${mainScrollWidth - mainClientWidth}px)`,
          details: { mainScrollWidth, mainClientWidth },
        });
      }
    }

    // 4. FilterBar height, clipping & overlap check
    const filterBar = document.querySelector<HTMLElement>("header.filter-bar");
    let filterBarHeight = 0;
    if (filterBar && isVisible(filterBar)) {
      const fbRect = filterBar.getBoundingClientRect();
      filterBarHeight = Math.round(fbRect.height);
      const fbItems = Array.from(filterBar.children).filter(isVisible);
      for (const item of fbItems) {
        const r = item.getBoundingClientRect();
        if (r.right > vw + 2) {
          violations.push({
            category: "clipped-control",
            severity: "error",
            message: `FilterBar item clips right edge of viewport (${Math.round(r.right)}px > ${vw}px): "${item.textContent?.trim().slice(0, 40)}"`,
          });
        }
      }
      for (let i = 0; i < fbItems.length; i++) {
        for (let j = i + 1; j < fbItems.length; j++) {
          const area = rectOverlapArea(fbItems[i].getBoundingClientRect(), fbItems[j].getBoundingClientRect());
          if (area > 6) {
            violations.push({
              category: "overlap",
              severity: "error",
              message: `FilterBar controls overlap (${Math.round(area)}px²): "${fbItems[i].textContent?.trim().slice(0, 24)}" vs "${fbItems[j].textContent?.trim().slice(0, 24)}"`,
            });
          }
        }
      }
    }

    // 5. Primary interactive controls clipping check (within visible fold)
    const controls = Array.from(
      document.querySelectorAll<HTMLElement>("main button, main select, main input, .drawer-panel button")
    ).filter((el) => {
      if (!isVisible(el)) return false;
      // Skip elements inside horizontal scroll strips or Time Machine carousel sleeves
      let p = el.parentElement;
      while (p) {
        const st = window.getComputedStyle(p);
        if (st.overflowX === "auto" || st.overflowX === "scroll") return false;
        p = p.parentElement;
      }
      return true;
    });

    for (const ctrl of controls) {
      const r = ctrl.getBoundingClientRect();
      // Only check controls that are horizontally near or inside viewport fold
      if (r.top < vh && r.bottom > 0) {
        if (r.right > vw + 3) {
          violations.push({
            category: "clipped-control",
            severity: "error",
            message: `Control clips right viewport edge (${Math.round(r.right)}px > ${vw}px): "${(ctrl.textContent || ctrl.getAttribute("aria-label") || ctrl.getAttribute("title") || ctrl.tagName).trim().slice(0, 40)}"`,
          });
        }
        if (r.left < -3) {
          violations.push({
            category: "clipped-control",
            severity: "error",
            message: `Control clips left viewport edge (${Math.round(r.left)}px < 0): "${(ctrl.textContent || ctrl.getAttribute("aria-label") || ctrl.getAttribute("title") || ctrl.tagName).trim().slice(0, 40)}"`,
          });
        }
      }
    }

    // 6. EntityDrawer bounds check
    if (opts.expectDrawerOpen) {
      const drawer = document.querySelector<HTMLElement>(".drawer-panel");
      if (!drawer || !isVisible(drawer)) {
        violations.push({
          category: "clipped-control",
          severity: "error",
          message: "Expected Entity Drawer (.drawer-panel) to be visible, but it was not found.",
        });
      } else {
        const dr = drawer.getBoundingClientRect();
        if (dr.left < -1 || dr.right > vw + 2) {
          violations.push({
            category: "clipped-control",
            severity: "error",
            message: `Entity Drawer extends outside viewport horizontally (${Math.round(dr.left)}..${Math.round(dr.right)} vs 0..${vw})`,
          });
        }
        if (drawer.scrollWidth > drawer.clientWidth + 3) {
          violations.push({
            category: "horizontal-overflow",
            severity: "error",
            message: `Entity Drawer overflows horizontally (${drawer.scrollWidth}px > ${drawer.clientWidth}px)`,
          });
        }
      }
    }

    // 7. Time Machine viewport-fit integrity
    let timeMachineOverflowPx: number | null = null;
    if (opts.checkTimeMachine && mainScroll) {
      const overflowY = Math.round(mainScroll.scrollHeight - mainScroll.clientHeight);
      timeMachineOverflowPx = overflowY;
      if (overflowY > 3) {
        violations.push({
          category: "viewport-fit",
          severity: "error",
          message: `Time Machine overflows viewport-fit container vertically by ${overflowY}px (scrollHeight=${mainScroll.scrollHeight}px > clientHeight=${mainScroll.clientHeight}px, clipped by overflow:hidden)`,
          details: { overflowY, scrollHeight: mainScroll.scrollHeight, clientHeight: mainScroll.clientHeight },
        });
      }
      const scrubber = document.querySelector<HTMLElement>('input[aria-label="Timeline period scrubber"]');
      if (scrubber && isVisible(scrubber)) {
        const sr = scrubber.getBoundingClientRect();
        if (sr.bottom > vh + 2) {
          violations.push({
            category: "viewport-fit",
            severity: "error",
            message: `Time Machine Journey Mode scrubber is clipped below viewport (${Math.round(sr.bottom)}px > ${vh}px)`,
          });
        }
      } else {
        violations.push({
          category: "viewport-fit",
          severity: "error",
          message: "Time Machine Journey Mode scrubber is missing or invisible.",
        });
      }
      // Check if Time Machine active sleeve overlaps the hint caption below the carousel
      const carousel = document.querySelector<HTMLElement>(
        'div[title*="Scroll horizontally"]'
      );
      if (carousel && isVisible(carousel)) {
        const hint = Array.from(carousel.querySelectorAll<HTMLElement>("div")).find((d) =>
          (d.textContent || "").includes("Space for Journey Mode")
        );
        const centerImg = Array.from(carousel.querySelectorAll<HTMLElement>("img")).find((img) => {
          const r = img.getBoundingClientRect();
          return r.width >= 150 && r.height >= 150;
        });
        if (hint && centerImg) {
          const area = rectOverlapArea(centerImg.getBoundingClientRect(), hint.getBoundingClientRect());
          if (area > 20) {
            violations.push({
              category: "overlap",
              severity: "error",
              message: `Time Machine active sleeve overlaps carousel hint text (${Math.round(area)}px²)`,
            });
          }
        }
      }
    }

    // 8. Relationship Graph Lab stage, HUD collision & viewport-fit check
    let graphHudGapPx: number | null = null;
    if (opts.checkGraphStage) {
      const stageCard = Array.from(document.querySelectorAll<HTMLElement>("main .card")).find(
        (c) => isVisible(c) && c.querySelector("canvas") !== null
      );
      if (!stageCard) {
        violations.push({
          category: "chart-canvas",
          severity: "error",
          message: "Graph Lab stage card with <canvas> not found.",
        });
      } else {
        const stageRect = stageCard.getBoundingClientRect();
        if (stageRect.bottom > vh + 8) {
          violations.push({
            category: "viewport-fit",
            severity: "error",
            message: `Graph Lab stage extends ${Math.round(stageRect.bottom - vh)}px below viewport fold (stage bottom=${Math.round(stageRect.bottom)}px > vh=${vh}px)`,
            details: { stageTop: Math.round(stageRect.top), stageBottom: Math.round(stageRect.bottom), vh },
          });
        }

        // Check top-left vs top-right HUD bars (whether side-by-side or wrapped cleanly)
        const leftHudEl = stageCard.querySelector<HTMLElement>(".graph-hud-col-left .graph-hud-bar");
        const rightHudEl = stageCard.querySelector<HTMLElement>(".graph-hud-col-right .graph-hud-bar");
        if (leftHudEl && rightHudEl && isVisible(leftHudEl) && isVisible(rightHudEl)) {
          const lr = leftHudEl.getBoundingClientRect();
          const rr = rightHudEl.getBoundingClientRect();
          const overlap = rectOverlapArea(lr, rr);
          const sameRow = Math.abs(lr.top - rr.top) < Math.min(lr.height, rr.height) * 0.6;
          graphHudGapPx = sameRow ? Math.round(rr.left - lr.right) : Math.round(rr.top - lr.bottom);
          if (overlap > 6 || (sameRow && graphHudGapPx < 4)) {
            violations.push({
              category: "overlap",
              severity: "error",
              message: `Graph Lab top-left and top-right HUDs collide (gap=${graphHudGapPx}px, overlap=${Math.round(overlap)}px²)`,
              details: {
                leftRight: Math.round(lr.right),
                rightLeft: Math.round(rr.left),
                gap: graphHudGapPx,
              },
            });
          }
        }

        // Check all pairs of visible absolute overlays for overlaps
        const overlays = Array.from(stageCard.children).filter((el): el is HTMLElement => {
          if (!isVisible(el)) return false;
          if (el.tagName === "CANVAS") return false;
          if (el.classList.contains("graph-hud-row")) return false;
          const st = window.getComputedStyle(el);
          return st.position === "absolute" && st.pointerEvents !== "none";
        });

        for (let i = 0; i < overlays.length; i++) {
          for (let j = i + 1; j < overlays.length; j++) {
            const ra = overlays[i].getBoundingClientRect();
            const rb = overlays[j].getBoundingClientRect();
            const area = rectOverlapArea(ra, rb);
            if (area > 25) {
              violations.push({
                category: "overlap",
                severity: "error",
                message: `Graph Lab floating overlays collide (${Math.round(area)}px²): "${overlays[i].textContent?.trim().slice(0, 32)}" vs "${overlays[j].textContent?.trim().slice(0, 32)}"`,
              });
            }
          }
        }
      }
    }

    // 9. Recommendations preview dock vs floating toast overlap
    const previewDock = document.querySelector<HTMLElement>(".preview-dock");
    const busyToast = document.querySelector<HTMLElement>(".floating-busy-toast");
    if (previewDock && isVisible(previewDock) && busyToast && isVisible(busyToast)) {
      const area = rectOverlapArea(previewDock.getBoundingClientRect(), busyToast.getBoundingClientRect());
      if (area > 6) {
        violations.push({
          category: "overlap",
          severity: "error",
          message: `Audio Preview Dock overlaps floating toast (${Math.round(area)}px²)`,
        });
      }
    }

    // 10. Chart & Canvas health (non-zero sizes + DPR backing store)
    const rechartsSurfaces = Array.from(document.querySelectorAll<HTMLElement>(".recharts-wrapper")).filter(
      (el) => {
        // Only inspect charts inside currently visible tabs/drawers
        let cur: HTMLElement | null = el;
        while (cur) {
          if (window.getComputedStyle(cur).display === "none") return false;
          cur = cur.parentElement;
        }
        return true;
      }
    );

    for (const wrapper of rechartsSurfaces) {
      const r = wrapper.getBoundingClientRect();
      if (r.width < 80 || r.height < 60) {
        violations.push({
          category: "chart-canvas",
          severity: "error",
          message: `Recharts container collapsed or undersized (${Math.round(r.width)}×${Math.round(r.height)}px)`,
        });
      }
    }

    const visibleCanvases = Array.from(document.querySelectorAll<HTMLCanvasElement>("canvas")).filter((c) => {
      let cur: HTMLElement | null = c;
      while (cur) {
        if (window.getComputedStyle(cur).display === "none") return false;
        cur = cur.parentElement;
      }
      return true;
    });

    for (const canvas of visibleCanvases) {
      const r = canvas.getBoundingClientRect();
      if (r.width < 80 || r.height < 50) {
        violations.push({
          category: "chart-canvas",
          severity: "error",
          message: `Canvas collapsed or undersized (${Math.round(r.width)}×${Math.round(r.height)}px)`,
        });
      } else {
        const expectedW = Math.round(r.width * dpr);
        const expectedH = Math.round(r.height * dpr);
        const tolW = Math.max(12, Math.ceil(dpr * 4));
        const tolH = Math.max(12, Math.ceil(dpr * 4));
        if (Math.abs(canvas.width - expectedW) > tolW || Math.abs(canvas.height - expectedH) > tolH) {
          violations.push({
            category: "chart-canvas",
            severity: "error",
            message: `Canvas DPR backing-store mismatch: actual=${canvas.width}×${canvas.height}, expected≈${expectedW}×${expectedH} (CSS ${Math.round(r.width)}×${Math.round(r.height)} @ ${dpr}×)`,
            details: {
              actualW: canvas.width,
              actualH: canvas.height,
              expectedW,
              expectedH,
              cssW: Math.round(r.width),
              cssH: Math.round(r.height),
              dpr,
            },
          });
        }
      }
    }

    return {
      metrics: {
        viewportWidth: vw,
        viewportHeight: vh,
        dpr,
        docScrollWidth,
        mainScrollWidth,
        mainClientWidth,
        mainScrollHeight,
        mainClientHeight,
        isScrollable: mainScrollHeight > mainClientHeight + 16,
        sidebarWidth,
        filterBarHeight,
        rechartsCount: rechartsSurfaces.length,
        canvasCount: visibleCanvases.length,
        graphHudGapPx,
        timeMachineOverflowPx,
      },
      violations,
    };
  }, options);

  const runtimeViolations = tracker.drainViolations();
  const allViolations: LayoutViolation[] = [
    ...(domAudit.violations as LayoutViolation[]),
    ...runtimeViolations,
  ];

  // Ensure output folders exist
  const shotsDir = path.join(AUDIT_ROOT, "screenshots", meta.viewportKey);
  const manifestDir = path.join(AUDIT_ROOT, "manifest", meta.viewportKey);
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.mkdirSync(manifestDir, { recursive: true });

  // 1) Viewport-height first-impression fold screenshot
  const foldFile = `${meta.scenarioId}__fold.png`;
  const foldAbs = path.join(shotsDir, foldFile);
  await page.screenshot({ path: foldAbs, fullPage: false });

  // 2) Expanded full-content screenshot for scrollable views inside .main-scroll
  let fullRel: string | null = null;
  const shouldCaptureFull =
    (options.captureFullContent ?? !options.expectViewportFit) && domAudit.metrics.isScrollable;

  if (shouldCaptureFull) {
    const fullFile = `${meta.scenarioId}__full.png`;
    const fullAbs = path.join(shotsDir, fullFile);

    // Temporarily unlock .app-shell / .main-column / .main-scroll height so Playwright
    // captures the complete scrollable page content cleanly without distorting layout width.
    const prevHeight = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>(".app-shell");
      const mainCol = document.querySelector<HTMLElement>(".main-column");
      const sidebar = document.querySelector<HTMLElement>(".sidebar");
      const mainScroll = document.querySelector<HTMLElement>(".main-scroll");
      const filterBar = document.querySelector<HTMLElement>("header.filter-bar");
      if (!shell || !mainCol || !mainScroll) return null;

      const totalH = Math.min(
        7000,
        Math.ceil(mainScroll.scrollHeight + (filterBar ? filterBar.getBoundingClientRect().height : 0) + 12)
      );

      document.documentElement.dataset.swPrevHtmlH = document.documentElement.style.height;
      document.body.dataset.swPrevBodyH = document.body.style.height;
      shell.dataset.swPrevStyle = shell.getAttribute("style") || "";
      mainCol.dataset.swPrevStyle = mainCol.getAttribute("style") || "";
      mainScroll.dataset.swPrevStyle = mainScroll.getAttribute("style") || "";
      if (sidebar) sidebar.dataset.swPrevStyle = sidebar.getAttribute("style") || "";

      document.documentElement.style.height = `${totalH}px`;
      document.body.style.height = `${totalH}px`;
      shell.style.height = `${totalH}px`;
      shell.style.overflow = "visible";
      mainCol.style.height = `${totalH}px`;
      mainCol.style.overflow = "visible";
      mainScroll.style.overflow = "visible";
      if (sidebar) {
        sidebar.style.height = `${totalH}px`;
        sidebar.style.position = "sticky";
        sidebar.style.top = "0";
      }
      return totalH;
    });

    if (prevHeight) {
      await page.waitForTimeout(120);
      await page.screenshot({ path: fullAbs, fullPage: true });
      fullRel = path.posix.join("screenshots", meta.viewportKey, fullFile);

      // Restore original styles immediately
      await page.evaluate(() => {
        const shell = document.querySelector<HTMLElement>(".app-shell");
        const mainCol = document.querySelector<HTMLElement>(".main-column");
        const sidebar = document.querySelector<HTMLElement>(".sidebar");
        const mainScroll = document.querySelector<HTMLElement>(".main-scroll");

        document.documentElement.style.height = document.documentElement.dataset.swPrevHtmlH || "";
        document.body.style.height = document.body.dataset.swPrevBodyH || "";
        if (shell) shell.setAttribute("style", shell.dataset.swPrevStyle || "");
        if (mainCol) mainCol.setAttribute("style", mainCol.dataset.swPrevStyle || "");
        if (mainScroll) mainScroll.setAttribute("style", mainScroll.dataset.swPrevStyle || "");
        if (sidebar) sidebar.setAttribute("style", sidebar.dataset.swPrevStyle || "");
      });
      await page.waitForTimeout(80);
    }
  }

  const record: CaptureRecord = {
    scenarioId: meta.scenarioId,
    title: meta.title,
    group: meta.group,
    viewportKey: meta.viewportKey,
    viewportLabel: meta.viewportLabel,
    width: domAudit.metrics.viewportWidth,
    height: domAudit.metrics.viewportHeight,
    dpr: domAudit.metrics.dpr,
    foldScreenshot: path.posix.join("screenshots", meta.viewportKey, foldFile),
    fullScreenshot: fullRel,
    metrics: domAudit.metrics,
    violations: allViolations,
    passed: allViolations.filter((v) => v.severity === "error").length === 0,
    capturedAt: new Date().toISOString(),
  };

  fs.writeFileSync(
    path.join(manifestDir, `${meta.scenarioId}.json`),
    JSON.stringify(record, null, 2),
    "utf-8"
  );

  // Strict failure unless AUDIT_SOFT=1 is explicitly enabled for full-matrix discovery runs
  if (process.env.AUDIT_SOFT !== "1") {
    const errors = allViolations.filter((v) => v.severity === "error");
    expect(
      errors,
      `Layout/runtime violations on "${meta.title}" (${meta.viewportLabel}):\n` +
        errors.map((e) => `  - [${e.category}] ${e.message}`).join("\n")
    ).toEqual([]);
  }

  return record;
}
