# Adopt Base UI, Sonner, semantic CSS tokens, and pure CSS transitions

SoundWeave's frontend previously relied on hand-rolled overlays (`EntityDrawer`, `Tooltip`, floating popovers, and inline status banners) alongside 1,028 inline `style={{...}}` blocks, resulting in missing dialog focus traps, Escape-key collisions, inconsistent tooltip timing, abrupt unmounted overlays, and widespread token drift. We will adopt **Base UI** (`@base-ui/react`) for accessible unstyled primitives (dialogs/drawers, popovers, tooltips), **Sonner** for undoable and error toasts, extracted semantic CSS custom properties in plain CSS (no Tailwind migration), and **pure CSS transitions** using custom `cubic-bezier` curves plus Base UI `[data-starting-style]` / `[data-ending-style]` hooks instead of adding a JavaScript animation runtime.

## Considered Options

- **Zero-UI-dependency custom primitives:** Keeps `package.json` minimal, but forces us to hand-maintain modal focus trapping, background inerting, roving tabindex, trigger-origin collision positioning, and tooltip skip-delay warmup—every area that produced `HIGH` accessibility findings in our `better-interface` audit.
- **Tailwind CSS migration alongside Base UI:** Speeds up utility styling, but requires rewriting all 22 existing components and the 1,264-line stylesheet into a new styling paradigm when clean layered CSS custom properties already integrate natively with Vite, Base UI's `data-*` state attributes, and SoundWeave's Playwright test suite.
- **`motion` (`motion/react`) for UI transitions:** Enables velocity-preserving physics springs and `layoutId` shared-element animations, but adds bundle weight onto an already `937 kB` Recharts + `d3-force` build and runs layout animations on the main thread during heavy chart/graph hydration; Base UI's starting/ending-style CSS hooks cover overlay mount/unmount transitions off the main thread on the GPU compositor.

## Consequences

- `EntityDrawer`, Graph Lab popovers, mobile/narrow navigation drawer, and `Tooltip` gain compliant ARIA roles, Escape handling, focus management, `--transform-origin` scaling, and instant sibling tooltip transitions (`[data-instant]`) out of the box.
- Dismissing recommendations, removing Saved Crate items, and async mutations gain consistent **Sonner** toasts with single-click Undo and persistent error recovery without duplicating inline status banners.
- Inline `style={{...}}` blocks migrate progressively to semantic CSS tokens (primitives → semantic roles for warm matte charcoal surfaces, typography scale, borders, and focus rings) with one global `@media (prefers-reduced-motion)` gate governing CSS motion.
- If a future feature requires true gesture-driven spring physics (e.g., swipeable drawers on mobile web), `motion/react` via `LazyMotion` can be added incrementally without revisiting the primitive or token layers.
