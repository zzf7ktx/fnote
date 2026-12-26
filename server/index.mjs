import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLibraryMiddleware } from "./libraryBackend.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "0.0.0.0";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
};

// In production web server, disable local filesystem dev API (/api/library/*)
// and expose only Shared Library (/api/shared-library/*) + Password-Protected Admin (/api/admin/*)
const apiMiddleware = createLibraryMiddleware({
  rootDir,
  enableLocalLibraryApi: false,
});

function serveStatic(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  let relPath = decodeURIComponent(url.pathname);
  if (relPath === "/") relPath = "/index.html";

  const candidate = path.resolve(distDir, "." + relPath);
  const safeInsideDist = candidate.startsWith(distDir + path.sep) || candidate === distDir;

  if (safeInsideDist && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const ext = path.extname(candidate).toLowerCase();
    res.statusCode = 200;
    res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
    fs.createReadStream(candidate).pipe(res);
    return;
  }

  // SPA fallback (so /admin and other client routes serve index.html)
  const indexHtml = path.join(distDir, "index.html");
  if (!fs.existsSync(indexHtml)) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("dist/index.html not found. Run `pnpm build` first.");
    return;
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  fs.createReadStream(indexHtml).pipe(res);
}

const server = http.createServer((req, res) => {
  void apiMiddleware(req, res, () => serveStatic(req, res));
});

server.listen(port, host, () => {
  const pwNote = process.env.FNOTE_ADMIN_PASSWORD
    ? "using FNOTE_ADMIN_PASSWORD env var"
    : "default password 'fnote-admin' (set FNOTE_ADMIN_PASSWORD before public deployment!)";
  console.log(`FNote Web + Shared Library Server running at http://${host}:${port}`);
  console.log(`  Public App:      http://localhost:${port}/`);
  console.log(`  Private Admin:   http://localhost:${port}/admin (${pwNote})`);
  console.log(`  Shared Library:  http://localhost:${port}/api/shared-library/list`);
});
