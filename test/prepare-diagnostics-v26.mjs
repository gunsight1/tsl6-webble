// Automated verification suite for TSL6 WebBLE v2.6 (TEST-01 through TEST-08 + all 6 error codes + 10 diagnostic fields).
// Runs completely offline in Node.js with zero real BLE access and zero network requests.
// Usage: node test/prepare-diagnostics-v26.mjs

import assert from "node:assert/strict";
import { runAllScenarios } from "../public/app/mock-boot-v100.js";
import { FLASH_ERRORS } from "../public/lib/tsl6-flash.js";

const report = await runAllScenarios();

console.log(`=== TSL6 Prepare Diagnostics v2.6 (${report.passedCount}/${report.total} PASS) ===`);
for (const r of report.results) {
  const att = r.webAppObservedState.prepareDiagnostics?.attempts?.[0];
  console.log(
    `[${r.passed ? "PASS" : "FAIL"}] ${r.id} (${r.title}) -> actual=${r.actualOutcome} | ` +
    `moduleFSM=${r.moduleInternalState.fsmState} (prepProc=${r.moduleInternalState.prepareProcessed}, pages=${r.moduleInternalState.pagesWritten}) | ` +
    `appObs=(status=${r.webAppObservedState.statusPayloadLength}B, chunks=${att?.chunkCount}[${att?.chunkLengths?.join(",")}], notifyDelta=${att?.rawNotifyDelta}, dec=${att?.decoderResult}, late=${r.webAppObservedState.prepareDiagnostics?.lateResponse})`
  );
  assert.equal(r.passed, true, `${r.id} failed: expected ${r.expectedOutcome}, got ${r.actualOutcome} (${r.webAppObservedState.errorMessage})`);
  assert.equal(r.webAppObservedState.statusPayloadLength, 18, `${r.id}: status payload must be 18 bytes`);
  assert.equal(r.webAppObservedState.statusHeaderHex, "00 10 10 00", `${r.id}: Bootloader V1.0.00 header`);
  assert.equal(r.imageCheck.pages, 72, `${r.id}: must use 72 synthetic pages`);
}

// Verify key diagnostic findings explicitly
const byId = Object.fromEntries(report.results.map(r => [r.id, r]));

// 1. TEST-01: full 72-page synthetic transfer
assert.equal(byId["TEST-01"].moduleInternalState.pagesWritten, 72);
assert.equal(byId["TEST-01"].webAppObservedState.pagesReported, 72);

// 2. TEST-02 vs TEST-03: Module internal states DIFFER, yet WebApp observed prepare diagnostics are indistinguishable!
assert.equal(byId["TEST-02"].moduleInternalState.prepareProcessed, true);
assert.equal(byId["TEST-02"].moduleInternalState.fsmState, "PREPARE_ACCEPTED");
assert.equal(byId["TEST-03"].moduleInternalState.prepareProcessed, false);
assert.equal(byId["TEST-03"].moduleInternalState.fsmState, "BOOT_IDLE");
assert.equal(byId["TEST-02"].webAppObservedState.errorCode, FLASH_ERRORS.PREPARE_TIMEOUT);
assert.equal(byId["TEST-03"].webAppObservedState.errorCode, FLASH_ERRORS.PREPARE_TIMEOUT);
assert.equal(byId["TEST-02"].webAppObservedState.prepareDiagnostics.attempts.length, 3);
assert.equal(byId["TEST-03"].webAppObservedState.prepareDiagnostics.attempts.length, 3);
assert.equal(byId["TEST-02"].webAppObservedState.prepareDiagnostics.attempts[0].rawNotifyDelta, 0);
assert.equal(byId["TEST-03"].webAppObservedState.prepareDiagnostics.attempts[0].rawNotifyDelta, 0);

// 3. TEST-04: Late response detected after timeout
assert.equal(byId["TEST-04"].webAppObservedState.errorCode, FLASH_ERRORS.PREPARE_LATE_RESPONSE);
assert.equal(byId["TEST-04"].webAppObservedState.prepareDiagnostics.lateResponse, true);
assert.ok(byId["TEST-04"].webAppObservedState.prepareDiagnostics.lateDelayAfterTimeoutMs > 0);

// 4. TEST-05: Rejected UID + Invalid response (checksum failure)
assert.equal(byId["TEST-05"].webAppObservedState.errorCode, FLASH_ERRORS.PREPARE_REJECTED);
assert.equal(byId["TEST-05"].subChecks.invalidResponseCheck.actual, FLASH_ERRORS.PREPARE_INVALID_RESPONSE);
assert.equal(byId["TEST-05"].subChecks.invalidResponseCheck.prepareDiagnostics.attempts[0].checksumFailed, true);

// 5. TEST-06: Prepare OK then Start rejected -> 0 pages written
assert.equal(byId["TEST-06"].moduleInternalState.prepareProcessed, true);
assert.equal(byId["TEST-06"].moduleInternalState.startAccepted, false);
assert.equal(byId["TEST-06"].moduleInternalState.pagesWritten, 0);

// 6. TEST-07: Chunk splitting (21B -> [20, 1]) + fragmented notify reassembly + BLE_WRITE_FAILED sub-check
const att7 = byId["TEST-07"].webAppObservedState.prepareDiagnostics.attempts[0];
assert.deepEqual(att7.chunkLengths, [20, 1]);
assert.equal(att7.chunkCount, 2);
assert.equal(att7.rawNotifyDelta, 2, "7B reply split into [3, 4] produced 2 raw notifications");
assert.equal(byId["TEST-07"].moduleInternalState.pagesWritten, 72);
assert.equal(byId["TEST-07"].subChecks.writeFailedCheck.actual, FLASH_ERRORS.BLE_WRITE_FAILED);

// 7. TEST-08: Disconnected mid-wait -> BLE_DISCONNECTED immediately without retrying 3 times
assert.equal(byId["TEST-08"].webAppObservedState.errorCode, FLASH_ERRORS.BLE_DISCONNECTED);
assert.equal(byId["TEST-08"].webAppObservedState.prepareDiagnostics.attempts.length, 1);

// 8. Verify all 10 required diagnostic fields exist on attempts
const sampleAtt = byId["TEST-01"].webAppObservedState.prepareDiagnostics.attempts[0];
for (const key of [
  "txStartMs",
  "writeDoneMs",
  "notifyTimestampsMs",
  "rawNotifyAfter",
  "chunkCount",
  "chunkLengths",
  "waitDurationMs",
  "decoderResult",
  "checksumFailed",
  "unexpectedResponse",
  "lateResponse",
]) {
  assert.ok(key in sampleAtt, `Missing required diagnostic field: ${key}`);
}

console.log("ALL 8 SIMULATION SCENARIOS AND ALL 6 ERROR CODES + 10 DIAGNOSTIC FIELDS VERIFIED.");
