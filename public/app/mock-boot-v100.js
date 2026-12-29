// Independent Bootloader V1.0.00 (18-byte status) state-machine mock for TSL6 Prepare Diagnostics (v2.6).
// Completely decoupled from real Web Bluetooth (never accesses navigator.bluetooth or WebLink).
// Passing scenarios here validate web-app diagnostic and state handling only; they do NOT prove real V1.0.00 bootloader behavior.

import { LinkBase, Decoder, encode } from "./ble.js";
import { PAGE, uid14, inspectImage, flashPages } from "../lib/tsl6-flash.js";
import { hex } from "../lib/tsl6-settings.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));

export const SYNTH_MOD_ID_HEX = "A1A2A3A4A5A6A7A8A9AAABAC";
export const SYNTH_WRONG_MOD_ID_HEX = "112233445566778899AABBCC";

export function makeBootV100Status18(modIdHex = SYNTH_MOD_ID_HEX) {
  const raw12 = new Uint8Array(12);
  for (let i = 0; i < 12; i++) raw12[i] = parseInt(modIdHex.slice(i * 2, i * 2 + 2), 16);
  // Observed V1.0.00 18-byte boot status format: [00, 10, 10, 00] + 12B module ID + 2B tail
  return Uint8Array.from([0x00, 0x10, 0x10, 0x00, ...raw12, raw12[0], raw12[1]]);
}

export function makeSyntheticFirmware72() {
  const totalPages = 72;
  const buf = new Uint8Array(totalPages * PAGE);
  for (let i = 0; i < totalPages; i++) {
    const off = i * PAGE;
    buf[off] = (i >> 8) & 0xff;
    buf[off + 1] = i & 0xff;
    for (let j = 2; j < PAGE; j++) {
      buf[off + j] = (i * 29 + j * 17 + 5) & 0xff;
    }
  }
  buf[2] = 0x6f; // RISC-V JAL opcode
  return buf;
}

export class BootV100MockLink extends LinkBase {
  constructor(scenario = {}) {
    super();
    this.id = "mock-boot-v100";
    this.name = "TSL6-BOOT (V1.0.00 18B Mock)";
    this.hwType = 6;
    this.chunk = scenario.chunk ?? 240;
    this.modIdHex = scenario.modIdHex ?? SYNTH_MOD_ID_HEX;
    this.expectedUid14 = uid14(this.modIdHex);
    this.scenario = {
      statusDelayMs: 8,
      writeDelayMs: 1,
      prepareBehavior: "ok", // ok | accept_drop_reply | ignore_no_process | late_reply | reject_uid | corrupt_reply | disconnect_mid_wait | write_fail
      prepareLateDelayMs: 180,
      startBehavior: "ok", // ok | reject_ff
      rxSplitChunks: null, // e.g., [3, 4] to test fragmented notification reassembly
      failWriteAtByteLimit: null,
      ...scenario,
    };
    this.txDecoder = new Decoder();
    this._pendingTimers = new Set();

    // Separate module-internal state (ground truth invisible to the web app on real hardware)
    this.internal = {
      bootVersion: "V1.0.00",
      hwType: 6,
      statusPayloadLength: 18,
      fsmState: "BOOT_IDLE",
      statusQueryCount: 0,
      prepareReceivedCount: 0,
      prepareProcessed: false,
      prepareRejectedReason: null,
      droppedReplyCount: 0,
      startReceivedCount: 0,
      startAccepted: false,
      pagesWritten: 0,
      finishReceived: false,
      rxWriteChunkCount: 0,
      rxWriteChunkSizes: [],
      reassembledFrameCommands: [],
      disconnectedInternally: false,
    };
  }

  _later(ms, fn) {
    const t = setTimeout(() => {
      this._pendingTimers.delete(t);
      fn();
    }, ms);
    this._pendingTimers.add(t);
    return t;
  }

  clearTimers() {
    for (const t of this._pendingTimers) clearTimeout(t);
    this._pendingTimers.clear();
  }

  async open() {
    this.connected = true;
    this.log(`connected: ${this.name}`, "ok");
    this.emit("state", { connected: true });
  }

  close() {
    this.clearTimers();
    this.internal.disconnectedInternally = true;
    this.internal.fsmState = "DISCONNECTED";
    this.dropLink();
  }

  _sendNotifyFrame(rawFrame, delayMs = 8) {
    const parts = [];
    if (Array.isArray(this.scenario.rxSplitChunks) && this.scenario.rxSplitChunks.length > 0 && rawFrame.length > 2) {
      let off = 0;
      for (const sz of this.scenario.rxSplitChunks) {
        if (off >= rawFrame.length) break;
        parts.push(rawFrame.slice(off, off + sz));
        off += sz;
      }
      if (off < rawFrame.length) parts.push(rawFrame.slice(off));
    } else {
      parts.push(rawFrame);
    }
    parts.forEach((chunk, idx) => {
      this._later(delayMs + idx * 4, () => {
        if (!this.connected) return;
        this.receive(chunk);
      });
    });
  }

  async rawWrite(part) {
    const copy = Uint8Array.from(part);
    if (this.scenario.writeDelayMs > 0) await sleep(this.scenario.writeDelayMs);
    if (!this.connected) {
      const e = new Error("GATT Server is disconnected");
      e.code = "BLE_DISCONNECTED";
      throw e;
    }
    if (this.scenario.prepareBehavior === "write_fail" && this.internal.statusQueryCount > 0) {
      throw new Error("Simulated GATT writeValueWithResponse failure");
    }
    if (this.scenario.failWriteAtByteLimit && copy.length > this.scenario.failWriteAtByteLimit) {
      throw new Error(`Simulated MTU limit exceeded (${copy.length} > ${this.scenario.failWriteAtByteLimit})`);
    }

    this.internal.rxWriteChunkCount++;
    if (this.internal.rxWriteChunkSizes.length < 32) this.internal.rxWriteChunkSizes.push(copy.length);
    for (const fr of this.txDecoder.feed(copy)) {
      this.internal.reassembledFrameCommands.push(fr.cmd);
      this._handleFrame(fr.cmd, fr.payload);
    }
  }

  _uidMatches(payload) {
    return payload.length === 15
      && payload[0] === 0x01
      && payload.slice(1).every((b, i) => b === this.expectedUid14[i]);
  }

  _handleFrame(cmd, payload) {
    if (cmd === 0xa0) {
      this.internal.statusQueryCount++;
      this._sendNotifyFrame(encode(0xa0, makeBootV100Status18(this.modIdHex)), this.scenario.statusDelayMs);
      return;
    }

    if (cmd === 0x55) {
      this.internal.prepareReceivedCount++;
      const uidOk = this._uidMatches(payload);
      const mode = this.scenario.prepareBehavior;

      if (mode === "ignore_no_process") {
        // Module did NOT process prepare (e.g., unsupported V1.0.00 command format or closed window)
        this.internal.prepareProcessed = false;
        this.internal.fsmState = "BOOT_IDLE";
        return;
      }

      if (mode === "accept_drop_reply") {
        // Module DID process prepare internally, but BLE notification is lost in transit
        if (uidOk) {
          this.internal.prepareProcessed = true;
          this.internal.fsmState = "PREPARE_ACCEPTED";
        }
        this.internal.droppedReplyCount++;
        return;
      }

      if (mode === "late_reply") {
        if (uidOk) {
          this.internal.prepareProcessed = true;
          this.internal.fsmState = "PREPARE_ACCEPTED";
        }
        // Only send late reply after final timeout (or delayed past request timeout)
        if (this.internal.prepareReceivedCount === 1) {
          this._sendNotifyFrame(encode(0x55, Uint8Array.of(uidOk ? 0x00 : 0x01)), this.scenario.prepareLateDelayMs);
        }
        return;
      }

      if (mode === "corrupt_reply") {
        const bad = encode(0x55, Uint8Array.of(0x00));
        bad[bad.length - 1] ^= 0xff; // intentionally break checksum
        this._sendNotifyFrame(bad, 8);
        return;
      }

      if (mode === "disconnect_mid_wait") {
        this.internal.droppedReplyCount++;
        this._later(15, () => {
          this.internal.disconnectedInternally = true;
          this.internal.fsmState = "DISCONNECTED";
          this.dropLink();
        });
        return;
      }

      // Standard / reject_uid behavior
      if (!uidOk || mode === "reject_uid") {
        this.internal.prepareProcessed = false;
        this.internal.prepareRejectedReason = "UID_MISMATCH";
        this.internal.fsmState = "BOOT_IDLE";
        this._sendNotifyFrame(encode(0x55, Uint8Array.of(0x01)), 8);
        return;
      }

      this.internal.prepareProcessed = true;
      this.internal.fsmState = "PREPARE_ACCEPTED";
      this._sendNotifyFrame(encode(0x55, Uint8Array.of(0x00)), 8);
      return;
    }

    if (cmd === 0x53) {
      this.internal.startReceivedCount++;
      const uidOk = this._uidMatches(payload);
      if (this.scenario.startBehavior === "reject_ff" || !this.internal.prepareProcessed || !uidOk) {
        this.internal.startAccepted = false;
        this._sendNotifyFrame(encode(0x53, Uint8Array.of(0xff)), 8);
        return;
      }
      this.internal.startAccepted = true;
      this.internal.fsmState = "FLASH_STARTED";
      this._sendNotifyFrame(encode(0x53, Uint8Array.of(0x00)), 8);
      return;
    }

    if (cmd === 0x57) {
      if (this.internal.startAccepted) {
        this.internal.fsmState = "WRITING_PAGES";
        this.internal.pagesWritten++;
        this._sendNotifyFrame(encode(0x57, Uint8Array.of(0x00)), 2);
      }
      return;
    }

    if (cmd === 0x45) {
      this.internal.finishReceived = true;
      this.internal.fsmState = "FINISHED";
      this._sendNotifyFrame(encode(0x45, Uint8Array.of(0x00)), 6);
    }
  }

  snapshotInternal() {
    return {
      ...this.internal,
      rxWriteChunkSizes: [...this.internal.rxWriteChunkSizes],
      reassembledCmdSummary: {
        total: this.internal.reassembledFrameCommands.length,
        A0: this.internal.reassembledFrameCommands.filter(c => c === 0xa0).length,
        P55: this.internal.reassembledFrameCommands.filter(c => c === 0x55).length,
        S53: this.internal.reassembledFrameCommands.filter(c => c === 0x53).length,
        W57: this.internal.reassembledFrameCommands.filter(c => c === 0x57).length,
        F45: this.internal.reassembledFrameCommands.filter(c => c === 0x45).length,
      },
    };
  }
}

export const SCENARIO_DEFINITIONS = [
  {
    id: "TEST-01",
    title: "정상 Prepare 응답 (V1.0.00 / 18B / 72 pages)",
    config: { chunk: 240, prepareBehavior: "ok" },
    flashOpts: { prepareTimeoutMs: 120, prepareTries: 3, lateGraceMs: 80 },
    uidHex: SYNTH_MOD_ID_HEX,
    expectedOutcome: "SUCCESS",
  },
  {
    id: "TEST-02",
    title: "Prepare 처리 완료 후 응답 유실",
    config: { chunk: 240, prepareBehavior: "accept_drop_reply" },
    flashOpts: { prepareTimeoutMs: 100, prepareTries: 3, lateGraceMs: 60 },
    uidHex: SYNTH_MOD_ID_HEX,
    expectedOutcome: "PREPARE_TIMEOUT",
  },
  {
    id: "TEST-03",
    title: "Prepare 요청 미처리",
    config: { chunk: 240, prepareBehavior: "ignore_no_process" },
    flashOpts: { prepareTimeoutMs: 100, prepareTries: 3, lateGraceMs: 60 },
    uidHex: SYNTH_MOD_ID_HEX,
    expectedOutcome: "PREPARE_TIMEOUT",
  },
  {
    id: "TEST-04",
    title: "Prepare 응답 지연 (Timeout 이후 지연 도착)",
    config: { chunk: 240, prepareBehavior: "late_reply", prepareLateDelayMs: 160 },
    flashOpts: { prepareTimeoutMs: 90, prepareTries: 1, lateGraceMs: 160 },
    uidHex: SYNTH_MOD_ID_HEX,
    expectedOutcome: "PREPARE_LATE_RESPONSE",
  },
  {
    id: "TEST-05",
    title: "잘못된 UID 응답 (명시적 거부 + 손상 응답 검증 포함)",
    config: { chunk: 240, prepareBehavior: "reject_uid" },
    flashOpts: { prepareTimeoutMs: 120, prepareTries: 3, lateGraceMs: 60 },
    uidHex: SYNTH_WRONG_MOD_ID_HEX,
    expectedOutcome: "PREPARE_REJECTED",
    extraInvalidCheck: true,
  },
  {
    id: "TEST-06",
    title: "Prepare 성공 후 Start(0x53) 거절",
    config: { chunk: 240, prepareBehavior: "ok", startBehavior: "reject_ff" },
    flashOpts: { prepareTimeoutMs: 120, prepareTries: 3, lateGraceMs: 60 },
    uidHex: SYNTH_MOD_ID_HEX,
    expectedOutcome: "START_REJECTED",
  },
  {
    id: "TEST-07",
    title: "BLE 패킷 분할(20B) 및 재조립 (72 pages + 쓰기 실패 검증)",
    config: { chunk: 20, prepareBehavior: "ok", rxSplitChunks: [3, 4], writeDelayMs: 0 },
    flashOpts: { prepareTimeoutMs: 150, prepareTries: 3, lateGraceMs: 60 },
    uidHex: SYNTH_MOD_ID_HEX,
    expectedOutcome: "SUCCESS",
    extraWriteFailCheck: true,
  },
  {
    id: "TEST-08",
    title: "BLE 연결 종료 및 응답 유실",
    config: { chunk: 240, prepareBehavior: "disconnect_mid_wait" },
    flashOpts: { prepareTimeoutMs: 150, prepareTries: 3, lateGraceMs: 60 },
    uidHex: SYNTH_MOD_ID_HEX,
    expectedOutcome: "BLE_DISCONNECTED",
  },
];

export async function runScenario(def, cachedImage = null) {
  const img = cachedImage || await inspectImage(makeSyntheticFirmware72(), "SYNTHETIC_72P_MOCK.bin");
  const link = new BootV100MockLink(def.config);
  let errorCode = null;
  let errorMessage = null;
  let pagesReported = 0;
  let flashCompleted = false;

  await link.open();
  const statusPayload = await link.readStatus();
  const statusHexPrefix = statusPayload ? hex(statusPayload.slice(0, 4), " ") : null;

  try {
    await flashPages(link, img.pages, uid14(def.uidHex), {
      ...def.flashOpts,
      onPage: (done) => { pagesReported = done; },
    });
    flashCompleted = true;
  } catch (e) {
    errorCode = e.code || (/0x53 start failed/.test(e.message) ? "START_REJECTED" : "ERROR");
    errorMessage = e.message;
  } finally {
    link.clearTimers();
  }

  const prepareDiag = link.getDiagnostics().find(d => d.cmd === 0x55) || null;
  const result = {
    id: def.id,
    title: def.title,
    expectedOutcome: def.expectedOutcome,
    actualOutcome: flashCompleted ? "SUCCESS" : errorCode,
    passed: (flashCompleted ? "SUCCESS" : errorCode) === def.expectedOutcome,
    imageCheck: { pages: img.pages.length, problems: img.problems, status: "Image OK (synthetic)" },
    moduleInternalState: link.snapshotInternal(),
    webAppObservedState: {
      connectedAtEnd: link.connected,
      statusPayloadLength: statusPayload ? statusPayload.length : 0,
      statusHeaderHex: statusHexPrefix,
      rawNotificationCount: link.rawCount,
      flashCompleted,
      pagesReported,
      errorCode,
      errorMessage,
      prepareDiagnostics: prepareDiag,
    },
  };

  if (def.extraInvalidCheck) {
    const invLink = new BootV100MockLink({ chunk: 240, prepareBehavior: "corrupt_reply" });
    await invLink.open();
    await invLink.readStatus();
    let invCode = null, invMsg = null;
    try {
      await flashPages(invLink, img.pages, uid14(SYNTH_MOD_ID_HEX), { prepareTimeoutMs: 100, prepareTries: 1, lateGraceMs: 40 });
    } catch (e) {
      invCode = e.code; invMsg = e.message;
    } finally {
      invLink.clearTimers();
    }
    result.subChecks = {
      invalidResponseCheck: {
        expected: "PREPARE_INVALID_RESPONSE",
        actual: invCode,
        passed: invCode === "PREPARE_INVALID_RESPONSE",
        errorMessage: invMsg,
        prepareDiagnostics: invLink.getDiagnostics().find(d => d.cmd === 0x55) || null,
      },
    };
    if (invCode !== "PREPARE_INVALID_RESPONSE") result.passed = false;
  }

  if (def.extraWriteFailCheck) {
    const wfLink = new BootV100MockLink({ chunk: 20, prepareBehavior: "write_fail" });
    await wfLink.open();
    await wfLink.readStatus();
    let wfCode = null, wfMsg = null;
    try {
      await flashPages(wfLink, img.pages, uid14(SYNTH_MOD_ID_HEX), { prepareTimeoutMs: 100, prepareTries: 1, lateGraceMs: 40 });
    } catch (e) {
      wfCode = e.code; wfMsg = e.message;
    } finally {
      wfLink.clearTimers();
    }
    result.subChecks = {
      writeFailedCheck: {
        expected: "BLE_WRITE_FAILED",
        actual: wfCode,
        passed: wfCode === "BLE_WRITE_FAILED",
        errorMessage: wfMsg,
        prepareDiagnostics: wfLink.getDiagnostics().find(d => d.cmd === 0x55) || null,
      },
    };
    if (wfCode !== "BLE_WRITE_FAILED") result.passed = false;
  }

  return result;
}

export async function runAllScenarios() {
  const img = await inspectImage(makeSyntheticFirmware72(), "SYNTHETIC_72P_MOCK.bin");
  const results = [];
  for (const def of SCENARIO_DEFINITIONS) {
    results.push(await runScenario(def, img));
  }
  return {
    schema: "tsl6-prepare-diagnostics-v2.6",
    generatedAt: new Date().toISOString(),
    disclaimer: "Synthetic V1.0.00/18B mock simulation only. Mock pass does NOT prove real hardware bootloader behavior.",
    total: results.length,
    passedCount: results.filter(r => r.passed).length,
    results,
  };
}
