// Offline tests for v2.10 local Secured cache serving (HTTP 200 / 404 / 422), UI state separation,
// symlink/directory/corrupt/cut71/wrong-build rejections, state reset on valid->corrupt reload,
// manual picker preservation, 0 external network requests, and 0 BLE calls.
// Usage: node --test test/tsl6-webble__v2_10__cache.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXPECTED, inspect } from "../scripts/tsl6-webble__v2_8__verify_secured.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const devServerPath = path.join(repoRoot, "scripts/dev-server.mjs");

// Read the verified user Secured cache once (never copied into public/)
const realCacheFile = path.join(os.homedir(), ".local", "share", "tsl6-webble", "secured", EXPECTED, "runtime-nokey.bin");
assert.ok(fs.existsSync(realCacheFile), "Real verified Secured cache is required; run verify_secured.mjs --fetch first");
const validSecuredBytes = fs.readFileSync(realCacheFile);
inspect(validSecuredBytes);
const origRuntimeBytes = fs.readFileSync(path.join(repoRoot, "public/runtime.bin"));

function cachePathIn(homeDir) {
  return path.join(homeDir, ".local", "share", "tsl6-webble", "secured", EXPECTED, "runtime-nokey.bin");
}

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tsl6-v210-cache-"));
}

async function startServer(homeDir) {
  const srv = spawn(process.execPath, [devServerPath], {
    env: { ...process.env, PORT: "0", HOME: homeDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`dev-server start timeout; stdout=${stdout}`)), 6000);
    srv.stdout.on("data", chunk => {
      stdout += chunk.toString("utf8");
      const m = stdout.match(/http:\/\/127\.0\.0\.1:([1-9]\d*)/);
      if (m && stdout.includes("Press Ctrl+C")) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    srv.on("exit", code => { clearTimeout(timer); reject(new Error(`dev-server exited ${code}`)); });
  });
  return {
    base,
    stdout,
    stop: async () => {
      srv.kill("SIGTERM");
      await new Promise(r => srv.once("exit", r));
    },
  };
}

function httpGet(base, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(base + urlPath, res => {
      const parts = [];
      res.on("data", c => parts.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on("error", reject);
  });
}

test("public/ never contains runtime-nokey.bin (neither regular file nor symlink)", () => {
  const pubTarget = path.join(repoRoot, "public/runtime-nokey.bin");
  assert.equal(fs.existsSync(pubTarget), false);
  let lstatFailed = false;
  try { fs.lstatSync(pubTarget); } catch (e) { lstatFailed = e.code === "ENOENT"; }
  assert.equal(lstatFailed, true);
});

test("empty temp HOME returns HTTP 404 on /runtime-nokey.bin without substituting runtime.bin", async () => {
  const home = makeTempHome();
  const srv = await startServer(home);
  try {
    assert.match(srv.stdout, /TSL6 WebBLE v2\.10/);
    assert.match(srv.stdout, /Secured cache status:\s+MISSING \(HTTP 404/);
    const r = await httpGet(srv.base, "/runtime-nokey.bin");
    assert.equal(r.status, 404);
    assert.equal(r.body.length < 256, true);
    const rt = await httpGet(srv.base, "/runtime.bin");
    assert.equal(rt.status, 200);
    assert.equal(rt.body.length, origRuntimeBytes.length);
  } finally {
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("valid cache returns HTTP 200, application/octet-stream, exact 73,872 verified bytes and SHA-256", async () => {
  const home = makeTempHome();
  const target = cachePathIn(home);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, validSecuredBytes);
  const srv = await startServer(home);
  try {
    assert.match(srv.stdout, /TSL6 WebBLE v2\.10/);
    assert.match(srv.stdout, new RegExp(`Secured cache status:\\s+OK \\(72 pages, 73872 bytes, sha256 ${EXPECTED}`));
    const r = await httpGet(srv.base, "/runtime-nokey.bin");
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-type"], "application/octet-stream");
    assert.equal(r.headers["cache-control"], "no-store");
    assert.equal(r.body.length, 73872);
    assert.equal(crypto.createHash("sha256").update(r.body).digest("hex"), EXPECTED);
    assert.deepEqual(r.body, validSecuredBytes);
  } finally {
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("corrupted cache (1-bit flip, 71p cut, wrong build same name, directory, symlink) returns HTTP 422 without leaking file bytes", async () => {
  const bitflip = Buffer.from(validSecuredBytes);
  bitflip[200] ^= 1;
  const cut71 = validSecuredBytes.subarray(0, 71 * 1026);
  const cases = [
    ["bitflip", "file", bitflip, "HASH_MISMATCH"],
    ["cut71", "file", cut71, "BAD_SIZE"],
    ["wrong-build-same-name", "file", origRuntimeBytes, "HASH_MISMATCH"],
    ["directory", "dir", null, "NOT_REGULAR_FILE"],
    ["symlink-to-valid", "symlink", validSecuredBytes, "NOT_REGULAR_FILE"],
  ];

  for (const [label, kind, data, expectedCode] of cases) {
    const home = makeTempHome();
    const target = cachePathIn(home);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (kind === "file") {
      fs.writeFileSync(target, data);
    } else if (kind === "dir") {
      fs.mkdirSync(target);
    } else if (kind === "symlink") {
      const realOther = path.join(home, "outside-valid.bin");
      fs.writeFileSync(realOther, data);
      fs.symlinkSync(realOther, target);
    }
    const srv = await startServer(home);
    try {
      assert.match(srv.stdout, /Secured cache status:\s+INVALID \(HTTP 422/, `${label}: startup log`);
      const r = await httpGet(srv.base, "/runtime-nokey.bin");
      assert.equal(r.status, 422, `${label}: expected HTTP 422`);
      assert.equal(r.body.length < 256, true, `${label}: must not transmit binary contents`);
      assert.match(r.body.toString("utf8"), new RegExp(expectedCode), `${label}: expected ${expectedCode}`);
    } finally {
      await srv.stop();
      fs.rmSync(home, { recursive: true, force: true });
    }
  }
});

test("firmware.js UI distinguishes HTTP 200 / 404 / 422, clears state on valid->422 reload, keeps manual picker, 0 external/BLE calls", async () => {
  // Minimal DOM shim for firmware.js
  class FakeNode {
    constructor(tag = "#node") {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.className = "";
      this.listeners = new Map();
      this.hidden = false;
      this.disabled = false;
      this.checked = false;
      this.value = "";
      this._text = "";
      this.files = [];
      this.classList = {
        add: (...c) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...c])].join(" "); },
        remove: (...c) => { this.className = this.className.split(/\s+/).filter(x => x && !c.includes(x)).join(" "); },
        toggle: (c, f) => { const has = this.className.split(/\s+/).includes(c); if (f ?? !has) this.classList.add(c); else this.classList.remove(c); },
        contains: c => this.className.split(/\s+/).includes(c),
      };
    }
    get firstChild() { return this.children[0] || null; }
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join("") : this._text; }
    set textContent(v) { this.children = []; this._text = String(v ?? ""); }
    set innerHTML(v) { this.children = []; this._text = String(v ?? ""); }
    get innerHTML() { return this._text; }
    append(...kids) {
      for (const k of kids) {
        if (k == null || k === false) continue;
        const node = k instanceof FakeNode ? k : Object.assign(new FakeNode("#text"), { _text: String(k) });
        node.parentNode = this;
        this.children.push(node);
      }
    }
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k.startsWith("data-")) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
      if (k === "id") this.id = String(v);
    }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    addEventListener(t, fn) { if (!this.listeners.has(t)) this.listeners.set(t, new Set()); this.listeners.get(t).add(fn); }
    removeEventListener(t, fn) { this.listeners.get(t)?.delete(fn); }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      for (const fn of [...(this.listeners.get(ev.type) || [])]) fn(ev);
      return true;
    }
    click() { this.dispatchEvent({ type: "click", target: this }); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) {
      const out = [];
      const match = el => {
        if (sel.startsWith("[data-id=")) return el.getAttribute("data-id") === sel.slice(9, -1).replace(/^["']|["']$/g, "");
        if (sel.startsWith(".")) return el.className.split(/\s+/).includes(sel.slice(1));
        if (sel.startsWith("#")) return el.id === sel.slice(1);
        if (sel.startsWith("link[")) return false;
        if (sel === "input[type=file]") return el.tagName === "INPUT" && el.getAttribute("type") === "file";
        return el.tagName === sel.toUpperCase();
      };
      const walk = n => { for (const c of n.children) { if (match(c)) out.push(c); walk(c); } };
      walk(this);
      return out;
    }
  }
  const body = new FakeNode("body");
  const head = new FakeNode("head");
  const topEl = new FakeNode("header"); topEl.setAttribute("id", "top");
  const pageEl = new FakeNode("main"); pageEl.setAttribute("id", "page");
  const tabsEl = new FakeNode("nav"); tabsEl.setAttribute("id", "tabs");
  body.append(topEl, pageEl, tabsEl);
  globalThis.Node = FakeNode;
  globalThis.document = {
    documentElement: { lang: "en" }, head, body, activeElement: null, title: "",
    createElement: t => new FakeNode(t),
    createElementNS: (_, t) => new FakeNode(t),
    createTextNode: s => Object.assign(new FakeNode("#text"), { _text: String(s) }),
    getElementById: id => body.querySelector("#" + id),
    querySelector: sel => body.querySelector(sel),
    addEventListener() {}, removeEventListener() {},
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, scrollTo() {}, scrollY: 0 };
  globalThis.history = { pushState() {}, back() {} };
  globalThis.location = { hash: "", search: "" };
  const storeMap = new Map();
  globalThis.localStorage = { getItem: k => storeMap.get(k) ?? null, setItem: (k, v) => storeMap.set(k, String(v)), removeItem: k => storeMap.delete(k) };
  try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "NodeTest", bluetooth: {} }, configurable: true }); } catch {}

  const home = makeTempHome();
  const target = cachePathIn(home);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, validSecuredBytes);
  const srv = await startServer(home);
  const origFetch = globalThis.fetch;
  let externalRequests = 0;

  // Route relative/file URLs to our live loopback dev-server and block any external origin
  globalThis.fetch = async (url, opts) => {
    const s = String(url);
    if (s.endsWith("/runtime-nokey.bin")) {
      const r = await httpGet(srv.base, "/runtime-nokey.bin");
      return {
        ok: r.status >= 200 && r.status < 300,
        status: r.status,
        arrayBuffer: async () => r.body.buffer.slice(r.body.byteOffset, r.body.byteOffset + r.body.byteLength),
      };
    }
    externalRequests++;
    throw new Error(`Unexpected external fetch: ${s}`);
  };

  try {
    const APP = await import("../public/app/app.js");
    const FW = await import("../public/app/pages/firmware.js");
    const { SYNTH_MOD_ID_HEX } = await import("../public/app/mock-boot-v100.js");

    APP.go("firmware");
    const buildSel = pageEl.querySelector("[data-id=fw-build]");
    const loadBtn = pageEl.querySelector("[data-id=fw-load]");
    const pickLocalBtn = pageEl.querySelector("[data-id=fw-pick-local]");
    const fileIn = pageEl.querySelector("input[type=file]");
    const imgOut = pageEl.querySelector("[data-id=fw-image]");
    const flashBtn = pageEl.querySelector("[data-id=fw-flash]");
    const rescueBtn = pageEl.querySelector("[data-id=fw-rescue]");
    const confirmBox = pageEl.querySelector("[data-id=fw-confirm]");

    let bleCalls = 0;
    const idBytes = Uint8Array.from(SYNTH_MOD_ID_HEX.match(/../g).map(x => parseInt(x, 16)));
    const bootLink = {
      connected: true, name: "TSL6-BOOT", id: "v210-boot",
      boot: Uint8Array.from([0x00, 0x10, 0x10, 0x00, ...idBytes, idBytes[0], idBytes[1]]),
      status: null, chunk: 20, log() {},
      async request() { bleCalls++; return { cmd: 0x55, payload: Uint8Array.of(0) }; },
    };
    APP.S.link = bootLink;
    APP.bus.dispatchEvent(new CustomEvent("boot", { detail: { link: bootLink, payload: bootLink.boot } }));
    confirmBox.checked = true;
    confirmBox.dispatchEvent({ type: "change", target: confirmBox });

    // 1) Valid cache -> Load auto-loads with HTTP 200 (no file picker needed), Device compatibility stays unverified
    buildSel.value = "secured";
    buildSel.dispatchEvent({ type: "change", target: buildSel });
    loadBtn.click();
    await new Promise(r => setTimeout(r, 30));
    assert.match(imgOut.textContent, /File acquisition: loaded/);
    assert.match(imgOut.textContent, /Build identification: known/);
    assert.match(imgOut.textContent, /72 pages/);
    assert.match(imgOut.textContent, new RegExp(EXPECTED));
    assert.match(imgOut.textContent, /Device compatibility: unverified/);
    assert.equal(flashBtn.disabled, false);
    assert.equal(rescueBtn.disabled, false);

    // Arm rescue, then corrupt the cache file -> reload must get HTTP 422 AND clear previous image + arming!
    rescueBtn.click();
    assert.match(rescueBtn.textContent, /Cancel armed flash/);
    const corrupt = Buffer.from(validSecuredBytes);
    corrupt[100] ^= 1;
    fs.writeFileSync(target, corrupt);
    loadBtn.click();
    await new Promise(r => setTimeout(r, 30));
    assert.match(imgOut.textContent, /HTTP 422/);
    assert.match(imgOut.textContent, /local cache corrupted or hash mismatch \(HTTP 422\)/);
    assert.match(imgOut.textContent, /Device compatibility: unverified/);
    assert.equal(pickLocalBtn.hidden, false);
    assert.equal(flashBtn.disabled, true);
    assert.equal(rescueBtn.disabled, true);
    assert.match(rescueBtn.textContent, /Arm flash/);
    await FW.runFlash(bootLink);
    assert.equal(bleCalls, 0);

    // 3) Remove cache -> HTTP 404 distinct from 422
    fs.unlinkSync(target);
    loadBtn.click();
    await new Promise(r => setTimeout(r, 30));
    assert.match(imgOut.textContent, /HTTP 404/);
    assert.match(imgOut.textContent, /missing on local server \(HTTP 404\)/);
    assert.equal(pickLocalBtn.hidden, false);
    assert.equal(flashBtn.disabled, true);

    // 4) Manual file picker still works after 404/422
    fileIn.files = [{
      name: "runtime-nokey.bin",
      arrayBuffer: async () => validSecuredBytes.buffer.slice(validSecuredBytes.byteOffset, validSecuredBytes.byteOffset + validSecuredBytes.byteLength),
    }];
    fileIn.dispatchEvent({ type: "change", target: fileIn });
    await new Promise(r => setTimeout(r, 30));
    assert.match(imgOut.textContent, /File acquisition: loaded/);
    assert.match(imgOut.textContent, /Build identification: known/);
    assert.equal(flashBtn.disabled, false);
    assert.equal(externalRequests, 0);
    assert.equal(bleCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
