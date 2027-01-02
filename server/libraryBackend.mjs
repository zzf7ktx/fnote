import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB max per sheet
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const BLOB_PREFIX = "fnote-sheets/";
const BLOB_CATALOG_PATH = `${BLOB_PREFIX}_catalog.json`;

function extractXmlTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].trim() : null;
}

export function sanitizeSheetFileName(rawName) {
  const base = path.basename(String(rawName || "")).trim();
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/^\.+/, "");
  if (!cleaned || cleaned.startsWith("_")) return null;
  const lower = cleaned.toLowerCase();
  if (!lower.endsWith(".json") && !lower.endsWith(".musicxml") && !lower.endsWith(".xml")) {
    return null;
  }
  return cleaned;
}

export function parseSheetMetadata(fileName, text, modifiedMs, sizeBytes) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".json")) {
    const parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.measures)) {
      throw new Error("JSON file is not a valid FNote score (missing measures array)");
    }
    return {
      id: fileName,
      fileName,
      format: "fnote",
      title: String(parsed.title || fileName),
      subtitle: String(parsed.subtitle || ""),
      composer: String(parsed.composer || ""),
      instrument: String(parsed.instrument || "ocarina-12"),
      instrumentKey: String(parsed.instrumentKey || "AC"),
      tempo: Number(parsed.tempo) || 100,
      measureCount: parsed.measures.length,
      sizeBytes,
      modifiedMs: Math.round(modifiedMs),
    };
  }
  if (lower.endsWith(".musicxml") || lower.endsWith(".xml")) {
    if (!/<score-partwise\b|<measure\b/i.test(text)) {
      throw new Error("XML file does not look like a valid MusicXML score");
    }
    const title =
      extractXmlTag(text, "work-title") ||
      extractXmlTag(text, "movement-title") ||
      fileName;
    const measureCount = (text.match(/<measure\b/g) || []).length;
    return {
      id: fileName,
      fileName,
      format: "musicxml",
      title,
      subtitle: "MusicXML Score",
      composer: extractXmlTag(text, "creator") || "",
      instrument: "ocarina-12",
      instrumentKey: "AC",
      tempo: 100,
      measureCount,
      sizeBytes,
      modifiedMs: Math.round(modifiedMs),
    };
  }
  throw new Error("Unsupported format. Upload .fnote.json, .json, .musicxml, or .xml files.");
}

export function listFolderScores(dirPath, fallbackDir) {
  const resolved = path.resolve(dirPath || fallbackDir);
  if (!fs.existsSync(resolved)) {
    return { dir: resolved, exists: false, items: [] };
  }
  const entries = fs.readdirSync(resolved, { withFileTypes: true });
  const items = [];

  for (const ent of entries) {
    if (!ent.isFile() || ent.name.startsWith("_")) continue;
    const lower = ent.name.toLowerCase();
    if (!lower.endsWith(".json") && !lower.endsWith(".musicxml") && !lower.endsWith(".xml")) {
      continue;
    }
    const fullPath = path.join(resolved, ent.name);
    try {
      const stat = fs.statSync(fullPath);
      const text = fs.readFileSync(fullPath, "utf-8");
      const meta = parseSheetMetadata(ent.name, text, stat.mtimeMs, stat.size);
      items.push({
        ...meta,
        filePath: fullPath,
      });
    } catch {
      // skip malformed files
    }
  }

  items.sort((a, b) => Number(b.modifiedMs) - Number(a.modifiedMs));
  return { dir: resolved, exists: true, items };
}

function readBody(req, maxBytes = MAX_UPLOAD_BYTES + 256 * 1024) {
  // Vercel Serverless Functions may pre-parse req.body before our handler runs
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "string") return Promise.resolve(req.body);
    if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body.toString("utf-8"));
    return Promise.resolve(JSON.stringify(req.body));
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large (max 5 MB)"));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function timingSafeEqualString(a, b) {
  const hashA = crypto.createHash("sha256").update(String(a)).digest();
  const hashB = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Create an HTTP middleware handling:
 * - /api/library/*        (local folder dev endpoints)
 * - /api/shared-library/* (public read-only shared library for Web + Desktop App)
 * - /api/admin/*          (password-protected admin upload/delete endpoints)
 *
 * Automatically supports:
 * - Vercel Blob Storage when BLOB_READ_WRITE_TOKEN is configured (persistent serverless storage!)
 * - Bundled read-only fallback on Vercel when Blob isn't connected yet
 * - Local disk shared-library/ when running locally or self-hosted
 */
export function createLibraryMiddleware(options = {}) {
  const rootDir = path.resolve(options.rootDir || process.cwd());
  const defaultLocalScoresDir = path.resolve(options.localScoresDir || path.join(rootDir, "scores"));
  const sharedLibraryDir = path.resolve(
    options.sharedLibraryDir ||
      process.env.FNOTE_SHARED_LIBRARY_DIR ||
      path.join(rootDir, "shared-library")
  );
  const enableLocalLibraryApi = options.enableLocalLibraryApi !== false;

  const isVercelEnv = Boolean(process.env.VERCEL);
  const hasBlobToken = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
  const injectedBlobSdk = options.blobSdk || null;
  const storageMode = injectedBlobSdk || hasBlobToken
    ? "vercel-blob"
    : isVercelEnv
    ? "readonly-vercel"
    : "local-disk";

  const envPassword = process.env.FNOTE_ADMIN_PASSWORD;
  const adminPassword = envPassword && envPassword.trim().length > 0 ? envPassword.trim() : "fnote-admin";
  const usingDefaultPassword = !(envPassword && envPassword.trim().length > 0);
  const signingSecret =
    process.env.FNOTE_ADMIN_SECRET ||
    crypto.createHash("sha256").update(`fnote-admin-secret:${adminPassword}:${rootDir}`).digest("hex");

  // Local disk initialization & seed (skip writes on read-only Vercel filesystem)
  if (storageMode === "local-disk") {
    try {
      fs.mkdirSync(sharedLibraryDir, { recursive: true });
      const existing = fs.readdirSync(sharedLibraryDir).filter((f) => !f.startsWith("."));
      const seedFile = path.join(defaultLocalScoresDir, "ban-hu-sha.fnote.json");
      if (existing.length === 0 && fs.existsSync(seedFile)) {
        fs.copyFileSync(seedFile, path.join(sharedLibraryDir, "ban-hu-sha.fnote.json"));
      }
    } catch {
      // ignore seed failures
    }
  }

  let blobModulePromise = null;
  async function getBlobSdk() {
    if (injectedBlobSdk) return injectedBlobSdk;
    if (!blobModulePromise) {
      blobModulePromise = import("@vercel/blob");
    }
    return blobModulePromise;
  }

  // Serialize catalog-mutating operations on a warm serverless/dev instance
  let catalogQueue = Promise.resolve();
  function enqueueCatalogOp(fn) {
    const next = catalogQueue.then(fn, fn);
    catalogQueue = next.catch(() => {});
    return next;
  }

  function isCatalogPath(pathname) {
    return (
      pathname === BLOB_CATALOG_PATH ||
      (pathname.startsWith(`${BLOB_PREFIX}_catalog-`) && pathname.endsWith(".json"))
    );
  }

  async function listAllBlobs(prefix) {
    const { list } = await getBlobSdk();
    const all = [];
    let cursor;
    do {
      const page = await list({
        prefix,
        limit: 1000,
        ...(cursor ? { cursor } : {}),
      });
      if (Array.isArray(page?.blobs)) {
        all.push(...page.blobs);
      }
      cursor = page?.hasMore ? page.cursor : undefined;
    } while (cursor);
    return all;
  }

  async function readBlobText(url, cacheBust) {
    const targetUrl = cacheBust
      ? `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(String(cacheBust))}`
      : url;
    const resp = await fetch(targetUrl, { cache: "no-store" });
    if (!resp.ok) throw new Error(`Blob fetch failed (${resp.status})`);
    return resp.text();
  }

  async function saveBlobCatalog(items, oldCatalogBlobs = []) {
    const { put, del } = await getBlobSdk();
    const sorted = [...items].sort((a, b) => Number(b.modifiedMs) - Number(a.modifiedMs));
    const versionedPath = `${BLOB_PREFIX}_catalog-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.json`;
    await put(versionedPath, JSON.stringify(sorted), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 0,
      contentType: "application/json; charset=utf-8",
    });

    // Best-effort cleanup of superseded catalog snapshots
    const staleUrls = (oldCatalogBlobs || [])
      .map((b) => (typeof b === "string" ? b : b?.url))
      .filter(Boolean);
    if (staleUrls.length > 0 && typeof del === "function") {
      try {
        await del(staleUrls);
      } catch {
        // non-fatal; newest snapshot is already live
      }
    }
    return sorted;
  }

  async function mapWithConcurrency(arr, limit, worker) {
    const results = new Array(arr.length);
    let idx = 0;
    const count = Math.max(1, Math.min(limit, arr.length));
    const runners = Array.from({ length: count }, async () => {
      while (idx < arr.length) {
        const cur = idx++;
        results[cur] = await worker(arr[cur], cur);
      }
    });
    await Promise.all(runners);
    return results;
  }

  async function readBlobCatalog({ forceRebuild = false, returnBlobs = false } = {}) {
    const { put } = await getBlobSdk();
    const listed = await listAllBlobs(BLOB_PREFIX);
    const catalogBlobs = listed
      .filter((b) => isCatalogPath(b.pathname))
      .sort((a, b) => new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime());

    const sheetBlobs = [];
    for (const blob of listed) {
      if (!blob.pathname.startsWith(BLOB_PREFIX) || isCatalogPath(blob.pathname)) continue;
      const rawName = blob.pathname.slice(BLOB_PREFIX.length);
      const safeName = sanitizeSheetFileName(rawName);
      if (!safeName) continue;
      sheetBlobs.push({ blob, fileName: safeName });
    }

    const catalogMap = new Map();
    let dirty = false;

    if (!forceRebuild && catalogBlobs.length > 0) {
      const newest = catalogBlobs[0];
      try {
        const raw = await readBlobText(newest.url, newest.uploadedAt || newest.pathname);
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (entry && typeof entry.id === "string") {
              catalogMap.set(entry.id, entry);
            }
          }
        } else {
          dirty = true;
        }
      } catch {
        dirty = true;
      }
    } else {
      dirty = true;
    }

    // Seed from bundled shared-library/ only if the store has zero sheet blobs
    if (sheetBlobs.length === 0 && fs.existsSync(sharedLibraryDir)) {
      const bundled = listFolderScores(sharedLibraryDir, sharedLibraryDir);
      const seeded = [];
      for (const bItem of bundled.items) {
        try {
          const text = fs.readFileSync(bItem.filePath, "utf-8");
          const safeName = sanitizeSheetFileName(bItem.fileName);
          if (!safeName) continue;
          await put(`${BLOB_PREFIX}${safeName}`, text, {
            access: "public",
            addRandomSuffix: false,
            allowOverwrite: true,
            cacheControlMaxAge: 60,
            contentType: safeName.toLowerCase().endsWith(".json")
              ? "application/json; charset=utf-8"
              : "application/xml; charset=utf-8",
          });
          const { filePath: _omit, ...pub } = bItem;
          seeded.push(pub);
        } catch {
          // ignore seed errors
        }
      }
      if (seeded.length > 0) {
        const saved = await saveBlobCatalog(seeded, catalogBlobs);
        return returnBlobs ? { items: saved, catalogBlobs: [] } : saved;
      }
    }

    // Reconcile catalog entries against strongly consistent sheetBlobs
    const presentIds = new Set(sheetBlobs.map((s) => s.fileName));
    for (const id of Array.from(catalogMap.keys())) {
      if (!presentIds.has(id)) {
        catalogMap.delete(id);
        dirty = true;
      }
    }

    const toFetch = sheetBlobs.filter(({ blob, fileName }) => {
      if (forceRebuild) return true;
      const existing = catalogMap.get(fileName);
      if (!existing) return true;
      const uploadedMs = new Date(blob.uploadedAt || 0).getTime();
      if (uploadedMs > Number(existing.modifiedMs || 0) + 2000) return true;
      if (typeof blob.size === "number" && typeof existing.sizeBytes === "number" && blob.size !== existing.sizeBytes) {
        return true;
      }
      return false;
    });

    if (toFetch.length > 0) {
      dirty = true;
      await mapWithConcurrency(toFetch, 4, async ({ blob, fileName }) => {
        try {
          const text = await readBlobText(blob.url, blob.uploadedAt || blob.size);
          const meta = parseSheetMetadata(
            fileName,
            text,
            new Date(blob.uploadedAt || Date.now()).getTime(),
            typeof blob.size === "number" ? blob.size : Buffer.byteLength(text, "utf-8")
          );
          catalogMap.set(fileName, meta);
        } catch {
          // keep previous entry if any, otherwise skip unreadable blob
        }
      });
    }

    let items = Array.from(catalogMap.values()).sort(
      (a, b) => Number(b.modifiedMs) - Number(a.modifiedMs)
    );

    const hasLegacyOnly = catalogBlobs.length === 1 && catalogBlobs[0].pathname === BLOB_CATALOG_PATH;
    if (dirty || forceRebuild || hasLegacyOnly || catalogBlobs.length > 1) {
      items = await saveBlobCatalog(items, catalogBlobs);
      return returnBlobs ? { items, catalogBlobs: [] } : items;
    }

    return returnBlobs ? { items, catalogBlobs } : items;
  }

  function signToken(expMs) {
    const payload = Buffer.from(JSON.stringify({ role: "admin", exp: expMs })).toString("base64url");
    const sig = crypto.createHmac("sha256", signingSecret).update(payload).digest("base64url");
    return `${payload}.${sig}`;
  }

  function verifyAuthHeader(req) {
    const auth = req.headers.authorization || "";
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (!match) return false;
    const token = match[1].trim();
    const parts = token.split(".");
    if (parts.length !== 2) return false;
    const [payload, sig] = parts;
    const expectedSig = crypto.createHmac("sha256", signingSecret).update(payload).digest("base64url");
    if (!timingSafeEqualString(sig, expectedSig)) return false;
    try {
      const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"));
      return decoded && decoded.role === "admin" && typeof decoded.exp === "number" && decoded.exp > Date.now();
    } catch {
      return false;
    }
  }

  function resolveSafeSharedFile(idParam) {
    const safeName = sanitizeSheetFileName(idParam);
    if (!safeName) return null;
    const fullPath = path.resolve(sharedLibraryDir, safeName);
    if (!fullPath.startsWith(sharedLibraryDir + path.sep) && fullPath !== path.join(sharedLibraryDir, safeName)) {
      return null;
    }
    return { safeName, fullPath };
  }

  return async function fnoteApiMiddleware(req, res, next) {
    if (!req.url) return next();
    const isLocalApi = enableLocalLibraryApi && req.url.startsWith("/api/library");
    const isSharedApi = req.url.startsWith("/api/shared-library");
    const isAdminApi = req.url.startsWith("/api/admin");

    if (!isLocalApi && !isSharedApi && !isAdminApi) {
      return next();
    }

    setCorsHeaders(res);
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    try {
      const url = new URL(req.url, "http://localhost");

      // -------- PUBLIC SHARED LIBRARY API (Web + Desktop App) --------
      if (isSharedApi) {
        if (req.method === "GET" && url.pathname === "/api/shared-library/list") {
          if (storageMode === "vercel-blob") {
            const items = await readBlobCatalog();
            return sendJson(res, 200, { items, total: items.length, storageMode });
          }

          const listed = listFolderScores(sharedLibraryDir, sharedLibraryDir);
          const publicItems = listed.items.map(({ filePath: _omit, ...rest }) => rest);
          return sendJson(res, 200, {
            items: publicItems,
            total: publicItems.length,
            storageMode,
          });
        }

        if (req.method === "GET" && url.pathname === "/api/shared-library/file") {
          const id = url.searchParams.get("id");
          const safeName = sanitizeSheetFileName(id);
          if (!safeName) {
            return sendJson(res, 404, { error: "Sheet not found in shared library" });
          }

          if (storageMode === "vercel-blob") {
            const { list } = await getBlobSdk();
            const targetPath = `${BLOB_PREFIX}${safeName}`;
            const listed = await list({ prefix: targetPath, limit: 10 });
            const match = listed.blobs.find((b) => b.pathname === targetPath);
            if (!match) {
              return sendJson(res, 404, { error: "Sheet not found in shared library" });
            }
            const content = await readBlobText(match.url, match.uploadedAt || match.size);
            return sendJson(res, 200, {
              id: safeName,
              fileName: safeName,
              format: safeName.toLowerCase().endsWith(".json") ? "fnote" : "musicxml",
              content,
            });
          }

          const resolved = resolveSafeSharedFile(id);
          if (!resolved || !fs.existsSync(resolved.fullPath)) {
            return sendJson(res, 404, { error: "Sheet not found in shared library" });
          }
          const content = fs.readFileSync(resolved.fullPath, "utf-8");
          const lower = resolved.safeName.toLowerCase();
          return sendJson(res, 200, {
            id: resolved.safeName,
            fileName: resolved.safeName,
            format: lower.endsWith(".json") ? "fnote" : "musicxml",
            content,
          });
        }

        return sendJson(res, 404, { error: "Unknown shared library endpoint" });
      }

      // -------- PRIVATE ADMIN API (Web Only, Password-Protected) --------
      if (isAdminApi) {
        if (req.method === "POST" && url.pathname === "/api/admin/login") {
          const raw = await readBody(req, 16 * 1024);
          const body = JSON.parse(raw || "{}");
          if (!body.password || !timingSafeEqualString(String(body.password), adminPassword)) {
            return sendJson(res, 401, { error: "Invalid admin password" });
          }
          const expiresAt = Date.now() + TOKEN_TTL_MS;
          return sendJson(res, 200, {
            token: signToken(expiresAt),
            expiresAt,
            usingDefaultPassword,
            storageMode,
          });
        }

        if (req.method === "GET" && url.pathname === "/api/admin/session") {
          if (!verifyAuthHeader(req)) {
            return sendJson(res, 401, { authenticated: false, error: "Unauthorized" });
          }
          return sendJson(res, 200, {
            authenticated: true,
            usingDefaultPassword,
            storageMode,
          });
        }

        if (req.method === "POST" && url.pathname === "/api/admin/rebuild-catalog") {
          if (!verifyAuthHeader(req)) {
            return sendJson(res, 401, { error: "Admin authentication required" });
          }
          if (storageMode === "readonly-vercel") {
            return sendJson(res, 503, {
              error:
                "Vercel serverless disk is read-only. Connect a Vercel Blob Store (Storage → Blob) in your Vercel project to sync uploads.",
            });
          }
          if (storageMode === "vercel-blob") {
            const items = await enqueueCatalogOp(() => readBlobCatalog({ forceRebuild: true }));
            return sendJson(res, 200, { items, total: items.length, rebuilt: true });
          }
          const listed = listFolderScores(sharedLibraryDir, sharedLibraryDir);
          const publicItems = listed.items.map(({ filePath: _omit, ...rest }) => rest);
          return sendJson(res, 200, { items: publicItems, total: publicItems.length, rebuilt: true });
        }

        if (req.method === "POST" && url.pathname === "/api/admin/upload") {
          if (!verifyAuthHeader(req)) {
            return sendJson(res, 401, { error: "Admin authentication required" });
          }
          if (storageMode === "readonly-vercel") {
            return sendJson(res, 503, {
              error:
                "Vercel serverless disk is read-only. In your Vercel project dashboard, go to Storage → Create Blob Store and connect it (sets BLOB_READ_WRITE_TOKEN), then redeploy to enable persistent uploads!",
            });
          }

          const raw = await readBody(req);
          const body = JSON.parse(raw || "{}");
          const isBatch = Array.isArray(body.files);
          const entries = isBatch ? body.files : [{ fileName: body.fileName, content: body.content }];

          if (entries.length === 0) {
            return sendJson(res, 400, { error: "No files provided for upload" });
          }

          const valid = [];
          const errors = [];

          for (const entry of entries) {
            const rawName = String(entry?.fileName || "untitled");
            const safeName = sanitizeSheetFileName(rawName);
            if (!safeName) {
              errors.push({
                fileName: rawName,
                error: "Invalid file name. Only .fnote.json, .json, .musicxml, and .xml files are allowed.",
              });
              continue;
            }
            const content = typeof entry?.content === "string" ? entry.content : "";
            if (!content.trim()) {
              errors.push({ fileName: safeName, error: "Uploaded file is empty" });
              continue;
            }
            const byteLen = Buffer.byteLength(content, "utf-8");
            if (byteLen > MAX_UPLOAD_BYTES) {
              errors.push({
                fileName: safeName,
                status: 413,
                error: "Sheet file exceeds 5 MB limit",
              });
              continue;
            }
            try {
              const meta = parseSheetMetadata(safeName, content, Date.now(), byteLen);
              valid.push({ safeName, content, meta });
            } catch (err) {
              errors.push({
                fileName: safeName,
                error: err instanceof Error ? err.message : "Invalid sheet file",
              });
            }
          }

          // Preserve exact single-file error codes/payloads for backward compatibility
          if (!isBatch && valid.length === 0) {
            const firstErr = errors[0];
            return sendJson(res, firstErr?.status || 400, {
              error: firstErr?.error || "Invalid sheet file",
            });
          }

          if (storageMode === "vercel-blob") {
            const { put } = await getBlobSdk();
            const uploadedMetas = [];

            await mapWithConcurrency(valid, 3, async (item) => {
              try {
                await put(`${BLOB_PREFIX}${item.safeName}`, item.content, {
                  access: "public",
                  addRandomSuffix: false,
                  allowOverwrite: true,
                  cacheControlMaxAge: 60,
                  contentType: item.safeName.toLowerCase().endsWith(".json")
                    ? "application/json; charset=utf-8"
                    : "application/xml; charset=utf-8",
                });
                uploadedMetas.push(item.meta);
              } catch (err) {
                errors.push({
                  fileName: item.safeName,
                  error: err instanceof Error ? err.message : "Blob upload failed",
                });
              }
            });

            if (!isBatch && uploadedMetas.length === 0) {
              return sendJson(res, 502, {
                error: errors[0]?.error || "Blob upload failed",
              });
            }

            const catalog = await enqueueCatalogOp(async () => {
              const { items: current, catalogBlobs } = await readBlobCatalog({ returnBlobs: true });
              const mergedMap = new Map(current.map((it) => [it.id, it]));
              for (const meta of uploadedMetas) {
                mergedMap.set(meta.id, meta);
              }
              return saveBlobCatalog(Array.from(mergedMap.values()), catalogBlobs);
            });

            const cleanErrors = errors.map(({ fileName, error }) => ({ fileName, error }));
            if (isBatch) {
              return sendJson(res, 200, {
                items: uploadedMetas,
                errors: cleanErrors,
                catalog,
              });
            }
            return sendJson(res, 200, { item: uploadedMetas[0], catalog });
          }

          fs.mkdirSync(sharedLibraryDir, { recursive: true });
          const uploadedMetas = [];
          for (const item of valid) {
            const target = resolveSafeSharedFile(item.safeName);
            if (!target) {
              errors.push({ fileName: item.safeName, error: "Invalid file path" });
              continue;
            }
            try {
              fs.writeFileSync(target.fullPath, item.content, "utf-8");
              const stat = fs.statSync(target.fullPath);
              uploadedMetas.push({
                ...item.meta,
                modifiedMs: Math.round(stat.mtimeMs),
                sizeBytes: stat.size,
              });
            } catch (err) {
              errors.push({
                fileName: item.safeName,
                error: err instanceof Error ? err.message : "Write failed",
              });
            }
          }

          if (!isBatch && uploadedMetas.length === 0) {
            return sendJson(res, 400, { error: errors[0]?.error || "Write failed" });
          }

          const listed = listFolderScores(sharedLibraryDir, sharedLibraryDir);
          const catalog = listed.items.map(({ filePath: _omit, ...rest }) => rest);
          const cleanErrors = errors.map(({ fileName, error }) => ({ fileName, error }));
          if (isBatch) {
            return sendJson(res, 200, { items: uploadedMetas, errors: cleanErrors, catalog });
          }
          return sendJson(res, 200, { item: uploadedMetas[0], catalog });
        }

        if (req.method === "DELETE" && url.pathname === "/api/admin/sheet") {
          if (!verifyAuthHeader(req)) {
            return sendJson(res, 401, { error: "Admin authentication required" });
          }
          if (storageMode === "readonly-vercel") {
            return sendJson(res, 503, {
              error:
                "Vercel serverless disk is read-only. Connect a Vercel Blob Store (Storage → Blob) in your Vercel project to enable persistent edits & removals!",
            });
          }

          const id = url.searchParams.get("id");
          const safeName = sanitizeSheetFileName(id);
          if (!safeName) {
            return sendJson(res, 404, { error: "Sheet not found" });
          }

          if (storageMode === "vercel-blob") {
            const { list, del } = await getBlobSdk();
            const targetPath = `${BLOB_PREFIX}${safeName}`;
            const listed = await list({ prefix: targetPath, limit: 10 });
            const match = listed.blobs.find((b) => b.pathname === targetPath);
            if (!match) {
              return sendJson(res, 404, { error: "Sheet not found" });
            }
            await del(match.url);
            await enqueueCatalogOp(async () => {
              const { items: current, catalogBlobs } = await readBlobCatalog({ returnBlobs: true });
              await saveBlobCatalog(
                current.filter((it) => it.id !== safeName),
                catalogBlobs
              );
            });
            return sendJson(res, 200, { deleted: safeName });
          }

          const resolved = resolveSafeSharedFile(id);
          if (!resolved || !fs.existsSync(resolved.fullPath)) {
            return sendJson(res, 404, { error: "Sheet not found" });
          }
          fs.unlinkSync(resolved.fullPath);
          return sendJson(res, 200, { deleted: resolved.safeName });
        }

        return sendJson(res, 404, { error: "Unknown admin endpoint" });
      }

      // -------- LOCAL DEV FOLDER API (/api/library/*) --------
      if (isLocalApi) {
        if (req.method === "GET" && url.pathname === "/api/library/default-dir") {
          fs.mkdirSync(defaultLocalScoresDir, { recursive: true });
          return sendJson(res, 200, { dir: defaultLocalScoresDir });
        }

        if (req.method === "GET" && url.pathname === "/api/library/list") {
          const dir = url.searchParams.get("dir") || defaultLocalScoresDir;
          return sendJson(res, 200, listFolderScores(dir, defaultLocalScoresDir));
        }

        if (req.method === "GET" && url.pathname === "/api/library/read") {
          const filePath = url.searchParams.get("path");
          if (!filePath || !fs.existsSync(filePath)) {
            return sendJson(res, 404, { error: "File not found" });
          }
          const content = fs.readFileSync(filePath, "utf-8");
          return sendJson(res, 200, {
            fileName: path.basename(filePath),
            filePath,
            content,
          });
        }

        if (req.method === "POST" && url.pathname === "/api/library/save") {
          const raw = await readBody(req);
          const body = JSON.parse(raw);
          const targetDir = path.resolve(body.dir || defaultLocalScoresDir);
          fs.mkdirSync(targetDir, { recursive: true });
          const safeName = path.basename(body.fileName || "score.fnote.json");
          const fullPath = path.join(targetDir, safeName);
          fs.writeFileSync(fullPath, body.content, "utf-8");
          return sendJson(res, 200, { filePath: fullPath, fileName: safeName });
        }

        return sendJson(res, 404, { error: "Unknown library endpoint" });
      }
    } catch (err) {
      return sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}
