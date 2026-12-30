// Offline unit tests for Bootloader V1.0.00 raw bytes[4..17] UID14 vs V1.2.00 permuted uid14,
// and local dev-server GET /runtime-prompt-v1.bin verified cache serving (200 / 404 / 422).
// Usage: node --test test/tsl6-webble__v2_12__boot_v10_uid.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { uid14, bootArg, lhex, PROMPT_V1_SHA } from "../public/lib/tsl6-flash.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const devServerPath = path.join(repoRoot, "scripts/dev-server.mjs");

function makeDummyPageImage(pages = 72) {
  const buf = Buffer.alloc(pages * 1026);
  for (let i = 0; i < pages; i++) {
    const off = i * 1026;
    buf[off] = (i >> 8) & 0xff;
    buf[off + 1] = i & 0xff;
    for (let j = 2; j < 1026; j++) buf[off + j] = (i + j) & 0xff;
  }
  buf[2] = 0x6f;
  return buf;
}

function httpGet(base, urlPath) {
  return new Promise((resolve, reject) => {
    http.get(base + urlPath, res => {
      const parts = [];
      res.on("data", c => parts.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    }).on("error", reject);
  });
}

async function startServer(homeDir) {
  const srv = spawn(process.execPath, [devServerPath], {
    env: { ...process.env, PORT: "0", HOME: homeDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`dev-server timeout; stdout=${stdout}`)), 6000);
    srv.stdout.on("data", chunk => {
      stdout += chunk.toString("utf8");
      const m = stdout.match(/http:\/\/127\.0\.0\.1:([1-9]\d*)/);
      if (m && stdout.includes("Press Ctrl+C")) { clearTimeout(timer); resolve(m[0]); }
    });
    srv.on("exit", code => { clearTimeout(timer); reject(new Error(`dev-server exited ${code}`)); });
  });
  return {
    base,
    stop: async () => { srv.kill("SIGTERM"); await new Promise(r => srv.once("exit", r)); },
  };
}

test("Bootloader V1.0.00 raw bytes[4..17] differs cleanly from V1.2.00 permuted uid14", () => {
  // Synthetic 18-byte V1.0.00 boot reply: header(00 10 10 00) + 12B ID + repeat of bytes 4..5
  const bootV10 = new Uint8Array([
    0x00, 0x10, 0x10, 0x00,
    0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc,
    0x11, 0x22,
  ]);
  const rawUid = bootV10.slice(4, 18);
  const idHex = lhex(bootV10.slice(4, 16));
  const permUid = uid14(idHex);

  assert.equal(rawUid.length, 14);
  assert.equal(permUid.length, 14);
  assert.equal(lhex(rawUid), "112233445566778899aabbcc1122");
  assert.equal(lhex(permUid), "5566778899aabbcc112233445566");
  assert.notEqual(lhex(rawUid), lhex(permUid));
  assert.equal(bootArg(rawUid).length, 15);
  assert.equal(bootArg(rawUid)[0], 0x01);
});

test("firmware.js selects raw bytes[4..17] for V1.0.00 (boot[1]===0x10) and preserves permuted uid14 for V1.2.00", () => {
  const src = fs.readFileSync(path.join(repoRoot, "public/app/pages/firmware.js"), "utf8");
  assert.match(src, /function resolveBootUid\(link\)/);
  assert.match(src, /boot\.length >= 18 && boot\[1\] === 0x10/);
  assert.match(src, /boot\.slice\(4, 18\)/);
  assert.match(src, /uid14\(F\.modId\)/);
});

test("dev-server /runtime-prompt-v1.bin returns 404 when missing and 422 when hash mismatches (never copies to public/)", async () => {
  assert.equal(fs.existsSync(path.join(repoRoot, "public/runtime-prompt-v1.bin")), false);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tsl6-v212-pv1-"));
  const srv = await startServer(home);
  try {
    const r404 = await httpGet(srv.base, "/runtime-prompt-v1.bin");
    assert.equal(r404.status, 404);

    // Plant a wrong-hash 72-page file at the cache path -> must return 422 without leaking bytes
    const cacheDir = path.join(home, ".local", "share", "tsl6-webble", "prompt-v1", PROMPT_V1_SHA);
    fs.mkdirSync(cacheDir, { recursive: true });
    const fake = makeDummyPageImage(72);
    assert.notEqual(crypto.createHash("sha256").update(fake).digest("hex"), PROMPT_V1_SHA);
    fs.writeFileSync(path.join(cacheDir, "runtime-prompt-v1.bin"), fake);

    const r422 = await httpGet(srv.base, "/runtime-prompt-v1.bin");
    assert.equal(r422.status, 422);
    assert.ok(r422.body.length < 256);
  } finally {
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
