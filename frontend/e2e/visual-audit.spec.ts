import { test, type Page, type TestInfo } from "@playwright/test";
import { installOfflineFixtures } from "./fixtures/routeMocks";
import {
  attachRuntimeErrorTracker,
  auditAndCapture,
  type AuditCheckOptions,
  type RuntimeErrorTracker,
} from "./helpers/layoutAudit";

const USE_REAL_DB = process.env.REAL_DB === "1";

function getViewportMeta(testInfo: TestInfo): { viewportKey: string; viewportLabel: string } {
  const meta = testInfo.project.metadata as { viewportKey?: string; viewportLabel?: string } | undefined;
  return {
    viewportKey: meta?.viewportKey || testInfo.project.name,
    viewportLabel: meta?.viewportLabel || testInfo.project.name,
  };
}

async function bootApp(page: Page): Promise<RuntimeErrorTracker> {
  if (!USE_REAL_DB) {
    await installOfflineFixtures(page, { spotifyConnected: true });
  }
  const tracker = attachRuntimeErrorTracker(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.locator(".sidebar").waitFor({ state: "visible", timeout: 15_000 });
  // Wait until loading state clears
  await page.locator("h2", { hasText: "Jump Back In" }).waitFor({ state: "visible", timeout: 15_000 });
  await page.waitForTimeout(350);
  return tracker;
}

async function selectNavTab(page: Page, label: string): Promise<void> {
  await page.locator(".sidebar .nav-item", { hasText: label }).click();
  await page.waitForTimeout(300);
}

async function capture(
  page: Page,
  tracker: RuntimeErrorTracker,
  testInfo: TestInfo,
  scenarioId: string,
  title: string,
  group: string,
  options: AuditCheckOptions = {}
) {
  const { viewportKey, viewportLabel } = getViewportMeta(testInfo);
  return auditAndCapture(
    page,
    tracker,
    { scenarioId, title, group, viewportKey, viewportLabel },
    options
  );
}

test.describe("SoundWeave Multi-Scale Visual & Layout Integration Suite", () => {
  test("Listening views: Home (Live & Export), Entity Drawer (+ Timeline Slice), Recommendations", async ({
    page,
  }, testInfo) => {
    const tracker = await bootApp(page);

    // 1. Home / Recent — Live Spotify Listening Scope
    await capture(page, tracker, testInfo, "01-home-live", "Home / Recent (Live Spotify)", "Listening");

    // 2. Home / Recent — Static Export Listening Scope
    const staticExportBtn = page.locator("main button.seg-btn:visible", { hasText: "Static Export" }).first();
    if (await staticExportBtn.isVisible()) {
      await staticExportBtn.click();
      await page.waitForTimeout(450);
      await capture(page, tracker, testInfo, "02-home-export", "Home / Recent (Static Export)", "Listening");
    }

    // 3. Entity Drawer — Timeline tab + Timeline Slice interaction
    const inspectRow = page.locator("main table.data-table tbody tr.clickable").first();
    if (await inspectRow.isVisible()) {
      await inspectRow.click();
      await page.locator(".drawer-panel").waitFor({ state: "visible" });
      await page.waitForTimeout(450);

      // Click a point on InteractiveEntityTimeline SVG to activate a Timeline Slice
      const timelineSvg = page.locator(".drawer-panel svg.recharts-surface").first();
      if (await timelineSvg.isVisible()) {
        const box = await timelineSvg.boundingBox();
        if (box && box.width > 40 && box.height > 40) {
          await page.mouse.click(box.x + box.width * 0.65, box.y + box.height * 0.5);
          await page.waitForTimeout(350);
        }
      }

      await capture(
        page,
        tracker,
        testInfo,
        "03-entity-drawer-timeline",
        "Entity Drawer (Timeline + Slice)",
        "Overlays",
        { expectDrawerOpen: true, captureFullContent: false }
      );

      // 4. Entity Drawer — Entity Info tab
      const infoTabBtn = page
        .locator(".drawer-panel .seg-control button.seg-btn", { hasText: /Info$/ })
        .first();
      if (await infoTabBtn.isVisible()) {
        await infoTabBtn.click();
        await page.waitForTimeout(400);
        await capture(
          page,
          tracker,
          testInfo,
          "04-entity-drawer-info",
          "Entity Drawer (Entity Info Tab)",
          "Overlays",
          { expectDrawerOpen: true, captureFullContent: false }
        );
      }

      // Close drawer cleanly
      await page.locator(".drawer-panel > div:first-child button.btn").first().click();
      await page.locator(".drawer-panel").waitFor({ state: "hidden" });
    }

    // 5. Recommendations — Default
    await selectNavTab(page, "Recommendations");
    await page.locator("h2", { hasText: "Recommendations" }).waitFor({ state: "visible" });
    await page.waitForTimeout(400);
    await capture(page, tracker, testInfo, "05-recommendations", "Recommendations (Default)", "Listening");

    // 6. Recommendations — Saved Crate + Audio Preview Dock
    const savedCrateBtn = page.locator("main button.btn", { hasText: /Saved Crate/ }).first();
    if (await savedCrateBtn.isVisible()) {
      await savedCrateBtn.click();
      await page.waitForTimeout(300);
    }
    const previewBtn = page.locator("main button.rec-preview-btn").first();
    if (await previewBtn.isVisible()) {
      await previewBtn.click();
      await page.waitForTimeout(350);
    }
    await capture(
      page,
      tracker,
      testInfo,
      "06-recommendations-crate-preview",
      "Recommendations (Saved Crate + Preview Dock)",
      "Listening"
    );

    // Stop preview if still open (mock audio may auto-end right after capture)
    const stopBtn = page.locator(".preview-dock button", { hasText: "Stop" });
    if (await stopBtn.isVisible()) {
      await stopBtn.click({ timeout: 2000 }).catch(() => {});
    }
  });

  test("Time Machine: Period Cards, Carousel & Navigation", async ({ page }, testInfo) => {
    const tracker = await bootApp(page);

    await selectNavTab(page, "Time Machine");
    await page.locator('input[aria-label="Timeline period scrubber"]').waitFor({ state: "visible" });
    await page.waitForTimeout(500);

    // 7. Time Machine — Default Tracks (Year)
    await capture(page, tracker, testInfo, "07-time-machine", "Time Machine (Default)", "Time Machine", {
      expectViewportFit: true,
      checkTimeMachine: true,
      captureFullContent: false,
    });

    // 8. Time Machine — Navigate Period Card + Switch to Artists
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(350);
    const artistsTab = page.locator('main button[type="button"]', { hasText: /^Artists$/ }).first();
    if (await artistsTab.isVisible()) {
      await artistsTab.click();
      await page.waitForTimeout(450);
    }
    await capture(
      page,
      tracker,
      testInfo,
      "08-time-machine-navigated",
      "Time Machine (Navigated + Artists)",
      "Time Machine",
      {
        expectViewportFit: true,
        checkTimeMachine: true,
        captureFullContent: false,
      }
    );
  });

  test("Analytics views: Rankings & Stats, Genre Evolution, Habits (Live & Static Export)", async ({
    page,
  }, testInfo) => {
    const tracker = await bootApp(page);

    // 9. Rankings & Stats — Live Spotify (default when connected)
    await selectNavTab(page, "Rankings & Stats");
    await page.locator("header.filter-bar").waitFor({ state: "visible" });
    await page.waitForTimeout(500);
    await capture(
      page,
      tracker,
      testInfo,
      "09-overview-live",
      "Rankings & Stats (Live Spotify)",
      "Analytics"
    );

    // 10. Rankings & Stats — Static Export + FilterBar check
    const allTimeBtn = page.locator("main button.seg-btn:visible", { hasText: "All-Time Export" }).first();
    if (await allTimeBtn.isVisible()) {
      await allTimeBtn.click();
      await page.waitForTimeout(550);
    }
    await capture(
      page,
      tracker,
      testInfo,
      "10-overview-export",
      "Rankings & Stats (Static Export + FilterBar)",
      "Analytics"
    );

    // 11. Genre Evolution — Static Export (currently in All-Time Export scope)
    await selectNavTab(page, "Genre Evolution");
    await page.waitForTimeout(550);
    await capture(
      page,
      tracker,
      testInfo,
      "11-genres-export",
      "Genre Evolution (Static Export)",
      "Analytics"
    );

    // 12. Genre Evolution — Live Spotify
    const liveScopeBtn = page.locator("main button.seg-btn:visible", { hasText: /Last 12 Months/ }).first();
    if (await liveScopeBtn.isVisible()) {
      await liveScopeBtn.click();
      await page.waitForTimeout(550);
      await capture(
        page,
        tracker,
        testInfo,
        "12-genres-live",
        "Genre Evolution (Live Spotify)",
        "Analytics"
      );
    }

    // 13. Habits & Behavior — Live Spotify (currently in Last 12 Months scope)
    await selectNavTab(page, "Habits & Behavior");
    await page.waitForTimeout(550);
    await capture(page, tracker, testInfo, "13-habits-live", "Habits & Behavior (Live Spotify)", "Analytics");

    // 14. Habits & Behavior — Static Export
    const allTimeHabitsBtn = page.locator("main button.seg-btn:visible", { hasText: "All-Time Export" }).first();
    if (await allTimeHabitsBtn.isVisible()) {
      await allTimeHabitsBtn.click();
      await page.waitForTimeout(550);
    }
    await capture(
      page,
      tracker,
      testInfo,
      "14-habits-export",
      "Habits & Behavior (Static Export)",
      "Analytics"
    );
  });

  test("Relationship Graph Lab: Full Graph, Focus View (+ Graph Inspector & Minimap), Popovers, Live", async ({
    page,
  }, testInfo) => {
    const tracker = await bootApp(page);

    await selectNavTab(page, "Relationship Graph Lab");
    await page.locator('input[placeholder="Jump to node..."]').waitFor({ state: "visible" });
    await page.waitForTimeout(700);

    // Ensure Static Export first for Full Graph + Year Scrubber
    const allTimeBtn = page.locator("main button.seg-btn:visible", { hasText: "All-Time Export" }).first();
    if (await allTimeBtn.isVisible()) {
      await allTimeBtn.click();
      await page.waitForTimeout(750);
    }

    // 15. Relationship Graph Lab — Full Graph (Static Export)
    await capture(
      page,
      tracker,
      testInfo,
      "15-graph-full",
      "Relationship Graph Lab (Full Graph)",
      "Relationship Graph",
      {
        expectViewportFit: true,
        checkGraphStage: true,
        captureFullContent: false,
      }
    );

    // 16. Relationship Graph Lab — Focus View + Graph Inspector + Minimap
    const jumpInput = page.locator('input[placeholder="Jump to node..."]');
    await jumpInput.fill("Aurora");
    await jumpInput.press("Enter");
    await page.waitForTimeout(650);

    await capture(
      page,
      tracker,
      testInfo,
      "16-graph-focus",
      "Relationship Graph Lab (Focus View + Graph Inspector)",
      "Relationship Graph",
      {
        expectViewportFit: true,
        checkGraphStage: true,
        captureFullContent: false,
      }
    );

    // Switch Graph Inspector to Timeline tab, then exit Focus View
    const inspectorTimelineTab = page.locator("main button.seg-btn:visible", { hasText: /Timeline/ }).first();
    if (await inspectorTimelineTab.isVisible()) {
      await inspectorTimelineTab.click();
      await page.waitForTimeout(450);
      await capture(
        page,
        tracker,
        testInfo,
        "17-graph-focus-timeline",
        "Relationship Graph Lab (Focus View + Inspector Timeline)",
        "Relationship Graph",
        {
          expectViewportFit: true,
          checkGraphStage: true,
          captureFullContent: false,
        }
      );
    }

    await page.keyboard.press("Escape");
    await page.waitForTimeout(450);

    // 18. Relationship Graph Lab — Tune & Cluster Popovers
    const tuneBtn = page.locator("main button.btn:visible", { hasText: /Tune/ }).first();
    if (await tuneBtn.isVisible()) {
      await tuneBtn.click();
      await page.waitForTimeout(300);
    }
    const clustersBtn = page.locator("main button.btn:visible", { hasText: /Clusters/ }).first();
    if (await clustersBtn.isVisible()) {
      await clustersBtn.click();
      await page.waitForTimeout(300);
    }
    await capture(
      page,
      tracker,
      testInfo,
      "18-graph-popovers",
      "Relationship Graph Lab (Tune + Clusters Popovers)",
      "Relationship Graph",
      {
        expectViewportFit: true,
        checkGraphStage: true,
        captureFullContent: false,
      }
    );

    // Close popovers and switch to Live Spotify Listening Scope
    if (await tuneBtn.isVisible()) await tuneBtn.click();
    if (await clustersBtn.isVisible()) await clustersBtn.click();
    const liveScopeBtn = page.locator("main button.seg-btn:visible", { hasText: /Last 12 Months/ }).first();
    if (await liveScopeBtn.isVisible()) {
      await liveScopeBtn.click();
      await page.waitForTimeout(700);
      await capture(
        page,
        tracker,
        testInfo,
        "19-graph-live",
        "Relationship Graph Lab (Live Spotify)",
        "Relationship Graph",
        {
          expectViewportFit: true,
          checkGraphStage: true,
          captureFullContent: false,
        }
      );
    }
  });

  test("Workspace views: Datasets & Spotify, Help Me", async ({ page }, testInfo) => {
    const tracker = await bootApp(page);

    // 20. Datasets & Spotify
    await selectNavTab(page, "Datasets & Spotify");
    await page.waitForTimeout(450);
    await capture(page, tracker, testInfo, "20-datasets", "Datasets & Spotify", "Workspace");

    // 21. Help Me
    await selectNavTab(page, "Help Me");
    await page.locator("h2.card-title", { hasText: /Help Me/ }).waitFor({ state: "visible" });
    await page.waitForTimeout(400);
    await capture(page, tracker, testInfo, "21-help", "Help Me", "Workspace");
  });
});
