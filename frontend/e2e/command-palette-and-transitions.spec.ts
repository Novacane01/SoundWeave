import { expect, test } from "@playwright/test";
import { installOfflineFixtures } from "./fixtures/routeMocks";

test.describe("Command Palette and Directed Intentional Transitions", () => {
  test("Cmd/Ctrl+K opens zero-animation Command Palette, jumps to views, triggers actions, and inspects entities", async ({
    page,
  }) => {
    await installOfflineFixtures(page, { spotifyConnected: true });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator(".sidebar").waitFor({ state: "visible", timeout: 15_000 });
    await page.locator("h2", { hasText: "Jump Back In" }).waitFor({ state: "visible", timeout: 15_000 });

    // Open Command Palette via Ctrl+K
    await page.keyboard.press("Control+k");
    const popup = page.locator(".cmd-palette-popup");
    await expect(popup).toBeVisible();

    // Verify zero open/close transition per Emil Kowalski's keyboard action rule
    const transitionDuration = await popup.evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(transitionDuration).toBe("0s");

    // Empty state shows Views + Actions immediately (all 9 views present)
    await expect(popup.locator(".cmd-palette-section-title", { hasText: "Views" })).toBeVisible();
    await expect(popup.locator(".cmd-palette-section-title", { hasText: "Actions" })).toBeVisible();
    await expect(popup.locator('[role="option"]', { hasText: "Relationship Graph Lab" })).toBeVisible();

    // Search for an entity ("aurora") and press Enter to open Entity Drawer in place
    const input = popup.locator(".cmd-palette-input");
    await input.fill("aurora");
    const artistOption = popup.locator('[role="option"]', { hasText: "Aurora Drift" }).first();
    await expect(artistOption).toBeVisible();
    await artistOption.click();

    await expect(popup).toBeHidden();
    await expect(page.locator(".drawer-panel")).toBeVisible();
    await expect(page.locator(".drawer-panel")).toContainText("Aurora Drift");

    // Close Entity Drawer with Escape
    await page.keyboard.press("Escape");
    await expect(page.locator(".drawer-panel")).toBeHidden();

    // Reopen Command Palette via sidebar button and switch to All-Time Export
    await page.locator(".sidebar-jump-btn").click();
    await expect(popup).toBeVisible();
    await popup.locator('[role="option"]', { hasText: "Switch to All-Time Export" }).click();
    await expect(popup).toBeHidden();

    // Jump to Relationship Graph Lab via Ctrl+K
    await page.keyboard.press("Control+k");
    await expect(popup).toBeVisible();
    await popup.locator(".cmd-palette-input").fill("Relationship Graph");
    await page.keyboard.press("Enter");
    await expect(page.locator(".graph-stage-shell")).toBeVisible();

    // Static Export edge tabs must be ordered: Genres | Era | Transitions (Genres active by default)
    const edgeButtons = page.locator(".graph-hud-col-left .seg-control").nth(1).locator("button.seg-btn");
    await expect(edgeButtons).toHaveText(["Genres", "Era", "Transitions"]);
    await expect(edgeButtons.nth(0)).toHaveClass(/active/);

    // Switch to Transitions tab and wait for directed graph data to hydrate
    await edgeButtons.nth(2).click();
    await expect(edgeButtons.nth(2)).toHaveClass(/active/);
    await expect(page.locator(".graph-hud-col-left .pill", { hasText: "nodes" })).not.toContainText("0 nodes");
    await expect(page.locator(".graph-hud-col-left .pill", { hasText: "Updating" })).toBeHidden();

    // Tune popover exposes Transition Intent (Deliberate Picks default vs All Non-Shuffle)
    await page.locator(".graph-hud-col-left button", { hasText: "Tune" }).click();
    await expect(page.locator(".graph-popover-enter")).toContainText("Transition Intent");
    await expect(page.locator(".graph-popover-enter button", { hasText: "Deliberate Picks" })).toHaveClass(/active/);
    await expect(page.locator(".graph-popover-enter button", { hasText: "All Non-Shuffle" })).toBeVisible();
    await page.locator(".graph-popover-enter button[aria-label='Close Graph Tuning']").click();

    // Jump to a node inside Graph Lab to enter Focus View and inspect split Chose Next / Played Before links
    const jumpInput = page.locator(".graph-hud-search");
    await jumpInput.fill("Aurora Drift");
    await jumpInput.press("Enter");
    const rail = page.locator(".graph-inspector-rail");
    await expect(rail).toBeVisible();
    await expect(rail).toContainText("Chose Next");
    await expect(rail).toContainText("Played Before");

    // Switching Listening Scope to Last 12 Months hides Transitions tab (Genres | Era only)
    // and disables export-only Global Filter Bar controls
    await page.locator("button.seg-btn", { hasText: "Last 12 Months" }).click();
    const liveEdgeButtons = page.locator(".graph-hud-col-left .seg-control").nth(1).locator("button.seg-btn");
    await expect(liveEdgeButtons).toHaveText(["Genres", "Era"]);
    await expect(page.locator("#filter-broad-genre")).toBeDisabled();
    await expect(page.locator("#filter-playback-mode")).toBeDisabled();

    // Regression check: Base UI tooltips over Global Filter Bar and Graph Lab HUD must paint
    // on top of sticky bars (never occluded behind z-index stacking contexts).
    const assertTooltipNotOccluded = async (
      trigger: ReturnType<typeof page.locator>,
      expectedText: string
    ) => {
      await trigger.hover();
      const tip = page.locator(".ui-tooltip[data-open]", { hasText: expectedText }).first();
      await expect(tip).toBeVisible();
      const occluded = await tip.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const points = [
          [r.left + 6, r.top + 6],
          [r.right - 6, r.top + 6],
          [r.left + r.width / 2, r.top + r.height / 2],
          [r.left + 6, r.bottom - 6],
          [r.right - 6, r.bottom - 6],
        ];
        const blockers: string[] = [];
        for (const [px, py] of points) {
          const hit = document.elementFromPoint(px, py);
          if (!hit || (!el.contains(hit) && hit !== el)) {
            blockers.push(hit ? `${hit.tagName}.${hit.className}` : "null");
          }
        }
        return blockers;
      });
      expect(occluded).toEqual([]);
    };

    await assertTooltipNotOccluded(
      page.locator(".filter-bar .tooltip-trigger").nth(4),
      "Applies to All-Time Export only"
    );
    await assertTooltipNotOccluded(
      liveEdgeButtons.nth(0),
      "overlapping subgenre"
    );
  });
});
