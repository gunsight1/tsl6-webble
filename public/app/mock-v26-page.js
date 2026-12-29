// Browser controller for public/mock-v26.html (Mock-only diagnostics runner & JSON downloader).
import { runAllScenarios } from "./mock-boot-v100.js";

const btnRunAll = document.getElementById("btnRunAll");
const btnDownload = document.getElementById("btnDownload");
const summaryEl = document.getElementById("summary");
const bodyEl = document.getElementById("resultsBody");
const jsonOut = document.getElementById("jsonOut");

let lastReport = null;

function td(text, cls = "") {
  const el = document.createElement("td");
  if (cls) el.className = cls;
  el.textContent = text;
  return el;
}

function renderReport(report) {
  lastReport = report;
  const bleBlocked = Boolean(window.__TSL6_BLE_BLOCKED__);
  summaryEl.textContent =
    `완료: ${report.passedCount}/${report.total} PASS | 생성 시각: ${report.generatedAt} | ` +
    `실제 Web Bluetooth 차단: ${bleBlocked ? "ACTIVE" : "UNKNOWN"}`;

  bodyEl.replaceChildren();
  for (const r of report.results) {
    const tr = document.createElement("tr");
    const mod = r.moduleInternalState;
    const obs = r.webAppObservedState;
    const att = obs.prepareDiagnostics?.attempts?.[0];
    const lastAtt = obs.prepareDiagnostics?.attempts?.at(-1);

    const modSummary =
      `FSM=${mod.fsmState}, prepRx=${mod.prepareReceivedCount}, prepProc=${mod.prepareProcessed}, ` +
      `dropped=${mod.droppedReplyCount}, startOk=${mod.startAccepted}, pages=${mod.pagesWritten}/72`;

    const obsSummary =
      `status=${obs.statusPayloadLength}B (${obs.statusHeaderHex}), tries=${obs.prepareDiagnostics?.attempts?.length ?? 0}, ` +
      `chunks=${att?.chunkCount ?? 0}[${(att?.chunkLengths || []).join(",")}], ` +
      `writeMs=${att?.writeDurationMs ?? "-"}, waitMs=${lastAtt?.waitDurationMs ?? "-"}, ` +
      `notifyDelta=${lastAtt?.rawNotifyDelta ?? 0}, decoder=${lastAtt?.decoderResult ?? "-"}, ` +
      `csumFail=${lastAtt?.checksumFailed ?? false}, unexp=${lastAtt?.unexpectedResponse ?? false}, ` +
      `late=${obs.prepareDiagnostics?.lateResponse ?? false}`;

    tr.append(
      td(r.id),
      td(r.title),
      td(modSummary),
      td(obsSummary),
      td(`${r.expectedOutcome} / ${r.actualOutcome}`),
      td(r.passed ? "PASS" : "FAIL", r.passed ? "ok" : "bad")
    );
    bodyEl.append(tr);
  }

  jsonOut.textContent = JSON.stringify(report, null, 2);
  btnDownload.disabled = false;
}

async function executeSuite() {
  btnRunAll.disabled = true;
  summaryEl.textContent = "8개 독립 상태 머신 시나리오(72페이지 합성 데이터) 실행 중...";
  try {
    const report = await runAllScenarios();
    renderReport(report);
  } catch (e) {
    summaryEl.textContent = `실행 오류: ${e.message}`;
  } finally {
    btnRunAll.disabled = false;
  }
}

btnRunAll.addEventListener("click", executeSuite);
btnDownload.addEventListener("click", () => {
  if (!lastReport) return;
  const blob = new Blob([JSON.stringify(lastReport, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `tsl6-prepare-diagnostics-v26-${Date.now()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// Auto-run tests on page load so results are printed immediately.
executeSuite();
