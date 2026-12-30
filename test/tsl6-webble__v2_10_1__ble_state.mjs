// Comprehensive offline tests for v2.10.1 BLE connection state model (7 states),
// step-by-step connection diagnostics, Device UI display, Bootloader Restart guard,
// notification start failure cleanup, status timeout, tab navigation persistence,
// disconnect reset, and reconnect session isolation.
// Usage: node --test test/tsl6-webble__v2_10_1__ble_state.mjs
import test from "node:test";
import assert from "node:assert/strict";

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
    if (k === "disabled") this.disabled = true;
    if (k === "hidden") this.hidden = true;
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
const toastEl = new FakeNode("div"); toastEl.setAttribute("id", "toast");
body.append(topEl, pageEl, tabsEl, toastEl);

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
let nextFakeDevice = null;
try {
  Object.defineProperty(globalThis, "navigator", {
    value: {
      userAgent: "NodeTest",
      bluetooth: {
        async requestDevice() {
          if (!nextFakeDevice) throw Object.assign(new Error("cancelled"), { name: "NotFoundError" });
          return nextFakeDevice;
        },
      },
    },
    configurable: true,
  });
} catch {}

const BLE = await import("../public/app/ble.js");
const APP = await import("../public/app/app.js");
await import("../public/app/pages/me.js");
await import("../public/app/pages/firmware.js");
const { buildDiagnosticsExport } = await import("../public/app/pages/log.js");
const { SYNTH_MOD_ID_HEX } = await import("../public/app/mock-boot-v100.js");

// Register minimal status/settings pages for tab navigation persistence test
APP.definePage("status", () => ({ el: new FakeNode("div"), title: { en: "Car", zh: "车辆" } }));
APP.definePage("settings", () => ({ el: new FakeNode("div"), title: { en: "Settings", zh: "设置" } }));

function bootStatus18(modHex = SYNTH_MOD_ID_HEX) {
  const id = Uint8Array.from(modHex.match(/../g).map(x => parseInt(x, 16)));
  return Uint8Array.from([0x00, 0x10, 0x10, 0x00, ...id, id[0], id[1]]);
}

function runtimeStatus76(authed = true) {
  const p = new Uint8Array(76);
  p[0] = 0; p[1] = 0x12; p[2] = 0x10; p[3] = 0x01;
  for (let i = 0; i < 12; i++) p[4 + i] = 0xa0 + i;
  p[16] = p[4]; p[17] = p[5];
  if (authed) {
    p[18] = 0x0c;
    p.set([0x31, 0x32, 0x33, 0x34], 36);
    p[40] = 1;
  }
  return p;
}

function makeFakeDevice({ name = "TSL6-BOOT", id = "fake-dev-1", failAt = null, onWrite = null } = {}) {
  const listeners = new Set();
  const discListeners = new Set();
  let gattConnected = false;
  let disconnectCalls = 0;
  const writtenCmds = [];
  const rxDec = new BLE.Decoder();

  const chr = {
    uuid: "0000fff1-0000-1000-8000-00805f9b34fb",
    properties: { write: true, notify: true },
    addEventListener(ev, fn) { if (ev === "characteristicvaluechanged") listeners.add(fn); },
    removeEventListener(ev, fn) { if (ev === "characteristicvaluechanged") listeners.delete(fn); },
    async startNotifications() {
      if (failAt === "notify_start") throw new Error("GATT Error: startNotifications failed");
    },
    async writeValueWithResponse(part) {
      for (const fr of rxDec.feed(Uint8Array.from(part), Date.now())) {
        writtenCmds.push(fr.cmd);
        if (onWrite) onWrite(fr, emitNotify);
      }
    },
  };

  function emitNotify(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    chr.value = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    for (const fn of [...listeners]) fn({ target: chr });
  }

  const device = {
    name,
    id,
    gatt: {
      get connected() { return gattConnected; },
      async connect() {
        if (failAt === "gatt_connect") throw new Error("GATT connect failed");
        gattConnected = true;
        return {
          async getPrimaryService() {
            if (failAt === "service_discovery") throw new Error("Primary service not found");
            return {
              async getCharacteristics() {
                if (failAt === "char_discovery") throw new Error("Characteristics failed");
                return [chr];
              },
            };
          },
        };
      },
      disconnect() {
        disconnectCalls++;
        if (gattConnected) {
          gattConnected = false;
          for (const fn of [...discListeners]) fn();
        }
      },
    },
    addEventListener(ev, fn) { if (ev === "gattserverdisconnected") discListeners.add(fn); },
    removeEventListener(ev, fn) { if (ev === "gattserverdisconnected") discListeners.delete(fn); },
  };

  return { device, chr, emitNotify, writtenCmds, getDisconnectCalls: () => disconnectCalls, isGattUp: () => gattConnected };
}

function diagText(id) {
  return pageEl.querySelector(`[data-id=${id}]`)?.textContent ?? "";
}

test("1. Disconnected initial state displays DISCONNECTED cleanly", () => {
  APP.switchTab("me");
  assert.equal(APP.getConnectionState(), BLE.CONN_STATES.DISCONNECTED);
  assert.equal(diagText("diag-ble-conn"), "DISCONNECTED");
  assert.equal(diagText("diag-gatt"), "disconnected");
  assert.equal(diagText("diag-mode"), "Disconnected");
  assert.equal(diagText("diag-last-err"), "None");
});

test("2. Bootloader connection (connected=true, boot=true, status=null): Device shows Bootloader reply, disables Restart, NEVER says 'Connect to the module first.'", async () => {
  const fake = makeFakeDevice({
    name: "TSL6-BOOT",
    onWrite(fr, emit) {
      if (fr.cmd === 0xa0) setTimeout(() => emit(BLE.encode(0xa0, bootStatus18())), 5);
    },
  });
  nextFakeDevice = fake.device;
  APP.switchTab("me");
  await APP.connect();

  // App navigates to firmware on boot; navigate back to Device tab to reproduce the user's exact flow
  APP.switchTab("me");

  // Verify the exact reproduction condition: connected=true, boot=true, status=null
  assert.equal(APP.S.link.connected, true);
  assert.ok(APP.S.boot && APP.S.boot.length === 18);
  assert.equal(APP.S.status, null);
  assert.equal(APP.getConnectionState(), BLE.CONN_STATES.CONNECTED_BOOTLOADER);

  // Device screen diagnostics must reflect active Bootloader connection & 18-byte reply
  assert.equal(diagText("diag-ble-conn"), "CONNECTED_BOOTLOADER");
  assert.equal(diagText("diag-gatt"), "connected");
  assert.equal(diagText("diag-service"), "ok");
  assert.equal(diagText("diag-char"), "ok");
  assert.equal(diagText("diag-notify"), "started");
  assert.equal(diagText("diag-dev-name"), "TSL6-BOOT");
  assert.equal(diagText("diag-mode"), "Bootloader");
  assert.equal(diagText("diag-boot-ver"), "V1.0.00");
  assert.match(diagText("diag-last-status"), /^Bootloader/);
  assert.equal(diagText("diag-last-len"), "18 bytes");
  assert.equal(diagText("diag-last-err"), "None");

  // Module reply MUST NOT say "No reply yet"
  const replyText = pageEl.querySelector("[data-id=module-reply-text]")?.textContent || "";
  assert.match(replyText, /Bootloader status received \(18 bytes\)/);

  // Restart button MUST be disabled with explicit Bootloader reason; invoking click MUST NOT show "Connect to the module first." and sends 0 0xA5 frames
  const restartBtn = pageEl.querySelector("[data-id=restart]");
  assert.equal(restartBtn.disabled, true);
  assert.match(pageEl.querySelector("[data-id=restart-reason]")?.textContent || "", /Unsupported in Bootloader mode/);
  toastEl.textContent = "";
  restartBtn.click();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(toastEl.textContent.includes("Connect to the module first"), false);
  assert.match(toastEl.textContent, /not supported in Bootloader mode/i);
  assert.equal(fake.writtenCmds.includes(0xa5), false);

  // Step diagnostics recorded every phase
  const stepNames = APP.S.link.connDiag.steps.map(s => s.step);
  for (const req of ["device_select", "gatt_connect", "service_discovery", "char_discovery", "notify_start", "status_read_start", "mode_bootloader", "status_reply_received"]) {
    assert.ok(stepNames.includes(req), `missing conn step: ${req}`);
  }

  // Page navigation preserves connection state
  APP.switchTab("status");
  assert.equal(APP.getConnectionState(), BLE.CONN_STATES.CONNECTED_BOOTLOADER);
  APP.switchTab("me");
  assert.equal(diagText("diag-ble-conn"), "CONNECTED_BOOTLOADER");
  assert.equal(diagText("diag-dev-name"), "TSL6-BOOT");

  // Disconnect resets all active session state
  APP.disconnect();
  assert.equal(APP.getConnectionState(), BLE.CONN_STATES.DISCONNECTED);
  assert.equal(APP.S.status, null);
  assert.equal(APP.S.boot, null);
  assert.equal(diagText("diag-ble-conn"), "DISCONNECTED");
  assert.equal(diagText("diag-gatt"), "disconnected");
  assert.equal(diagText("diag-notify"), "stopped");
  assert.ok(APP.S.link.connDiag.steps.some(s => s.step === "disconnect"));
});

test("3. Connected waiting for status (status reply lost) shows CONNECTED_WAITING_STATUS and never falsely says 'Connect to the module first.'", async () => {
  const fake = makeFakeDevice({ name: "TSL6-BOOT", onWrite() { /* silent: status lost */ } });
  const link = new BLE.WebLink();
  await link.open({ device: fake.device });
  // Wire into APP.S manually to avoid waiting 6s (3x2000ms) while testing exact waiting state
  if (APP.S.link && APP.S.link.retire) APP.S.link.retire();
  APP.S.link = link;
  APP.S.status = null;
  APP.S.boot = null;
  APP.S.connecting = false;
  APP.S.connError = null;
  APP.switchTab("me");

  try {
    assert.equal(APP.getConnectionState(), BLE.CONN_STATES.CONNECTED_WAITING_STATUS);
    assert.equal(diagText("diag-ble-conn"), "CONNECTED_WAITING_STATUS");
    assert.equal(diagText("diag-gatt"), "connected");
    assert.equal(diagText("diag-notify"), "started");
    const restartBtn = pageEl.querySelector("[data-id=restart]");
    assert.equal(restartBtn.disabled, true);
    toastEl.textContent = "";
    restartBtn.click();
    assert.equal(toastEl.textContent.includes("Connect to the module first"), false);
    assert.match(toastEl.textContent, /waiting for module status/i);
  } finally {
    link.close();
  }
});

test("4. Notification start failure reports CONNECTION_ERROR with exact failed step (notify_start) and closes half-open GATT", async () => {
  const fake = makeFakeDevice({ name: "TSL6-BOOT", failAt: "notify_start" });
  nextFakeDevice = fake.device;
  APP.switchTab("me");
  await APP.connect();

  assert.equal(APP.getConnectionState(), BLE.CONN_STATES.CONNECTION_ERROR);
  assert.equal(fake.isGattUp(), false, "half-open GATT must be disconnected on notify_start failure");
  assert.equal(fake.getDisconnectCalls() >= 1, true);
  assert.equal(diagText("diag-ble-conn"), "CONNECTION_ERROR");
  assert.equal(diagText("diag-notify"), "failed");
  assert.match(diagText("diag-last-err"), /\[notify_start\].*startNotifications failed/);
});

test("5. Runtime connection & reconnect clear prior session state and export sanitized connection steps without secrets", async () => {
  const fake = makeFakeDevice({
    name: "TSL6-AA:BB:CC:DD:EE:FF",
    id: "SECRET_DEV_ID_999",
    onWrite(fr, emit) {
      if (fr.cmd === 0xa0) setTimeout(() => emit(BLE.encode(0xa0, runtimeStatus76(true))), 5);
    },
  });
  nextFakeDevice = fake.device;
  APP.switchTab("me");
  await APP.connect();

  assert.equal(APP.getConnectionState(), BLE.CONN_STATES.CONNECTED_RUNTIME);
  assert.equal(diagText("diag-ble-conn"), "CONNECTED_RUNTIME");
  assert.equal(diagText("diag-mode"), "Runtime");
  assert.equal(diagText("diag-last-len"), "76 bytes");
  assert.equal(pageEl.querySelector("[data-id=restart]").disabled, false);
  assert.match(pageEl.querySelector("[data-id=module-reply-text]")?.textContent || "", /Runtime status received \(76 bytes\)/);

  // Drop & reconnect -> old session state cleared, reconnect step recorded
  const link = APP.S.link;
  link.dropLink();
  assert.equal(APP.getConnectionState(), BLE.CONN_STATES.DISCONNECTED);
  await link.reconnect();
  await link.readStatus();
  assert.equal(APP.getConnectionState(), BLE.CONN_STATES.CONNECTED_RUNTIME);
  assert.ok(link.connDiag.steps.some(s => s.step === "reconnect" && s.ok === true));

  // Sanitized diagnostics export includes connection steps and excludes device ID/MAC/VIN/password/raw hex
  const exp = buildDiagnosticsExport(link);
  const json = JSON.stringify(exp);
  assert.equal(exp.connection.notifyStatus, "started");
  assert.equal(exp.connection.lastStatusKind, "runtime");
  assert.equal(exp.connection.lastStatusLength, 76);
  assert.ok(Array.isArray(exp.connection.steps) && exp.connection.steps.length >= 6);
  for (const forbidden of ["SECRET_DEV_ID_999", "AA:BB:CC:DD:EE:FF", "31323334", "replyPayloadHex"]) {
    assert.equal(json.includes(forbidden), false, `diagnostics export leaked ${forbidden}`);
  }
  APP.disconnect();
});
