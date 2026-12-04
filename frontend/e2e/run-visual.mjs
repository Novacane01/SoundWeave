import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import path from "node:path";

const args = new Set(process.argv.slice(2));
const useRealDb = args.has("--real");
const env = { ...process.env };

if (args.has("--audit")) {
  env.AUDIT_SOFT = "1";
}
if (useRealDb) {
  env.REAL_DB = "1";
  env.AUDIT_SOFT = "1";
}

const port = Number(env.SOUNDWEAVE_PORT || (useRealDb ? 5173 : 5179));
const baseURL = env.SOUNDWEAVE_BASE_URL || `http://127.0.0.1:${port}`;

function isPortOpen(targetPort) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: targetPort });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function waitForPort(targetPort, timeoutMs = 25_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isPortOpen(targetPort)) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function killProcessTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // ignore
      }
    }
  }
}

async function main() {
  let viteProc = null;
  const alreadyUp = env.SOUNDWEAVE_BASE_URL ? true : await isPortOpen(port);

  if (!alreadyUp) {
    const viteBin = path.resolve(process.cwd(), "node_modules", "vite", "bin", "vite.js");
    viteProc = spawn(process.execPath, [viteBin, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
      stdio: "ignore",
      env,
      detached: process.platform !== "win32",
    });

    const ready = await waitForPort(port);
    if (!ready) {
      killProcessTree(viteProc.pid);
      console.error(`Vite dev server failed to listen on 127.0.0.1:${port} within timeout.`);
      process.exit(1);
    }
  }

  let exitCode = 1;
  try {
    const playwrightCli = path.resolve(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
    const pwArgs = [playwrightCli, "test"];
    for (const a of process.argv.slice(2)) {
      if (a !== "--audit" && a !== "--real") {
        pwArgs.push(a);
      }
    }

    const pw = spawnSync(process.execPath, pwArgs, {
      stdio: "inherit",
      env: { ...env, SOUNDWEAVE_BASE_URL: baseURL },
    });
    exitCode = pw.status ?? 1;

    // Always regenerate the HTML comparison gallery so failures are visually inspectable
    spawnSync(process.execPath, [path.resolve(process.cwd(), "e2e", "generate-gallery.mjs")], {
      stdio: "inherit",
      env,
    });
  } finally {
    if (viteProc) {
      killProcessTree(viteProc.pid);
    }
  }

  process.exit(exitCode);
}

main();
