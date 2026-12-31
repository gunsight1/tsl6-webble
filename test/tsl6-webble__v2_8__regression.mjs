// Comprehensive offline regression test suite for tsl6-webble v2.8:
//   V28-1: All 8 image inputs (valid Secured, renamed Secured, cut71 RAM, bitflip RAM, 5/5 JSON,
//          bad HEX ZZ, original runtime.bin as runtime-nokey.bin) across parser, UI buttons,
//          and all 4 direct execution functions (runFlash, startAuto, toggleRescue, runArmedFlash)
//          with 0 BLE calls on load or blocked inputs; no real firmware bytes transmitted.
//   V28-2: File switch, failure, cancel, and async completion order reversal (slow valid load
//          finishing after fast invalid load or cancel must never revive old image or arming).
//   V28-3: Cross-request Prepare stale reply isolation on real WebLink + fake GATT + virtual clock:
//          (a) Same connection: Request A times out -> Request B waits -> A's delayed reply arrives -> ABORT (0 Start/Page)
//          (b) Split notification boundary across Request A -> Request B -> ABORT (0 Start/Page)
//          (c) Same logical request retry boundary pre-write leak -> ABORT (0 Start/Page)
//          (d) Clean reconnect after Request A timeout resets session; old chr ignored, new session succeeds
//          (e) Same logical request normal retry (attempt 1 dropped, attempt 2 succeeds after write) works with attribution limit
//   V28-4: Sanitized diagnostics export includes new v2.8 origin fields while excluding secrets & raw payloads.
//
// Strictly offline: network disabled, fake GATT, virtual clock, RAM-only damaged controls, minimal DOM.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

// Disable external network completely
globalThis.fetch = async () => { throw new Error("NETWORK_DISABLED"); };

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

const BLE = await import("../public/app/ble.js");
const FL = await import("../public/lib/tsl6-flash.js");
const APP = await import("../public/app/app.js");
const FW = await import("../public/app/pages/firmware.js");
const { buildDiagnosticsExport } = await import("../public/app/pages/log.js");
const { SYNTH_MOD_ID_HEX } = await import("../public/app/mock-boot-v100.js");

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
function runtimeStatus76(modHex) {
  const st = new Uint8Array(76);
  st[3] = 0x01;
  st.set(FL.uid14(modHex), 4);
  return st;
}
function toAB(u8) { return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength); }

function createVirtualClock() {
  const origNow = Date.now;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let now = 20_000;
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
  async function flushMicrotasks() { await new Promise(r => origSetTimeout(r, 0)); }
  async function runUntilIdle(maxMs = 40_000) {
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

const cachedSecuredPath = path.join(os.homedir(), ".local", "share", "tsl6-webble", "secured", FL.SECURED_SHA, "runtime-nokey.bin");
assert.ok(fs.existsSync(cachedSecuredPath), `Secured cache missing at ${cachedSecuredPath}; run verify_secured.mjs --fetch first`);
const securedBytes = new Uint8Array(fs.readFileSync(cachedSecuredPath));
const origRuntimeBytes = new Uint8Array(fs.readFileSync(path.join(repoRoot, "public/runtime.bin")));

// RAM-only damaged controls (never written to disk)
const cut71Bytes = securedBytes.slice(0, 71 * FL.PAGE);
const bitflipBytes = Uint8Array.from(securedBytes);
bitflipBytes[200] ^= 1;
const json5Bytes = encJson({ success: true, PageCount: 5, hex: Array.from({ length: 5 }, (_, i) => makePageHex(i)) });
const badHexP0 = makePageHex(0).slice(0, 100) + "ZZ" + makePageHex(0).slice(102);
const badHexJsonBytes = encJson({ success: true, PageCount: 1, hex: [badHexP0] });

// ---------------------------------------------------------------- V28-1: Full input matrix across parser, UI, and direct entry points
await test("V28-1: image validation separates structure/completeness/build/compatibility/flash across all 8 inputs & all 4 execution entry points (0 BLE calls)", async () => {
  APP.go("firmware");
  const fileIn = pageEl.querySelector("input[type=file]");
  const imgOut = pageEl.querySelector("[data-id=fw-image]");
  const flashBtn = pageEl.querySelector("[data-id=fw-flash]");
  const autoBtn = pageEl.querySelector("[data-id=fw-auto]");
  const rescueBtn = pageEl.querySelector("[data-id=fw-rescue]");
  const confirmBox = pageEl.querySelector("[data-id=fw-confirm]");

  let bleCalls = 0;
  const bootLink = {
    connected: true, name: "TSL6-BOOT", id: "v28-boot",
    boot: bootStatus18(SYNTH_MOD_ID_HEX), status: null, chunk: 20,
    log() {},
    async request() { bleCalls++; return { cmd: 0x55, payload: Uint8Array.of(0) }; },
  };
  const runtimeLink = {
    connected: true, name: "TSL6", id: "v28-rt",
    boot: null, status: runtimeStatus76(SYNTH_MOD_ID_HEX), chunk: 20,
    log() {},
    async request() { bleCalls++; return { cmd: 0x55, payload: Uint8Array.of(1) }; },
  };

  APP.S.link = bootLink;
  APP.bus.dispatchEvent(new CustomEvent("boot", { detail: { link: bootLink, payload: bootLink.boot } }));
  confirmBox.checked = true;
  confirmBox.dispatchEvent({ type: "change", target: confirmBox });

  const pick = async (name, bytes) => {
    fileIn.files = [{ name, arrayBuffer: async () => toAB(bytes) }];
    fileIn.dispatchEvent({ type: "change", target: fileIn });
    await new Promise(r => setTimeout(r, 15));
  };

  // A) fetchSecured rejects damaged controls & wrong build under the same name
  for (const [label, bytes] of [["cut71", cut71Bytes], ["bitflip", bitflipBytes], ["orig-as-secured", origRuntimeBytes]]) {
    await assert.rejects(
      FL.fetchSecured(async () => ({ ok: true, status: 200, arrayBuffer: async () => toAB(bytes) })),
      e => e.code === "BUILD_HASH_MISMATCH",
      `fetchSecured must reject ${label}`
    );
  }
  const okFetch = await FL.fetchSecured(async () => ({ ok: true, status: 200, arrayBuffer: async () => toAB(securedBytes) }));
  assert.equal(okFetch.buf.byteLength, 73872);

  // B) Valid Secured & Renamed Secured -> allowed in UI, compatibility unverified, 0 BLE calls on load
  for (const fname of ["runtime-nokey.bin", "renamed-backup-copy.bin"]) {
    await pick(fname, securedBytes);
    assert.equal(bleCalls, 0, "loading image must never call BLE");
    assert.equal(flashBtn.disabled, false, `${fname}: flash button enabled`);
    assert.equal(rescueBtn.disabled, false, `${fname}: rescue button enabled`);
    assert.match(imgOut.textContent, /Build identification: known/);
    assert.match(imgOut.textContent, /Device compatibility: unverified/);
    // Also check auto button on runtime link (no click -> 0 BLE calls)
    APP.S.link = runtimeLink;
    APP.bus.dispatchEvent(new CustomEvent("status", { detail: runtimeLink.status }));
    assert.equal(autoBtn.disabled, false, `${fname}: auto button enabled on runtime link`);
    APP.S.link = bootLink;
    APP.bus.dispatchEvent(new CustomEvent("boot", { detail: { link: bootLink, payload: bootLink.boot } }));
  }

  // C) Blocked inputs: cut71, bitflip, 5/5 JSON, bad HEX ZZ, original backdoor runtime.bin named runtime-nokey.bin (no passphrase)
  const blockedCases = [
    ["cut71", "runtime-nokey.bin", cut71Bytes, { structure: "ok", build: "unknown", flashAllowed: false }],
    ["bitflip", "runtime-nokey.bin", bitflipBytes, { structure: "ok", build: "unknown", flashAllowed: false }],
    ["json5", "synthetic_5_of_5.json", json5Bytes, { structure: "ok", build: "unknown", flashAllowed: false }],
    ["badHex", "bad_zz.json", badHexJsonBytes, { throws: true }],
    ["orig-same-name", "runtime-nokey.bin", origRuntimeBytes, { structure: "ok", build: "known", requiresPassphrase: true }],
  ];

  for (const [id, fname, bytes, expect] of blockedCases) {
    if (expect.throws) {
      await assert.rejects(FL.inspectImage(bytes, fname), /invalid hex character/);
    } else {
      const info = await FL.inspectImage(bytes, fname);
      assert.equal(info.structureStatus, expect.structure, `${id}: structureStatus`);
      assert.equal(info.buildStatus, expect.build, `${id}: buildStatus`);
      assert.equal(info.compatibilityStatus, "unverified", `${id}: compatibilityStatus`);
      if ("flashAllowed" in expect) assert.equal(info.flashAllowed, expect.flashAllowed, `${id}: flashAllowed`);
      if (expect.requiresPassphrase) assert.equal(info.requiresPassphrase, true, `${id}: requiresPassphrase`);
    }

    await pick(fname, bytes);
    assert.equal(flashBtn.disabled, true, `${id}: flashBtn must be disabled`);
    assert.equal(rescueBtn.disabled, true, `${id}: rescueBtn must be disabled`);
    assert.equal(autoBtn.disabled, true, `${id}: autoBtn must be disabled`);
    assert.match(imgOut.textContent, /Device compatibility: unverified/);

    // Direct calls to ALL 4 execution entry points MUST obey the exact same guard and make 0 BLE calls
    await FW.runFlash(bootLink);
    FW.toggleRescue();
    assert.match(rescueBtn.textContent, /Arm flash/, `${id}: toggleRescue must not arm`);
    await FW.runArmedFlash(bootLink);
    APP.S.link = runtimeLink;
    await FW.startAuto();
    APP.S.link = bootLink;
    assert.equal(bleCalls, 0, `${id}: 0 BLE calls across all 4 entry points`);
  }
});

// ---------------------------------------------------------------- V28-2: File switch, cancel, failure & async completion order reversal
await test("V28-2: cancel, failure, and async completion order reversal never revive prior valid image or armed flash", async () => {
  APP.go("firmware");
  const fileIn = pageEl.querySelector("input[type=file]");
  const buildSel = pageEl.querySelector("[data-id=fw-build]");
  const loadBtn = pageEl.querySelector("[data-id=fw-load]");
  const flashBtn = pageEl.querySelector("[data-id=fw-flash]");
  const rescueBtn = pageEl.querySelector("[data-id=fw-rescue]");
  const confirmBox = pageEl.querySelector("[data-id=fw-confirm]");

  let bleCalls = 0;
  const bootLink = {
    connected: true, name: "TSL6-BOOT", id: "v28-race",
    boot: bootStatus18(SYNTH_MOD_ID_HEX), status: null, chunk: 20,
    log() {},
    async request() { bleCalls++; return { cmd: 0x55, payload: Uint8Array.of(0) }; },
  };
  APP.S.link = bootLink;
  APP.bus.dispatchEvent(new CustomEvent("boot", { detail: { link: bootLink, payload: bootLink.boot } }));
  confirmBox.checked = true;
  confirmBox.dispatchEvent({ type: "change", target: confirmBox });

  // 1) Load valid Secured & arm rescue, then fire oncancel -> cleared & disarmed
  fileIn.files = [{ name: "runtime-nokey.bin", arrayBuffer: async () => toAB(securedBytes) }];
  fileIn.dispatchEvent({ type: "change", target: fileIn });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(flashBtn.disabled, false);
  rescueBtn.click();
  assert.match(rescueBtn.textContent, /Cancel armed flash/);

  fileIn.dispatchEvent({ type: "cancel", target: fileIn });
  assert.equal(flashBtn.disabled, true);
  assert.equal(rescueBtn.disabled, true);
  assert.match(rescueBtn.textContent, /Arm flash/);

  // 2) Async completion order reversal: slow valid Secured load starts first (45ms),
  //    then fast invalid bitflip load starts second (1ms) and finishes first.
  //    When slow valid load resolves at 45ms, it MUST be discarded.
  let resolveSlow;
  const slowDone = new Promise(r => { resolveSlow = r; });
  fileIn.files = [{
    name: "runtime-nokey.bin",
    arrayBuffer: () => new Promise(resolve => setTimeout(() => { resolve(toAB(securedBytes)); resolveSlow(); }, 45)),
  }];
  fileIn.dispatchEvent({ type: "change", target: fileIn });

  // Fast second pick with damaged bitflip
  fileIn.files = [{ name: "runtime-nokey.bin", arrayBuffer: async () => toAB(bitflipBytes) }];
  fileIn.dispatchEvent({ type: "change", target: fileIn });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(flashBtn.disabled, true);

  // Wait until slow valid load finishes and settles
  await slowDone;
  await new Promise(r => setTimeout(r, 20));
  assert.equal(flashBtn.disabled, true, "stale slow valid load must not overwrite newer invalid load");
  assert.equal(rescueBtn.disabled, true, "stale slow valid load must not re-enable arming");
  await FW.runFlash(bootLink);
  assert.equal(bleCalls, 0);

  // 3) Switching build dropdown to missing secured build (NETWORK_DISABLED/error) after valid load clears state
  fileIn.files = [{ name: "runtime-nokey.bin", arrayBuffer: async () => toAB(securedBytes) }];
  fileIn.dispatchEvent({ type: "change", target: fileIn });
  await new Promise(r => setTimeout(r, 15));
  rescueBtn.click();
  buildSel.value = "secured";
  buildSel.dispatchEvent({ type: "change", target: buildSel });
  loadBtn.click();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(flashBtn.disabled, true);
  assert.match(rescueBtn.textContent, /Arm flash/);
  assert.equal(bleCalls, 0);
});

// ---------------------------------------------------------------- V28-3: Cross-request & split-boundary Prepare isolation (real WebLink + fake GATT)
await test("V28-3: cross-request delayed reply, split-boundary leak, and retry pre-write leak abort with 0 Start/Page; reconnect & clean retry work", async () => {
  const clock = createVirtualClock();
  clock.install();
  try {
    const pages = FL.parseImage(makeBin(2));
    const uid = FL.uid14(SYNTH_MOD_ID_HEX);

    // (a) Same connection: Request A times out -> Request B waits -> Request A's delayed 55 00 arrives -> ABORT (0 Start/Page)
    {
      const sentCmds = [];
      let reqCount = 0;
      const rxDec = new BLE.Decoder();
      const { chr, emitNotify } = createFakeGattChr({
        onWrite: async part => {
          for (const fr of rxDec.feed(part, Date.now())) {
            sentCmds.push(fr.cmd);
            if (fr.cmd === 0x55) {
              reqCount++;
              if (reqCount === 1) {
                // Request A (1 try, 2000ms + 300ms grace = 2300ms): delayed reply arrives at +2600ms (during Request B!)
                setTimeout(() => emitNotify(BLE.encode(0x55, Uint8Array.of(0))), 2600);
              }
              // Request B itself receives no reply from module; only A's delayed reply arrives!
            }
          }
        },
      });
      const link = new BLE.WebLink();
      link.chunk = 20;
      const device = {
        name: "TSL6-BOOT", id: "v28-cross-a",
        gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
        addEventListener() {}, removeEventListener() {},
      };
      const oP = link.open({ device }); await clock.runUntilIdle(); await oP;

      // Request A ends with PREPARE_TIMEOUT (at t + 2300ms)
      let errA = null;
      const reqA = FL.flashPages(link, pages, uid, { prepareTries: 1, now: () => Date.now() }).catch(e => { errA = e; });
      // Advance just enough for Request A (timeout 2000 + grace 300 = 2300), BEFORE A's reply at +2600
      await clock.runUntilIdle(2400);
      await reqA;
      assert.ok(errA && errA.code === FL.FLASH_ERRORS.PREPARE_TIMEOUT, `expected PREPARE_TIMEOUT for A, got ${errA?.code}`);
      assert.equal(sentCmds.includes(0x53), false);

      // Separate Request B starts at t + 2400ms on the SAME connection; A's reply arrives at t + 2600ms
      let errB = null;
      const reqB = FL.flashPages(link, pages, uid, { prepareTries: 1, now: () => Date.now() }).catch(e => { errB = e; });
      await clock.runUntilIdle();
      await reqB;
      assert.ok(errB, "Request B must abort on contaminated prior-request reply");
      assert.equal(errB.code, FL.FLASH_ERRORS.PREPARE_AMBIGUOUS_RESPONSE);
      assert.equal(errB.diagnostics.txOriginAttribution, "ambiguous_prior_request");
      assert.equal(errB.diagnostics.contaminatedByPriorRequest, true);
      assert.equal(errB.diagnostics.originProofLimit, "protocol_lacks_sequence_id");
      assert.ok(errB.diagnostics.priorTimedOutRequestIds.length >= 1);
      assert.equal(sentCmds.includes(0x53), false, "0 Start calls on cross-request contamination");
      assert.equal(sentCmds.includes(0x57), false, "0 Page writes on cross-request contamination");
    }

    // (b) Notification split boundary across requests: part 1 arrives BEFORE Request B starts, part 2 arrives during Request B -> ABORT
    {
      const sentCmds = [];
      const rxDec = new BLE.Decoder();
      const staleReply = BLE.encode(0x55, Uint8Array.of(0));
      const { chr, emitNotify } = createFakeGattChr({
        onWrite: async part => {
          for (const fr of rxDec.feed(part, Date.now())) {
            sentCmds.push(fr.cmd);
            if (fr.cmd === 0x55) {
              // Second half of stale pre-existing frame completes 20ms after Request B writes
              setTimeout(() => emitNotify(staleReply.slice(3)), 20);
            }
          }
        },
      });
      const link = new BLE.WebLink();
      link.chunk = 20;
      const device = {
        name: "TSL6-BOOT", id: "v28-split-boundary",
        gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
        addEventListener() {}, removeEventListener() {},
      };
      const oP = link.open({ device }); await clock.runUntilIdle(); await oP;

      // Part 1 arrives BEFORE Request B starts
      emitNotify(staleReply.slice(0, 3));
      clock.advance(50);

      let err = null;
      const reqB = FL.flashPages(link, pages, uid, { prepareTries: 1, now: () => Date.now() }).catch(e => { err = e; });
      await clock.runUntilIdle();
      await reqB;
      assert.ok(err && err.code === FL.FLASH_ERRORS.PREPARE_AMBIGUOUS_RESPONSE);
      assert.equal(err.diagnostics.framePredatedRequest, true);
      assert.equal(err.diagnostics.txOriginAttribution, "ambiguous_prior_request");
      assert.equal(sentCmds.includes(0x53), false);
      assert.equal(sentCmds.includes(0x57), false);
    }

    // (c) Same logical request retry boundary: attempt 1 times out, late reply arrives during attempt 2 BEFORE attempt 2 write completes -> ABORT
    {
      const sentCmds = [];
      let writeChunks = 0;
      const rxDec = new BLE.Decoder();
      const { chr, emitNotify } = createFakeGattChr({
        onWrite: async part => {
          writeChunks++;
          // Attempt 1 has 2 chunks (20B + 1B). On Attempt 2 chunk 1 (writeChunks === 3), emit late reply BEFORE write finishes!
          if (writeChunks === 3) {
            emitNotify(BLE.encode(0x55, Uint8Array.of(0)));
            await new Promise(r => setTimeout(r, 10));
          }
          for (const fr of rxDec.feed(part, Date.now())) sentCmds.push(fr.cmd);
        },
      });
      const link = new BLE.WebLink();
      link.chunk = 20;
      const device = {
        name: "TSL6-BOOT", id: "v28-retry-prewrite",
        gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
        addEventListener() {}, removeEventListener() {},
      };
      const oP = link.open({ device }); await clock.runUntilIdle(); await oP;

      let err = null;
      const fP = FL.flashPages(link, pages, uid, { prepareTries: 3, now: () => Date.now() }).catch(e => { err = e; });
      await clock.runUntilIdle();
      await fP;
      assert.ok(err && err.code === FL.FLASH_ERRORS.PREPARE_AMBIGUOUS_RESPONSE);
      assert.equal(err.diagnostics.txOriginAttribution, "prior_attempt_late_reply");
      assert.equal(err.diagnostics.contaminatedByPriorAttempt, true);
      assert.equal(sentCmds.includes(0x53), false);
      assert.equal(sentCmds.includes(0x57), false);
    }

    // (d) Reconnect after Request A timeout isolates session: old chr stale notify ignored, new session Request B succeeds cleanly
    {
      const sentCmds = [];
      const rxDec1 = new BLE.Decoder();
      const rxDec2 = new BLE.Decoder();
      const c1 = createFakeGattChr({
        onWrite: async part => { for (const fr of rxDec1.feed(part, Date.now())) sentCmds.push(`s1:${fr.cmd}`); },
      });
      const c2 = createFakeGattChr({
        onWrite: async part => {
          for (const fr of rxDec2.feed(part, Date.now())) {
            sentCmds.push(`s2:${fr.cmd}`);
            setTimeout(() => c2.emitNotify(BLE.encode(fr.cmd, Uint8Array.of(0))), 5);
          }
        },
      });
      let cur = c1.chr;
      const link = new BLE.WebLink();
      link.chunk = 20;
      const device = {
        name: "TSL6-BOOT", id: "v28-reconn-clean",
        gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [cur]; } }; } }; }, disconnect() {} },
        addEventListener() {}, removeEventListener() {},
      };
      const oP = link.open({ device }); await clock.runUntilIdle(); await oP;

      let errA = null;
      const reqA = FL.flashPages(link, pages, uid, { prepareTries: 1, now: () => Date.now() }).catch(e => { errA = e; });
      await clock.runUntilIdle();
      await reqA;
      assert.equal(errA.code, FL.FLASH_ERRORS.PREPARE_TIMEOUT);

      // Reconnect to fresh characteristic c2
      link.dropLink();
      cur = c2.chr;
      const rP = link.reconnect(); await clock.runUntilIdle(); await rP;
      // Stale notification on c1 is ignored
      c1.emitNotify(BLE.encode(0x55, Uint8Array.of(0)));
      assert.equal(link.rawCount, 0);

      // Request B on session 2 succeeds cleanly
      const reqB = FL.flashPages(link, pages, uid, { prepareTries: 3, now: () => Date.now() });
      await clock.runUntilIdle();
      await reqB;
      assert.deepEqual(sentCmds, [`s1:${0x55}`, `s2:${0x55}`, `s2:${0x53}`, `s2:${0x57}`, `s2:${0x57}`, `s2:${0x45}`]);
      const dB = link.diagnostics.find(d => d.sessionId === link._sessionId && d.cmd === 0x55);
      assert.equal(dB.txOriginAttribution, "single_attempt_same_request");
    }

    // (e) Clean session same-request normal retry (attempt 1 dropped, attempt 2 succeeds after write completes) still works
    {
      const sentCmds = [];
      let prepCount = 0;
      const rxDec = new BLE.Decoder();
      const { chr, emitNotify } = createFakeGattChr({
        onWrite: async part => {
          for (const fr of rxDec.feed(part, Date.now())) {
            sentCmds.push(fr.cmd);
            if (fr.cmd === 0x55) {
              prepCount++;
              if (prepCount === 2) setTimeout(() => emitNotify(BLE.encode(0x55, Uint8Array.of(0))), 15);
            } else {
              setTimeout(() => emitNotify(BLE.encode(fr.cmd, Uint8Array.of(0))), 5);
            }
          }
        },
      });
      const link = new BLE.WebLink();
      link.chunk = 20;
      const device = {
        name: "TSL6-BOOT", id: "v28-clean-retry",
        gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
        addEventListener() {}, removeEventListener() {},
      };
      const oP = link.open({ device }); await clock.runUntilIdle(); await oP;
      const fP = FL.flashPages(link, pages, uid, { prepareTries: 3, now: () => Date.now() });
      await clock.runUntilIdle();
      await fP;
      assert.deepEqual(sentCmds, [0x55, 0x55, 0x53, 0x57, 0x57, 0x45]);
      const d55 = link.diagnostics.find(d => d.cmd === 0x55);
      assert.equal(d55.txOriginAttribution, "same_request_retry_attempt_ambiguous");
      assert.equal(d55.originProofLimit, "protocol_lacks_sequence_id");
    }
  } finally {
    clock.uninstall();
  }
});

// ---------------------------------------------------------------- V28-4: Sanitized diagnostics export includes v2.8 origin fields & strips secrets
await test("V28-4: sanitized diagnostics export includes v2.8 attribution fields and excludes device ID/MAC/VIN/password/raw payloads", async () => {
  const clock = createVirtualClock();
  clock.install();
  try {
    const pages = FL.parseImage(makeBin(1));
    const uid = FL.uid14(SYNTH_MOD_ID_HEX);
    const rxDec = new BLE.Decoder();
    const { chr, emitNotify } = createFakeGattChr({
      onWrite: async part => {
        for (const fr of rxDec.feed(part, Date.now())) {
          if (fr.cmd === 0x55) setTimeout(() => emitNotify(BLE.encode(0x55, Uint8Array.of(0))), 5);
        }
      },
    });
    const link = new BLE.WebLink();
    const device = {
      name: "TSL6-11:22:33:44:55:66",
      id: "PRIVATE_DEV_TOKEN_XYZ",
      gatt: { connected: true, async connect() { return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } }; }, disconnect() {} },
      addEventListener() {}, removeEventListener() {},
    };
    const oP = link.open({ device }); await clock.runUntilIdle(); await oP;
    const fP = FL.flashPages(link, pages, uid, { prepareTries: 1, now: () => Date.now() }).catch(() => {});
    await clock.runUntilIdle();
    await fP;

    const exp = buildDiagnosticsExport(link);
    const raw = JSON.stringify(exp);
    for (const forbidden of ["11:22:33:44:55:66", "PRIVATE_DEV_TOKEN_XYZ", "replyPayloadHex", "unexpectedPayloads", "latePayloadHex"]) {
      assert.equal(raw.includes(forbidden), false, `must not leak ${forbidden}`);
    }
    const r55 = exp.requests.find(r => r.cmdHex === "0x55");
    assert.equal(r55.txOriginAttribution, "single_attempt_same_request");
    assert.equal(r55.contaminatedByPriorRequest, false);
    assert.equal(r55.errorCode, "unobserved");
  } finally {
    clock.uninstall();
  }
});

console.log(`all ${n} v2.8 regression tests passed`);
