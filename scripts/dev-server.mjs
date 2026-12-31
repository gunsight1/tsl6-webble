#!/usr/bin/env node
// Local static HTTP server for TSL6 WebBLE v2.10 (macOS M1 / Windows / Linux, zero external dependencies).
// Serves public/ on 127.0.0.1 only (never binds 0.0.0.0, never makes external network calls).
// Additionally serves GET /runtime-nokey.bin directly from the verified user Secured cache without copying into public/.

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import { lstat, open } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXPECTED, inspect } from "./tsl6-webble__v2_8__verify_secured.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 8080);
const SECURED_SIZE = 72 * 1026;
const PROMPT_V1_EXPECTED = "8d22e7b1d7b8dfa4fc7d82abcd4eca175633786bbf584af9a5bf703a97b55373";
const PROMPT_V1_SEAT4B_EXPECTED = "a478f31a428d1395a1496fafc5fe6174b0de56dc0a79ea78f97635bf6351a5a8";
const APP_VERSION = "v2.10";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".bin": "application/octet-stream",
};

export function securedCacheFile() {
  return path.join(homedir(), ".local", "share", "tsl6-webble", "secured", EXPECTED, "runtime-nokey.bin");
}

export function promptV1CacheFile() {
  return path.join(homedir(), ".local", "share", "tsl6-webble", "prompt-v1", PROMPT_V1_EXPECTED, "runtime-prompt-v1.bin");
}

export function promptV1Seat4bCacheFile() {
  return path.join(homedir(), ".local", "share", "tsl6-webble", "prompt-v1-seat4b", PROMPT_V1_SEAT4B_EXPECTED, "runtime-prompt-v1-seat4b.bin");
}

async function readVerifiedPromptCache(filePath, expectedSha) {
  let st;
  try {
    st = await lstat(filePath);
  } catch (e) {
    if (e && e.code === "ENOENT") return { status: 404, code: "CACHE_MISSING" };
    return { status: 422, code: e?.code || "CACHE_STAT_ERROR" };
  }
  if (!st.isFile()) return { status: 422, code: "NOT_REGULAR_FILE" };
  if (st.size !== SECURED_SIZE) return { status: 422, code: "BAD_SIZE" };
  let handle;
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
    handle = await open(filePath, flags);
    if (!(await handle.stat()).isFile()) return { status: 422, code: "NOT_REGULAR_FILE" };
    const buf = Buffer.alloc(SECURED_SIZE + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await handle.read(buf, n, buf.length - n, null);
      if (!bytesRead) break;
      n += bytesRead;
    }
    const bytes = buf.subarray(0, n);
    if (bytes.length !== SECURED_SIZE) return { status: 422, code: "BAD_SIZE" };
    for (let i = 0; i < 72; i++) {
      const idx = (bytes[i * 1026] << 8) | bytes[i * 1026 + 1];
      if (idx !== i) return { status: 422, code: "BAD_PAGE_INDEX" };
    }
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    if (sha256 !== expectedSha) return { status: 422, code: "HASH_MISMATCH" };
    return { status: 200, bytes, meta: { pages: 72, bytes: bytes.length, sha256, compatibility: "unverified" } };
  } catch (e) {
    return { status: 422, code: e?.code || "CACHE_INVALID" };
  } finally {
    if (handle) await handle.close();
  }
}

// Read and verify the exact bytes from the local Secured cache (no symlinks, no fallback, no external fetch).
export async function readVerifiedSecuredCache(filePath = securedCacheFile()) {
  let st;
  try {
    st = await lstat(filePath);
  } catch (e) {
    if (e && e.code === "ENOENT") return { status: 404, code: "CACHE_MISSING" };
    return { status: 422, code: e?.code || "CACHE_STAT_ERROR" };
  }
  if (!st.isFile()) return { status: 422, code: "NOT_REGULAR_FILE" };
  if (st.size !== SECURED_SIZE) return { status: 422, code: "BAD_SIZE" };

  let handle;
  try {
    const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
    handle = await open(filePath, flags);
    if (!(await handle.stat()).isFile()) return { status: 422, code: "NOT_REGULAR_FILE" };
    const buf = Buffer.alloc(SECURED_SIZE + 1);
    let n = 0;
    while (n < buf.length) {
      const { bytesRead } = await handle.read(buf, n, buf.length - n, null);
      if (!bytesRead) break;
      n += bytesRead;
    }
    const bytes = buf.subarray(0, n);
    const meta = inspect(bytes);
    return { status: 200, bytes, meta };
  } catch (e) {
    const code = e?.code || "CACHE_INVALID";
    return { status: 422, code };
  } finally {
    if (handle) await handle.close();
  }
}

const server = http.createServer(async (req, res) => {
  const method = (req.method || "GET").toUpperCase();
  const urlPath = new URL(req.url || "/", `http://${HOST}:${PORT}`).pathname;

  if (urlPath === "/runtime-nokey.bin" || urlPath === "/runtime-prompt-v1.bin" || urlPath === "/runtime-prompt-v1-seat4b.bin") {
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("Method not allowed");
      return;
    }
    let result, label;
    if (urlPath === "/runtime-prompt-v1-seat4b.bin") {
      result = await readVerifiedPromptCache(promptV1Seat4bCacheFile(), PROMPT_V1_SEAT4B_EXPECTED);
      label = "Prompt v1 + Seat 4B";
    } else if (urlPath === "/runtime-prompt-v1.bin") {
      result = await readVerifiedPromptCache(promptV1CacheFile(), PROMPT_V1_EXPECTED);
      label = "Prompt v1";
    } else {
      result = await readVerifiedSecuredCache();
      label = "Secured";
    }
    if (result.status === 200) {
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(result.bytes.length),
        "Cache-Control": "no-store",
        "X-TSL6-Secured-Source": "local-cache",
      });
      res.end(method === "HEAD" ? undefined : result.bytes);
      return;
    }
    if (result.status === 404) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end(method === "HEAD" ? undefined : `${label} cache not found`);
      return;
    }
    res.writeHead(422, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(method === "HEAD" ? undefined : `${label} cache invalid (${result.code})`);
    return;
  }

  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const full = path.resolve(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR + path.sep) && full !== PUBLIC_DIR) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(full).pipe(res);
  });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, HOST, async () => {
    const port = server.address().port; // PORT=0 requests an available port.
    const cache = await readVerifiedSecuredCache();
    const cacheLine = cache.status === 200
      ? `OK (${cache.meta.pages} pages, ${cache.meta.bytes} bytes, sha256 ${cache.meta.sha256}, compatibility: ${cache.meta.compatibility})`
      : cache.status === 404
        ? "MISSING (HTTP 404 on /runtime-nokey.bin; use manual file picker or verify_secured.mjs --fetch)"
        : `INVALID (HTTP 422 on /runtime-nokey.bin: ${cache.code}; file content blocked)`;
    console.log(`TSL6 WebBLE ${APP_VERSION} local server listening on http://${HOST}:${port}`);
    console.log(`  Secured cache status:         ${cacheLine}`);
    console.log(`  Main Web App (existing UI):   http://${HOST}:${port}/#firmware`);
    console.log(`  Mock-only Diagnostics Page:   http://${HOST}:${port}/mock-v26.html`);
    console.log("Press Ctrl+C to stop.");
  });
}
