import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";

// Only the trusted launcher opts into opening one paired browser tab.
// Neither page responses nor browser JS receive the engine credential.
const previewPort = Number(process.env.OMNI_PREVIEW_PORT || 1420);
const enginePort = Number(process.env.OMNI_PORT || 18765);
const previewHost = `127.0.0.1:${previewPort}`;
const pairingEnabled = process.env.OMNI_BROWSER_PREVIEW === "1" && !!process.env.OMNI_SESSION_TOKEN;
const pairingCode = pairingEnabled ? randomBytes(32).toString("hex") : "";
const openPage = pairingEnabled && process.env.OMNI_NO_OPEN !== "1" ? "/#omni-pair=" + pairingCode : false;

const PREVIEW_IDLE_TTL_MS = 2 * 3600_000;
const PREVIEW_MAX_TTL_MS = 12 * 3600_000;

function pairedPreview(): Plugin {
  let unusedCode = pairingCode;
  let expires = Date.now() + 30 * 60_000;
  let session = "";
  let sessionExpires = 0;
  let sessionHardDeadline = 0;
  const install = (server: ViteDevServer | PreviewServer) => {
    if (pairingEnabled && server.httpServer) {
      server.httpServer.once("listening", () => {
        if (unusedCode) {
          console.log(
            `\n  ➜  配对预览链接（30 分钟内单次有效，可直接复制到任意浏览器打开）:\n     http://${previewHost}/#omni-pair=${unusedCode}\n`,
          );
        }
      });
    }
    if (pairingEnabled && process.stdin.isTTY && server.httpServer) {
      const terminal = createInterface({ input: process.stdin, terminal: false });
      terminal.on("line", line => {
        if (line.trim() !== "p") return;
        unusedCode = randomBytes(32).toString("hex");
        expires = Date.now() + 30 * 60_000;
        const url = `http://${previewHost}/#omni-pair=${unusedCode}`;
        console.log(`\n  ➜  新配对预览链接（30 分钟内单次有效）:\n     ${url}\n`);
        const opener = process.platform === "win32" ? "explorer.exe" :
          process.platform === "darwin" ? "open" : "xdg-open";
        execFile(opener, [url], { windowsHide: true }, () => {});
      });
      server.httpServer.once("close", () => terminal.close());
    }
    server.middlewares.use((req, res, next) => {
      const requestPath = req.url?.split("?")[0];
      if (!pairingEnabled || !requestPath?.startsWith("/api/")) return next();
      const origin = `http://${previewHost}`;
      if (req.headers.host !== previewHost || (req.headers.origin && req.headers.origin !== origin)) {
        console.warn(`[omni-pair] 403 host/origin mismatch: host=${req.headers.host} origin=${req.headers.origin}`);
        res.statusCode = 403;
        res.end();
        return;
      }
      if (requestPath === "/api/browser-pair") {
        res.setHeader("Cache-Control", "no-store");
        if (req.method !== "POST" || !unusedCode || Date.now() >= expires ||
            req.headers["x-omni-pair"] !== unusedCode || req.headers.origin !== origin) {
          const reason = !unusedCode ? "already-used" : Date.now() >= expires ? "expired" : "mismatch";
          console.warn(`[omni-pair] 403 /api/browser-pair failed: ${reason}`);
          res.statusCode = 403;
        } else {
          unusedCode = "";
          session = randomBytes(32).toString("hex");
          const now = Date.now();
          sessionExpires = now + PREVIEW_IDLE_TTL_MS;
          sessionHardDeadline = now + PREVIEW_MAX_TTL_MS;
          const maxAgeSec = Math.floor(PREVIEW_MAX_TTL_MS / 1000);
          res.setHeader(
            "Set-Cookie",
            `omni_preview=${session}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}`,
          );
          console.log("[omni-pair] 204 browser paired successfully.");
          res.statusCode = 204;
        }
        res.end();
        return;
      }
      const now = Date.now();
      const paired =
        now < sessionExpires &&
        now < sessionHardDeadline &&
        req.headers.cookie?.split(";").some(item => item.trim() === `omni_preview=${session}`);
      if (!paired || (req.method !== "GET" && req.method !== "HEAD" &&
          (req.headers.origin !== origin || req.headers["x-omni-preview"] !== "1"))) {
        res.statusCode = 401;
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ detail: "浏览器预览需要配对。请在启动器终端输入 p 并回车，打开新的预览页。" }));
        return;
      }
      // Slide idle expiration forward while actively used (bounded by 12h hard cap)
      sessionExpires = Math.min(sessionHardDeadline, now + PREVIEW_IDLE_TTL_MS);
      req.headers["x-omni-session"] = process.env.OMNI_SESSION_TOKEN;
      delete req.headers.cookie;
      next();
    });
  };
  return { name: "paired-browser-preview", configureServer: install, configurePreviewServer: install };
}

const API_PROXY = {
  "/api": {
    target: `http://127.0.0.1:${enginePort}`,
    changeOrigin: true,
    headers: {
      "X-Omni-Proxy": "vite",
    },
  },
};

const VIRTUAL_EDITION_PLUGINS_ID = "virtual:omni-edition-plugins";

/**
 * Build-time edition isolation plugin:
 * - Resolves `virtual:omni-edition-plugins` to `editions/public.ts` or `editions/dev.ts`.
 * - In `public` builds, physically blocks ANY import targeting `src/plugins/dev/*` or `editions/dev.ts`
 *   so private/dev code can never leak into a public release bundle.
 */
function editionBoundary(edition: "public" | "dev"): Plugin {
  const publicEntry = path.resolve(__dirname, "src/plugins/editions/public.ts");
  const devEntry = path.resolve(__dirname, "src/plugins/editions/dev.ts");
  const devDirMarker = `${path.sep}src${path.sep}plugins${path.sep}dev${path.sep}`;

  return {
    name: "omni-edition-boundary",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === VIRTUAL_EDITION_PLUGINS_ID) {
        return edition === "dev" ? devEntry : publicEntry;
      }
      if (edition === "public") {
        const normalized = source.replace(/\\/g, "/");
        if (
          normalized.includes("/plugins/dev/") ||
          normalized.includes("/plugins/editions/dev") ||
          normalized.endsWith("/plugins/dev")
        ) {
          throw new Error(
            `[editionBoundary] Blocked private dev module "${source}" from PUBLIC build (imported by ${importer || "entry"}).`,
          );
        }
        if (importer && source.startsWith(".")) {
          const resolved = path.resolve(path.dirname(importer), source);
          if (resolved.includes(devDirMarker) || resolved === devEntry) {
            throw new Error(
              `[editionBoundary] Blocked private dev module "${resolved}" from PUBLIC build (imported by ${importer}).`,
            );
          }
        }
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const envEdition = (process.env.VITE_APP_EDITION || "").trim().toLowerCase();
  const appEdition: "public" | "dev" =
    envEdition === "dev"
      ? "dev"
      : envEdition === "public"
        ? "public"
        : mode === "dev"
          ? "dev"
          : "public";

  return {
    plugins: [editionBoundary(appEdition), react(), tailwindcss(), pairedPreview()],
    define: {
      "import.meta.env.VITE_APP_EDITION": JSON.stringify(appEdition),
    },
    clearScreen: false,
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            if (id.includes("@xyflow") || id.includes("d3-")) {
              return "vendor-xyflow";
            }
            if (
              id.includes("react-dom") ||
              id.includes("/react/") ||
              id.includes("\\react\\") ||
              id.includes("scheduler") ||
              id.includes("zustand")
            ) {
              return "vendor-react";
            }
            if (id.includes("lucide-react")) {
              return "vendor-icons";
            }
          },
        },
      },
    },
    server: {
      watch: { ignored: ["**/src-tauri/target/**"] },
      host: "127.0.0.1",
      open: openPage,
      port: previewPort,
      strictPort: true,
      proxy: API_PROXY,
    },
    preview: {
      host: "127.0.0.1",
      open: openPage,
      port: previewPort,
      strictPort: true,
      proxy: API_PROXY,
    },
  };
});
