#!/usr/bin/env node
// Local static HTTP server for TSL6 WebBLE v2.6 (macOS M1 / Windows / Linux, zero external dependencies).
// Serves public/ on 127.0.0.1 only (never binds 0.0.0.0, never makes external network calls).

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 8080);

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

const server = http.createServer((req, res) => {
  const urlPath = new URL(req.url || "/", `http://${HOST}:${PORT}`).pathname;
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

server.listen(PORT, HOST, () => {
  console.log(`TSL6 WebBLE v2.6 local server listening on http://${HOST}:${PORT}`);
  console.log(`  Main Web App (existing UI):   http://${HOST}:${PORT}/#firmware`);
  console.log(`  Mock-only Diagnostics Page:   http://${HOST}:${PORT}/mock-v26.html`);
  console.log("Press Ctrl+C to stop.");
});
