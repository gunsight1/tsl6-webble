// BLE link to the TSL6 runtime: framing, chunked writes, request/reply, frame dispatch.
// Framing, chunk sizes and the 20-byte fallback are the same as the earlier flasher page (tested on the car).
import { hex } from "../lib/tsl6-settings.js";
import { inBoot } from "../lib/tsl6-flash.js";

export const SVC = "0000fff0-0000-1000-8000-00805f9b34fb";
export const SAFE_CHUNK = 20;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function encode(cmd, payload = new Uint8Array(0)) {
  const n = payload.length;
  const f = new Uint8Array(6 + n);
  f.set([0x55, 0x7f, cmd, n >> 8, n & 0xff]);
  f.set(payload, 5);
  let s = 0;
  for (let i = 2; i < 5 + n; i++) s += f[i];
  f[5 + n] = s & 0xff;
  return f;
}

export class Decoder {
  constructor(onBad) { this.buf = []; this.last = 0; this.onBad = onBad || (() => {}); }
  feed(data, now = Date.now()) {
    if (now - this.last >= 500) this.buf = []; // same 500 ms reset as the vendor app
    this.last = now;
    for (const b of data) this.buf.push(b);
    const out = [];
    for (;;) {
      let start = -1;
      for (let i = 0; i + 1 < this.buf.length; i++) if (this.buf[i] === 0x55 && this.buf[i + 1] === 0x7f) { start = i; break; }
      if (start < 0) { this.buf = this.buf.at(-1) === 0x55 ? [0x55] : []; return out; }
      this.buf.splice(0, start);
      if (this.buf.length < 6) return out;
      const n = (this.buf[3] << 8) | this.buf[4];
      if (n > 4096) { this.buf.splice(0, 2); continue; }
      if (this.buf.length < 6 + n) return out;
      const f = this.buf.splice(0, 6 + n);
      let s = 0;
      for (let i = 2; i < 5 + n; i++) s += f[i];
      if ((s & 0xff) !== f[5 + n]) { this.onBad(f); continue; }
      out.push({ cmd: f[2], payload: new Uint8Array(f.slice(5, 5 + n)) });
    }
  }
}

// A status read before the BLE password has bytes 18-39 set to 0 (runtime V1.0.00).
export function isBlankStatus(p) {
  if (p.length < 40) return false;
  for (let i = 18; i < 40; i++) if (p[i] !== 0) return false;
  return true;
}

// The page cannot read the link MTU. iOS/macOS ask for MTU 185 (182 per write); others reach 247 (244).
export function platformChunk() {
  const ua = (globalThis.navigator && navigator.userAgent) || "";
  return /iPhone|iPad|iPod|Macintosh|Mac OS X/.test(ua) ? 180 : 240;
}

function store(key, val) {
  try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch { /* storage blocked */ }
  return null;
}

// Common link API. Subclasses supply open(), close(), rawWrite(bytes) and call this.receive(bytes).
const DIAG_MAX = 500;
export class LinkBase extends EventTarget {
  constructor() {
    super();
    this.connected = false;
    this.name = "";
    this.id = "";
    this.status = null;          // last status payload (A0/A1/A3 reply)
    this.boot = null;            // last bootloader status (boot mode); status is null then
    this.authed = false;         // true after A8 01
    this.rawCount = 0;
    this.chunk = +store("tsl6.chunk") || platformChunk();
    this.diagnostics = [];
    this.lastRequestDiag = null;
    this._diagSeq = 0;
    this._activeReq = null;
    this._lateTrackers = [];
    this.decoder = new Decoder(f => {
      this.log(`bad checksum, frame dropped: ${hex(f, " ")}`, "warn");
      if (this._activeReq) {
        this._activeReq.checksumFailed = true;
        this._activeReq.checksumFailCount++;
        this._activeReq.decoderResult = "checksum_error";
      }
    });
    this.waiters = [];
    this.queue = Promise.resolve();
    this.verbose = true;
  }
  log(msg, cls = "") { this.dispatchEvent(new CustomEvent("log", { detail: { msg, cls, t: new Date() } })); }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  on(type, fn) { const h = e => fn(e.detail); this.addEventListener(type, h); return () => this.removeEventListener(type, h); }
  getDiagnostics() { return this.diagnostics.map(d => structuredClone(d)); }
  clearDiagnostics() { this.diagnostics.length = 0; this.lastRequestDiag = null; }

  recordRawNotify(byteLength, nowMs = Date.now()) {
    this.rawCount++;
    if (this._activeReq) {
      this._activeReq.notifyTimestampsMs.push(nowMs);
      this._activeReq.notifyByteLengths.push(byteLength);
      this._activeReq.rawNotifyAfter = this.rawCount;
    }
  }

  receive(bytes, { counted = false } = {}) {
    const nowMs = Date.now();
    if (!counted) this.recordRawNotify(bytes.length, nowMs);
    const badBefore = this._activeReq ? this._activeReq.checksumFailCount : 0;
    const frames = this.decoder.feed(bytes, nowMs);
    if (frames.length === 0 && this._activeReq) {
      if (this._activeReq.checksumFailCount === badBefore && this._activeReq.decoderResult === "none") {
        this._activeReq.decoderResult = "no_frame";
      }
    }
    for (const fr of frames) this.onFrame(fr, nowMs);
  }

  onFrame(fr, nowMs = Date.now()) {
    // B0/C0 are streams; 57 is one reply per flash page.
    if (this.verbose && fr.cmd !== 0xb0 && fr.cmd !== 0xc0 && fr.cmd !== 0x57) this.log(`rx ${fr.cmd.toString(16).toUpperCase()} (${fr.payload.length}) ${hex(fr.payload, " ")}`);
    if (fr.cmd === 0xa8) {
      const v = fr.payload[0];
      if (v === 0xff) { this.authed = false; this.emit("password", { reason: "asked" }); }
      else if (v === 1) { this.authed = true; this.emit("auth", { ok: true }); }
      else if (v === 0) { this.authed = false; this.emit("auth", { ok: false }); }
    }
    // A bootloader status (byte 3 bit 0 = 0) is not a runtime status. The pages never see it as S.status.
    if ((fr.cmd === 0xa0 || fr.cmd === 0xa1 || fr.cmd === 0xa3) && inBoot(fr.payload)) {
      this.boot = fr.payload;
      this.status = null;
      this.emit("boot", fr.payload);
    } else if ((fr.cmd === 0xa0 || fr.cmd === 0xa1 || fr.cmd === 0xa3) && fr.payload.length >= 18) {
      this.boot = null;
      this.status = fr.payload;
      // Runtime V1.0.00 fills bytes 18-39 only on a link that passed A8. A non-blank status means "authenticated".
      if (!isBlankStatus(fr.payload) && !this.authed) { this.authed = true; this.emit("auth", { ok: true }); }
      this.emit("status", fr.payload);
    }
    let matchedWaiter = null;
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.cmds.includes(fr.cmd) && (!w.accept || w.accept(fr))) {
        this.waiters.splice(i, 1);
        matchedWaiter = w;
        if (this._activeReq && this._activeReq.waiter === w) {
          this._activeReq.decoderResult = "matched";
          this._activeReq.replyMs = nowMs;
          this._activeReq.replyPayloadHex = hex(fr.payload);
        }
        w.resolve(fr);
        break;
      }
    }
    if (!matchedWaiter) {
      // Check if this is a late response for a previously timed-out request.
      this._lateTrackers = this._lateTrackers.filter(t => nowMs - t.timedOutAt <= t.lateWindowMs);
      let matchedLate = false;
      for (let i = 0; i < this._lateTrackers.length; i++) {
        const t = this._lateTrackers[i];
        if (t.cmds.includes(fr.cmd) && (!t.accept || t.accept(fr))) {
          this._lateTrackers.splice(i, 1);
          matchedLate = true;
          const delayMs = nowMs - t.timedOutAt;
          t.attempt.lateResponse = true;
          t.attempt.lateResponseMs = nowMs;
          t.attempt.lateDelayAfterTimeoutMs = delayMs;
          t.attempt.latePayloadHex = hex(fr.payload);
          t.reqDiag.lateResponse = true;
          t.reqDiag.lateResponseMs = nowMs;
          t.reqDiag.lateDelayAfterTimeoutMs = delayMs;
          t.reqDiag.latePayloadHex = hex(fr.payload);
          this.log(`${fr.cmd.toString(16).toUpperCase()}: late reply after timeout (+${delayMs} ms, payload ${hex(fr.payload) || "empty"})`, "warn");
          this.emit("late-reply", { diag: t.reqDiag, attempt: t.attempt, frame: fr, delayAfterTimeoutMs: delayMs });
          break;
        }
      }
      if (!matchedLate && this._activeReq) {
        this._activeReq.unexpectedResponse = true;
        this._activeReq.unexpectedCmds.push(fr.cmd);
        this._activeReq.unexpectedPayloads.push(hex(fr.payload));
        if (this._activeReq.decoderResult === "none" || this._activeReq.decoderResult === "no_frame") {
          this._activeReq.decoderResult = "unexpected_frame";
        }
      }
    }
    this.emit("frame", fr);
    this.emit(`frame:${fr.cmd}`, fr);
  }

  setChunk(n) { this.chunk = n; store("tsl6.chunk", String(n)); }

  // Frames go out one at a time, in order.
  send(cmd, payload = new Uint8Array(0), diag = null) {
    const frame = encode(cmd, payload);
    const job = this.queue.then(() => this.writeFrame(frame, diag));
    this.queue = job.catch(() => {});
    return job;
  }

  async writeFrame(frame, diag = null) {
    if (!this.connected) {
      const e = new Error("not connected");
      e.code = "BLE_DISCONNECTED";
      if (diag) { diag.writeOk = false; diag.writeError = e.message; diag.disconnected = true; }
      throw e;
    }
    if (diag && diag.txStartMs == null) diag.txStartMs = Date.now();
    if (diag) diag.configuredChunk = this.chunk;
    if (this.verbose && frame[2] !== 0xb0 && frame[2] !== 0xd0 && frame[2] !== 0x57) this.log(`tx ${hex(frame, " ")}`);
    try {
      for (let i = 0; i < frame.length; i += this.chunk) {
        const part = frame.slice(i, i + this.chunk);
        if (diag) { diag.chunkCount++; diag.chunkLengths.push(part.length); }
        await this.rawWrite(part);
      }
      if (diag) {
        diag.writeDoneMs = Date.now();
        diag.writeDurationMs = diag.writeDoneMs - diag.txStartMs;
        diag.writeOk = true;
      }
    } catch (e) {
      if (!this.connected || this.chunk <= SAFE_CHUNK) {
        const code = !this.connected ? "BLE_DISCONNECTED" : "BLE_WRITE_FAILED";
        e.code = code;
        if (diag) {
          diag.writeDoneMs = Date.now();
          diag.writeDurationMs = diag.writeDoneMs - diag.txStartMs;
          diag.writeOk = false;
          diag.writeError = e.message;
          if (!this.connected) diag.disconnected = true;
        }
        throw e;
      }
      if (diag) diag.fallbacks.push({ from: this.chunk, to: SAFE_CHUNK, error: e.message, atMs: Date.now() });
      this.log(`write failed (${e.message}): bytes per write ${this.chunk} -> ${SAFE_CHUNK}`, "warn");
      this.setChunk(SAFE_CHUNK);
      await sleep(600); // let the module's parser time out (500 ms) before the full resend
      return this.writeFrame(frame, diag);
    }
  }

  // Send and wait for a reply frame. Resolves with {cmd, payload} or null after all tries.
  async request(cmd, payload = new Uint8Array(0), { timeout = 2000, tries = 1, reply = [cmd], accept = null, lateWindowMs = 5000 } = {}) {
    const reqDiag = {
      id: ++this._diagSeq,
      cmd,
      cmdHex: "0x" + cmd.toString(16).toUpperCase().padStart(2, "0"),
      frameLength: 6 + payload.length,
      timeoutMs: timeout,
      maxTries: tries,
      startedAtMs: Date.now(),
      finishedAtMs: null,
      attempts: [],
      outcome: "pending",
      errorCode: null,
      lateResponse: false,
      lateResponseMs: null,
      lateDelayAfterTimeoutMs: null,
      latePayloadHex: null,
    };
    const recordDiag = () => {
      reqDiag.finishedAtMs = Date.now();
      this.lastRequestDiag = reqDiag;
      this.diagnostics.push(reqDiag);
      if (this.diagnostics.length > DIAG_MAX) this.diagnostics.splice(0, this.diagnostics.length - DIAG_MAX);
    };

    for (let a = 1; a <= tries; a++) {
      let w;
      const got = new Promise(resolve => { w = { cmds: reply, accept, resolve, disconnected: false }; this.waiters.push(w); });
      const att = {
        attempt: a,
        txStartMs: null,
        writeDoneMs: null,
        writeDurationMs: null,
        writeOk: null,
        writeError: null,
        configuredChunk: this.chunk,
        chunkCount: 0,
        chunkLengths: [],
        fallbacks: [],
        waitStartMs: null,
        waitDurationMs: null,
        rawNotifyBefore: this.rawCount,
        rawNotifyAfter: this.rawCount,
        rawNotifyDelta: 0,
        notifyTimestampsMs: [],
        notifyByteLengths: [],
        decoderResult: "none",
        checksumFailed: false,
        checksumFailCount: 0,
        unexpectedResponse: false,
        unexpectedCmds: [],
        unexpectedPayloads: [],
        lateResponse: false,
        lateResponseMs: null,
        lateDelayAfterTimeoutMs: null,
        latePayloadHex: null,
        replyMs: null,
        replyPayloadHex: null,
        disconnected: false,
        waiter: w,
      };
      reqDiag.attempts.push(att);
      this._activeReq = att;
      try {
        await this.send(cmd, payload, att);
      } catch (e) {
        this.waiters = this.waiters.filter(x => x !== w);
        att.waiter = undefined;
        att.rawNotifyAfter = this.rawCount;
        att.rawNotifyDelta = att.rawNotifyAfter - att.rawNotifyBefore;
        this._activeReq = null;
        reqDiag.outcome = e.code === "BLE_DISCONNECTED" ? "disconnected" : "write_failed";
        reqDiag.errorCode = e.code || "BLE_WRITE_FAILED";
        recordDiag();
        e.diagnostics = reqDiag;
        throw e;
      }
      att.waitStartMs = Date.now();
      const res = await Promise.race([got, sleep(timeout).then(() => null)]);
      const endMs = Date.now();
      att.waitDurationMs = endMs - att.waitStartMs;
      att.rawNotifyAfter = this.rawCount;
      att.rawNotifyDelta = att.rawNotifyAfter - att.rawNotifyBefore;
      att.waiter = undefined;
      this._activeReq = null;
      if (res) {
        reqDiag.outcome = "ok";
        reqDiag.errorCode = null;
        recordDiag();
        return res;
      }
      this.waiters = this.waiters.filter(x => x !== w);
      if (w.disconnected || !this.connected) {
        att.disconnected = true;
        reqDiag.outcome = "disconnected";
        reqDiag.errorCode = "BLE_DISCONNECTED";
        this.log(`${cmd.toString(16).toUpperCase()}: disconnected while waiting for reply (try ${a}/${tries}; notifications so far: ${this.rawCount})`, "warn");
        recordDiag();
        return null;
      }
      if (lateWindowMs > 0) {
        this._lateTrackers.push({ cmds: reply, accept, timedOutAt: endMs, lateWindowMs, attempt: att, reqDiag });
      }
      if (tries > 1) this.log(`${cmd.toString(16).toUpperCase()}: no reply (try ${a}/${tries}; notifications so far: ${this.rawCount ?? "n/a"})`, "warn");
    }
    const hadInvalid = reqDiag.attempts.some(a => a.checksumFailed || a.unexpectedResponse || (a.rawNotifyDelta > 0 && a.decoderResult !== "matched"));
    reqDiag.outcome = reqDiag.lateResponse ? "late_response" : hadInvalid ? "invalid_response" : "timeout";
    reqDiag.errorCode = reqDiag.lateResponse ? "LATE_RESPONSE" : hadInvalid ? "INVALID_RESPONSE" : "TIMEOUT";
    recordDiag();
    return null;
  }

  async readStatus() {
    const r = await this.request(0xa0, new Uint8Array(0), { timeout: 2000, tries: 3, reply: [0xa0, 0xa1, 0xa3] });
    return r ? r.payload : null;
  }

  // Runtime V1.0.00 (disassembly): a match sets the link flag and sends a status frame; it sends no "A8 01".
  // A mismatch replies "A8 00". So success = A8 01 or a non-blank status; failure = A8 00 or no reply.
  async sendPassword(key) {
    if (!/^[\x20-\x7e]{4}$/.test(key)) throw new Error("the password must be 4 ASCII characters");
    const r = await this.request(0xa8, Uint8Array.from(key, c => c.charCodeAt(0)), {
      timeout: 2500, reply: [0xa8, 0xa0, 0xa1, 0xa3],
      accept: f => (f.cmd === 0xa8 ? f.payload[0] !== 0xff : f.payload.length >= 18 && !isBlankStatus(f.payload)),
    });
    const ok = !!r && (r.cmd !== 0xa8 || r.payload[0] === 1);
    if (ok && !this.authed) { this.authed = true; this.emit("auth", { ok: true }); }
    if (ok) store(`tsl6.key.${this.id}`, key);
    // Keep the boolean result; .reason tells "wrong" (A8 00) from "timeout" (no reply).
    this.lastPasswordResult = ok ? "ok" : r ? "wrong" : "timeout";
    return ok;
  }
  savedPassword() { return store(`tsl6.key.${this.id}`) || ""; }
  forgetPassword() { try { localStorage.removeItem(`tsl6.key.${this.id}`); } catch { /* storage blocked */ } }

  dropLink() {
    this.connected = false;
    this.authed = false;
    this.status = null;
    this.boot = null;
    for (const w of this.waiters.splice(0)) { w.disconnected = true; w.resolve(null); }
    this.emit("state", { connected: false });
  }
}

// Web Bluetooth link.
export class WebLink extends LinkBase {
  constructor() { super(); this.device = null; this.chr = null; this.onDisc = () => { this.log("disconnected", "warn"); this.dropLink(); }; }

  static available() { return !!(globalThis.navigator && navigator.bluetooth); }

  // device: a device that the app already picked (the chooser also lists the H2 board, see app.js connect()).
  async open({ all = false, device = null } = {}) {
    const opts = all
      ? { acceptAllDevices: true, optionalServices: [SVC] }
      : { filters: [{ services: [SVC] }, { namePrefix: "TSL" }, { namePrefix: "FFKJ" }], optionalServices: [SVC] };
    this.device = device || await navigator.bluetooth.requestDevice(opts);
    this.device.addEventListener("gattserverdisconnected", this.onDisc);
    return this.attach();
  }

  async attach() {
    const d = this.device;
    this.name = d.name || "(no name)";
    this.id = d.id;
    this.emit("state", { connecting: true });
    const server = await d.gatt.connect();
    if (this.retired) throw new Error("this link was replaced by a new connection");
    const svc = await server.getPrimaryService(SVC);
    const chars = await svc.getCharacteristics();
    const short = c => { const u = String(c.uuid).toLowerCase(); return u.length > 8 ? u.slice(4, 8) : u.padStart(4, "0").slice(-4); }; // Bluefy gives "fff1", others the full UUID
    this.chr = chars.find(c => short(c) === "fff1") || chars.find(c => c.properties && c.properties.notify) || chars[0];
    const p = this.chr.properties;
    const props = p ? ["read", "write", "writeWithoutResponse", "notify", "indicate"].filter(k => p[k]).join(",") : "none reported";
    this.log(`service has ${chars.length} characteristic(s); using ${this.chr.uuid} (properties: ${props})`);
    this.rawCount = 0;
    this.chr.addEventListener("characteristicvaluechanged", e => {
      // The browser can hand the same characteristic object to a later link. Only the current link reads it.
      if (this.retired || e.target !== this.chr) return;
      const v = e.target.value;
      const bytes = v && v.buffer ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v || []);
      this.recordRawNotify(bytes.length);
      if (this.rawCount <= 3) this.log(`notify #${this.rawCount}: ${bytes.length} bytes`);
      this.receive(bytes, { counted: true });
    });
    await this.chr.startNotifications();
    this.log("notifications started");
    this.connected = true;
    this.log(`connected: ${this.name}`, "ok");
    this.emit("state", { connected: true });
  }

  async reconnect() { if (this.device) return this.attach(); throw new Error("no device"); }

  async rawWrite(part) {
    const c = this.chr;
    const p = c.properties;
    if ((!p || p.write) && typeof c.writeValueWithResponse === "function") await c.writeValueWithResponse(part);
    else if (typeof c.writeValueWithoutResponse === "function") await c.writeValueWithoutResponse(part);
    else await c.writeValue(part);
  }

  // A retired link shares the device with the new link, so it must not disconnect it.
  close() { if (!this.retired && this.device && this.device.gatt.connected) this.device.gatt.disconnect(); }

  // A new connection replaces this link: it stops reading notifications and disconnect events,
  // and a reconnect that is still running fails. (Only for a link that is not connected.)
  retire() {
    this.retired = true;
    if (this.device) this.device.removeEventListener("gattserverdisconnected", this.onDisc);
    this.connected = false;
    for (const w of this.waiters.splice(0)) w.resolve(null);
  }
}
