// Offline tests for scripts/tsl6-webble__v2_10__observe.mjs
// Verifies legacy 2026-12-28 reference timings, structured diagnostics, unobserved preservation,
// overlapping short+long export deduplication, contradiction detection, and strict privacy stripping.
// Usage: node --test test/tsl6-webble__v2_10__observe.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzePayloads } from "../scripts/tsl6-webble__v2_10__observe.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(here, "../scripts/tsl6-webble__v2_10__observe.mjs");

// Synthetic reproduction of the 2026-12-28 reference structure (NO real device ID, MAC, VIN, or real packet bytes)
function makeDec28SyntheticLegacyExport({ includeSecondSet = true } = {}) {
  const log = [
    "2026-12-28T08:17:00.000Z connected to TSL6-BOOT (AA:BB:CC:DD:EE:FF)",
    "2026-12-28T08:17:01.000Z rx A0 (18) 00 10 10 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 01 02",
    // Set 1: 2073 / 2069 / 2071 ms, cumulative notify 1 / 1 / 1
    "2026-12-28T08:21:52.000Z tx 55 7F 55 00 0F 01 05 06 07 08 09 0A 0B 0C 01 02 03 04 05 06 AA",
    "2026-12-28T08:21:54.073Z 55: no reply (try 1/3; notifications so far: 1)",
    "2026-12-28T08:21:54.100Z tx 55 7F 55 00 0F 01 05 06 07 08 09 0A 0B 0C 01 02 03 04 05 06 AA",
    "2026-12-28T08:21:56.169Z 55: no reply (try 2/3; notifications so far: 1)",
    "2026-12-28T08:21:56.200Z tx 55 7F 55 00 0F 01 05 06 07 08 09 0A 0B 0C 01 02 03 04 05 06 AA",
    "2026-12-28T08:21:58.271Z 55: no reply (try 3/3; notifications so far: 1)",
  ];
  if (includeSecondSet) {
    log.push(
      "2026-12-28T08:25:00.000Z rx A0 (18) 00 10 10 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 01 02",
      "2026-12-28T08:26:00.000Z rx A0 (18) 00 10 10 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 01 02",
      "2026-12-28T08:27:51.000Z rx A0 (18) 00 10 10 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 01 02",
      // Set 2: 2137 / 2160 / 2158 ms, cumulative notify 4 / 4 / 4
      "2026-12-28T08:30:57.000Z tx 55 7F 55 00 0F 01 05 06 07 08 09 0A 0B 0C 01 02 03 04 05 06 AA",
      "2026-12-28T08:30:59.137Z 55: no reply (try 1/3; notifications so far: 4)",
      "2026-12-28T08:30:59.200Z tx 55 7F 55 00 0F 01 05 06 07 08 09 0A 0B 0C 01 02 03 04 05 06 AA",
      "2026-12-28T08:31:01.360Z 55: no reply (try 2/3; notifications so far: 4)",
      "2026-12-28T08:31:01.400Z tx 55 7F 55 00 0F 01 05 06 07 08 09 0A 0B 0C 01 02 03 04 05 06 AA",
      "2026-12-28T08:31:03.558Z 55: no reply (try 3/3; notifications so far: 4)",
    );
  }
  return {
    app: "tsl6-web-app",
    device: "TSL6-AA:BB:CC:DD:EE:FF",
    vin: "5YJ3E1EA1NF000999",
    password: "S3cr",
    log,
  };
}

test("analyzes 2026-12-28 reference legacy log structure, medians (2071ms vs 2158ms, diff 87ms), and marks unobserved fields without fabricating 0", () => {
  const report = analyzePayloads([makeDec28SyntheticLegacyExport()]);
  assert.equal(report.primarySource, "legacy_log");
  assert.equal(report.summary.sessionCount, 1);
  assert.equal(report.summary.statusReplyCount, 4);
  assert.equal(report.summary.prepareTxCount, 6);
  assert.equal(report.summary.prepareReplyCount, 0);
  assert.equal(report.summary.setMedianDiffMs, 87);
  assert.match(report.summary.setMedianDiffNote, /not a confirmed root cause/);

  const sets = report.sessions[0].prepareSets;
  assert.equal(sets.length, 2);
  assert.deepEqual(sets[0].attempts.map(a => a.elapsedMs), [2073, 2069, 2071]);
  assert.equal(sets[0].medianElapsedMs, 2071);
  assert.deepEqual(sets[0].cumulativeNotifyCounts, [1, 1, 1]);
  assert.deepEqual(sets[1].attempts.map(a => a.elapsedMs), [2137, 2160, 2158]);
  assert.equal(sets[1].medianElapsedMs, 2158);
  assert.deepEqual(sets[1].cumulativeNotifyCounts, [4, 4, 4]);

  // Unobserved fields must remain "unobserved" (never coerced to 0)
  const a0 = sets[0].attempts[0];
  assert.equal(a0.writeOk, "unobserved");
  assert.equal(a0.writeDurationMs, "unobserved");
  assert.equal(a0.waitDurationMs, "unobserved");
  assert.equal(a0.configuredChunk, "unobserved");
  assert.equal(a0.chunkCount, "unobserved");
  assert.equal(a0.decoderResult, "unobserved");
  assert.equal(a0.lateResponse, "unobserved");
  assert.ok(report.missingFields.includes("writeDurationMs"));
});

test("deduplicates overlapping short and long exports of the same log without double-counting", () => {
  const shortExp = makeDec28SyntheticLegacyExport({ includeSecondSet: false });
  const longExp = makeDec28SyntheticLegacyExport({ includeSecondSet: true });
  const report = analyzePayloads([shortExp, longExp]);
  assert.equal(report.summary.statusReplyCount, 4);
  assert.equal(report.summary.prepareTxCount, 6);
  assert.equal(report.summary.prepareReplyCount, 0);
  assert.equal(report.deduplication.duplicateLogLinesSkipped, 8);
});

test("supports new diagnostics/requests format, detects contradictions, and deduplicates overlapping diagnostics exports", () => {
  const req1 = {
    id: 1, sessionId: 1, cmdHex: "0xA0", startedAtMs: 1000, frameLength: 6,
    outcome: "ok", errorCode: "unobserved", lateResponse: false,
    attempts: [{ attempt: 1, writeOk: true, writeDurationMs: 12, waitDurationMs: 25, rawNotifyBefore: 0, rawNotifyAfter: 1, rawNotifyDelta: 1, configuredChunk: 240, chunkCount: 1, decoderResult: "matched", lateResponse: false, disconnected: false, replyPayloadLength: 18 }],
  };
  const req2Contradictory = {
    id: 2, sessionId: 1, cmdHex: "0x55", startedAtMs: 2000, frameLength: 21,
    outcome: "ok", errorCode: "unobserved", lateResponse: true,
    attempts: [{ attempt: 1, writeOk: false, writeDurationMs: 5, waitDurationMs: 150, rawNotifyBefore: 1, rawNotifyAfter: 1, rawNotifyDelta: 5, configuredChunk: 20, chunkCount: 2, decoderResult: "matched", lateResponse: true, disconnected: false, replyPayloadLength: 0 }],
  };
  const report = analyzePayloads([
    { schema: "tsl6-prepare-diagnostics-v2.7.1", requests: [req1] },
    { schema: "tsl6-prepare-diagnostics-v2.7.1", requests: [req1, req2Contradictory] },
  ]);
  assert.equal(report.primarySource, "diagnostics");
  assert.equal(report.deduplication.duplicateRequestsSkipped, 1);
  assert.equal(report.summary.statusReplyCount, 1);
  assert.equal(report.summary.prepareTxCount, 1);
  assert.ok(report.contradictions.some(c => /rawNotifyDelta/.test(c)));
  assert.ok(report.contradictions.some(c => /writeOk=false yet waitDurationMs/.test(c)));
  assert.ok(report.contradictions.some(c => /outcome=ok contradicts lateResponse=true/.test(c)));
});

test("CLI strips device ID, MAC, VIN, password, raw packet hex, and personal absolute paths", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tsl6-obs-cli-"));
  try {
    const file = path.join(dir, "sample-capture.json");
    fs.writeFileSync(file, JSON.stringify(makeDec28SyntheticLegacyExport()), "utf8");
    const res = spawnSync(process.execPath, [cliPath, file], { encoding: "utf8", timeout: 5000 });
    assert.equal(res.status, 0, res.stderr);
    const out = res.stdout;
    const parsed = JSON.parse(out);
    assert.equal(parsed.summary.prepareTxCount, 6);
    for (const secret of [
      "AA:BB:CC:DD:EE:FF",
      "5YJ3E1EA1NF000999",
      "S3cr",
      "01 05 06 07 08 09",
      "00 10 10 00",
      "/" + "Users/",
      dir,
    ]) {
      assert.equal(out.includes(secret), false, `CLI output leaked: ${secret}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
