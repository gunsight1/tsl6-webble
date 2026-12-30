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
  constructor(onBad) { this.buf = []; this.bufTimes = []; this.last = 0; this.bytesSeen = 0; this.onBad = onBad || (() => {}); }
  reset() { this.buf = []; this.bufTimes = []; this.last = 0; this.bytesSeen = 0; }
  feed(data, now = Date.now()) {
    if (now - this.last >= 500) { this.buf = []; this.bufTimes = []; } // same 500 ms reset as the vendor app
    this.last = now;
    // Local ordering survives multiple events in a single wall-clock millisecond.
    // After resync the buffer is always a suffix of the bytes seen this session.
    this.bytesSeen += data.length;
    for (const b of data) { this.buf.push(b); this.bufTimes.push(now); }
    const out = [];
    for (;;) {
      let start = -1;
      for (let i = 0; i + 1 < this.buf.length; i++) if (this.buf[i] === 0x55 && this.buf[i + 1] === 0x7f) { start = i; break; }
      if (start < 0) {
        if (this.buf.at(-1) === 0x55) {
          this.buf = [0x55];
          this.bufTimes = [this.bufTimes.at(-1) ?? now];
        } else {
          this.buf = [];
          this.bufTimes = [];
        }
        return out;
      }
      if (start > 0) { this.buf.splice(0, start); this.bufTimes.splice(0, start); }
      if (this.buf.length < 6) return out;
      const n = (this.buf[3] << 8) | this.buf[4];
      if (n > 4096) { this.buf.splice(0, 2); this.bufTimes.splice(0, 2); continue; }
      if (this.buf.length < 6 + n) return out;
      const firstByteOrdinal = this.bytesSeen - this.buf.length + 1;
      const f = this.buf.splice(0, 6 + n);
      const t = this.bufTimes.splice(0, 6 + n);
      let s = 0;
      for (let i = 2; i < 5 + n; i++) s += f[i];
      if ((s & 0xff) !== f[5 + n]) { this.onBad(f); continue; }
      out.push({ cmd: f[2], payload: new Uint8Array(f.slice(5, 5 + n)), firstByteMs: t[0] ?? now, lastByteMs: now, firstByteOrdinal });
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
const CONN_STEP_MAX = 100;
const UNOBSERVED = "unobserved";

export const CONN_STATES = Object.freeze({
  DISCONNECTED: "DISCONNECTED",
  CONNECTING: "CONNECTING",
  CONNECTED_WAITING_STATUS: "CONNECTED_WAITING_STATUS",
  CONNECTED_BOOTLOADER: "CONNECTED_BOOTLOADER",
  CONNECTED_RUNTIME: "CONNECTED_RUNTIME",
  AUTH_REQUIRED: "AUTH_REQUIRED",
  CONNECTION_ERROR: "CONNECTION_ERROR",
});

export function createConnDiag() {
  return {
    gattConnected: false,
    serviceDiscovery: "idle",
    charDiscovery: "idle",
    notifyStatus: "idle",
    lastStatusAtMs: null,
    lastStatusKind: null,
    lastStatusLength: null,
    lastErrorStep: null,
    lastErrorMessage: null,
    steps: [],
  };
}

export function sanitizeConnDiag(connDiag) {
  if (!connDiag || typeof connDiag !== "object") return UNOBSERVED;
  const safeNum = v => (typeof v === "number" && Number.isFinite(v) ? v : UNOBSERVED);
  const safeStr = v => (typeof v === "string" && v.length ? v : UNOBSERVED);
  const safeSteps = Array.isArray(connDiag.steps)
    ? connDiag.steps.map(s => ({
      step: safeStr(s?.step),
      ok: typeof s?.ok === "boolean" ? s.ok : UNOBSERVED,
      durationMs: safeNum(s?.durationMs),
      atMs: safeNum(s?.atMs),
      code: safeStr(s?.code),
    }))
    : [];
  return {
    gattConnected: typeof connDiag.gattConnected === "boolean" ? connDiag.gattConnected : UNOBSERVED,
    serviceDiscovery: safeStr(connDiag.serviceDiscovery),
    charDiscovery: safeStr(connDiag.charDiscovery),
    notifyStatus: safeStr(connDiag.notifyStatus),
    lastStatusAtMs: safeNum(connDiag.lastStatusAtMs),
    lastStatusKind: safeStr(connDiag.lastStatusKind),
    lastStatusLength: safeNum(connDiag.lastStatusLength),
    lastErrorStep: safeStr(connDiag.lastErrorStep),
    lastErrorMessage: safeStr(connDiag.lastErrorMessage),
    steps: safeSteps,
  };
}

export function sanitizeDiagnosticsExport(requests, { app = "tsl6-web-app", schema = "tsl6-prepare-diagnostics-v2.7.1", build = UNOBSERVED, mock = false, hwType = null, rawNotificationCount = UNOBSERVED, connection = null } = {}) {
  const safeNum = v => (typeof v === "number" && Number.isFinite(v) ? v : UNOBSERVED);
  const safeIntList = arr => (Array.isArray(arr) ? arr.filter(x => typeof x === "number" && Number.isFinite(x)) : []);
  const safeCmdList = arr => (Array.isArray(arr) ? arr.filter(x => typeof x === "number" && Number.isFinite(x)).map(c => "0x" + (c & 0xff).toString(16).toUpperCase().padStart(2, "0")) : []);
  const safeRequests = Array.isArray(requests) ? requests.map(d => ({
    id: safeNum(d?.id),
    sessionId: safeNum(d?.sessionId),
    cmdHex: typeof d?.cmdHex === "string" && /^0x[0-9A-F]{2}$/.test(d.cmdHex) ? d.cmdHex : UNOBSERVED,
    frameLength: safeNum(d?.frameLength),
    timeoutMs: safeNum(d?.timeoutMs),
    maxTries: safeNum(d?.maxTries),
    startedAtMs: safeNum(d?.startedAtMs),
    finishedAtMs: safeNum(d?.finishedAtMs),
    outcome: typeof d?.outcome === "string" ? d.outcome : UNOBSERVED,
    errorCode: typeof d?.errorCode === "string" ? d.errorCode : UNOBSERVED,
    txOriginAttribution: typeof d?.txOriginAttribution === "string" ? d.txOriginAttribution : UNOBSERVED,
    originProofLimit: typeof d?.originProofLimit === "string" ? d.originProofLimit : UNOBSERVED,
    contaminatedByPriorRequest: Boolean(d?.contaminatedByPriorRequest),
    contaminatedByPriorAttempt: Boolean(d?.contaminatedByPriorAttempt),
    framePredatedRequest: Boolean(d?.framePredatedRequest),
    replyPredatedFinalWrite: typeof d?.replyPredatedFinalWrite === "boolean" ? d.replyPredatedFinalWrite : UNOBSERVED,
    framePredatedAttempt: Boolean(d?.framePredatedAttempt),
    priorTimedOutRequestIds: safeIntList(d?.priorTimedOutRequestIds),
    receivedDuringAttempt: d?.receivedDuringAttempt == null ? UNOBSERVED : safeNum(d.receivedDuringAttempt),
    receivedAtMs: d?.receivedAtMs == null ? UNOBSERVED : safeNum(d.receivedAtMs),
    priorTimedOutAttempts: safeIntList(d?.priorTimedOutAttempts),
    replyMatchedAfterPriorTimeout: Boolean(d?.replyMatchedAfterPriorTimeout),
    lateResponse: Boolean(d?.lateResponse),
    lateResponseMs: d?.lateResponseMs == null ? UNOBSERVED : safeNum(d.lateResponseMs),
    lateDelayAfterFirstTimeoutMs: d?.lateDelayAfterFirstTimeoutMs == null ? UNOBSERVED : safeNum(d.lateDelayAfterFirstTimeoutMs),
    lateDelayAfterFinalTimeoutMs: d?.lateDelayAfterFinalTimeoutMs == null ? UNOBSERVED : safeNum(d.lateDelayAfterFinalTimeoutMs),
    lateDelayAfterTimeoutMs: d?.lateDelayAfterTimeoutMs == null ? UNOBSERVED : safeNum(d.lateDelayAfterTimeoutMs),
    latePayloadLength: d?.latePayloadLength == null ? UNOBSERVED : safeNum(d.latePayloadLength),
    attempts: Array.isArray(d?.attempts) ? d.attempts.map(a => ({
      attempt: safeNum(a?.attempt),
      txStartMs: safeNum(a?.txStartMs),
      writeDoneMs: safeNum(a?.writeDoneMs),
      writeDurationMs: safeNum(a?.writeDurationMs),
      writeOk: typeof a?.writeOk === "boolean" ? a.writeOk : UNOBSERVED,
      configuredChunk: safeNum(a?.configuredChunk),
      chunkCount: safeNum(a?.chunkCount),
      chunkLengths: safeIntList(a?.chunkLengths),
      fallbackCount: Array.isArray(a?.fallbacks) ? a.fallbacks.length : 0,
      waitStartMs: safeNum(a?.waitStartMs),
      waitDurationMs: safeNum(a?.waitDurationMs),
      rawNotifyBefore: safeNum(a?.rawNotifyBefore),
      rawNotifyAfter: safeNum(a?.rawNotifyAfter),
      rawNotifyDelta: safeNum(a?.rawNotifyDelta),
      notifyTimestampsMs: safeIntList(a?.notifyTimestampsMs),
      notifyByteLengths: safeIntList(a?.notifyByteLengths),
      decoderResult: typeof a?.decoderResult === "string" ? a.decoderResult : UNOBSERVED,
      checksumFailed: Boolean(a?.checksumFailed),
      checksumFailCount: safeNum(a?.checksumFailCount),
      unexpectedResponse: Boolean(a?.unexpectedResponse),
      unexpectedCmds: safeCmdList(a?.unexpectedCmds),
      txOriginAttribution: typeof a?.txOriginAttribution === "string" ? a.txOriginAttribution : UNOBSERVED,
      priorTimedOutAttempts: safeIntList(a?.priorTimedOutAttempts),
      writeCompletedBeforeReply: typeof a?.writeCompletedBeforeReply === "boolean" ? a.writeCompletedBeforeReply : UNOBSERVED,
      framePredatedRequest: Boolean(a?.framePredatedRequest),
      framePredatedAttempt: Boolean(a?.framePredatedAttempt),
      replyFirstByteMs: a?.replyFirstByteMs == null ? UNOBSERVED : safeNum(a.replyFirstByteMs),
      replyMs: a?.replyMs == null ? UNOBSERVED : safeNum(a.replyMs),
      replyPayloadLength: a?.replyPayloadLength == null ? UNOBSERVED : safeNum(a.replyPayloadLength),
      lateResponse: Boolean(a?.lateResponse),
      lateResponseMs: a?.lateResponseMs == null ? UNOBSERVED : safeNum(a.lateResponseMs),
      lateDelayAfterFirstTimeoutMs: a?.lateDelayAfterFirstTimeoutMs == null ? UNOBSERVED : safeNum(a.lateDelayAfterFirstTimeoutMs),
      lateDelayAfterFinalTimeoutMs: a?.lateDelayAfterFinalTimeoutMs == null ? UNOBSERVED : safeNum(a.lateDelayAfterFinalTimeoutMs),
      disconnected: Boolean(a?.disconnected),
    })) : [],
  })) : [];
  return {
    app,
    schema,
    build,
    mock: Boolean(mock),
    hwType: typeof hwType === "number" ? hwType : UNOBSERVED,
    note: "Device ID, MAC, VIN, BLE password, and raw TX/RX payload bytes are excluded. Absent fields are marked 'unobserved'.",
    rawNotificationCount: typeof rawNotificationCount === "number" ? rawNotificationCount : UNOBSERVED,
    connection: connection ? sanitizeConnDiag(connection) : UNOBSERVED,
    requests: safeRequests,
  };
}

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
    this.connDiag = createConnDiag();
    this._diagSeq = 0;
    this._sessionId = 0;
    this._sessionClosed = false;
    this._attaching = false;
    this._activeReq = null;
    this._lateTrackers = [];
    this._unresolvedTimeouts = new Map();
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
  getSanitizedDiagnostics(meta = {}) {
    return sanitizeDiagnosticsExport(this.diagnostics, { rawNotificationCount: this.rawCount, connection: this.connDiag, ...meta });
  }
  clearDiagnostics() { this.diagnostics.length = 0; this.lastRequestDiag = null; }

  isGattConnected() { return Boolean(!this.retired && this.connected); }
  isBleConnected() { return Boolean(!this.retired && this.connected && this.isGattConnected()); }

  recordConnStep(step, { ok = true, durationMs = null, code = null, detail = null } = {}) {
    const entry = {
      step,
      ok: Boolean(ok),
      durationMs: typeof durationMs === "number" && Number.isFinite(durationMs) ? durationMs : null,
      atMs: Date.now(),
      code: code || (ok ? "ok" : "error"),
    };
    this.connDiag.steps.push(entry);
    if (this.connDiag.steps.length > CONN_STEP_MAX) {
      this.connDiag.steps.splice(0, this.connDiag.steps.length - CONN_STEP_MAX);
    }
    const dur = entry.durationMs != null ? ` (${entry.durationMs} ms)` : "";
    const extra = detail ? `: ${detail}` : "";
    this.log(`conn [${step}] ${ok ? "ok" : "fail"}${dur}${extra}`, ok ? "" : "bad");
    return entry;
  }

  beginSession() {
    this._sessionId++;
    this._sessionClosed = false;
    this.rawCount = 0;
    this.decoder.reset();
    this._lateTrackers.length = 0;
    this._unresolvedTimeouts.clear();
    this._activeReq = null;
    this.connDiag.lastStatusAtMs = null;
    this.connDiag.lastStatusKind = null;
    this.connDiag.lastStatusLength = null;
    this.connDiag.lastErrorStep = null;
    this.connDiag.lastErrorMessage = null;
    return this._sessionId;
  }

  endSession() {
    this._sessionClosed = true;
    this.decoder.reset();
    this._lateTrackers.length = 0;
    this._unresolvedTimeouts.clear();
    this._activeReq = null;
  }

  _recordUnresolvedTimeout(cmds, reqDiag) {
    const entry = {
      requestId: reqDiag.id,
      remainingTx: reqDiag.attempts.length,
      firstTimedOutAtMs: reqDiag.firstAttemptTimedOutAtMs ?? reqDiag.lastAttemptEndedAtMs,
      finalTimedOutAtMs: reqDiag.lastAttemptEndedAtMs,
    };
    for (const c of cmds) {
      if (!this._unresolvedTimeouts.has(c)) this._unresolvedTimeouts.set(c, []);
      this._unresolvedTimeouts.get(c).push({ ...entry });
    }
  }

  _consumeUnresolvedTimeout(cmd, requestId) {
    const list = this._unresolvedTimeouts.get(cmd);
    if (!list) return;
    const item = list.find(e => e.requestId === requestId);
    if (!item) return;
    item.remainingTx = Math.max(0, item.remainingTx - 1);
    if (item.remainingTx === 0) {
      const rest = list.filter(e => e.remainingTx > 0);
      if (rest.length) this._unresolvedTimeouts.set(cmd, rest);
      else this._unresolvedTimeouts.delete(cmd);
    }
  }

  recordRawNotify(byteLength, nowMs = Date.now()) {
    this.rawCount++;
    if (this._activeReq) {
      this._activeReq.notifyTimestampsMs.push(nowMs);
      this._activeReq.notifyByteLengths.push(byteLength);
      this._activeReq.rawNotifyAfter = this.rawCount;
    }
  }

  receive(bytes, { counted = false, sessionId = null } = {}) {
    if (this.retired || this._sessionClosed) return;
    if (sessionId != null && sessionId !== this._sessionId) return;
    if (!this.connected && !this._attaching) return;
    const nowMs = Date.now();
    if (!counted) this.recordRawNotify(bytes.length, nowMs);
    const badBefore = this._activeReq ? this._activeReq.checksumFailCount : 0;
    const frames = this.decoder.feed(bytes, nowMs);
    if (frames.length === 0 && this._activeReq) {
      if (this._activeReq.checksumFailCount === badBefore && this._activeReq.decoderResult === "none") {
        this._activeReq.decoderResult = "no_frame";
      }
    }
    for (const fr of frames) {
      if (this.retired || this._sessionClosed || (sessionId != null && sessionId !== this._sessionId)) break;
      this.onFrame(fr, nowMs);
    }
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
      this.connDiag.lastStatusAtMs = nowMs;
      this.connDiag.lastStatusKind = "bootloader";
      this.connDiag.lastStatusLength = fr.payload.length;
      this.recordConnStep("mode_bootloader", { ok: true, detail: `${fr.payload.length} bytes` });
      this.emit("boot", fr.payload);
    } else if ((fr.cmd === 0xa0 || fr.cmd === 0xa1 || fr.cmd === 0xa3) && fr.payload.length >= 18) {
      this.boot = null;
      this.status = fr.payload;
      this.connDiag.lastStatusAtMs = nowMs;
      this.connDiag.lastStatusKind = "runtime";
      this.connDiag.lastStatusLength = fr.payload.length;
      this.recordConnStep("mode_runtime", { ok: true, detail: `${fr.payload.length} bytes` });
      // Runtime V1.0.00 fills bytes 18-39 only on a link that passed A8. A non-blank status means "authenticated".
      if (!isBlankStatus(fr.payload) && !this.authed) { this.authed = true; this.emit("auth", { ok: true }); }
      this.emit("status", fr.payload);
    }
    let matchedWaiter = null;
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.sessionId != null && w.sessionId !== this._sessionId) continue;
      if (w.cmds.includes(fr.cmd) && (!w.accept || w.accept(fr))) {
        this.waiters.splice(i, 1);
        matchedWaiter = w;
        if (this._activeReq && this._activeReq.waiter === w) {
          this._activeReq.decoderResult = "matched";
          this._activeReq.replyFirstByteMs = typeof fr.firstByteMs === "number" ? fr.firstByteMs : nowMs;
          this._activeReq.replyMs = nowMs;
          this._activeReq.replyPayloadLength = fr.payload.length;
          this._activeReq.replyPayloadHex = hex(fr.payload);
          this._activeReq.writeCompletedBeforeReply = this._activeReq.writeOk === true;
        }
        w.resolve(fr);
        break;
      }
    }
    if (!matchedWaiter) {
      // Check if this is a late response for a previously timed-out request in THIS session.
      this._lateTrackers = this._lateTrackers.filter(
        t => t.sessionId === this._sessionId && (nowMs - t.finalTimedOutAt <= t.lateWindowMs)
      );
      let matchedLate = false;
      for (let i = 0; i < this._lateTrackers.length; i++) {
        const t = this._lateTrackers[i];
        if (t.cmds.includes(fr.cmd) && (!t.accept || t.accept(fr))) {
          this._lateTrackers.splice(i, 1);
          matchedLate = true;
          this._consumeUnresolvedTimeout(fr.cmd, t.reqDiag.id);
          const delayAfterFinal = nowMs - t.finalTimedOutAt;
          const delayAfterFirst = nowMs - t.firstTimedOutAt;
          const attribution = t.reqDiag.attempts.length > 1 ? "ambiguous_after_retry" : "single_attempt_tx";
          t.attempt.lateResponse = true;
          t.attempt.lateResponseMs = nowMs;
          t.attempt.lateDelayAfterFirstTimeoutMs = delayAfterFirst;
          t.attempt.lateDelayAfterFinalTimeoutMs = delayAfterFinal;
          t.attempt.lateDelayAfterTimeoutMs = delayAfterFinal;
          t.attempt.latePayloadLength = fr.payload.length;
          t.attempt.latePayloadHex = hex(fr.payload);
          t.attempt.txOriginAttribution = attribution;
          t.reqDiag.lateResponse = true;
          t.reqDiag.lateResponseMs = nowMs;
          t.reqDiag.lateDelayAfterFirstTimeoutMs = delayAfterFirst;
          t.reqDiag.lateDelayAfterFinalTimeoutMs = delayAfterFinal;
          t.reqDiag.lateDelayAfterTimeoutMs = delayAfterFinal;
          t.reqDiag.latePayloadLength = fr.payload.length;
          t.reqDiag.latePayloadHex = hex(fr.payload);
          t.reqDiag.txOriginAttribution = attribution;
          this.log(
            `${fr.cmd.toString(16).toUpperCase()}: late reply after final timeout (+${delayAfterFinal} ms; +${delayAfterFirst} ms after first timeout, payload ${hex(fr.payload) || "empty"})`,
            "warn"
          );
          this.emit("late-reply", {
            diag: t.reqDiag,
            attempt: t.attempt,
            frame: fr,
            delayAfterTimeoutMs: delayAfterFinal,
            delayAfterFinalTimeoutMs: delayAfterFinal,
            delayAfterFirstTimeoutMs: delayAfterFirst,
          });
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
    const checkSession = () => {
      if (diag?.prepareSession != null &&
          (this._sessionClosed || !this.connected || this._sessionId !== diag.prepareSession)) {
        const error = new Error("Prepare connection changed");
        error.code = "BLE_DISCONNECTED";
        diag.writeOk = false;
        diag.disconnected = true;
        throw error;
      }
    };
    checkSession();
    if (diag && diag.txStartMs == null) diag.txStartMs = Date.now();
    if (diag) diag.configuredChunk = this.chunk;
    if (this.verbose && frame[2] !== 0xb0 && frame[2] !== 0xd0 && frame[2] !== 0x57) this.log(`tx ${hex(frame, " ")}`);
    try {
      for (let i = 0; i < frame.length; i += this.chunk) {
        const part = frame.slice(i, i + this.chunk);
        if (diag) { diag.chunkCount++; diag.chunkLengths.push(part.length); }
        checkSession();
        // A complete Prepare request needs every chunk. A callback during the
        // last rawWrite is possible even before the write promise settles.
        if (diag?.prepareSession != null) diag.rxBeforeFinalWrite = this.decoder.bytesSeen;
        await this.rawWrite(part);
        checkSession();
      }
      if (diag) {
        diag.writeDoneMs = Date.now();
        diag.writeDurationMs = diag.writeDoneMs - diag.txStartMs;
        diag.writeOk = true;
      }
    } catch (e) {
      if (e.code === "BLE_DISCONNECTED" || !this.connected || this.chunk <= SAFE_CHUNK) {
        const code = e.code === "BLE_DISCONNECTED" || !this.connected ? "BLE_DISCONNECTED" : "BLE_WRITE_FAILED";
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
  async request(cmd, payload = new Uint8Array(0), { timeout = 2000, tries = 1, reply = [cmd], accept = null, lateWindowMs = 5000, onDiagnostic = null } = {}) {
    if (this.connected && this._sessionClosed) this.beginSession();
    const sessionId = this._sessionId;
    const rxBeforeRequest = this.decoder.bytesSeen;
    const priorTimedOutRequestIds = [...new Set(
      reply.flatMap(c => (this._unresolvedTimeouts.get(c) || []).filter(e => e.remainingTx > 0).map(e => e.requestId))
    )];
    const reqDiag = {
      id: ++this._diagSeq,
      sessionId,
      cmd,
      cmdHex: "0x" + cmd.toString(16).toUpperCase().padStart(2, "0"),
      frameLength: 6 + payload.length,
      timeoutMs: timeout,
      maxTries: tries,
      startedAtMs: Date.now(),
      finishedAtMs: null,
      firstAttemptTimedOutAtMs: null,
      lastAttemptEndedAtMs: null,
      attempts: [],
      outcome: "pending",
      errorCode: null,
      txOriginAttribution: UNOBSERVED,
      originProofLimit: UNOBSERVED,
      contaminatedByPriorRequest: false,
      contaminatedByPriorAttempt: false,
      framePredatedRequest: false,
      framePredatedAttempt: false,
      priorTimedOutRequestIds,
      receivedDuringAttempt: null,
      receivedAtMs: null,
      priorTimedOutAttempts: [],
      replyMatchedAfterPriorTimeout: false,
      lateResponse: false,
      lateResponseMs: null,
      lateDelayAfterFirstTimeoutMs: null,
      lateDelayAfterFinalTimeoutMs: null,
      lateDelayAfterTimeoutMs: null,
      latePayloadLength: null,
      latePayloadHex: null,
    };
    const recordDiag = () => {
      reqDiag.finishedAtMs = Date.now();
      this.lastRequestDiag = reqDiag;
      if (onDiagnostic) onDiagnostic(reqDiag);
      this.diagnostics.push(reqDiag);
      if (this.diagnostics.length > DIAG_MAX) this.diagnostics.splice(0, this.diagnostics.length - DIAG_MAX);
    };

    const timedOutAttempts = [];
    for (let a = 1; a <= tries; a++) {
      let w;
      const got = new Promise(resolve => { w = { cmds: reply, accept, resolve, disconnected: false, sessionId }; this.waiters.push(w); });
      const att = {
        attempt: a,
        prepareSession: cmd === 0x55 ? sessionId : null,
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
        txOriginAttribution: UNOBSERVED,
        priorTimedOutAttempts: [...timedOutAttempts],
        writeCompletedBeforeReply: null,
        framePredatedRequest: false,
        framePredatedAttempt: false,
        replyFirstByteMs: null,
        lateResponse: false,
        lateResponseMs: null,
        lateDelayAfterFirstTimeoutMs: null,
        lateDelayAfterFinalTimeoutMs: null,
        lateDelayAfterTimeoutMs: null,
        latePayloadLength: null,
        latePayloadHex: null,
        replyMs: null,
        replyPayloadLength: null,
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
        reqDiag.lastAttemptEndedAtMs = Date.now();
        reqDiag.outcome = e.code === "BLE_DISCONNECTED" ? "disconnected" : "write_failed";
        reqDiag.errorCode = e.code || "BLE_WRITE_FAILED";
        recordDiag();
        e.diagnostics = reqDiag;
        throw e;
      }
      att.waitStartMs = Date.now();
      let timerId = 0;
      const timer = new Promise(resolve => { timerId = setTimeout(() => resolve(null), timeout); });
      let res;
      try {
        res = await Promise.race([got, timer]);
      } finally {
        clearTimeout(timerId);
      }
      const endMs = Date.now();
      att.waitDurationMs = endMs - att.waitStartMs;
      att.rawNotifyAfter = this.rawCount;
      att.rawNotifyDelta = att.rawNotifyAfter - att.rawNotifyBefore;
      att.waiter = undefined;
      this._activeReq = null;
      // Even a resolved reply cannot approve work on a replacement connection.
      if (res && cmd === 0x55 && (w.disconnected || !this.connected || this._sessionClosed || sessionId !== this._sessionId)) res = null;
      if (res) {
        const frameFirstMs = att.replyFirstByteMs ?? att.replyMs ?? endMs;
        const ordinal = cmd === 0x55 ? res.firstByteOrdinal : undefined;
        const framePredatedRequest = frameFirstMs < reqDiag.startedAtMs ||
          (ordinal != null && ordinal <= rxBeforeRequest);
        const framePredatedAttempt = att.txStartMs != null && frameFirstMs < att.txStartMs;
        const beforeFinalWrite = ordinal != null && att.rxBeforeFinalWrite != null && ordinal <= att.rxBeforeFinalWrite;
        reqDiag.replyPredatedFinalWrite = beforeFinalWrite;
        const hasPriorTimedOutReq = reqDiag.priorTimedOutRequestIds.length > 0;
        const sameReqRetry = timedOutAttempts.length > 0;
        const priorAttemptLeak = sameReqRetry && (framePredatedAttempt || beforeFinalWrite || att.writeCompletedBeforeReply === false);

        att.framePredatedRequest = framePredatedRequest;
        att.framePredatedAttempt = framePredatedAttempt;
        att.priorTimedOutAttempts = [...timedOutAttempts];
        reqDiag.framePredatedRequest = framePredatedRequest;
        reqDiag.framePredatedAttempt = framePredatedAttempt;
        reqDiag.receivedDuringAttempt = a;
        reqDiag.receivedAtMs = att.replyMs ?? endMs;
        reqDiag.priorTimedOutAttempts = [...timedOutAttempts];
        reqDiag.replyMatchedAfterPriorTimeout = sameReqRetry || hasPriorTimedOutReq;
        reqDiag.lastAttemptEndedAtMs = endMs;
        // Clear any earlier late trackers for this request now that a reply arrived.
        this._lateTrackers = this._lateTrackers.filter(t => t.reqDiag !== reqDiag);

        if (hasPriorTimedOutReq || framePredatedRequest || (cmd === 0x55 && !sameReqRetry && (framePredatedAttempt || beforeFinalWrite))) {
          att.txOriginAttribution = "ambiguous_prior_request";
          reqDiag.txOriginAttribution = "ambiguous_prior_request";
          reqDiag.originProofLimit = "protocol_lacks_sequence_id";
          reqDiag.contaminatedByPriorRequest = true;
          reqDiag.outcome = "ambiguous_origin";
          reqDiag.errorCode = "AMBIGUOUS_PRIOR_REQUEST";
          this.log(
            `${cmd.toString(16).toUpperCase()}: reply during attempt ${a}/${tries} cannot be attributed to current request (unresolved prior timed-out request(s) [${reqDiag.priorTimedOutRequestIds.join(",")}] / predated=${framePredatedRequest} / beforeFinalWrite=${beforeFinalWrite})`,
            "warn"
          );
        } else if (priorAttemptLeak) {
          att.txOriginAttribution = "prior_attempt_late_reply";
          reqDiag.txOriginAttribution = "prior_attempt_late_reply";
          reqDiag.originProofLimit = "protocol_lacks_sequence_id";
          reqDiag.contaminatedByPriorAttempt = true;
          reqDiag.outcome = "ambiguous_origin";
          reqDiag.errorCode = "PRIOR_ATTEMPT_LATE_REPLY";
          this.log(
            `${cmd.toString(16).toUpperCase()}: reply during retry attempt ${a}/${tries} before retry write completion (origin unconfirmed)`,
            "warn"
          );
        } else if (sameReqRetry) {
          att.txOriginAttribution = "same_request_retry_attempt_ambiguous";
          reqDiag.txOriginAttribution = "same_request_retry_attempt_ambiguous";
          reqDiag.originProofLimit = "protocol_lacks_sequence_id";
          reqDiag.outcome = "ok";
          reqDiag.errorCode = null;
          this.log(
            `${cmd.toString(16).toUpperCase()}: reply received during retry attempt ${a}/${tries} after timeout on attempt(s) [${timedOutAttempts.join(",")}]; TX attempt index unconfirmed (protocol lacks sequence ID)`,
            "warn"
          );
        } else {
          att.txOriginAttribution = "single_attempt_same_request";
          reqDiag.txOriginAttribution = "single_attempt_same_request";
          reqDiag.outcome = "ok";
          reqDiag.errorCode = null;
        }
        recordDiag();
        return res;
      }
      this.waiters = this.waiters.filter(x => x !== w);
      if (w.disconnected || !this.connected || this._sessionClosed || sessionId !== this._sessionId) {
        att.disconnected = true;
        reqDiag.lastAttemptEndedAtMs = endMs;
        reqDiag.outcome = "disconnected";
        reqDiag.errorCode = "BLE_DISCONNECTED";
        this.log(`${cmd.toString(16).toUpperCase()}: disconnected while waiting for reply (try ${a}/${tries}; notifications so far: ${this.rawCount})`, "warn");
        recordDiag();
        return null;
      }
      timedOutAttempts.push(a);
      if (reqDiag.firstAttemptTimedOutAtMs == null) reqDiag.firstAttemptTimedOutAtMs = endMs;
      reqDiag.lastAttemptEndedAtMs = endMs;
      if (tries > 1) this.log(`${cmd.toString(16).toUpperCase()}: no reply (try ${a}/${tries}; notifications so far: ${this.rawCount ?? "n/a"})`, "warn");
    }
    if (!this._sessionClosed && sessionId === this._sessionId) {
      this._recordUnresolvedTimeout(reply, reqDiag);
    }
    if (lateWindowMs > 0 && !this._sessionClosed && sessionId === this._sessionId) {
      const lastAtt = reqDiag.attempts[reqDiag.attempts.length - 1];
      this._lateTrackers.push({
        cmds: reply,
        accept,
        sessionId,
        firstTimedOutAt: reqDiag.firstAttemptTimedOutAtMs ?? reqDiag.lastAttemptEndedAtMs,
        finalTimedOutAt: reqDiag.lastAttemptEndedAtMs,
        lateWindowMs,
        attempt: lastAtt,
        reqDiag,
      });
    }
    const hadInvalid = reqDiag.attempts.some(a => a.checksumFailed || a.unexpectedResponse || (a.rawNotifyDelta > 0 && a.decoderResult !== "matched"));
    reqDiag.outcome = reqDiag.lateResponse ? "late_response" : hadInvalid ? "invalid_response" : "timeout";
    reqDiag.errorCode = reqDiag.lateResponse ? "LATE_RESPONSE" : hadInvalid ? "INVALID_RESPONSE" : "TIMEOUT";
    recordDiag();
    return null;
  }

  async readStatus() {
    const t0 = Date.now();
    this.recordConnStep("status_read_start", { ok: true });
    const r = await this.request(0xa0, new Uint8Array(0), { timeout: 2000, tries: 3, reply: [0xa0, 0xa1, 0xa3] });
    const dur = Date.now() - t0;
    if (r && r.payload) {
      this.recordConnStep("status_reply_received", { ok: true, durationMs: dur, detail: `${r.payload.length} bytes` });
    } else {
      this.recordConnStep("status_reply_received", { ok: false, durationMs: dur, code: "timeout", detail: "no status reply" });
    }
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
    const wasConnected = this.connected;
    this.connected = false;
    this.authed = false;
    this.status = null;
    this.boot = null;
    this.connDiag.gattConnected = false;
    if (this.connDiag.notifyStatus === "started" || this.connDiag.notifyStatus === "mock") {
      this.connDiag.notifyStatus = "stopped";
    }
    this.endSession();
    for (const w of this.waiters.splice(0)) { w.disconnected = true; w.resolve(null); }
    if (wasConnected) this.recordConnStep("disconnect", { ok: true });
    this.emit("state", { connected: false });
  }
}

// Web Bluetooth link.
export class WebLink extends LinkBase {
  constructor() {
    super();
    this.device = null;
    this.chr = null;
    this.writeMode = "withResponse";
    this._boundChr = null;
    this._onNotify = null;
    this.onDisc = () => { this.log("disconnected", "warn"); this.dropLink(); };
  }

  static available() { return !!(globalThis.navigator && navigator.bluetooth); }

  isGattConnected() {
    return Boolean(!this.retired && this.device && this.device.gatt && this.device.gatt.connected);
  }

  _detachNotify() {
    if (this._boundChr && this._onNotify && typeof this._boundChr.removeEventListener === "function") {
      this._boundChr.removeEventListener("characteristicvaluechanged", this._onNotify);
    }
    this._boundChr = null;
    this._onNotify = null;
  }

  // device: a device that the app already picked (the chooser also lists the H2 board, see app.js connect()).
  async open({ all = false, device = null } = {}) {
    const opts = all
      ? { acceptAllDevices: true, optionalServices: [SVC] }
      : { filters: [{ services: [SVC] }, { namePrefix: "TSL" }, { namePrefix: "FFKJ" }], optionalServices: [SVC] };
    if (this.device && typeof this.device.removeEventListener === "function") {
      this.device.removeEventListener("gattserverdisconnected", this.onDisc);
    }
    if (device) {
      this.device = device;
    } else {
      const tSel = Date.now();
      try {
        this.device = await navigator.bluetooth.requestDevice(opts);
        this.recordConnStep("device_select", { ok: true, durationMs: Date.now() - tSel });
      } catch (e) {
        this.connDiag.lastErrorStep = "device_select";
        this.connDiag.lastErrorMessage = e?.message || String(e);
        this.recordConnStep("device_select", { ok: false, durationMs: Date.now() - tSel, code: e?.name || "error", detail: e?.message });
        e.connStep = "device_select";
        throw e;
      }
    }
    this.device.addEventListener("gattserverdisconnected", this.onDisc);
    return this.attach();
  }

  async attach({ isReconnect = false } = {}) {
    const d = this.device;
    this.name = d.name || "(no name)";
    this.id = d.id;
    this.connDiag.gattConnected = false;
    this.connDiag.serviceDiscovery = "idle";
    this.connDiag.charDiscovery = "idle";
    this.connDiag.notifyStatus = "idle";
    this.emit("state", { connecting: true });
    this._attaching = true;
    const tAttach = Date.now();
    let step = "gatt_connect";
    let tStep = Date.now();
    try {
      const server = await d.gatt.connect();
      this.connDiag.gattConnected = Boolean(d.gatt && d.gatt.connected);
      this.recordConnStep("gatt_connect", { ok: true, durationMs: Date.now() - tStep });
      if (this.retired) throw new Error("this link was replaced by a new connection");

      step = "service_discovery";
      tStep = Date.now();
      const svc = await server.getPrimaryService(SVC);
      this.connDiag.serviceDiscovery = "ok";
      this.recordConnStep("service_discovery", { ok: true, durationMs: Date.now() - tStep });

      step = "char_discovery";
      tStep = Date.now();
      const chars = await svc.getCharacteristics();
      const short = c => { const u = String(c.uuid).toLowerCase(); return u.length > 8 ? u.slice(4, 8) : u.padStart(4, "0").slice(-4); }; // Bluefy gives "fff1", others the full UUID
      this._detachNotify();
      this.chr = chars.find(c => short(c) === "fff1") || chars.find(c => c.properties && c.properties.notify) || chars[0];
      if (!this.chr) throw new Error("no usable characteristic in service");
      const p = this.chr.properties;
      const props = p ? ["read", "write", "writeWithoutResponse", "notify", "indicate"].filter(k => p[k]).join(",") : "none reported";
      this.connDiag.charDiscovery = "ok";
      this.recordConnStep("char_discovery", { ok: true, durationMs: Date.now() - tStep, detail: `${chars.length} char(s), properties: ${props}` });
      this.log(`service has ${chars.length} characteristic(s); using ${this.chr.uuid} (properties: ${props})`);

      step = "notify_start";
      tStep = Date.now();
      const sessionId = this.beginSession();
      this._boundChr = this.chr;
      this._onNotify = e => {
        // The browser can hand the same characteristic object to a later link or reconnect. Only the active session reads it.
        if (this.retired || this._sessionClosed || sessionId !== this._sessionId || e.target !== this.chr) return;
        const v = e.target.value;
        const bytes = v && v.buffer ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v || []);
        this.recordRawNotify(bytes.length);
        if (this.rawCount <= 3) this.log(`notify #${this.rawCount}: ${bytes.length} bytes`);
        this.receive(bytes, { counted: true, sessionId });
      };
      this.chr.addEventListener("characteristicvaluechanged", this._onNotify);
      await this.chr.startNotifications();
      this.connDiag.notifyStatus = "started";
      this.recordConnStep("notify_start", { ok: true, durationMs: Date.now() - tStep });
      this.log("notifications started");
      this.connected = true;
      this.connDiag.gattConnected = this.isGattConnected();
      if (isReconnect) this.recordConnStep("reconnect", { ok: true, durationMs: Date.now() - tAttach });
      this.log(`connected: ${this.name}`, "ok");
      this.emit("state", { connected: true });
    } catch (e) {
      if (step === "service_discovery") this.connDiag.serviceDiscovery = "failed";
      else if (step === "char_discovery") this.connDiag.charDiscovery = "failed";
      else if (step === "notify_start") this.connDiag.notifyStatus = "failed";
      this.connDiag.lastErrorStep = step;
      this.connDiag.lastErrorMessage = e?.message || String(e);
      this.recordConnStep(step, { ok: false, durationMs: Date.now() - tStep, code: e?.name || "error", detail: e?.message });
      if (isReconnect) this.recordConnStep("reconnect", { ok: false, durationMs: Date.now() - tAttach, code: step, detail: e?.message });
      this._detachNotify();
      this.connected = false;
      this.status = null;
      this.boot = null;
      this.endSession();
      if (!this.retired && d && d.gatt && d.gatt.connected) {
        try { d.gatt.disconnect(); } catch { /* ignore cleanup error */ }
      }
      this.connDiag.gattConnected = false;
      if (e && typeof e === "object") e.connStep = step;
      this.emit("state", { connected: false, error: e?.message || String(e), errorStep: step });
      throw e;
    } finally {
      this._attaching = false;
    }
  }

  async reconnect() {
    if (this.device) return this.attach({ isReconnect: true });
    throw new Error("no device");
  }

  async rawWrite(part) {
    const c = this.chr;
    const p = c.properties;
    if (this.writeMode === "withoutResponse" && typeof c.writeValueWithoutResponse === "function") {
      await c.writeValueWithoutResponse(part);
      return;
    }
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
    this._detachNotify();
    if (this.device) this.device.removeEventListener("gattserverdisconnected", this.onDisc);
    this.connected = false;
    this.endSession();
    for (const w of this.waiters.splice(0)) { w.disconnected = true; w.resolve(null); }
  }
}
