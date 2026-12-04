import { defineConfig, devices } from "@playwright/test";

export interface ViewportPreset {
  name: string;
  label: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
}

export const VIEWPORT_PRESETS: ViewportPreset[] = [
  {
    name: "1080p-150pct",
    label: "1280×620 @ 1.5× (1080p @ 150%)",
    width: 1280,
    height: 620,
    deviceScaleFactor: 1.5,
  },
  {
    name: "1080p-125pct",
    label: "1536×750 @ 1.25× (1080p @ 125%)",
    width: 1536,
    height: 750,
    deviceScaleFactor: 1.25,
  },
  {
    name: "1080p-100pct",
    label: "1920×960 @ 1× (1080p @ 100%)",
    width: 1920,
    height: 960,
    deviceScaleFactor: 1,
  },
  {
    name: "1440p-100pct",
    label: "2560×1320 @ 1× (1440p @ 100%)",
    width: 2560,
    height: 1320,
    deviceScaleFactor: 1,
  },
];

const useRealDb = process.env.REAL_DB === "1";
const port = Number(process.env.SOUNDWEAVE_PORT || (useRealDb ? 5173 : 5179));
const baseURL = process.env.SOUNDWEAVE_BASE_URL || `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "off",
    video: "off",
    screenshot: "off",
    reducedMotion: "reduce",
  },
  webServer: process.env.SOUNDWEAVE_BASE_URL
    ? undefined
    : {
        command: `node ./node_modules/vite/bin/vite.js --host 127.0.0.1 --port ${port} --strictPort`,
        port,
        reuseExistingServer: useRealDb,
        timeout: 30_000,
      },
  projects: VIEWPORT_PRESETS.map((preset) => ({
    name: preset.name,
    use: {
      ...devices["Desktop Chrome"],
      viewport: { width: preset.width, height: preset.height },
      deviceScaleFactor: preset.deviceScaleFactor,
    },
    metadata: {
      viewportKey: preset.name,
      viewportLabel: preset.label,
    },
  })),
});
