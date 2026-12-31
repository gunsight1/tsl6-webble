#!/usr/bin/env node
// Offline WebBLE Prepare log & diagnostics analyzer (TSL6 WebBLE v2.10).
// Supports legacy `log` arrays, newer `diagnostics`/`requests` objects, and combined exports.
// Never makes network requests. Never outputs device ID, MAC, VIN, password, raw packet hex, or personal paths.
// Absent/unobserved values are preserved as "unobserved" (never coerced to 0).
// Usage: node scripts/tsl6-webble__v2_10__observe.mjs <file1.json> [file2.json ...]

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const UNOBSERVED = "unobserved";
const STATUS_CMDS = new Set(["0xA0", "0xA1", "0xA3"]);

function median(nums) {
  const valid = nums.filter(x => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!valid.length) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : Math.round(((valid[mid - 1] + valid[mid]) / 2) * 100) / 100;
}

function numOrUnobserved(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : UNOBSERVED;
}

function boolOrUnobserved(v) {
  return typeof v === "boolean" ? v : UNOBSERVED;
}

function strOrUnobserved(v) {
  return typeof v === "string" && v.length > 0 ? v : UNOBSERVED;
}

function parseIsoLine(line) {
  if (typeof line !== "string") return null;
  const m = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s+(.*)$/);
  if (!m) return { ts: null, ms: null, text: line.trim() };
  const ms = Date.parse(m[1]);
  return { ts: m[1], ms: Number.isFinite(ms) ? ms : null, text: m[2].trim() };
}

// Classify a single legacy log line WITHOUT retaining raw TX/RX payload bytes or device identifiers.
function classifyLogLine(line) {
  const parsed = parseIsoLine(line);
  if (!parsed) return null;
  const { ts, ms, text } = parsed;

  if (/^connected\b/i.test(text) || /^reconnected\b/i.test(text) || /gatt connected/i.test(text)) {
    return { kind: "connect", ts, ms, sig: `${ts}|connect` };
  }
  if (/^disconnected\b/i.test(text) || /gattserverdisconnected/i.test(text) || /disconnected while waiting/i.test(text)) {
    const m55 = text.match(/^55:\s*disconnected while waiting.*try\s+(\d+)\/(\d+).*notifications so far:\s*(\d+)/i);
    return {
      kind: "disconnect",
      ts,
      ms,
      cmd: m55 ? "0x55" : null,
      tryNum: m55 ? Number(m55[1]) : null,
      maxTries: m55 ? Number(m55[2]) : null,
      notificationsSoFar: m55 ? Number(m55[3]) : null,
      sig: `${ts}|disconnect|${m55 ? m55[1] : ""}`,
    };
  }
  const mTx = text.match(/^tx\s+55\s+7F\s+([0-9A-Fa-f]{2})\b/);
  if (mTx) {
    const cmdHex = "0x" + mTx[1].toUpperCase();
    const byteTokens = text.slice(3).trim().split(/\s+/).length;
    return { kind: "tx", ts, ms, cmdHex, frameLength: byteTokens, sig: `${ts}|tx|${cmdHex}|${byteTokens}` };
  }
  const mRx = text.match(/^rx\s+([0-9A-Fa-f]{2})\s+\((\d+)\)/);
  if (mRx) {
    const cmdHex = "0x" + mRx[1].toUpperCase();
    const payloadLength = Number(mRx[2]);
    return { kind: "rx", ts, ms, cmdHex, payloadLength, sig: `${ts}|rx|${cmdHex}|${payloadLength}` };
  }
  const mNoReply = text.match(/^([0-9A-Fa-f]{2}):\s*no reply\s*\(try\s*(\d+)\/(\d+)(?:;\s*notifications so far:\s*(\d+|n\/a))?\)/i);
  if (mNoReply) {
    const cmdHex = "0x" + mNoReply[1].toUpperCase();
    const nsf = mNoReply[4] && /^\d+$/.test(mNoReply[4]) ? Number(mNoReply[4]) : null;
    return {
      kind: "no_reply",
      ts,
      ms,
      cmdHex,
      tryNum: Number(mNoReply[2]),
      maxTries: Number(mNoReply[3]),
      notificationsSoFar: nsf,
      sig: `${ts}|no_reply|${cmdHex}|${mNoReply[2]}/${mNoReply[3]}|${nsf ?? "na"}`,
    };
  }
  const mLate = text.match(/^([0-9A-Fa-f]{2}):\s*late reply/i);
  if (mLate) {
    const cmdHex = "0x" + mLate[1].toUpperCase();
    return { kind: "late_reply", ts, ms, cmdHex, sig: `${ts}|late|${cmdHex}` };
  }
  if (/^0x55 prepare failed/i.test(text) || /^\[PREPARE_/i.test(text)) {
    const mCode = text.match(/\[(PREPARE_[A-Z_]+|BLE_[A-Z_]+)\]/);
    return { kind: "prepare_error", ts, ms, code: mCode ? mCode[1] : null, sig: `${ts}|prep_err|${mCode ? mCode[1] : "legacy"}` };
  }
  return { kind: "other", ts, ms, sig: `${ts}|other|${text.length}` };
}

function analyzeLegacyLogs(rawLines) {
  // Deduplicate overlapping exports of the same log while keeping chronological order.
  const seen = new Set();
  const events = [];
  let duplicateLinesSkipped = 0;
  for (const line of rawLines) {
    const ev = classifyLogLine(line);
    if (!ev) continue;
    if (ev.ts && seen.has(ev.sig)) {
      duplicateLinesSkipped++;
      continue;
    }
    if (ev.ts) seen.add(ev.sig);
    events.push(ev);
  }
  events.sort((a, b) => {
    if (a.ms != null && b.ms != null && a.ms !== b.ms) return a.ms - b.ms;
    return 0;
  });

  const sessions = [];
  let curSession = {
    sessionIndex: 1,
    source: "legacy_log",
    statusReplyCount: 0,
    prepareTxCount: 0,
    prepareReplyCount: 0,
    prepareSets: [],
    attempts: [],
    disconnectEvents: 0,
  };
  let curSet = null;
  let pending55Tx = null;

  const closeSetIfOpen = () => {
    if (curSet && curSet.attempts.length) {
      curSet.medianElapsedMs = median(curSet.attempts.map(a => a.elapsedMs));
      curSession.prepareSets.push(curSet);
    }
    curSet = null;
  };
  const pushSessionIfNonEmpty = () => {
    closeSetIfOpen();
    if (
      curSession.statusReplyCount > 0 ||
      curSession.prepareTxCount > 0 ||
      curSession.prepareReplyCount > 0 ||
      curSession.disconnectEvents > 0
    ) {
      sessions.push(curSession);
    }
  };

  for (const ev of events) {
    if (ev.kind === "connect") {
      if (curSession.statusReplyCount > 0 || curSession.prepareTxCount > 0 || curSession.disconnectEvents > 0) {
        pushSessionIfNonEmpty();
        curSession = {
          sessionIndex: sessions.length + 1,
          source: "legacy_log",
          statusReplyCount: 0,
          prepareTxCount: 0,
          prepareReplyCount: 0,
          prepareSets: [],
          attempts: [],
          disconnectEvents: 0,
        };
      }
      pending55Tx = null;
      continue;
    }
    if (ev.kind === "rx") {
      if (STATUS_CMDS.has(ev.cmdHex)) {
        curSession.statusReplyCount++;
        closeSetIfOpen();
      } else if (ev.cmdHex === "0x55") {
        curSession.prepareReplyCount++;
        if (pending55Tx) {
          const elapsedMs = pending55Tx.ms != null && ev.ms != null ? ev.ms - pending55Tx.ms : UNOBSERVED;
          const att = {
            setIndex: curSet ? curSet.setIndex : curSession.prepareSets.length + 1,
            attempt: (curSet ? curSet.attempts.length : 0) + 1,
            elapsedMs,
            rawNotifyBefore: UNOBSERVED,
            rawNotifyAfter: UNOBSERVED,
            rawNotifyDelta: UNOBSERVED,
            notificationsSoFar: UNOBSERVED,
            writeOk: UNOBSERVED,
            writeDurationMs: UNOBSERVED,
            waitDurationMs: UNOBSERVED,
            configuredChunk: UNOBSERVED,
            chunkCount: UNOBSERVED,
            decoderResult: "matched",
            lateResponse: UNOBSERVED,
            disconnected: false,
            outcome: "reply_observed",
          };
          if (!curSet) curSet = { setIndex: curSession.prepareSets.length + 1, attempts: [], cumulativeNotifyCounts: [] };
          curSet.attempts.push(att);
          curSession.attempts.push(att);
          pending55Tx = null;
        }
      }
      continue;
    }
    if (ev.kind === "tx" && ev.cmdHex === "0x55") {
      // Distinguish runtime 0x55 restart vs bootloader 0x55 prepare when payload length is 15 (frame 21B).
      // If a previous tx was never closed by no_reply/rx, record it as unclosed attempt.
      if (pending55Tx) {
        if (!curSet) curSet = { setIndex: curSession.prepareSets.length + 1, attempts: [], cumulativeNotifyCounts: [] };
        const att = {
          setIndex: curSet.setIndex,
          attempt: curSet.attempts.length + 1,
          elapsedMs: UNOBSERVED,
          rawNotifyBefore: UNOBSERVED,
          rawNotifyAfter: UNOBSERVED,
          rawNotifyDelta: UNOBSERVED,
          notificationsSoFar: UNOBSERVED,
          writeOk: UNOBSERVED,
          writeDurationMs: UNOBSERVED,
          waitDurationMs: UNOBSERVED,
          configuredChunk: UNOBSERVED,
          chunkCount: UNOBSERVED,
          decoderResult: UNOBSERVED,
          lateResponse: UNOBSERVED,
          disconnected: UNOBSERVED,
          outcome: "no_reply_line_missing",
        };
        curSet.attempts.push(att);
        curSession.attempts.push(att);
      }
      // Start a new Prepare set if gap since previous attempt exceeds 10s or a status read intervened
      if (curSet && curSet.lastTxMs != null && ev.ms != null && ev.ms - curSet.lastTxMs > 10_000) {
        closeSetIfOpen();
      }
      if (!curSet) curSet = { setIndex: curSession.prepareSets.length + 1, attempts: [], cumulativeNotifyCounts: [], lastTxMs: ev.ms };
      curSet.lastTxMs = ev.ms;
      curSession.prepareTxCount++;
      pending55Tx = ev;
      continue;
    }
    if (ev.kind === "no_reply" && ev.cmdHex === "0x55") {
      if (!curSet) curSet = { setIndex: curSession.prepareSets.length + 1, attempts: [], cumulativeNotifyCounts: [] };
      const elapsedMs = pending55Tx && pending55Tx.ms != null && ev.ms != null ? ev.ms - pending55Tx.ms : UNOBSERVED;
      const prevNotify = curSet.cumulativeNotifyCounts.length ? curSet.cumulativeNotifyCounts[curSet.cumulativeNotifyCounts.length - 1] : null;
      const nsf = ev.notificationsSoFar != null ? ev.notificationsSoFar : UNOBSERVED;
      if (typeof nsf === "number") curSet.cumulativeNotifyCounts.push(nsf);
      const att = {
        setIndex: curSet.setIndex,
        attempt: ev.tryNum,
        elapsedMs,
        rawNotifyBefore: prevNotify != null ? prevNotify : UNOBSERVED,
        rawNotifyAfter: nsf,
        rawNotifyDelta: prevNotify != null && typeof nsf === "number" ? nsf - prevNotify : UNOBSERVED,
        notificationsSoFar: nsf,
        writeOk: UNOBSERVED,
        writeDurationMs: UNOBSERVED,
        waitDurationMs: UNOBSERVED,
        configuredChunk: UNOBSERVED,
        chunkCount: UNOBSERVED,
        decoderResult: UNOBSERVED,
        lateResponse: UNOBSERVED,
        disconnected: false,
        outcome: "timeout",
      };
      curSet.attempts.push(att);
      curSession.attempts.push(att);
      pending55Tx = null;
      if (ev.tryNum === ev.maxTries) closeSetIfOpen();
      continue;
    }
    if (ev.kind === "disconnect") {
      curSession.disconnectEvents++;
      if (pending55Tx) {
        if (!curSet) curSet = { setIndex: curSession.prepareSets.length + 1, attempts: [], cumulativeNotifyCounts: [] };
        const att = {
          setIndex: curSet.setIndex,
          attempt: ev.tryNum ?? curSet.attempts.length + 1,
          elapsedMs: pending55Tx.ms != null && ev.ms != null ? ev.ms - pending55Tx.ms : UNOBSERVED,
          rawNotifyBefore: UNOBSERVED,
          rawNotifyAfter: ev.notificationsSoFar ?? UNOBSERVED,
          rawNotifyDelta: UNOBSERVED,
          notificationsSoFar: ev.notificationsSoFar ?? UNOBSERVED,
          writeOk: UNOBSERVED,
          writeDurationMs: UNOBSERVED,
          waitDurationMs: UNOBSERVED,
          configuredChunk: UNOBSERVED,
          chunkCount: UNOBSERVED,
          decoderResult: UNOBSERVED,
          lateResponse: UNOBSERVED,
          disconnected: true,
          outcome: "disconnected",
        };
        curSet.attempts.push(att);
        curSession.attempts.push(att);
        pending55Tx = null;
      }
      closeSetIfOpen();
    }
  }
  if (pending55Tx) {
    if (!curSet) curSet = { setIndex: curSession.prepareSets.length + 1, attempts: [], cumulativeNotifyCounts: [] };
    const att = {
      setIndex: curSet.setIndex,
      attempt: curSet.attempts.length + 1,
      elapsedMs: UNOBSERVED,
      rawNotifyBefore: UNOBSERVED,
      rawNotifyAfter: UNOBSERVED,
      rawNotifyDelta: UNOBSERVED,
      notificationsSoFar: UNOBSERVED,
      writeOk: UNOBSERVED,
      writeDurationMs: UNOBSERVED,
      waitDurationMs: UNOBSERVED,
      configuredChunk: UNOBSERVED,
      chunkCount: UNOBSERVED,
      decoderResult: UNOBSERVED,
      lateResponse: UNOBSERVED,
      disconnected: UNOBSERVED,
      outcome: "unclosed_tx",
    };
    curSet.attempts.push(att);
    curSession.attempts.push(att);
  }
  pushSessionIfNonEmpty();

  // Compute set-to-set median difference (reviewable indicator only; never stated as confirmed cause)
  const setMedians = sessions.flatMap(s => s.prepareSets.map(ps => ps.medianElapsedMs)).filter(x => typeof x === "number");
  const setMedianDiffMs = setMedians.length >= 2
    ? Math.round((setMedians[1] - setMedians[0]) * 100) / 100
    : null;

  const missingFields = [
    "writeOk",
    "writeDurationMs",
    "waitDurationMs",
    "configuredChunk",
    "chunkCount",
    "decoderResult",
    "lateResponse",
  ];

  const contradictions = [];
  for (const s of sessions) {
    for (const ps of s.prepareSets) {
      for (let i = 1; i < ps.cumulativeNotifyCounts.length; i++) {
        if (ps.cumulativeNotifyCounts[i] < ps.cumulativeNotifyCounts[i - 1]) {
          contradictions.push(`session ${s.sessionIndex} set ${ps.setIndex}: cumulative notifications decreased (${ps.cumulativeNotifyCounts[i - 1]} -> ${ps.cumulativeNotifyCounts[i]})`);
        }
      }
    }
  }

  return {
    sessions,
    duplicateLinesSkipped,
    setMedianDiffMs,
    missingFields,
    contradictions,
  };
}

function normalizeDiagRequest(req) {
  const attempts = Array.isArray(req?.attempts) ? req.attempts.map(a => {
    const rawBefore = numOrUnobserved(a?.rawNotifyBefore);
    const rawAfter = numOrUnobserved(a?.rawNotifyAfter);
    const rawDelta = numOrUnobserved(a?.rawNotifyDelta);
    const writeDurationMs = numOrUnobserved(a?.writeDurationMs);
    const waitDurationMs = numOrUnobserved(a?.waitDurationMs);
    const elapsedMs = typeof writeDurationMs === "number" && typeof waitDurationMs === "number"
      ? writeDurationMs + waitDurationMs
      : (typeof a?.txStartMs === "number" && typeof a?.replyMs === "number" ? a.replyMs - a.txStartMs : UNOBSERVED);
    return {
      attempt: numOrUnobserved(a?.attempt),
      elapsedMs,
      rawNotifyBefore: rawBefore,
      rawNotifyAfter: rawAfter,
      rawNotifyDelta: rawDelta,
      writeOk: boolOrUnobserved(a?.writeOk),
      writeDurationMs,
      waitDurationMs,
      configuredChunk: numOrUnobserved(a?.configuredChunk),
      chunkCount: numOrUnobserved(a?.chunkCount),
      decoderResult: strOrUnobserved(a?.decoderResult),
      lateResponse: boolOrUnobserved(a?.lateResponse),
      disconnected: boolOrUnobserved(a?.disconnected),
      replyPayloadLength: numOrUnobserved(a?.replyPayloadLength),
      txOriginAttribution: strOrUnobserved(a?.txOriginAttribution),
    };
  }) : [];

  const cmdHex = typeof req?.cmdHex === "string" && /^0x[0-9A-Fa-f]{2}$/.test(req.cmdHex)
    ? "0x" + req.cmdHex.slice(2).toUpperCase()
    : typeof req?.cmd === "number"
      ? "0x" + (req.cmd & 0xff).toString(16).toUpperCase().padStart(2, "0")
      : UNOBSERVED;

  return {
    id: numOrUnobserved(req?.id),
    sessionId: numOrUnobserved(req?.sessionId),
    cmdHex,
    startedAtMs: numOrUnobserved(req?.startedAtMs),
    frameLength: numOrUnobserved(req?.frameLength),
    outcome: strOrUnobserved(req?.outcome),
    errorCode: strOrUnobserved(req?.errorCode),
    lateResponse: boolOrUnobserved(req?.lateResponse),
    txOriginAttribution: strOrUnobserved(req?.txOriginAttribution),
    attempts,
  };
}

function analyzeDiagnosticsRequests(rawRequests) {
  // Deduplicate overlapping exports by (sessionId, cmdHex, startedAtMs, frameLength) or (id, cmdHex, startedAtMs).
  const byKey = new Map();
  let duplicateRequestsSkipped = 0;
  for (const r of rawRequests) {
    const norm = normalizeDiagRequest(r);
    const key = `${norm.sessionId}|${norm.cmdHex}|${norm.startedAtMs}|${norm.frameLength}|${norm.id}`;
    if (byKey.has(key)) {
      duplicateRequestsSkipped++;
      const prev = byKey.get(key);
      if (norm.attempts.length > prev.attempts.length) byKey.set(key, norm);
    } else {
      byKey.set(key, norm);
    }
  }

  const deduped = [...byKey.values()].sort((a, b) => {
    const sa = typeof a.startedAtMs === "number" ? a.startedAtMs : 0;
    const sb = typeof b.startedAtMs === "number" ? b.startedAtMs : 0;
    return sa - sb;
  });

  const sessionMap = new Map();
  const contradictions = [];
  const missingFieldSet = new Set();

  for (const req of deduped) {
    const sKey = req.sessionId === UNOBSERVED ? "unobserved" : String(req.sessionId);
    if (!sessionMap.has(sKey)) {
      sessionMap.set(sKey, {
        sessionId: req.sessionId,
        source: "diagnostics",
        statusReplyCount: 0,
        prepareTxCount: 0,
        prepareReplyCount: 0,
        prepareSets: [],
        attempts: [],
      });
    }
    const sess = sessionMap.get(sKey);

    if (STATUS_CMDS.has(req.cmdHex) && req.outcome === "ok") {
      sess.statusReplyCount++;
    }
    if (req.cmdHex === "0x55") {
      const setAttempts = [];
      for (const a of req.attempts) {
        sess.prepareTxCount++;
        setAttempts.push(a);
        sess.attempts.push(a);

        // Track unobserved required fields
        for (const field of [
          "rawNotifyBefore", "rawNotifyAfter", "rawNotifyDelta",
          "writeOk", "writeDurationMs", "waitDurationMs",
          "configuredChunk", "chunkCount", "decoderResult",
          "lateResponse", "disconnected",
        ]) {
          if (a[field] === UNOBSERVED) missingFieldSet.add(field);
        }

        // Check diagnostic contradictions
        if (
          typeof a.rawNotifyBefore === "number" &&
          typeof a.rawNotifyAfter === "number" &&
          typeof a.rawNotifyDelta === "number" &&
          a.rawNotifyAfter - a.rawNotifyBefore !== a.rawNotifyDelta
        ) {
          contradictions.push(`session ${sKey} req ${req.id} attempt ${a.attempt}: rawNotifyDelta (${a.rawNotifyDelta}) != rawNotifyAfter - rawNotifyBefore (${a.rawNotifyAfter - a.rawNotifyBefore})`);
        }
        if (a.writeOk === false && typeof a.waitDurationMs === "number" && a.waitDurationMs > 0) {
          contradictions.push(`session ${sKey} req ${req.id} attempt ${a.attempt}: writeOk=false yet waitDurationMs=${a.waitDurationMs}`);
        }
        if (a.decoderResult === "matched" && a.rawNotifyDelta === 0) {
          contradictions.push(`session ${sKey} req ${req.id} attempt ${a.attempt}: decoderResult=matched yet rawNotifyDelta=0`);
        }
      }
      if (req.outcome === "ok") {
        sess.prepareReplyCount++;
        const anyMatched = req.attempts.some(a => a.decoderResult === "matched" || (typeof a.replyPayloadLength === "number" && a.replyPayloadLength > 0));
        if (req.attempts.length > 0 && !anyMatched) {
          contradictions.push(`session ${sKey} req ${req.id}: outcome=ok yet no attempt recorded matched decoder or reply payload`);
        }
        if (req.lateResponse === true) {
          contradictions.push(`session ${sKey} req ${req.id}: outcome=ok contradicts lateResponse=true`);
        }
      }
      sess.prepareSets.push({
        setIndex: sess.prepareSets.length + 1,
        requestId: req.id,
        outcome: req.outcome,
        errorCode: req.errorCode,
        lateResponse: req.lateResponse,
        txOriginAttribution: req.txOriginAttribution,
        medianElapsedMs: median(setAttempts.map(a => a.elapsedMs)),
        attempts: setAttempts,
      });
    }
  }

  const sessions = [...sessionMap.values()];
  const setMedians = sessions.flatMap(s => s.prepareSets.map(ps => ps.medianElapsedMs)).filter(x => typeof x === "number");
  const setMedianDiffMs = setMedians.length >= 2
    ? Math.round((setMedians[1] - setMedians[0]) * 100) / 100
    : null;

  return {
    sessions,
    duplicateRequestsSkipped,
    setMedianDiffMs,
    missingFields: [...missingFieldSet].sort(),
    contradictions,
  };
}

export function analyzePayloads(inputs) {
  const list = Array.isArray(inputs) ? inputs : [inputs];
  const allLogLines = [];
  const allDiagRequests = [];
  let hasLegacyLogs = false;
  let hasDiagnostics = false;

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    if (Array.isArray(item.log)) {
      hasLegacyLogs = true;
      allLogLines.push(...item.log);
    }
    if (Array.isArray(item.requests)) {
      hasDiagnostics = true;
      allDiagRequests.push(...item.requests);
    }
    if (Array.isArray(item.diagnostics)) {
      hasDiagnostics = true;
      allDiagRequests.push(...item.diagnostics);
    }
  }

  const diagResult = hasDiagnostics ? analyzeDiagnosticsRequests(allDiagRequests) : null;
  const legacyResult = hasLegacyLogs ? analyzeLegacyLogs(allLogLines) : null;

  // Prefer structured diagnostics when present; cross-check against legacy logs without double-counting.
  const primary = diagResult && diagResult.sessions.length > 0 ? diagResult : legacyResult;
  const primarySource = primary === diagResult && diagResult ? "diagnostics" : legacyResult ? "legacy_log" : "none";

  const contradictions = [
    ...(diagResult ? diagResult.contradictions : []),
    ...(legacyResult ? legacyResult.contradictions : []),
  ];

  if (diagResult && legacyResult && diagResult.sessions.length > 0 && legacyResult.sessions.length > 0) {
    const dTx = diagResult.sessions.reduce((acc, s) => acc + s.prepareTxCount, 0);
    const lTx = legacyResult.sessions.reduce((acc, s) => acc + s.prepareTxCount, 0);
    if (dTx !== lTx) {
      contradictions.push(`cross-source mismatch: diagnostics prepareTxCount (${dTx}) != legacy log prepareTxCount (${lTx})`);
    }
    const dRx = diagResult.sessions.reduce((acc, s) => acc + s.prepareReplyCount, 0);
    const lRx = legacyResult.sessions.reduce((acc, s) => acc + s.prepareReplyCount, 0);
    if (dRx !== lRx) {
      contradictions.push(`cross-source mismatch: diagnostics prepareReplyCount (${dRx}) != legacy log prepareReplyCount (${lRx})`);
    }
  }

  const sessions = primary ? primary.sessions : [];
  const totalStatusReplies = sessions.reduce((acc, s) => acc + s.statusReplyCount, 0);
  const totalPrepareTx = sessions.reduce((acc, s) => acc + s.prepareTxCount, 0);
  const totalPrepareReplies = sessions.reduce((acc, s) => acc + s.prepareReplyCount, 0);

  return {
    schema: "tsl6-observe-v2.10",
    inputCount: list.length,
    primarySource,
    sourcesDetected: { legacyLog: hasLegacyLogs, diagnostics: hasDiagnostics },
    deduplication: {
      duplicateLogLinesSkipped: legacyResult ? legacyResult.duplicateLinesSkipped : 0,
      duplicateRequestsSkipped: diagResult ? diagResult.duplicateRequestsSkipped : 0,
    },
    summary: {
      sessionCount: sessions.length,
      statusReplyCount: totalStatusReplies,
      prepareTxCount: totalPrepareTx,
      prepareReplyCount: totalPrepareReplies,
      setMedianDiffMs: primary ? primary.setMedianDiffMs : null,
      setMedianDiffNote: primary && primary.setMedianDiffMs != null
        ? "Timing difference between Prepare sets is recorded as a reviewable transmission-delay indicator, not a confirmed root cause."
        : UNOBSERVED,
    },
    sessions,
    missingFields: primary ? primary.missingFields : [],
    contradictions,
    privacyNote: "Device ID, MAC, VIN, BLE password, credentials, raw packet hex, and personal absolute paths are excluded.",
  };
}

export function analyzeFiles(filePaths) {
  const payloads = filePaths.map(fp => JSON.parse(fs.readFileSync(fp, "utf8")));
  return analyzePayloads(payloads);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error("Usage: node scripts/tsl6-webble__v2_10__observe.mjs <log1.json> [log2.json ...]");
    process.exit(2);
  }
  try {
    const report = analyzeFiles(args);
    console.log(JSON.stringify(report, null, 2));
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: e?.message || "PARSE_FAILED" }));
    process.exit(1);
  }
}
