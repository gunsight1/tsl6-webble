// Firmware: flash a runtime image on the app's own BLE link. It replaces the earlier flasher page (flash.html).
// The flash frames go straight to link.request. They never pass gate(): its "untested command" dialog
// would use up the 10 s boot window.
// The session (image, armed flash, progress) lives at module scope. A language change mounts a new page,
// and Back or a tab switch leaves it; the flash goes on and the page shows it again on return.
import { h, L, icon, clear } from "../ui.js";
import { S, definePage, onBus, connect, go, log } from "../app.js";
import { decodeStatus } from "../../lib/tsl6-settings.js";
import { formatVersion } from "../../lib/tsl6-status.js";
import {
  inRuntime, inBoot, uid14, bootArg, lhex, inspectImage, origPassOk, fetchSecured, fetchPrompt, fetchPromptV1, fetchGunsightV1, fetchStock,
  flashPages, requestRestart, reconnectFast, SAFE_CHUNK,
} from "../../lib/tsl6-flash.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const ARMED_MS = 60000;
const RESCUE_MS = 180000; // rescue arm: time to power-cycle the module and pick TSL6-BOOT

// ---------------------------------------------------------------- session
const F = {
  image: null,      // inspectImage result | {error: {en, zh}, missingFile?: boolean, fileStatus?: string}
  build: "secured", // the BUILDS entry picked in the list
  confirm: false,
  modId: "",
  modIdLink: null,
  origPass: "",
  showAll: false,
  armed: false, armedUntil: 0,
  restarting: false, // the link dropped after the runtime 0x55; a runtime status now means the boot window passed
  busy: false,
  done: 0, total: 0,
  prepareStatus: null, // {en, zh, cls} — tracked separately from firmware page writes
  msg: null,           // {en, zh, cls} — firmware write / general status
};
let loadSeq = 0;
let armedTimer = 0;
const ev = new EventTarget();
const changed = () => ev.dispatchEvent(new Event("change"));
const say = (en, zh, cls = "") => { F.msg = { en, zh: zh || en, cls }; changed(); };
const setPrepareStatus = (en, zh, cls = "") => { F.prepareStatus = { en, zh: zh || en, cls }; changed(); };
const imageError = (en, zh, extra = {}) => { F.image = { error: { en, zh }, ...extra }; changed(); };

export function isFlashableImage(im) {
  if (!im || im.error) return false;
  if (im.flashAllowed !== true) return false;
  if (im.buildStatus !== "known") return false;
  if (im.structureStatus !== "ok") return false;
  if (Array.isArray(im.problems) && im.problems.length > 0) return false;
  if (!Array.isArray(im.pages) || im.pages.length === 0) return false;
  if (im.format === "json" && im.completenessStatus !== "complete") return false;
  if (im.requiresPassphrase && im.passphraseVerified !== true) return false;
  return true;
}

function disarm(reason = null) {
  const wasArmed = F.armed;
  clearTimeout(armedTimer);
  armedTimer = 0;
  F.armed = false;
  F.armedUntil = 0;
  F.restarting = false;
  if (wasArmed && reason) log(`armed flash cancelled (${reason})`, "warn");
}

function beginImageLoad() {
  const token = ++loadSeq;
  F.image = null;
  F.prepareStatus = F.msg = null;
  F.done = F.total = 0;
  disarm("image selection changed");
  changed();
  return token;
}

async function accept(buf, source, token = beginImageLoad(), { passphraseVerified = false } = {}) {
  if (token !== loadSeq) return;
  F.image = null;
  try {
    const r = await inspectImage(buf, source);
    if (token !== loadSeq) return;
    if (r.requiresPassphrase) {
      let ok = Boolean(passphraseVerified);
      if (!ok && F.origPass) {
        ok = await origPassOk(F.origPass);
        if (token !== loadSeq) return;
      }
      r.passphraseVerified = ok;
    } else {
      r.passphraseVerified = true;
    }
    F.image = r;
    if (r.problems.length) {
      disarm("image rejected");
      log(`image rejected: ${r.problems.join("; ")}`, "bad");
    } else if (r.completenessStatus === "unverified") {
      disarm("image completeness unverified");
      log(`image blocked (completeness unverified): ${source}, ${r.uniquePages} page(s), sha256 ${r.sha}`, "warn");
    } else if (r.buildStatus !== "known") {
      disarm("image build unverified");
      log(`image blocked (unknown build / full SHA-256 not matched): ${source}, ${r.uniquePages} page(s), sha256 ${r.sha}`, "warn");
    } else if (r.requiresPassphrase && !r.passphraseVerified) {
      disarm("original build passphrase required");
      log(`image blocked (original backdoor build requires passphrase verification): ${source}, sha256 ${r.sha}`, "warn");
    } else if (!isFlashableImage(r)) {
      disarm("image not flashable");
      log(`image blocked: ${source}, sha256 ${r.sha}`, "warn");
    } else {
      log(`image loaded: ${source}, ${r.pages.length} pages, build ${r.buildId}, sha256 ${r.sha} (device compatibility unverified)`, "ok");
    }
  } catch (e) {
    if (token !== loadSeq) return;
    disarm("image parse error");
    imageError(`error: ${e.message}`, `错误：${e.message}`, { fileStatus: "load_error" });
    log(`image error: ${e.message}`, "bad");
  }
  changed();
}

// The images in the list. fetch() returns {buf, url}. "file" has no fetch: its button opens the file picker.
// The notes are constant HTML.
const BUILDS = {
  secured: {
    label: ["Secured build (recommended)", "安全版（推荐）"],
    fetch: async () => ({ ...(await fetchSecured()), url: "runtime-nokey.bin" }),
    note: ["<b>Use this one.</b> The original June 2026 firmware has a <b>backdoor</b>: a fixed vendor password that opens every TSL6 module over Bluetooth, whatever password you set. The secured build is the same firmware with the backdoor removed. Only your own password opens the module.",
      "<b>请用这个。</b>2026 年 6 月的原版固件有<b>后门</b>：一个固定的厂家密码，无论你设置什么密码，都能通过蓝牙打开每一个 TSL6 模块。安全版是去掉后门的同一固件。只有你自己的密码能打开模块。"],
  },
  prompt: {
    label: ["Prompt build v2 (test)", "提示版 v2（测试）"],
    fetch: async () => ({ ...(await fetchPrompt()), url: "runtime-prompt.bin" }),
    note: ["The secured build plus new choices in <b>Settings → Scroll interval → On hands-on prompt</b>. With one of them, the module scrolls only when the car shows the hands-on prompt: one tick pair after the delay you pick (0.3–5 s, random ± 50 %). <b>New in v2:</b> if the nag goes on to the chime, the module sends one more tick pair at each new level (at most 3 for one nag). The gap between the two ticks is your “Up/down tick gap” ± 50 %, random. The Car tab shows the live state. All other Scroll interval choices work as in the secured build. The gauge altitude then shows the prompt count instead. If you save settings in the vendor Mini App, it changes Scroll interval back to every 2–3 s.",
      "安全版加新选项：<b>设置 → 滚轮操作时间 → 手扶提示时</b>。选其中一个后，只有车机显示手扶方向盘提示时模块才操作滚轮：在你选的延时后（0.3–5 秒，随机 ± 50 %）操作一次减加。<b>v2 新增：</b>如果提示升级为提示音，每升一级模块再操作一次减加（每次提示最多 3 次）。减加之间的间隔为“加减时间间隔”± 50 % 随机。车辆页显示实时状态。其他选项与安全版相同。仪表的海拔改为显示提示次数。如果在厂家小程序里保存设置，它会把滚轮操作时间改回每 2–3 秒。"],
  },
  promptV1: {
    label: ["Prompt build v1 (car-tested)", "提示版 v1（已实车测试）"],
    fetch: async () => ({ ...(await fetchPromptV1()), url: "runtime-prompt-v1.bin" }),
    note: ["The first prompt build, tested on the car on 2026-11-14. It sends one tick pair for each prompt and nothing more, also when the nag goes on to the chime. Use it to go back if v2 does not work for you.",
      "第一个提示版，2026-11-14 已实车测试。每次提示只操作一次减加，提示升级为提示音时也不再操作。如果 v2 不适合你，可用它退回。"],
  },
  gunsight_v1: {
    label: ["gunsight_v1 (Prompt v1 + Seat 4B)", "gunsight_v1（提示版 v1 + 座椅 4B）"],
    fetch: async () => ({ ...(await fetchGunsightV1()), url: "gunsight_v1.bin" }),
    note: ["<b>gunsight_v1</b>: Prompt build v1 with 1-byte patch at 0xEEC8 (c.li a5, 3 -> 4), sending CAN 0x4F3 seat frame with DLC=4. Car-verified on 2020 Model 3 LR.",
      "<b>gunsight_v1</b>：提示版 v1 加上 0xEEC8 单字节补丁（DLC 3 -> 4），以 4 字节发送 CAN 0x4F3 座椅帧。已在 2020 Model 3 LR 实车验证。"],
  },
  original: {
    label: ["Original build (backdoor)", "原版（有后门）"],
    fetch: async () => {
      if (!(await origPassOk(F.origPass))) throw new Error("wrong passphrase");
      const res = await fetchStock(log);
      return { ...res, passphraseVerified: true };
    },
    note: ["The original June 2026 build <b>has the backdoor</b>. It needs a passphrase to load. If you want the passphrase for the original (backdoor) build, contact me: <a href=\"https://github.com/n0k0m3\">n0k0m3 on GitHub</a>.",
      "2026 年 6 月的原版<b>有后门</b>，需要口令才能加载。如需原版（有后门）的口令，请联系我：<a href=\"https://github.com/n0k0m3\">GitHub 上的 n0k0m3</a>。"],
  },
  file: {
    label: ["Image file on this device", "本设备上的镜像文件"],
    note: ["A runtime image in transport format (.bin) or as JSON. The page checks it before it allows a flash.",
      "传输格式（.bin）或 JSON 格式的运行固件镜像。刷写前本页会先检查它。"],
  },
};

async function loadBuild() {
  const b = BUILDS[F.build];
  if (!b || !b.fetch) return;
  const token = beginImageLoad();
  F.busy = true; changed();
  try {
    const { buf, url, passphraseVerified } = await b.fetch();
    if (token !== loadSeq) return;
    await accept(buf, url, token, { passphraseVerified: Boolean(passphraseVerified) });
  } catch (e) {
    if (token !== loadSeq) return;
    disarm("build load failed");
    log(`${b.label[0]}: ${e.message}`, "bad");
    if (e && (e.code === "LOCAL_FILE_MISSING" || e.status === 404)) {
      imageError(
        `${b.label[0]} not loaded (HTTP 404): default file is not present on this local server. Do not rename another build; choose your own file via "Image file on this device".`,
        `${b.label[1]}未加载（HTTP 404）：本地服务器缺少该默认文件。请勿将其他版本重命名替代；请改用“本设备上的镜像文件”选择您已持有的文件。`,
        { missingFile: true, fileStatus: "missing_404" }
      );
    } else if (e && (e.code === "LOCAL_CACHE_CORRUPT" || e.status === 422)) {
      imageError(
        `${b.label[0]} rejected (HTTP 422): local cache file failed size, index, or full SHA-256 verification and was not served. Re-verify your cache or choose a verified local file.`,
        `${b.label[1]}已拒绝（HTTP 422）：本地缓存文件未通过大小、页索引或完整 SHA-256 校验，服务器已阻止传输。请重新验证缓存或手动选择已验证的本地文件。`,
        { missingFile: true, fileStatus: "cache_corrupt_422" }
      );
    } else if (e && e.code === "BUILD_HASH_MISMATCH") {
      imageError(
        `${b.label[0]} rejected: ${e.message}`,
        `${b.label[1]}已拒绝：${e.message}`,
        { fileStatus: "hash_mismatch" }
      );
    } else {
      imageError(`${b.label[0]} not loaded: ${e.message}`, `${b.label[1]}未加载：${e.message}`, { fileStatus: "load_error" });
    }
  } finally {
    if (token === loadSeq) {
      F.busy = false;
      changed();
    }
  }
}

// Bootloader V1.0.00 (boot[1] === 0x10, 18B status) verified on hardware (2026-12-30):
// accepts raw status bytes[4..17] (REPLY 0x55 payload=00 in 87-96 ms) and ignores permuted V1.2.00 uid14.
// Bootloader V1.2.00 (boot[1] === 0x12) keeps the original uid14(id) = id[4:12] + id[0:6] formula.
function resolveBootUid(link) {
  const boot = link && link.boot;
  if (boot && boot.length >= 18 && boot[1] === 0x10) {
    return { uid: boot.slice(4, 18), mode: "raw_v1_0" };
  }
  const u = uid14(F.modId);
  return u ? { uid: u, mode: "permuted_v1_2" } : null;
}

export async function runFlash(link) {
  if (!isFlashableImage(F.image)) {
    const en = F.image && F.image.completenessStatus === "unverified"
      ? "Flash blocked: JSON completeness is unverified."
      : F.image && F.image.requiresPassphrase && !F.image.passphraseVerified
        ? "Flash blocked: original backdoor build requires passphrase verification."
        : F.image && F.image.buildStatus !== "known"
          ? "Flash blocked: unknown build (full SHA-256 not matched)."
          : "Flash blocked: no valid verified image is loaded.";
    const zh = F.image && F.image.completenessStatus === "unverified"
      ? "已阻止刷写：JSON 完整性未确认。"
      : F.image && F.image.requiresPassphrase && !F.image.passphraseVerified
        ? "已阻止刷写：原版（含后门）镜像需要先通过口令校验。"
        : F.image && F.image.buildStatus !== "known"
          ? "已阻止刷写：未知构建（未匹配完整 SHA-256）。"
          : "已阻止刷写：未加载有效的已验证镜像。";
    log(en, "bad");
    say(en, zh, "bad");
    return;
  }
  if (!F.confirm) {
    log("Flash blocked: safety confirmation is not checked.", "warn");
    say("Check the confirmation box first.", "请先勾选确认框。", "warn");
    return;
  }
  const resolved = resolveBootUid(link);
  if (!resolved) {
    log("Flash blocked: valid 24-hex module ID is required.", "bad");
    say("Need 24 hex characters for Module ID.", "模块 ID 需要 24 位十六进制字符。", "bad");
    return;
  }
  const uid = resolved.uid;
  if (resolved.mode === "raw_v1_0") {
    log("Using raw boot status bytes[4..17] as UID14 for Bootloader V1.0.00", "ok");
  }
  if (!link || !link.connected || !inBoot(link.boot)) {
    log("Flash blocked: the module is not in boot mode. Read the status first", "bad");
    say("The module is not in boot mode. Read the status first.", "模块不在升级模式，请先读取状态。", "bad");
    return;
  }
  F.busy = true;
  F.prepareStatus = { en: "Prepare (0x55): sending...", zh: "准备请求 (0x55)：发送中...", cls: "" };
  F.msg = { en: "Firmware write: waiting for Prepare (0x55)...", zh: "固件写入：等待准备请求 (0x55)...", cls: "" };
  changed();
  let lock = null;
  try { lock = await navigator.wakeLock?.request("screen"); } catch (_) { /* no wake lock */ }
  let prepareConfirmed = false;
  try {
    F.total = F.image.pages.length; F.done = 0;
    await flashPages(link, F.image.pages, uid, {
      onPrepareOk: ({ diagnostics }) => {
        prepareConfirmed = true;
        if (diagnostics && (diagnostics.txOriginAttribution === "same_request_retry_attempt_ambiguous" || diagnostics.txOriginAttribution === "ambiguous_after_retry")) {
          setPrepareStatus(
            `Prepare (0x55): OK (reply during retry attempt ${diagnostics.receivedDuringAttempt}/${diagnostics.maxTries} of this request; TX attempt index unconfirmed)`,
            `准备请求 (0x55)：已确认（在本次请求第 ${diagnostics.receivedDuringAttempt}/${diagnostics.maxTries} 次重试期间收到应答；具体发送次序未确认）`,
            "warn"
          );
        } else {
          setPrepareStatus("Prepare (0x55): OK", "准备请求 (0x55)：已确认", "ok");
        }
      },
      onPage: (done, total, secs) => { F.done = done; say(`Firmware write: page ${done}/${total}  (${secs.toFixed(1)} s)`, `固件写入：第 ${done}/${total} 页（${secs.toFixed(1)} 秒）`); },
    });
    say("Firmware write: Done. Unplug the module for 10 s and plug it in. Then connect again.", "固件写入：完成。请拔下模块 10 秒后再插上，然后重新连接。", "ok");
  } catch (e) {
    const diag = e && e.diagnostics;
    if (!prepareConfirmed) {
      setPrepareStatus(
        `Prepare (0x55): FAILED (${e.code || "ERR"}) — firmware write not started`,
        `准备请求 (0x55)：失败（${e.code || "ERR"}）— 未开始固件写入`,
        "bad"
      );
    }
    if (diag && diag.attempts && diag.attempts.length) {
      const last = diag.attempts[diag.attempts.length - 1];
      log(
        `diag ${e.code || diag.errorCode || "ERR"}: tries=${diag.attempts.length} chunks=${last.chunkCount}[${last.chunkLengths.join(",")}] write=${last.writeOk ? last.writeDurationMs + "ms" : "fail"} wait=${last.waitDurationMs ?? "n/a"}ms notifyDelta=${last.rawNotifyDelta} decoder=${last.decoderResult} checksumFail=${last.checksumFailed} unexpected=${last.unexpectedResponse} late=${diag.lateResponse} lateAfterFinal=${diag.lateDelayAfterFinalTimeoutMs ?? "unobserved"}ms`,
        "warn"
      );
    }
    log(e.message, "bad");
    if (!prepareConfirmed && (e.code === "PREPARE_TIMEOUT" || e.code === "PREPARE_AMBIGUOUS_RESPONSE")) {
      const silent = e.code === "PREPARE_TIMEOUT";
      say(silent
        ? "[PREPARE_TIMEOUT] No Prepare reply observed. The device state is unknown. Further replies on this connection may be ambiguous."
        : "[PREPARE_AMBIGUOUS_RESPONSE] Prepare reply received, but its origin is uncertain. The update was stopped.",
        silent ? "[PREPARE_TIMEOUT] 未收到准备应答。设备状态未知，此连接的后续应答可能无法归属。"
               : "[PREPARE_AMBIGUOUS_RESPONSE] 收到准备应答，但来源无法确认，已停止更新。", "bad");
    } else say(e.message, e.message, "bad");
  }
  try { await lock?.release(); } catch (_) { /* already released */ }
  F.busy = false; changed();
}

// Non-flashing diagnostic probe: tests 0x55 Prepare reply across UID14 & GATT write mode variants.
// NEVER sends 0x53 (start), 0x57 (page write), or 0x45 (finish).
async function probePrepare(link, outEl) {
  if (F.busy) return;
  if (!link || !link.connected || !inBoot(link.boot)) {
    say("Connect to TSL6-BOOT first.", "请先连接 TSL6-BOOT。", "warn");
    return;
  }
  const permUid = uid14(F.modId);
  const rawUid = link.boot && link.boot.length >= 18 ? link.boot.slice(4, 18) : null;
  if (!permUid && !rawUid) {
    say("No bootloader UID available.", "未获取到升级模式 UID。", "bad");
    return;
  }
  const variants = [];
  if (rawUid) variants.push({ label: "1) raw bytes[4..17] + withResponse", uid: rawUid, mode: "withResponse" });
  if (permUid) variants.push({ label: "2) permuted uid14 + withoutResponse", uid: permUid, mode: "withoutResponse" });
  if (rawUid) variants.push({ label: "3) raw bytes[4..17] + withoutResponse", uid: rawUid, mode: "withoutResponse" });

  F.busy = true;
  changed();
  const prevMode = link.writeMode || "withResponse";
  const lines = ["[0x55 Probe — read-only, NO 0x53/0x57/0x45 sent]"];
  if (outEl) { outEl.className = "out"; outEl.textContent = lines.join("\n") + "\nRunning..."; }
  try {
    for (const v of variants) {
      if (!link.connected) { lines.push(`${v.label}: disconnected`); break; }
      link.writeMode = v.mode;
      let diag = null;
      const t0 = Date.now();
      let r = null;
      try {
        r = await link.request(0x55, bootArg(v.uid), { timeout: 1500, tries: 1, onDiagnostic: d => { diag = d; } });
      } catch (e) {
        lines.push(`${v.label}: WRITE ERROR (${e.message})`);
        if (outEl) outEl.textContent = lines.join("\n");
        continue;
      }
      const ms = Date.now() - t0;
      const att = diag && diag.attempts && diag.attempts[0];
      const delta = att ? att.rawNotifyDelta : "?";
      const chunks = att ? `${att.chunkCount}[${att.chunkLengths.join(",")}]` : "?";
      if (r) {
        const pay = lhex(r.payload);
        lines.push(`${v.label}: REPLY 0x55 payload=${pay || "(empty)"} (${ms} ms, notifyDelta=${delta}, chunks=${chunks}) <-- MATCH!`);
        log(`probe055 HIT: ${v.label} -> payload=${pay} (${ms}ms)`, "ok");
      } else {
        lines.push(`${v.label}: no reply (${ms} ms, notifyDelta=${delta}, chunks=${chunks})`);
        log(`probe055 miss: ${v.label} (notifyDelta=${delta}, chunks=${chunks})`, "warn");
      }
      if (outEl) outEl.textContent = lines.join("\n");
    }
    if (outEl) outEl.className = lines.some(l => l.includes("REPLY 0x55")) ? "out ok" : "out warn";
  } finally {
    link.writeMode = prevMode;
    F.busy = false;
    changed();
  }
}

// The bootloader answered. If a one-step flash is armed, start it on the link that saw boot mode
// (a manual Connect makes a new link while the reconnect loop may still run).
export async function runArmedFlash(link) {
  if (!F.armed) return;
  if (Date.now() > F.armedUntil) { disarm("expired"); changed(); return; }
  if (!isFlashableImage(F.image) || !F.confirm) { disarm("image or confirmation invalid"); changed(); return; }
  disarm();
  log("boot mode seen: starting the flash now", "ok");
  await runFlash(link);
}

// One step: runtime 0x55 restarts into boot mode; reconnect at once; the boot status starts the armed flash.
export async function startAuto() {
  const link = S.link;
  if (!link || !link.connected || !inRuntime(link.status) || !isFlashableImage(F.image) || !F.confirm) return;
  F.armed = true; F.armedUntil = Date.now() + ARMED_MS; F.restarting = false;
  clearTimeout(armedTimer);
  // The earlier page disarmed on the next connect after the expiry. Here a timer does it, so the button comes back.
  armedTimer = setTimeout(() => { if (F.armed && Date.now() > F.armedUntil) { disarm("expired"); changed(); } }, ARMED_MS + 100);
  F.modId = "";
  F.busy = true; changed();
  try {
    await requestRestart(link, link.status);
    say("Restarting into boot mode. Reconnecting...", "正在重启进入升级模式，正在重新连接...");
  } catch (e) { log(`enter boot mode: ${e.message}`, "bad"); }
  const ok = await reconnectFast({
    attach: async () => { await link.reconnect(); await link.readStatus(); },
    connected: () => link.connected,
    keepGoing: () => F.armed && S.link === link,
    close: () => { if (S.link === link) link.close(); }, // never close a link that a manual Connect replaced
    log, sleep,
    // As in the earlier page, only a status after the drop (a reconnect) can say that the boot window passed.
    onDropped: () => { F.restarting = F.restarting || !link.connected; F.busy = false; changed(); },
  });
  if (F.armed && !ok && S.link === link) say("Tap Connect now and pick TSL6-BOOT. The flash starts by itself.", "请立即点“连接”并选择 TSL6-BOOT，刷写会自动开始。", "warn");
  changed();
}

// Rescue: arm the flash with no runtime link. A runtime that stores boot mode 1 (safe-boot build)
// makes the bootloader wait 10 s in TSL6-BOOT at every power-on. The user power-cycles the module and
// picks TSL6-BOOT; its status starts the flash at once (runArmedFlash), inside the 10 s.
export function toggleRescue() {
  if (F.armed) {
    disarm("user cancelled");
    say("Cancelled.", "已取消。"); return;
  }
  if (!isFlashableImage(F.image) || !F.confirm) return;
  F.armed = true; F.armedUntil = Date.now() + RESCUE_MS; F.restarting = false;
  clearTimeout(armedTimer);
  armedTimer = setTimeout(() => { if (F.armed && Date.now() > F.armedUntil) { disarm("expired"); changed(); } }, RESCUE_MS + 100);
  log("rescue: flash armed for 3 min", "ok");
  say("Armed for 3 min. Power-cycle the module. Then tap Connect at once and pick TSL6-BOOT. The flash starts by itself.",
    "已准备 3 分钟。请给模块断电再上电，然后立即点“连接”并选择 TSL6-BOOT，刷写会自动开始。", "warn");
}

onBus("boot", ({ link, payload }) => {
  const s = decodeStatus(payload);
  if (F.modIdLink && F.modIdLink !== link) {
    F.confirm = false;
    if (!F.restarting) disarm("device changed");
  }
  if (s.moduleId && (!F.modId || F.modIdLink !== link)) {
    F.modId = s.moduleId;
    F.modIdLink = link;
  }
  changed();
  void runArmedFlash(link);
});
onBus("status", p => {
  if (F.armed && F.restarting && inRuntime(p)) {
    disarm("module returned to normal mode");
    log("the module is back in normal mode (the 10 s boot window passed). Tap \"Enter boot mode and flash\" again", "warn");
    say("The module went back to normal mode. Start again.", "模块已回到正常模式。请重新开始。", "warn");
  }
  changed();
});
// A drop after the arming is the restart (it can come later than the 3 s wait in reconnectFast).
onBus("conn", st => {
  if (st && st.connected === false) {
    if (F.armed) F.restarting = true;
    else { F.modId = ""; F.modIdLink = null; F.confirm = false; }
  }
  changed();
});

// ---------------------------------------------------------------- page
function loadCss() {
  if (document.querySelector('link[data-page-css="firmware"]')) return;
  document.head.append(h("link", { rel: "stylesheet", href: new URL("./firmware.css", import.meta.url).href, "data-page-css": "firmware" }));
}

definePage("firmware", () => {
  loadCss();
    const note = (en, zh) => h("p", { class: "row-note fw-note" }, L(en, zh));
  const rich = html => { const p = h("p", { class: "row-note fw-note" }); p.innerHTML = html; return p; }; // constant strings only

  // Connection
  const connIcon = h("span", { class: "chip" });
  const connTitle = h("span");
  const connSub = h("div", { class: "li-sub fw-sel" });
  const connectBtn = h("button", { class: "btn primary small", type: "button", "data-id": "fw-connect", onclick: () => connect({ all: F.showAll }) }, L("Connect", "连接"));
  const allBox = h("input", { type: "checkbox", onchange: e => { F.showAll = e.target.checked; } });
  const allRow = h("label", { class: "li check-row" }, allBox,
    h("div", { class: "li-text" }, h("div", { class: "li-title" }, h("span", null, L("Show all devices", "显示所有设备"))),
      h("div", { class: "li-sub" }, L("Use it if the module does not appear.", "找不到模块时使用。"))));

  // Image: one list and one button. The file input stays hidden; the button opens it.
  const buildSel = h("select", { class: "text", "data-id": "fw-build", "aria-label": L("Firmware image", "固件镜像"),
    onchange: e => { F.build = e.target.value; beginImageLoad(); } },
    ...Object.entries(BUILDS).map(([id, b]) => h("option", { value: id }, L(b.label[0], b.label[1]))));
  const buildNote = h("p", { class: "row-note fw-note" });
  const passIn = h("input", { class: "text mono", type: "password", placeholder: L("Passphrase", "口令"), autocomplete: "off", spellcheck: "false", "data-id": "fw-pass",
    oninput: e => { F.origPass = e.target.value; } });
  const fileIn = h("input", { type: "file", hidden: true, accept: ".bin,.json,application/octet-stream,application/json",
    oncancel: () => { beginImageLoad(); },
    onchange: async e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      const token = beginImageLoad();
      if (!f) return;
      try {
        const buf = await f.arrayBuffer();
        if (token !== loadSeq) return;
        await accept(buf, f.name, token);
      } catch (err) {
        if (token !== loadSeq) return;
        disarm("file read error");
        const msg = err && err.message ? err.message : "file read failed";
        imageError(`error: ${msg}`, `错误：${msg}`, { fileStatus: "load_error" });
        log(`image error: ${msg}`, "bad");
      }
    } });
  const loadBtn = h("button", { class: "btn primary", type: "button", "data-id": "fw-load",
    onclick: () => { if (F.build === "file") fileIn.click(); else void loadBuild(); } });
  const pickLocalBtn = h("button", { class: "btn", type: "button", "data-id": "fw-pick-local", hidden: true,
    onclick: () => { F.build = "file"; changed(); fileIn.click(); } }, L("Choose local file", "选择本地文件"));
  const imgOut = h("div", { class: "out", "data-id": "fw-image" });

  // Flash
  const confirmBox = h("input", { type: "checkbox", "data-id": "fw-confirm", onchange: e => { F.confirm = e.target.checked; changed(); } });
  const autoBtn = h("button", { class: "btn danger-fill", type: "button", "data-id": "fw-auto", onclick: startAuto }, L("Enter boot mode and flash", "进入升级模式并刷写"));
  const modePill = h("span", { class: "pill", "data-id": "fw-mode" });
  const prog = h("progress", { max: 1, value: 0 });
  const prepOut = h("div", { class: "out", "data-id": "fw-prepare-status" });
  const msgOut = h("div", { class: "out", "data-id": "fw-msg" });
  const modIn = h("input", { class: "text mono", type: "text", maxlength: 24, autocomplete: "off", spellcheck: "false", "data-id": "fw-modid",
    placeholder: L("filled in from the boot-mode status", "从升级模式的状态自动填入"), oninput: e => { F.modId = e.target.value; changed(); } });
  const uidOut = h("div", { class: "out" });
  const flashBtn = h("button", { class: "btn danger-fill", type: "button", "data-id": "fw-flash", onclick: () => runFlash(S.link) }, L("Flash runtime", "刷写运行固件"));
  const probeOut = h("div", { class: "out", "data-id": "fw-probe-out" });
  const probeBtn = h("button", { class: "btn", type: "button", "data-id": "fw-probe055", onclick: () => probePrepare(S.link, probeOut) }, L("Probe 0x55 (no flash)", "仅探测 0x55（不刷写）"));
  const rescueBtn = h("button", { class: "btn", type: "button", "data-id": "fw-rescue", onclick: toggleRescue });
  const chunkVal = h("span", { class: "val" });

  const el = h("div", { class: "page narrow", "data-page": "firmware" },
    h("div", { class: "sec-label" }, L("Connection", "连接")),
    h("div", { class: "card" },
      h("div", { class: "li first" }, connIcon,
        h("div", { class: "li-text" }, h("div", { class: "li-title" }, connTitle), connSub), connectBtn),
      allRow),
    h("p", { class: "sec-foot" }, L("Turn off Bluetooth on any phone that runs the vendor Mini App first. The module accepts one connection at a time.",
      "请先关闭运行厂家小程序的手机的蓝牙。模块同一时间只接受一个连接。")),

    h("div", { class: "sec-label" }, L("1. Firmware image", "1. 固件镜像")),
    h("div", { class: "card" },
      h("div", { class: "form" }, buildSel, buildNote, passIn, h("div", { class: "btns" }, loadBtn, pickLocalBtn, fileIn), imgOut)),

    h("div", { class: "sec-label" }, L("2. Flash", "2. 刷写")),
    h("div", { class: "card" },
      h("div", { class: "form" }, note("The bootloader waits only about 10 s for an update after the restart. So the page does it in one step: restart into boot mode, reconnect, start the update at once.",
        "重启后，Bootloader 只等待约 10 秒。所以本页一步完成：重启进入升级模式，重新连接，立即开始升级。")),
      h("label", { class: "row check-row" }, confirmBox,
        h("span", { class: "row-left" }, h("span", { class: "row-label" }, L("I understand that this writes flash. The car is parked and awake.", "我明白这会写入闪存。车辆已停好且已唤醒。")))),
      h("div", { class: "form" },
        h("div", { class: "btns" }, autoBtn, modePill),
        rich(L("If the page cannot reconnect by itself, tap <b>Connect</b> at once and pick <code>TSL6-BOOT</code>. The flash then starts by itself. If you miss the 10 s, the module goes back to normal. Start again.",
          "如果本页无法自动重连，请立即点<b>连接</b>并选择 <code>TSL6-BOOT</code>，刷写会自动开始。如果错过 10 秒，模块会回到正常模式。请重新开始。")),
        prog, prepOut, msgOut,
        rich(L("72 pages take about 5–6 min in Bluefy at 20 bytes per write. After the update starts, the module stays in boot mode until a flash finishes. If a flash fails, connect to <code>TSL6-BOOT</code> and use the button below.",
          "在 Bluefy 中每次写 20 字节，72 页约需 5–6 分钟。升级开始后，模块会一直停在升级模式，直到刷写完成。如果刷写失败，请连接 <code>TSL6-BOOT</code> 并使用下面的按钮。"))),
      h("div", { class: "subhead" }, L("Module already in boot mode", "模块已在升级模式")),
      h("div", { class: "form" },
        h("span", { class: "row-note" }, L("Module ID (from the boot-mode status)", "模块 ID（来自升级模式的状态）")),
        modIn, uidOut, h("div", { class: "btns" }, flashBtn, probeBtn), probeOut),
      h("div", { class: "subhead" }, L("Rescue (safe-boot builds)", "救援（安全启动版）")),
      h("div", { class: "form" },
        rich(L("A safe-boot build keeps the module in <code>TSL6-BOOT</code> for about 10 s at every power-on, then starts the runtime. If that runtime does not work, arm the flash here, power-cycle the module, then tap <b>Connect</b> at once and pick <code>TSL6-BOOT</code>. The flash starts by itself.",
          "安全启动版在每次上电时让模块停在 <code>TSL6-BOOT</code> 约 10 秒，然后启动运行固件。如果该运行固件不工作，请在此准备刷写，给模块断电再上电，然后立即点<b>连接</b>并选择 <code>TSL6-BOOT</code>，刷写会自动开始。")),
        h("div", { class: "btns" }, rescueBtn))),

    h("div", { class: "sec-label" }, L("More", "更多")),
    h("div", { class: "card" },
      h("div", { class: "li first" }, h("span", { class: "chip" }, icon("sliders-horizontal", 22)),
        h("div", { class: "li-text" }, h("div", { class: "li-title" }, h("span", null, L("Bytes per BLE write", "每次蓝牙写入字节数"))),
          h("div", { class: "li-sub" }, L(`Set on the Device tab. Drops to ${SAFE_CHUNK} by itself if large writes fail.`, `在「设备」页设置。大块写入失败时自动降到 ${SAFE_CHUNK}。`))),
        h("div", { class: "li-trail" }, chunkVal)),
      h("button", { class: "li", type: "button", onclick: () => go("log") }, h("span", { class: "chip" }, icon("file-text", 22)),
        h("div", { class: "li-text" }, h("div", { class: "li-title" }, h("span", null, L("Log and capture", "日志与抓包"))),
          h("div", { class: "li-sub" }, L("Every frame of the flash", "刷写的全部数据帧"))), h("span", { class: "chev" }, icon("chevron-right", 18)))));

  function drawImage() {
    clear(imgOut);
    imgOut.className = "out";
    const im = F.image;
    if (!im) return;
    if (im.error) {
      const fileState = im.fileStatus === "cache_corrupt_422"
        ? L("File acquisition: rejected — local cache corrupted or hash mismatch (HTTP 422)", "文件获取：已拒绝 — 本地缓存损坏或哈希不匹配（HTTP 422）")
        : im.missingFile
          ? L("File acquisition: missing on local server (HTTP 404)", "文件获取：本地服务器缺失（HTTP 404）")
          : im.fileStatus === "hash_mismatch"
            ? L("File acquisition: loaded, but full SHA-256 build check failed", "文件获取：已读取，但完整 SHA-256 构建校验失败")
            : L("File acquisition: failed to load/parse", "文件获取：读取或解析失败");
      imgOut.append(
        L(im.error.en, im.error.zh) + "\n",
        `${fileState}\n`,
        L("Build identification: unverified\n", "构建识别：未确认\n"),
        L("Completeness: rejected\n", "完整度：已拒绝\n"),
        L("Device compatibility: unverified\n", "设备兼容性：未确认\n"),
        L("Flash/arming: blocked", "刷写/预约：已阻止")
      );
      imgOut.className = "out bad";
      return;
    }
    const buildLabel = im.buildStatus === "known"
      ? L(`Build identification: known (full SHA-256 match; separate from V4.1.60/V4.1.50 vendor originals)`, `构建识别：已知构建（完整 SHA-256 匹配；与 V4.1.60/V4.1.50 厂家原包区分）`)
      : L("Build identification: unknown (not matched by full SHA-256)", "构建识别：未知构建（未匹配完整 SHA-256）");
    const compLabel = im.format === "json"
      ? (im.completenessStatus === "complete"
        ? L(`Completeness: complete (${im.uniquePages}/${im.declaredTotal} declared)`, `完整度：完整（已声明 ${im.uniquePages}/${im.declaredTotal} 页）`)
        : im.completenessStatus === "unverified"
          ? L("Completeness: unverified (JSON does not declare total page count)", "完整度：未确认（JSON 未声明总页数）")
          : L(`Completeness: incomplete (${im.uniquePages}/${im.declaredTotal ?? "invalid"} declared)`, `完整度：不完整（已声明 ${im.uniquePages}/${im.declaredTotal ?? "无效"} 页）`))
      : (im.completenessStatus === "binary_checked"
        ? L(`Completeness: binary transport format (${im.uniquePages} pages)`, `完整度：二进制传输格式（${im.uniquePages} 页）`)
        : L("Completeness: rejected", "完整度：已拒绝"));
    const compatLabel = L("Device compatibility: unverified", "设备兼容性：未确认");
    const flashLabel = isFlashableImage(im)
      ? L("Flash/arming: allowed for known build (device compatibility still unverified)", "刷写/预约：已知构建允许（设备兼容性仍未确认）")
      : L("Flash/arming: blocked", "刷写/预约：已阻止");
    const verdict = im.problems.length
      ? h("span", { class: "bad" }, L("REJECTED: ", "已拒绝：") + im.problems.join("; "))
      : im.completenessStatus === "unverified"
        ? h("span", { class: "warn" }, L("Completeness unverified — flash and arming disabled", "完整性未确认 — 已禁用刷写与预约"))
        : im.buildStatus !== "known"
          ? h("span", { class: "warn" }, L("Unknown build (full SHA-256 not matched) — inspection only, flash and arming disabled", "未知构建（未匹配完整 SHA-256）— 仅显示检查结果，已禁用刷写与预约"))
          : im.requiresPassphrase && !im.passphraseVerified
            ? h("span", { class: "warn" }, L("Original backdoor build — passphrase required before flashing or arming", "原版（含后门）镜像 — 刷写或预约前需要通过口令验证"))
            : h("span", { class: "ok" }, L("Known build verified by full SHA-256 (device compatibility unverified)", "已通过完整 SHA-256 识别为已知构建（设备兼容性未确认）"));
    imgOut.append(
      im.lines.join("\n") + "\n",
      `${L("File acquisition: loaded", "文件获取：已加载")}\n${buildLabel}\n${compLabel}\n${compatLabel}\n${flashLabel}\n`,
      verdict
    );
  }

  function update() {
    const link = S.link;
    const on = !!(link && link.connected);
    const st = on ? link.status : null, boot = on ? link.boot : null;
    // connection
    clear(connIcon).append(icon(on ? "bluetooth-connected" : "bluetooth-off", 22));
    connIcon.className = "chip" + (on ? (boot ? " amber" : " green") : "");
    connTitle.textContent = !on ? L("Not connected", "未连接")
      : boot ? L(`Boot mode: ${link.name}`, `升级模式：${link.name}`) : L(`Connected: ${link.name}`, `已连接：${link.name}`);
    const s = boot ? decodeStatus(boot) : st ? decodeStatus(st) : null;
    connSub.textContent = !s ? L("Pick TSL6 or TSL6-BOOT in the browser's Bluetooth list.", "在浏览器的蓝牙列表中选择 TSL6 或 TSL6-BOOT。")
      : boot ? `Bootloader ${formatVersion(s.bootVer << 8)} · ID ${s.moduleId || "?"}`
      : L(`Bootloader ${formatVersion(s.bootVer << 8)} · runtime ${formatVersion(s.runVer << 8)}`, `Bootloader ${formatVersion(s.bootVer << 8)} · 运行固件 ${formatVersion(s.runVer << 8)}`);
    connectBtn.hidden = on;
    connectBtn.disabled = F.busy || !navigator.bluetooth && !S.mock;
    allRow.hidden = on || S.mock;
    allBox.checked = F.showAll;
    // image
    drawImage();
    const b = BUILDS[F.build] || BUILDS.secured;
    buildSel.value = F.build;
    buildSel.disabled = loadBtn.disabled = pickLocalBtn.disabled = F.busy;
    buildNote.innerHTML = L(b.note[0], b.note[1]);
    passIn.hidden = F.build !== "original";
    loadBtn.textContent = F.build === "file" ? L("Choose file", "选择文件") : L("Load", "加载");
    pickLocalBtn.hidden = F.build === "file" || !(F.image && F.image.missingFile);
    // flash
    confirmBox.checked = F.confirm;
    const canFlash = isFlashableImage(F.image);
    autoBtn.disabled = !on || F.busy || F.armed || !inRuntime(st) || !canFlash || !F.confirm;
    const resolved = resolveBootUid(link);
    flashBtn.disabled = !on || F.busy || F.armed || !inBoot(boot) || !canFlash || !resolved || !F.confirm;
    probeBtn.disabled = !on || F.busy || F.armed || !inBoot(boot);
    rescueBtn.textContent = F.armed ? L("Cancel armed flash", "取消已准备的刷写") : L("Arm flash for TSL6-BOOT", "为 TSL6-BOOT 准备刷写");
    rescueBtn.disabled = F.busy || !F.armed && (!canFlash || !F.confirm);
    if (boot) { modePill.textContent = L("Boot mode detected", "已检测到升级模式"); modePill.className = "pill"; }
    else if (st) { modePill.textContent = L("Runtime mode: not in boot mode", "运行模式：不在升级模式"); modePill.className = "pill warn"; }
    else { modePill.textContent = L("No status yet", "尚无状态"); modePill.className = "pill"; }
    prog.max = F.total || 1; prog.value = F.done;
    prepOut.textContent = F.prepareStatus ? L(F.prepareStatus.en, F.prepareStatus.zh) : "";
    prepOut.className = "out" + (F.prepareStatus && F.prepareStatus.cls ? " " + F.prepareStatus.cls : "");
    msgOut.textContent = F.msg ? L(F.msg.en, F.msg.zh) : "";
    msgOut.className = "out" + (F.msg && F.msg.cls ? " " + F.msg.cls : "");
    if (document.activeElement !== modIn) modIn.value = F.modId;
    uidOut.textContent = resolved
      ? (resolved.mode === "raw_v1_0"
        ? `UID14 (Bootloader V1.0.00 raw bytes[4..17]): ${lhex(resolved.uid)}`
        : `UID14: ${lhex(resolved.uid)}`)
      : F.modId ? L("Need 24 hex characters.", "需要 24 个十六进制字符。") : "";
    uidOut.className = "out" + (!resolved && F.modId ? " bad" : "");
    chunkVal.textContent = link ? String(link.chunk) : "—";
  }

  passIn.value = F.origPass;
  const onChange = () => update();
  update();
  return {
    el,
    title: { en: "Firmware", zh: "固件刷写" },
    refresh: update,
    // The session keeps running while the page is away. The page only follows it while it shows.
    enter() { ev.addEventListener("change", onChange); update(); },
    leave() { ev.removeEventListener("change", onChange); },
  };
});
