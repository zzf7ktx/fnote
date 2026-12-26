import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLibraryMiddleware } from "../server/libraryBackend.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const middleware = createLibraryMiddleware({
  rootDir,
  enableLocalLibraryApi: false,
});

export default function handler(req, res) {
  // Normalize rewritten URL (/api/index?__path=shared-library/list&id=...) back to /api/shared-library/list?id=...
  if (req.url) {
    const parsed = new URL(req.url, "http://localhost");
    if (parsed.pathname === "/api/index" && parsed.searchParams.has("__path")) {
      const subPath = parsed.searchParams.get("__path") || "";
      parsed.searchParams.delete("__path");
      const qs = parsed.searchParams.toString();
      req.url = `/api/${subPath.replace(/^\/+/, "")}${qs ? `?${qs}` : ""}`;
    }
  }

  return middleware(req, res, () => {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "API route not found" }));
  });
}
