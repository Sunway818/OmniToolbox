import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, "..");
const outDir = path.join(desktopRoot, "node_modules", ".cache", "omni-tests");
fs.mkdirSync(outDir, { recursive: true });

try {
  await build({
    root: desktopRoot,
    configFile: false,
    logLevel: "silent",
    ssr: {
      noExternal: true,
    },
    build: {
      outDir,
      emptyOutDir: true,
      target: "node22",
      ssr: path.resolve(desktopRoot, "tests/regressions.test.ts"),
      rollupOptions: {
        external: [/^node:/],
        output: {
          format: "es",
          entryFileNames: "regressions.test.mjs",
        },
      },
    },
  });

  const bundlePath = path.join(outDir, "regressions.test.mjs");
  const result = spawnSync(process.execPath, ["--test", bundlePath], {
    stdio: "inherit",
    cwd: desktopRoot,
  });
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
