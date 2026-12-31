// Comprehensive offline regression test suite for tsl6-webble v2.7.1:
//   1. Local dev-server firmware path verification & missing default file UI behavior
//   2. Strict JSON/HEX image validation (independent error cases + 72p controls + non-72 + binary + UI blocking)
//   3. Default 3-try Prepare delayed replies (2150ms, 6190ms) with virtual clock, TEST-02 vs TEST-03 indistinguishability
//   4. Real WebLink event path (20B/240B, early/split/corrupt/reject/silent/disconnect/post-disconnect)
//   5. WebLink reconnect isolation (same characteristic object & new characteristic object)
//   6. Sanitized diagnostics export (excludes device ID, MAC, VIN, password, raw payloads; marks absent as "unobserved")
//
// Strictly offline: loopback dev-server, fake GATT, virtual clock, synthetic fixtures, minimal DOM.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

// ---------------------------------------------------------------- minimal DOM shim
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
      if (sel.startsWith("[data-id=")) {
        const want = sel.slice(9, -1).replace(/^["']|["']$/g, "");
        return el.getAttribute("data-id") === want;
      }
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
  documentElement: { lang: "en" },
  head, body, activeElement: null, title: "",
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
globalThis.localStorage = {
  getItem: k => storeMap.has(k) ? storeMap.get(k) : null,
  setItem: (k, v) => storeMap.set(k, String(v)),
  removeItem: k => storeMap.delete(k),
};
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "NodeTest", bluetooth: {} }, configurable: true }); } catch {}

// Dynamic imports after DOM shim
const BLE = await import("../public/app/ble.js");
const FL = await import("../public/lib/tsl6-flash.js");
const APP = await import("../public/app/app.js");
const { isFlashableImage } = await import("../public/app/pages/firmware.js");
const { buildDiagnosticsExport } = await import("../public/app/pages/log.js");
const { BootV100MockLink, SYNTH_MOD_ID_HEX, makeSyntheticFirmware72 } = await import("../public/app/mock-boot-v100.js");

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`ok ${n} - ${name}`); };

function makePageBytes(idx) {
  const b = new Uint8Array(FL.PAGE);
  b[0] = (idx >> 8) & 0xff;
  b[1] = idx & 0xff;
  for (let j = 2; j < FL.PAGE; j++) b[j] = ((idx * 19 + j * 31 + 7) & 0xff);
  if (idx === 0) b[2] = 0x6f;
  return b;
}
function makePageHex(idx) { return Buffer.from(makePageBytes(idx)).toString("hex"); }
function makeBin(nPages) {
  const out = new Uint8Array(nPages * FL.PAGE);
  for (let i = 0; i < nPages; i++) out.set(makePageBytes(i), i * FL.PAGE);
  return out;
}
function encJson(obj) { return new TextEncoder().encode(JSON.stringify(obj)); }
function bootStatus18(modHex) {
  const id = Uint8Array.from(modHex.match(/../g).map(x => parseInt(x, 16)));
  return Uint8Array.from([0x00, 0x10, 0x10, 0x00, ...id, id[0], id[1]]);
}

function httpStatus(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: urlPath }, res => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
  });
}

function createVirtualClock() {
  const origNow = Date.now;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let now = 10_000;
  let nextId = 1;
  const tasks = new Map();
  function install() {
    Date.now = () => now;
    globalThis.setTimeout = (fn, ms = 0, ...args) => {
      const id = nextId++;
      tasks.set(id, { id, at: now + Math.max(0, Number(ms) || 0), fn, args });
      return id;
    };
    globalThis.clearTimeout = id => { tasks.delete(id); };
  }
  function uninstall() {
    tasks.clear();
    Date.now = origNow;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
  async function flushMicrotasks() {
    await new Promise(r => origSetTimeout(r, 0));
  }
  async function runUntilIdle(maxMs = 30_000) {
    const limit = now + maxMs;
    await flushMicrotasks();
    while (tasks.size > 0) {
      let earliest = null;
      for (const t of tasks.values()) {
        if (!earliest || t.at < earliest.at || (t.at === earliest.at && t.id < earliest.id)) earliest = t;
      }
      if (!earliest || earliest.at > limit) break;
      tasks.delete(earliest.id);
      now = earliest.at;
      earliest.fn(...earliest.args);
      await flushMicrotasks();
    }
  }
  return { install, uninstall, runUntilIdle, flushMicrotasks, get now() { return now; }, advance(ms) { now += ms; } };
}

function createFakeGattChr({ onWrite = null } = {}) {
  const listeners = new Set();
  const chr = {
    uuid: "0000fff1-0000-1000-8000-00805f9b34fb",
    properties: { write: true, notify: true },
    addEventListener(ev, fn) { if (ev === "characteristicvaluechanged") listeners.add(fn); },
    removeEventListener(ev, fn) { if (ev === "characteristicvaluechanged") listeners.delete(fn); },
    async startNotifications() {},
    async writeValueWithResponse(part) { if (onWrite) await onWrite(Uint8Array.from(part), chr); },
  };
  function emitNotify(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    chr.value = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    for (const fn of [...listeners]) fn({ target: chr });
  }
  return { chr, listeners, emitNotify };
}

// ---------------------------------------------------------------- Section 1: Local paths & missing file UI
await test("S1: local dev-server paths, full SHA-256 hash check, and missing-404 UI handling (no silent fallback)", async () => {
  const port = 18872;
  // Isolate empty HOME so the missing-cache 404 path stays explicitly tested even when the user's real cache is populated.
  const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), "tsl6-v271-nocache-"));
  const srv = spawn(process.execPath, [path.join(repoRoot, "scripts/dev-server.mjs")], {
    env: { ...process.env, PORT: String(port), HOME: emptyHome },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("dev-server timeout")), 5000);
    srv.stdout.on("data", chunk => {
      if (chunk.toString("utf8").includes("listening on")) { clearTimeout(timer); resolve(); }
    });
    srv.on("exit", code => { clearTimeout(timer); reject(new Error(`dev-server exited ${code}`)); });
  });
  try {
    assert.equal(await httpStatus(port, "/"), 200);
    assert.equal(await httpStatus(port, "/app/pages/firmware.js"), 200);
    assert.equal(await httpStatus(port, "/runtime.bin"), 200);
    assert.equal(await httpStatus(port, "/runtime-nokey.bin"), 404);
  } finally {
    srv.kill("SIGTERM");
    fs.rmSync(emptyHome, { recursive: true, force: true });
  }

  // Full SHA-256 mismatch is rejected
  await assert.rejects(
    FL.fetchSecured(async () => ({ ok: true, status: 200, arrayBuffer: async () => makeBin(2).buffer })),
    err => err.code === "BUILD_HASH_MISMATCH" && /full SHA-256 mismatch/.test(err.message)
  );
  // HTTP 404 sets LOCAL_FILE_MISSING
  await assert.rejects(
    FL.fetchSecured(async () => ({ ok: false, status: 404 })),
    err => err.code === "LOCAL_FILE_MISSING" && err.status === 404
  );

  // Known repository reference dump public/runtime.bin regression check
  const rtBuf = fs.readFileSync(path.join(repoRoot, "public/runtime.bin"));
  const rtInfo = await FL.inspectImage(rtBuf, "public/runtime.bin");
  assert.equal(rtInfo.buildStatus, "known");
  assert.equal(rtInfo.structureStatus, "ok");
  assert.equal(rtInfo.compatibilityStatus, "unverified");
  assert.equal(rtInfo.pages.length, 72);
});

// ---------------------------------------------------------------- Section 2: Strict JSON/HEX validation
await test("S2.1: independent JSON/HEX rejections (partial 1/72, bad ZZ on 1p & 72p, odd 2053 on 1p & 72p, odd 2051, non-string, dup/missing/reversed, no-total, non-72)", async () => {
  const p0 = makePageHex(0);
  const all72 = Array.from({ length: 72 }, (_, i) => makePageHex(i));

  // 1) PageCount=72 with only page 0
  const rPartial = await FL.inspectImage(encJson({ success: true, PageCount: 72, hex: [p0] }), "partial_1_of_72.json");
  assert.equal(rPartial.completenessStatus, "incomplete");
  assert.equal(rPartial.flashAllowed, false);
  assert.equal(rPartial.pages, null);
  assert.ok(rPartial.problems.some(p => /missing pages \(71\/72\)/.test(p)));

  // 2) Bad HEX "ZZ" — both 1p and exact 72p complete control
  const badZZ = p0.slice(0, 100) + "ZZ" + p0.slice(102);
  await assert.rejects(FL.inspectImage(encJson({ success: true, PageCount: 1, hex: [badZZ] }), "bad_zz_1p.json"), /invalid hex character/);
  await assert.rejects(FL.inspectImage(encJson({ success: true, PageCount: 72, hex: [badZZ, ...all72.slice(1)] }), "bad_zz_72p.json"), /invalid hex character/);

  // 3) Odd 2,053-char HEX — both 1p and exact 72p complete control
  const odd2053 = p0 + "f";
  await assert.rejects(FL.inspectImage(encJson({ success: true, PageCount: 1, hex: [odd2053] }), "odd_2053_1p.json"), /length 2053, expected 2052/);
  await assert.rejects(FL.inspectImage(encJson({ success: true, PageCount: 72, hex: [odd2053, ...all72.slice(1)] }), "odd_2053_72p.json"), /length 2053, expected 2052/);

  // 4) Odd 2,051-char HEX, non-string entry, whitespace/half-valid pair
  await assert.rejects(FL.inspectImage(encJson({ success: true, PageCount: 1, hex: [p0.slice(0, 2051)] }), "odd_2051.json"), /length 2051, expected 2052/);
  await assert.rejects(FL.inspectImage(encJson({ success: true, PageCount: 1, hex: [12345] }), "non_string.json"), /expected string/);
  await assert.rejects(FL.inspectImage(encJson({ success: true, PageCount: 1, hex: [p0.slice(0, 10) + "0g" + p0.slice(12)] }), "half_bad.json"), /invalid hex character/);

  // 5) Duplicate, reversed, and missing page index
  const all5 = Array.from({ length: 5 }, (_, i) => makePageHex(i));
  const rDup = await FL.inspectImage(encJson({ success: true, PageCount: 2, hex: [all5[0], all5[0]] }), "dup.json");
  assert.equal(rDup.flashAllowed, false);
  assert.ok(rDup.problems.some(p => /duplicate or conflicting/.test(p)));
  const rRev = await FL.inspectImage(encJson({ success: true, PageCount: 2, hex: [all5[1], all5[0]] }), "rev.json");
  assert.equal(rRev.flashAllowed, false);
  const rGap = await FL.inspectImage(encJson({ success: true, PageCount: 3, hex: [all5[0], all5[2]] }), "gap.json");
  assert.equal(rGap.flashAllowed, false);
  assert.ok(rGap.problems.some(p => /missing pages/.test(p)));

  // 6) No declared total (1p AND 72p) -> completeness unverified, blocked
  const rNoTot1 = await FL.inspectImage(encJson({ success: true, hex: [p0] }), "nototal_1p.json");
  assert.equal(rNoTot1.completenessStatus, "unverified");
  assert.equal(rNoTot1.flashAllowed, false);
  assert.equal(rNoTot1.pages, null);
  const rNoTot72 = await FL.inspectImage(encJson({ success: true, hex: all72 }), "nototal_72p.json");
  assert.equal(rNoTot72.completenessStatus, "unverified");
  assert.equal(rNoTot72.flashAllowed, false);
  assert.equal(rNoTot72.pages, null);

  // 7) Non-72 declared total (5 pages) passes structure & completeness, but unknown build stays flashAllowed=false
  const r5 = await FL.inspectImage(encJson({ success: true, PageCount: 5, hex: all5 }), "complete_5p.json");
  assert.equal(r5.completenessStatus, "complete");
  assert.equal(r5.buildStatus, "unknown");
  assert.equal(r5.compatibilityStatus, "unverified");
  assert.equal(r5.parseAllowed, true);
  assert.equal(r5.flashAllowed, false);
  assert.equal(r5.pages.length, 5);

  // 8) Complete 72/72 synthetic JSON passes structure & completeness, but unknown build stays flashAllowed=false
  const r72 = await FL.inspectImage(encJson({ success: true, PageCount: 72, hex: all72 }), "complete_72p.json");
  assert.equal(r72.completenessStatus, "complete");
  assert.equal(r72.buildStatus, "unknown");
  assert.equal(r72.compatibilityStatus, "unverified");
  assert.equal(r72.parseAllowed, true);
  assert.equal(r72.flashAllowed, false);
  assert.equal(r72.pages.length, 72);
});

await test("S2.2: firmware.js UI handles missing 404, valid file, invalid/unverified files, and valid->fail transition without retaining old image/arming", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404 });
  try {
    APP.go("firmware");
    const buildSel = pageEl.querySelector("[data-id=fw-build]");
    const loadBtn = pageEl.querySelector("[data-id=fw-load]");
    const pickLocalBtn = pageEl.querySelector("[data-id=fw-pick-local]");
    const fileIn = pageEl.querySelector("input[type=file]");
    const imgOut = pageEl.querySelector("[data-id=fw-image]");
    const flashBtn = pageEl.querySelector("[data-id=fw-flash]");
    const autoBtn = pageEl.querySelector("[data-id=fw-auto]");
    const rescueBtn = pageEl.querySelector("[data-id=fw-rescue]");
    const confirmBox = pageEl.querySelector("[data-id=fw-confirm]");

    let fakeCalls = 0;
    const link = {
      connected: true, name: "TSL6-BOOT", id: "ui-dev-1",
      boot: bootStatus18(SYNTH_MOD_ID_HEX), status: null, chunk: 20,
      log() {},
      async request() { fakeCalls++; return { cmd: 0x55, payload: Uint8Array.of(0) }; },
    };
    APP.S.link = link;
    APP.bus.dispatchEvent(new CustomEvent("boot", { detail: { link, payload: link.boot } }));
    confirmBox.checked = true;
    confirmBox.dispatchEvent({ type: "change", target: confirmBox });

    // 1) Default secured build missing (404) -> explicit cause, Choose local file shown, flash/rescue disabled
    buildSel.value = "secured";
    buildSel.dispatchEvent({ type: "change", target: buildSel });
    loadBtn.click();
    await new Promise(r => setTimeout(r, 15));
    assert.match(imgOut.textContent, /HTTP 404/);
    assert.match(imgOut.textContent, /Device compatibility: unverified/);
    assert.equal(pickLocalBtn.hidden, false);
    assert.equal(flashBtn.disabled, true);
    assert.equal(rescueBtn.disabled, true);

    // 2) Unknown-hash synthetic 72/72 JSON shows inspection only and keeps flash/rescue disabled (v2.8 §2)
    const all72 = Array.from({ length: 72 }, (_, i) => makePageHex(i));
    const pick = async (name, bytes) => {
      fileIn.files = [{ name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }];
      fileIn.dispatchEvent({ type: "change", target: fileIn });
      await new Promise(r => setTimeout(r, 15));
    };
    await pick("valid_72.json", encJson({ success: true, PageCount: 72, hex: all72 }));
    assert.equal(flashBtn.disabled, true);
    assert.equal(rescueBtn.disabled, true);
    assert.match(imgOut.textContent, /Completeness: complete \(72\/72 declared\)/);
    assert.match(imgOut.textContent, /Build identification: unknown/);
    assert.match(imgOut.textContent, /Device compatibility: unverified/);

    // 3) Known verified Secured binary from local user cache (when present) enables UI; switching to bad JSON or 404 clears image & arming
    const cachedSecuredPath = path.join(os.homedir(), ".local", "share", "tsl6-webble", "secured", FL.SECURED_SHA, "runtime-nokey.bin");
    if (fs.existsSync(cachedSecuredPath)) {
      const secBytes = new Uint8Array(fs.readFileSync(cachedSecuredPath));
      await pick("runtime-nokey.bin", secBytes);
      assert.equal(flashBtn.disabled, false);
      assert.equal(rescueBtn.disabled, false);
      assert.match(imgOut.textContent, /Device compatibility: unverified/);
      rescueBtn.click();
      assert.match(rescueBtn.textContent, /Cancel armed flash/);
    }
    const badZZ = all72[0].slice(0, 100) + "ZZ" + all72[0].slice(102);
    await pick("bad_zz.json", encJson({ success: true, PageCount: 72, hex: [badZZ, ...all72.slice(1)] }));
    assert.equal(flashBtn.disabled, true);
    assert.equal(autoBtn.disabled, true);
    assert.equal(rescueBtn.disabled, true);
    assert.match(rescueBtn.textContent, /Arm flash/);
    APP.bus.dispatchEvent(new CustomEvent("boot", { detail: { link, payload: link.boot } }));
    flashBtn.click();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(fakeCalls, 0);

    // 4) Load known Secured file (if cached), arm rescue, then switch back to missing secured build (404) -> clears previous image & arming
    if (fs.existsSync(cachedSecuredPath)) {
      const secBytes = new Uint8Array(fs.readFileSync(cachedSecuredPath));
      await pick("runtime-nokey.bin", secBytes);
      rescueBtn.click();
    }
    buildSel.value = "secured";
    buildSel.dispatchEvent({ type: "change", target: buildSel });
    loadBtn.click();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(flashBtn.disabled, true);
    assert.match(rescueBtn.textContent, /Arm flash/);
    assert.equal(fakeCalls, 0);
    assert.equal(isFlashableImage(null), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ---------------------------------------------------------------- Section 3: Default 3-try Prepare delayed replies (virtual clock)
await test("S3.1: default 3-try Prepare with 2150ms delayed reply flags ambiguous_after_retry; 1-try control classifies PREPARE_LATE_RESPONSE", async () => {
  const clock = createVirtualClock();
  clock.install();
  try {
    const pages = FL.parseImage(makeSyntheticFirmware72());
    const uid = FL.uid14(SYNTH_MOD_ID_HEX);

    // A) Default 3 tries (2000ms x 3 + 300ms grace): 1st request answered once at 2150ms -> arrives during try 2
    const link3 = new BootV100MockLink({ prepareBehavior: "late_reply", prepareLateDelayMs: 2150, writeDelayMs: 0, statusDelayMs: 5 });
    await link3.open();
    const st3 = link3.readStatus(); await clock.runUntilIdle(); await st3;
    let prepOkInfo = null;
    const f3 = FL.flashPages(link3, pages, uid, { now: () => Date.now(), onPrepareOk: info => { prepOkInfo = info; } });
    await clock.runUntilIdle();
    await f3;
    const d3 = link3.diagnostics.find(d => d.cmd === 0x55);
    assert.equal(d3.outcome, "ok");
    assert.equal(d3.receivedDuringAttempt, 2);
    assert.deepEqual(d3.priorTimedOutAttempts, [1]);
    assert.equal(d3.replyMatchedAfterPriorTimeout, true);
    assert.equal(d3.txOriginAttribution, "same_request_retry_attempt_ambiguous");
    assert.equal(d3.originProofLimit, "protocol_lacks_sequence_id");
    assert.ok(typeof d3.receivedAtMs === "number");
    assert.ok(prepOkInfo && prepOkInfo.diagnostics === d3);

    // B) 1-try control: same 2150ms reply -> PREPARE_LATE_RESPONSE, 0 start/page calls
    const link1 = new BootV100MockLink({ prepareBehavior: "late_reply", prepareLateDelayMs: 2150, writeDelayMs: 0, statusDelayMs: 5 });
    await link1.open();
    const st1 = link1.readStatus(); await clock.runUntilIdle(); await st1;
    let err1 = null;
    const f1 = FL.flashPages(link1, pages, uid, { prepareTries: 1, now: () => Date.now() }).catch(e => { err1 = e; });
    await clock.runUntilIdle();
    await f1;
    assert.ok(err1);
    assert.equal(err1.code, FL.FLASH_ERRORS.PREPARE_LATE_RESPONSE);
    assert.equal(err1.diagnostics.lateDelayAfterFinalTimeoutMs, 150);
    assert.equal(err1.diagnostics.lateDelayAfterFirstTimeoutMs, 150);
    assert.equal(link1.internal.startReceivedCount, 0);
    assert.equal(link1.internal.pagesWritten, 0);
  } finally {
    clock.uninstall();
  }
});

await test("S3.2: default 3-try Prepare with 6190ms delayed reply records BOTH +190ms after final timeout and +4190ms after first timeout; 0 start/page calls", async () => {
  const clock = createVirtualClock();
  clock.install();
  try {
    const link = new BootV100MockLink({ prepareBehavior: "late_reply", prepareLateDelayMs: 6190, writeDelayMs: 0, statusDelayMs: 5 });
    await link.open();
    const stP = link.readStatus(); await clock.runUntilIdle(); await stP;

    const pages = FL.parseImage(makeSyntheticFirmware72());
    const uid = FL.uid14(SYNTH_MOD_ID_HEX);
    let err = null;
    const fP = FL.flashPages(link, pages, uid, { now: () => Date.now() }).catch(e => { err = e; });
    await clock.runUntilIdle();
    await fP;
    assert.ok(err);
    assert.equal(err.code, FL.FLASH_ERRORS.PREPARE_LATE_RESPONSE);
    assert.equal(err.diagnostics.lateResponse, true);
    assert.equal(err.diagnostics.lateDelayAfterFinalTimeoutMs, 190);
    assert.equal(err.diagnostics.lateDelayAfterFirstTimeoutMs, 4190);
    assert.equal(err.diagnostics.txOriginAttribution, "ambiguous_after_retry");
    assert.equal(link.internal.startReceivedCount, 0);
    assert.equal(link.internal.pagesWritten, 0);
  } finally {
    clock.uninstall();
  }
});

await test("S3.3: processed-then-dropped vs never-processed remain identical PREPARE_TIMEOUT in app diagnostics (0 start/page calls)", async () => {
  const clock = createVirtualClock();
  clock.install();
  try {
    const pages = FL.parseImage(makeSyntheticFirmware72());
    const uid = FL.uid14(SYNTH_MOD_ID_HEX);
    const run = async behavior => {
      const link = new BootV100MockLink({ prepareBehavior: behavior, writeDelayMs: 0, statusDelayMs: 5 });
      await link.open();
      const stP = link.readStatus(); await clock.runUntilIdle(); await stP;
      let err = null;
      const fP = FL.flashPages(link, pages, uid, { now: () => Date.now() }).catch(e => { err = e; });
      await clock.runUntilIdle();
      await fP;
      return { link, err };
    };
    const dropped = await run("accept_drop_reply");
    const ignored = await run("ignore_no_process");
    // Ground truth differs internally
    assert.equal(dropped.link.internal.prepareProcessed, true);
    assert.equal(ignored.link.internal.prepareProcessed, false);
    // App observation is identical and never infers internal processing
    assert.equal(dropped.err.code, FL.FLASH_ERRORS.PREPARE_TIMEOUT);
    assert.equal(ignored.err.code, FL.FLASH_ERRORS.PREPARE_TIMEOUT);
    assert.equal(dropped.err.diagnostics.txOriginAttribution, "unobserved");
    assert.equal(ignored.err.diagnostics.txOriginAttribution, "unobserved");
    assert.equal(dropped.link.internal.startReceivedCount, 0);
    assert.equal(ignored.link.internal.startReceivedCount, 0);
    assert.equal(dropped.link.internal.pagesWritten, 0);
    assert.equal(ignored.link.internal.pagesWritten, 0);
  } finally {
    clock.uninstall();
  }
});

// ---------------------------------------------------------------- Section 3: Real WebLink event path + Reconnect isolation
await test("S3.4: real WebLink + fake GATT handles 20B/240B normal, early-before-write-resolves, split notify, and blocks follow-up on silent/reject/corrupt/disconnect/post-disconnect", async () => {
  const clock = createVirtualClock();
  clock.install();
  try {
    const pages = FL.parseImage(makeBin(2));
    const uid = FL.uid14(SYNTH_MOD_ID_HEX);

    for (const chunk of [20, 240]) {
      for (const mode of ["normal", "early_before_write_resolve", "split_notify"]) {
        const sentCmds = [];
        const rxDec = new BLE.Decoder();
        const { chr, emitNotify } = createFakeGattChr({
          onWrite: async part => {
            for (const fr of rxDec.feed(part, Date.now())) {
              sentCmds.push(fr.cmd);
              const reply = BLE.encode(fr.cmd, Uint8Array.of(0));
              if (mode === "early_before_write_resolve") {
                // Reply arrives BEFORE writeValueWithResponse promise resolves!
                emitNotify(reply);
                await new Promise(r => setTimeout(r, 5));
              } else if (mode === "split_notify") {
                setTimeout(() => emitNotify(reply.slice(0, 3)), 2);
                setTimeout(() => emitNotify(reply.slice(3)), 4);
              } else {
                setTimeout(() => emitNotify(reply), 2);
              }
            }
          },
        });
        const link = new BLE.WebLink();
        link.chunk = chunk;
        const device = {
          name: "TSL6-BOOT", id: `wl-${chunk}-${mode}`,
          gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
          addEventListener() {}, removeEventListener() {},
        };
        const oP = link.open({ device }); await clock.runUntilIdle(); await oP;
        const fP = FL.flashPages(link, pages, uid, { now: () => Date.now() });
        await clock.runUntilIdle();
        await fP;
        assert.deepEqual(sentCmds, [0x55, 0x53, 0x57, 0x57, 0x45], `${chunk}/${mode}`);
        const d55 = link.diagnostics.find(d => d.cmd === 0x55);
        assert.equal(d55.outcome, "ok");
        if (mode === "early_before_write_resolve") {
          assert.equal(d55.attempts[0].writeCompletedBeforeReply, false);
        } else {
          assert.equal(d55.attempts[0].writeCompletedBeforeReply, true);
        }
        if (mode === "split_notify") assert.equal(d55.attempts[0].rawNotifyDelta, 2);
      }
    }

    // Failure modes on WebLink must produce 0 follow-up 0x53 / 0x57 calls
    for (const [mode, expectedCode] of [
      ["silent", FL.FLASH_ERRORS.PREPARE_TIMEOUT],
      ["reject", FL.FLASH_ERRORS.PREPARE_REJECTED],
      ["corrupt", FL.FLASH_ERRORS.PREPARE_INVALID_RESPONSE],
      ["disconnect", FL.FLASH_ERRORS.BLE_DISCONNECTED],
    ]) {
      const sentCmds = [];
      const rxDec = new BLE.Decoder();
      const discHandlers = new Set();
      let gattUp = true;
      const { chr, emitNotify } = createFakeGattChr({
        onWrite: async part => {
          for (const fr of rxDec.feed(part, Date.now())) {
            sentCmds.push(fr.cmd);
            if (mode === "reject") setTimeout(() => emitNotify(BLE.encode(0x55, Uint8Array.of(1))), 2);
            else if (mode === "corrupt") {
              const bad = BLE.encode(0x55, Uint8Array.of(0));
              bad[bad.length - 1] ^= 0xff;
              setTimeout(() => emitNotify(bad), 2);
            } else if (mode === "disconnect") {
              setTimeout(() => {
                gattUp = false;
                for (const fn of discHandlers) fn();
                // Post-disconnect reply MUST be ignored
                emitNotify(BLE.encode(0x55, Uint8Array.of(0)));
              }, 5);
            }
          }
        },
      });
      const link = new BLE.WebLink();
      link.chunk = 20;
      const device = {
        name: "TSL6-BOOT", id: `wl-fail-${mode}`,
        gatt: { get connected() { return gattUp; }, async connect() { gattUp = true; return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
        addEventListener(ev, fn) { if (ev === "gattserverdisconnected") discHandlers.add(fn); },
        removeEventListener(ev, fn) { if (ev === "gattserverdisconnected") discHandlers.delete(fn); },
      };
      const oP = link.open({ device }); await clock.runUntilIdle(); await oP;
      let err = null;
      const fP = FL.flashPages(link, pages, uid, { now: () => Date.now() }).catch(e => { err = e; });
      await clock.runUntilIdle();
      await fP;
      assert.ok(err, `expected error for ${mode}`);
      assert.equal(err.code, expectedCode, `mode=${mode}`);
      assert.equal(sentCmds.includes(0x53), false, `${mode}: must not send 0x53`);
      assert.equal(sentCmds.includes(0x57), false, `${mode}: must not send 0x57`);
    }
  } finally {
    clock.uninstall();
  }
});

await test("S3.5: WebLink reconnect isolates listeners, decoder buffer, waiters, and lateTrackers (both same chr and new chr)", async () => {
  // Case A: browser returns the SAME characteristic object on reconnect
  {
    const { chr, listeners, emitNotify } = createFakeGattChr();
    const link = new BLE.WebLink();
    const device = {
      name: "TSL6-BOOT", id: "reconn-same",
      gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
      addEventListener() {}, removeEventListener() {},
    };
    await link.open({ device });
    assert.equal(listeners.size, 1);

    // Leave partial frame + late tracker in session 1
    const full = BLE.encode(0x55, Uint8Array.of(0));
    emitNotify(full.slice(0, 2));
    assert.equal(link.decoder.buf.length, 2);
    let staleLateFired = 0;
    link.on("late-reply", () => { staleLateFired++; });
    link._lateTrackers.push({ cmds: [0x55], accept: null, sessionId: link._sessionId, firstTimedOutAt: Date.now(), finalTimedOutAt: Date.now(), lateWindowMs: 5000, attempt: {}, reqDiag: { attempts: [{}] } });

    link.dropLink();
    assert.equal(link.decoder.buf.length, 0);
    assert.equal(link._lateTrackers.length, 0);
    // Late notify while disconnected must be ignored
    emitNotify(full);
    assert.equal(link.rawCount, 1); // unchanged from session 1's 1 partial notify

    // Reconnect reusing same chr
    await link.reconnect();
    assert.equal(listeners.size, 1, "must not duplicate characteristicvaluechanged listener on same chr");
    assert.equal(link.rawCount, 0);
    emitNotify(full);
    assert.equal(link.rawCount, 1, "single notify must be counted once");
    assert.equal(staleLateFired, 0, "session 1 late tracker must not fire in session 2");
  }

  // Case B: browser returns a NEW characteristic object on reconnect
  {
    const c1 = createFakeGattChr();
    const c2 = createFakeGattChr();
    let curChr = c1.chr;
    const link = new BLE.WebLink();
    const device = {
      name: "TSL6-BOOT", id: "reconn-new",
      gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [curChr]; } }; } }; }, disconnect() {} },
      addEventListener() {}, removeEventListener() {},
    };
    await link.open({ device });
    assert.equal(c1.listeners.size, 1);
    link.dropLink();

    curChr = c2.chr;
    await link.reconnect();
    assert.equal(c1.listeners.size, 0, "old chr listener must be removed");
    assert.equal(c2.listeners.size, 1);
    // Firing on old chr must not affect session 2
    c1.emitNotify(BLE.encode(0x55, Uint8Array.of(0)));
    assert.equal(link.rawCount, 0);
    c2.emitNotify(BLE.encode(0x55, Uint8Array.of(0)));
    assert.equal(link.rawCount, 1);

    // retire() marks pending waiters as disconnected
    let retiredResult = "unset";
    const w = { cmds: [0x55], accept: null, resolve: v => { retiredResult = v; }, disconnected: false, sessionId: link._sessionId };
    link.waiters.push(w);
    link.retire();
    assert.equal(w.disconnected, true);
    assert.equal(retiredResult, null);
    assert.equal(c2.listeners.size, 0);
  }
});

// ---------------------------------------------------------------- Section 3.6: Sanitized diagnostics export
await test("S3.6: external diagnostics export excludes device ID, MAC, VIN, password, and raw TX/RX payloads; marks absent values 'unobserved'", async () => {
  const clock = createVirtualClock();
  clock.install();
  try {
    const fakeModHex = "A1B2C3D4E5F60718293A4B5C";
    const fakeVin = "5YJ3E1EA1NF000999";
    const fakePw = "S3cr";
    const status76 = new Uint8Array(76);
    status76[3] = 0x01;
    status76.set(FL.uid14(fakeModHex), 4);
    status76.set(Uint8Array.from(fakePw, c => c.charCodeAt(0)), 36);
    status76[40] = 1;
    status76.set(Uint8Array.from(fakeVin, c => c.charCodeAt(0)), 41);

    const { chr, emitNotify } = createFakeGattChr({
      onWrite: async part => {
        if (part[2] === 0xa0) setTimeout(() => emitNotify(BLE.encode(0xa0, status76)), 5);
        else if (part[2] === 0xa8) setTimeout(() => emitNotify(BLE.encode(0xa8, Uint8Array.of(1))), 5);
      },
    });
    const link = new BLE.WebLink();
    const device = {
      name: "TSL6-AA:BB:CC:DD:EE:FF",
      id: "SECRET_DEVICE_ID_12345",
      gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
      addEventListener() {}, removeEventListener() {},
    };
    const oP = link.open({ device }); await clock.runUntilIdle(); await oP;
    const sP = link.readStatus(); await clock.runUntilIdle(); await sP;
    const pP = link.sendPassword(fakePw); await clock.runUntilIdle(); await pP;

    const exported = buildDiagnosticsExport(link);
    const jsonText = JSON.stringify(exported);
    const statusHex = Buffer.from(status76).toString("hex");
    for (const secret of [
      "SECRET_DEVICE_ID_12345",
      "AA:BB:CC:DD:EE:FF",
      fakeModHex,
      fakeModHex.toLowerCase(),
      fakeVin,
      Buffer.from(fakeVin).toString("hex"),
      fakePw,
      Buffer.from(fakePw).toString("hex"),
      statusHex.slice(0, 32),
      "replyPayloadHex",
      "unexpectedPayloads",
      "latePayloadHex",
    ]) {
      assert.equal(jsonText.includes(secret), false, `diagnostics export leaked: ${secret}`);
    }
    assert.equal(exported.schema, "tsl6-prepare-diagnostics-v2.7.1");
    assert.equal(exported.requests.length, 2);
    assert.equal(exported.requests[0].lateResponseMs, "unobserved");
    assert.equal(exported.requests[0].attempts[0].replyPayloadLength, 76);
  } finally {
    clock.uninstall();
  }
});

// ---------------------------------------------------------------- Section 3.7: WebLink -> firmware.js UI Prepare vs Write separation
await test("S3.7: firmware.js UI separates Prepare confirmation from Firmware write status on both normal and failed WebLink paths", async () => {
  const cachedSecuredPath = path.join(os.homedir(), ".local", "share", "tsl6-webble", "secured", FL.SECURED_SHA, "runtime-nokey.bin");
  if (!fs.existsSync(cachedSecuredPath)) {
    console.log("  (skip S3.7 UI known-build check: local secured cache absent)");
    return;
  }
  const clock = createVirtualClock();
  clock.install();
  try {
    APP.go("firmware");
    const fileIn = pageEl.querySelector("input[type=file]");
    const flashBtn = pageEl.querySelector("[data-id=fw-flash]");
    const confirmBox = pageEl.querySelector("[data-id=fw-confirm]");
    const prepOut = pageEl.querySelector("[data-id=fw-prepare-status]");
    const msgOut = pageEl.querySelector("[data-id=fw-msg]");

    // Load known verified Secured image via local file picker (never transmitting real page bytes: fake GATT rejects 0x53)
    const secBytes = new Uint8Array(fs.readFileSync(cachedSecuredPath));
    fileIn.files = [{ name: "runtime-nokey.bin", arrayBuffer: async () => secBytes.buffer.slice(secBytes.byteOffset, secBytes.byteOffset + secBytes.byteLength) }];
    fileIn.dispatchEvent({ type: "change", target: fileIn });
    await clock.runUntilIdle();

    // Case 1: Real WebLink + fake GATT (0x55 OK, 0x53 rejected -> 0 real page bytes sent) -> Prepare OK shown separately from Firmware write status
    {
      const sentCmds = [];
      const rxDec = new BLE.Decoder();
      const { chr, emitNotify } = createFakeGattChr({
        onWrite: async part => {
          for (const fr of rxDec.feed(part, Date.now())) {
            sentCmds.push(fr.cmd);
            const code = fr.cmd === 0x53 ? 0xff : 0x00;
            setTimeout(() => emitNotify(BLE.encode(fr.cmd, Uint8Array.of(code))), 2);
          }
        },
      });
      const link = new BLE.WebLink();
      link.chunk = 20;
      const device = {
        name: "TSL6-BOOT", id: "ui-wl-ok",
        gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
        addEventListener() {}, removeEventListener() {},
      };
      const oP = link.open({ device }); await clock.runUntilIdle(); await oP;
      link.boot = bootStatus18(SYNTH_MOD_ID_HEX);
      APP.S.link = link;
      APP.bus.dispatchEvent(new CustomEvent("boot", { detail: { link, payload: link.boot } }));
      confirmBox.checked = true;
      confirmBox.dispatchEvent({ type: "change", target: confirmBox });

      flashBtn.click();
      await clock.runUntilIdle();
      assert.deepEqual(sentCmds, [0x55, 0x53]);
      assert.match(prepOut.textContent, /Prepare \(0x55\): OK/);
      assert.match(msgOut.textContent, /0x53 start failed/);
    }

    // Case 2: Real WebLink + silent fake GATT -> Prepare FAILED shown separately, 0 start/page calls
    {
      const sentCmds = [];
      const rxDec = new BLE.Decoder();
      const { chr } = createFakeGattChr({
        onWrite: async part => {
          for (const fr of rxDec.feed(part, Date.now())) sentCmds.push(fr.cmd);
        },
      });
      const link = new BLE.WebLink();
      link.chunk = 20;
      const device = {
        name: "TSL6-BOOT", id: "ui-wl-silent",
        gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
        addEventListener() {}, removeEventListener() {},
      };
      const oP = link.open({ device }); await clock.runUntilIdle(); await oP;
      link.boot = bootStatus18(SYNTH_MOD_ID_HEX);
      APP.S.link = link;
      APP.bus.dispatchEvent(new CustomEvent("boot", { detail: { link, payload: link.boot } }));
      confirmBox.checked = true;
      confirmBox.dispatchEvent({ type: "change", target: confirmBox });

      flashBtn.click();
      await clock.runUntilIdle();
      assert.deepEqual(sentCmds, [0x55, 0x55, 0x55]);
      assert.match(prepOut.textContent, /Prepare \(0x55\): FAILED \(PREPARE_TIMEOUT\) — firmware write not started/);
      assert.match(msgOut.textContent, /\[PREPARE_TIMEOUT\]/);
    }
  } finally {
    clock.uninstall();
  }
});

console.log(`all ${n} v2.7.1 regression tests passed`);
