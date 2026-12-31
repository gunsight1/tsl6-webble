// Firmware flash over BLE: image checks, the bootloader UID, and the two update sequences.
// Moved from the earlier flasher page (flash.html), which flashed a module on the car (2026-11-13).
// The app Firmware page with this code passed a car flash on 2026-11-14.
// Keep the timeouts, the try counts and the frame order as they are.
//
// The link interface (app/ble.js LinkBase):
//   request(cmd, payload, {timeout, tries}) -> reply frame {cmd, payload} or null
//   chunk (bytes per BLE write), log(msg, cls)

export const PAGE = 1026, PAYLOAD = 1024, MAX_PAGES = Math.floor(0x17F00 / PAYLOAD) + 1;
export const TARGET_RUNTIME = 1;
export const SAFE_CHUNK = 20;
export const BOOT_WINDOW_MS = 10000; // the bootloader goes back to the runtime after about 10 s without a valid 0x53

export const FLASH_ERRORS = Object.freeze({
  PREPARE_TIMEOUT: "PREPARE_TIMEOUT",
  PREPARE_REJECTED: "PREPARE_REJECTED",
  PREPARE_INVALID_RESPONSE: "PREPARE_INVALID_RESPONSE",
  PREPARE_LATE_RESPONSE: "PREPARE_LATE_RESPONSE",
  PREPARE_AMBIGUOUS_RESPONSE: "PREPARE_AMBIGUOUS_RESPONSE",
  BLE_WRITE_FAILED: "BLE_WRITE_FAILED",
  BLE_DISCONNECTED: "BLE_DISCONNECTED",
});

export function makeFlashError(code, message, diagnostics = null) {
  const err = new Error(message);
  err.code = code;
  err.diagnostics = diagnostics;
  return err;
}

export const ORIGINAL_SHA = "b1b2a3aa5e71d88336719bccb5da822faffc05acf50b5b482e570f1981dabbd5";
export const KNOWN_IMAGES = {
  [ORIGINAL_SHA]: "original June 2026 dump (runtime V1.0.00, HAS the vendor backdoor)",
  "7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af": "secured build (June 2026 dump, backdoor removed)",
  "8d22e7b1d7b8dfa4fc7d82abcd4eca175633786bbf584af9a5bf703a97b55373": "prompt build v1 (secured build + scroll on the hands-on prompt)",
  "a478f31a428d1395a1496fafc5fe6174b0de56dc0a79ea78f97635bf6351a5a8": "prompt build v1 + seat 0x4F3 DLC=4 patch (test)",
  "8f69a6e4387e2b356a095d47839f93ca61c5811ac8a551d18c4f6517aa9f7aeb": "prompt build v2 (prompt build + one more scroll at each nag escalation)",
};
export const SECURED_SHA = "7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af";
// The secured build is served by the live site only (not in git). Both images sit next to index.html.
export const SECURED_URL = new URL("../runtime-nokey.bin", import.meta.url).href;
// Prompt build: the secured build plus "Scroll interval = On hands-on prompt" (setting value 0). Served like the secured build.
// v2 also scrolls at hands-on 4 and 5 (the chime) and once more at each escalation. v1 acts on hands-on 3 only.
export const PROMPT_SHA = "8f69a6e4387e2b356a095d47839f93ca61c5811ac8a551d18c4f6517aa9f7aeb";
export const PROMPT_URL = new URL("../runtime-prompt.bin", import.meta.url).href;
export const PROMPT_V1_SHA = "8d22e7b1d7b8dfa4fc7d82abcd4eca175633786bbf584af9a5bf703a97b55373";
export const PROMPT_V1_URL = new URL("../runtime-prompt-v1.bin", import.meta.url).href;
export const PROMPT_V1_SEAT4B_SHA = "a478f31a428d1395a1496fafc5fe6174b0de56dc0a79ea78f97635bf6351a5a8";
export const PROMPT_V1_SEAT4B_URL = new URL("../runtime-prompt-v1-seat4b.bin", import.meta.url).href;
export const BUILD_IDS_BY_SHA = Object.freeze({
  [ORIGINAL_SHA]: "original",
  [SECURED_SHA]: "secured",
  [PROMPT_V1_SHA]: "promptV1",
  [PROMPT_V1_SEAT4B_SHA]: "promptV1Seat4b",
  [PROMPT_SHA]: "prompt",
});
export const DUMP_URLS = [
  new URL("../runtime.bin", import.meta.url).href,
  "https://raw.githubusercontent.com/LQCross/TSL6-Firmware/main/latest-tsl6-535C62E239E339E31475FB10/runtime/runtime.bin",
];
// Passphrase guard for the original build (PBKDF2-SHA256 of the passphrase; the passphrase itself is not in this file).
export const ORIG_GATE = {"iter":310000,"salt":"4sUMFTXPS/rKVezhcX4RWw==","hash":"17a4238a52b63c3c047efb48bef5e65c4ce85537c19dfad1d474ec61d41b4365"};

export const lhex = u8 => Array.from(u8, b => b.toString(16).padStart(2, "0")).join("");

// Status mode, from byte 3 bit 0. Runtime status: 18 bytes or more. Bootloader status: 16 bytes or more.
export const inRuntime = st => !!(st && st.length >= 18 && (st[3] & 1));
export const inBoot = st => !!(st && st.length >= 16 && !(st[3] & 1));

// Bootloader UID14 from the 12-byte module ID in the boot-mode status (proven on hardware 2026-11-12).
export function uid14(id) {
  const t = id.trim();
  if (!/^[0-9a-fA-F]{24}$/.test(t)) return null;
  const raw = new Uint8Array(12);
  for (let i = 0; i < 12; i++) raw[i] = parseInt(t.substr(i * 2, 2), 16);
  const u = new Uint8Array(14);
  u.set(raw.slice(4, 12), 0);
  u.set(raw.slice(0, 6), 8);
  return u;
}

// 0x55 / 0x53 / 0x45 argument: target 01 + UID14.
export function bootArg(uid) {
  const arg = new Uint8Array(15);
  arg[0] = TARGET_RUNTIME;
  arg.set(uid, 1);
  return arg;
}
// Runtime 0x55 argument: 01 + status bytes 4-17 as sent (no password needed).
export function restartArg(status) {
  const arg = new Uint8Array(15);
  arg[0] = 1;
  arg.set(status.slice(4, 18), 1);
  return arg;
}

const HEX_PAGE_LEN = PAGE * 2;
const TOTAL_PAGE_KEYS = ["PageCount", "pageCount", "page_count", "totalPages", "total_pages", "total"];

export function parseHexPage(item, index = 0) {
  if (typeof item !== "string") throw new Error(`JSON hex entry ${index}: expected string`);
  if (item.length !== HEX_PAGE_LEN) throw new Error(`JSON hex entry ${index}: length ${item.length}, expected ${HEX_PAGE_LEN}`);
  if (!/^[0-9a-fA-F]+$/.test(item)) throw new Error(`JSON hex entry ${index}: invalid hex character`);
  const out = new Uint8Array(PAGE);
  for (let i = 0; i < PAGE; i++) out[i] = parseInt(item.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function extractDeclaredTotal(obj) {
  const keys = [...TOTAL_PAGE_KEYS];
  if (Object.prototype.hasOwnProperty.call(obj, "pages") && !Array.isArray(obj.pages)) keys.push("pages");
  const problems = [];
  const validValues = new Set();
  let invalid = false;
  for (const k of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, k) || obj[k] === undefined) continue;
    const raw = obj[k];
    let n = null;
    if (typeof raw === "number" && Number.isInteger(raw)) n = raw;
    else if (typeof raw === "string" && /^[1-9]\d*$/.test(raw)) n = Number(raw);
    if (n === null || !Number.isSafeInteger(n) || n < 1 || n > MAX_PAGES) {
      invalid = true;
      problems.push(`invalid declared page count (${k})`);
      continue;
    }
    validValues.add(n);
  }
  if (validValues.size > 1) {
    invalid = true;
    problems.push(`conflicting declared page counts (${[...validValues].join(" vs ")})`);
  }
  const declaredTotal = !invalid && validValues.size === 1 ? [...validValues][0] : null;
  return { declaredTotal, declaredInvalid: invalid, problems };
}

function formatMissingRanges(missing) {
  if (!missing.length) return "";
  const ranges = [];
  let start = missing[0], prev = missing[0];
  for (let i = 1; i < missing.length; i++) {
    if (missing[i] === prev + 1) { prev = missing[i]; continue; }
    ranges.push(start === prev ? `${start}` : `${start}..${prev}`);
    start = prev = missing[i];
  }
  ranges.push(start === prev ? `${start}` : `${start}..${prev}`);
  return ranges.length > 6 ? `${ranges.slice(0, 6).join(", ")} (+${ranges.length - 6} more)` : ranges.join(", ");
}

export function parseImageWithMeta(buf) {
  const u8 = new Uint8Array(buf);
  const first = u8.find(b => b > 0x20);
  if (first === 0x7b) { // JSON reply of the vendor server
    const j = JSON.parse(new TextDecoder().decode(u8));
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("server JSON must be an object");
    if (!j.success) throw new Error(`server JSON reports failure: ${j.msg}`);
    if (!Array.isArray(j.hex) || !j.hex.length) throw new Error("server JSON has no hex pages");
    const pages = j.hex.map((h, i) => parseHexPage(h, i));
    const decl = extractDeclaredTotal(j);
    return {
      format: "json",
      pages,
      declaredTotal: decl.declaredTotal,
      declaredInvalid: decl.declaredInvalid,
      declaredProblems: decl.problems,
    };
  }
  if (u8.length % PAGE) throw new Error(`file size ${u8.length} is not a multiple of ${PAGE}`);
  const out = [];
  for (let i = 0; i < u8.length; i += PAGE) out.push(u8.slice(i, i + PAGE));
  return { format: "binary", pages: out, declaredTotal: null, declaredInvalid: false, declaredProblems: [] };
}

export function parseImage(buf) {
  return parseImageWithMeta(buf).pages;
}

export function checkPages(p) {
  const problems = [];
  if (!p.length) return ["image has no pages"];
  if (p.length > MAX_PAGES) problems.push(`${p.length} pages is more than the slot holds (${MAX_PAGES})`);
  const seen = new Map();
  p.forEach((pg, i) => {
    if (pg.length !== PAGE) problems.push(`page ${i}: ${pg.length} bytes, expected ${PAGE}`);
    else {
      const idx = (pg[0] << 8) | pg[1];
      if (seen.has(idx)) problems.push(`page ${i}: duplicate or conflicting page index ${idx} (first at entry ${seen.get(idx)})`);
      else seen.set(idx, i);
      if (idx !== i) problems.push(`page ${i}: index field is ${idx}`);
    }
  });
  const counts = new Uint32Array(256);
  let total = 0;
  for (const pg of p) for (let i = 2; i < pg.length; i++) { counts[pg[i]]++; total++; }
  let top = 0;
  for (let v = 1; v < 256; v++) if (counts[v] > counts[top]) top = v;
  if (counts[top] > total * 0.5) problems.push(`${Math.floor(counts[top] * 100 / total)}% of the image is byte 0x${top.toString(16).padStart(2, "0")}: filler, not code`);
  if ((p[0][2] & 0x7f) !== 0x6f) problems.push(`first instruction is not a jump (${lhex(p[0].slice(2, 6))})`);
  return problems;
}

export function contains(p, text) {
  const needle = new TextEncoder().encode(text);
  const all = new Uint8Array(p.length * PAYLOAD);
  p.forEach((pg, i) => all.set(pg.slice(2), i * PAYLOAD));
  outer: for (let i = 0; i <= all.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (all[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

export const sha256hex = async buf => lhex(new Uint8Array(await crypto.subtle.digest("SHA-256", buf)));

// Parse and check an image. Separates file acquisition, build ID (full SHA-256), structure, completeness, and device compatibility.
export async function inspectImage(buf, source) {
  const meta = parseImageWithMeta(buf);
  const p = meta.pages;
  const sha = await sha256hex(buf);
  const structuralProblems = checkPages(p);
  const seenIdx = new Set();
  for (const pg of p) if (pg.length === PAGE) seenIdx.add((pg[0] << 8) | pg[1]);

  const completenessProblems = [...meta.declaredProblems];
  if (meta.format === "json" && !meta.declaredInvalid && meta.declaredTotal != null) {
    const total = meta.declaredTotal;
    if (!seenIdx.has(0)) completenessProblems.push("start page index 0 is missing");
    const outOfRange = [...seenIdx].filter(idx => idx >= total);
    if (outOfRange.length) completenessProblems.push(`page index out of declared range 0..${total - 1}: ${outOfRange.slice(0, 6).join(", ")}`);
    const missing = [];
    for (let idx = 0; idx < total; idx++) if (!seenIdx.has(idx)) missing.push(idx);
    if (missing.length) completenessProblems.push(`missing pages (${missing.length}/${total}): ${formatMissingRanges(missing)}`);
    if (seenIdx.size !== total) completenessProblems.push(`unique pages ${seenIdx.size} != declared total ${total}`);
    else if (p.length !== total) completenessProblems.push(`page entry count ${p.length} != declared total ${total}`);
  }

  const knownLabel = KNOWN_IMAGES[sha] || null;
  const buildId = BUILD_IDS_BY_SHA[sha] || null;
  const buildStatus = knownLabel ? "known" : "unknown";
  const requiresPassphrase = sha === ORIGINAL_SHA;
  const structureStatus = structuralProblems.length ? "rejected" : "ok";
  let completenessStatus;
  if (meta.format === "json") {
    if (meta.declaredInvalid || completenessProblems.length) completenessStatus = "incomplete";
    else if (meta.declaredTotal == null) completenessStatus = "unverified";
    else if (structuralProblems.length) completenessStatus = "rejected";
    else completenessStatus = "complete";
  } else {
    completenessStatus = structuralProblems.length ? "rejected" : "binary_checked";
  }

  // Structural/hash verification never proves compatibility with a physical module (e.g. V1.0.00 / V4.1.60 / V4.1.50).
  const compatibilityStatus = "unverified";
  const problems = [...structuralProblems, ...completenessProblems];
  const parseAllowed = meta.format === "json"
    ? (problems.length === 0 && completenessStatus === "complete")
    : (problems.length === 0 && completenessStatus === "binary_checked");
  // Parsing pages or matching a JSON self-declared total never substitutes for full SHA-256 build identification.
  const flashAllowed = parseAllowed && buildStatus === "known";
  const warnings = [];
  if (completenessStatus === "unverified") {
    warnings.push("completeness unverified: JSON does not declare total page count; flashing and arming are disabled");
  }
  if (parseAllowed && buildStatus !== "known") {
    warnings.push("build unverified: full SHA-256 does not match any known build; flashing and arming are disabled");
  }
  if (requiresPassphrase) {
    warnings.push("original backdoor build requires passphrase verification on all load paths");
  }

  const completenessLine = meta.format === "json"
    ? (completenessStatus === "complete"
      ? `completeness: complete (${seenIdx.size}/${meta.declaredTotal} declared)`
      : completenessStatus === "incomplete"
        ? `completeness: incomplete (${seenIdx.size}/${meta.declaredTotal ?? "invalid"} declared)`
        : completenessStatus === "unverified"
          ? `completeness: unverified (JSON has no declared total page count; ${seenIdx.size} page(s) present)`
          : "completeness: rejected")
    : (completenessStatus === "binary_checked"
      ? `completeness: binary transport format (${p.length} pages; total count not self-declared)`
      : "completeness: rejected");

  const lines = [
    `source: ${source}`,
    `format: ${meta.format}`,
    `pages: ${p.length}  payload: ${p.length * PAYLOAD} bytes`,
    `sha256: ${sha}`,
    knownLabel ? `known image: ${knownLabel}` : "unknown image (not a build this page knows; not verified as V4.1.60/V4.1.50)",
    `contains "TSL6": ${contains(p, "TSL6")}   contains "CH32V20x_BLE_LIB": ${contains(p, "CH32V20x_BLE_LIB")}`,
    `file structure: ${structureStatus === "ok" ? "OK" : "REJECTED"}`,
    completenessLine,
    `flash permission: ${flashAllowed ? (requiresPassphrase ? "requires passphrase" : "allowed (known build)") : "blocked"}`,
    "device compatibility: unverified",
  ];
  return {
    pages: parseAllowed ? p : null,
    format: meta.format,
    fileStatus: "loaded",
    buildId,
    buildStatus,
    buildLabel: knownLabel,
    requiresPassphrase,
    structureStatus,
    completenessStatus,
    compatibilityStatus,
    declaredTotal: meta.declaredTotal,
    uniquePages: seenIdx.size,
    parseAllowed,
    flashAllowed,
    problems,
    warnings,
    lines,
    sha,
  };
}

export async function origPassOk(pass) {
  const salt = Uint8Array.from(atob(ORIG_GATE.salt), c => c.charCodeAt(0));
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ORIG_GATE.iter }, k, 256));
  return lhex(bits) === ORIG_GATE.hash;
}

// Fetch helpers. fetchFn is injectable for tests.
async function fetchKnown(url, want, name, fetchFn) {
  const r = await fetchFn(url, { cache: "no-store" });
  if (!r.ok) {
    const err = new Error(`HTTP ${r.status}`);
    err.status = r.status;
    err.url = url;
    if (r.status === 404) err.code = "LOCAL_FILE_MISSING";
    else if (r.status === 422) err.code = "LOCAL_CACHE_CORRUPT";
    throw err;
  }
  const buf = await r.arrayBuffer();
  const sha = await sha256hex(buf);
  if (sha !== want) {
    const err = new Error(`full SHA-256 mismatch (got ${sha}, expected ${want}) for ${name}`);
    err.code = "BUILD_HASH_MISMATCH";
    throw err;
  }
  return { buf, url };
}
export const fetchSecured = (fetchFn = fetch) => fetchKnown(SECURED_URL, SECURED_SHA, "secured build", fetchFn);
export const fetchPrompt = (fetchFn = fetch) => fetchKnown(PROMPT_URL, PROMPT_SHA, "prompt build", fetchFn);
export const fetchPromptV1 = (fetchFn = fetch) => fetchKnown(PROMPT_V1_URL, PROMPT_V1_SHA, "prompt build v1", fetchFn);
export const fetchPromptV1Seat4b = (fetchFn = fetch) => fetchKnown(PROMPT_V1_SEAT4B_URL, PROMPT_V1_SEAT4B_SHA, "prompt build v1 + seat 4B", fetchFn);
export async function fetchStock(log, fetchFn = fetch) {
  for (const url of DUMP_URLS) {
    try {
      const r = await fetchFn(url, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return { buf: await r.arrayBuffer(), url };
    } catch (e) { log(`fetch ${url}: ${e.message}`, "warn"); }
  }
  throw new Error("could not load the dump from any source");
}

// Drop to 20 bytes (always safe) after missed page replies with large writes.
// It changes the link for this session only. The saved setting (Device tab) stays.
function fallbackChunk(link, why) {
  if (link.chunk <= SAFE_CHUNK) return false;
  link.log(`${why}: bytes per BLE write ${link.chunk} -> ${SAFE_CHUNK}`, "warn");
  link.chunk = SAFE_CHUNK;
  return true;
}

// Bootloader update: 0x55 prepare, 0x53 start, 0x57 per page, 0x45 finish.
// The caller checks that the module is in boot mode. onPage(done, total, seconds) reports progress.
// onPrepareOk(info) reports prepare confirmation separately from firmware page writes.
export async function flashPages(link, pages, uid, {
  onPage = () => {},
  onPrepareOk = () => {},
  now = () => performance.now(),
  prepareTimeoutMs = 2000,
  prepareTries = 3,
  lateGraceMs = 300,
} = {}) {
  const arg = bootArg(uid);
  const supportsDiag = !!(link && typeof link.on === "function" && "lastRequestDiag" in link);

  // Other completed requests can replace link.lastRequestDiag. Prefer the
  // diagnostics that belong to this request, without changing the wire format.
  let r, currentDiag;
  const prepareSession = link._sessionId;
  try {
    r = await link.request(0x55, arg, {
      timeout: prepareTimeoutMs, tries: prepareTries,
      onDiagnostic: d => { currentDiag = d; },
    });
  } catch (e) {
    const code = e.code === FLASH_ERRORS.BLE_DISCONNECTED || link.connected === false
      ? FLASH_ERRORS.BLE_DISCONNECTED
      : FLASH_ERRORS.BLE_WRITE_FAILED;
    throw makeFlashError(code, `[${code}] 0x55 prepare failed: ${e.message}`, e.diagnostics || link.lastRequestDiag || null);
  }

  const diag = currentDiag ?? (supportsDiag ? link.lastRequestDiag : null);
  if (r && (link.connected === false || (prepareSession != null &&
      (link._sessionId !== prepareSession || link._sessionClosed)))) {
    throw makeFlashError(FLASH_ERRORS.BLE_DISCONNECTED, "Prepare session ended before confirmation", diag);
  }
  if (r === null) {
    if ((diag && diag.errorCode === FLASH_ERRORS.BLE_DISCONNECTED) || link.connected === false) {
      throw makeFlashError(FLASH_ERRORS.BLE_DISCONNECTED, "[BLE_DISCONNECTED] 0x55 prepare failed: BLE link disconnected while waiting for reply", diag);
    }
    const invalidAttempt = diag && diag.attempts.find(a => a.checksumFailed || a.unexpectedResponse || (a.rawNotifyDelta > 0 && a.decoderResult !== "matched"));
    if (invalidAttempt) {
      const reason = invalidAttempt.checksumFailed
        ? `checksum failed (${invalidAttempt.checksumFailCount})`
        : invalidAttempt.unexpectedResponse
          ? `unexpected command (${invalidAttempt.unexpectedCmds.map(c => "0x" + c.toString(16).toUpperCase()).join(",")})`
          : `unparsed raw notification (delta=${invalidAttempt.rawNotifyDelta}, decoder=${invalidAttempt.decoderResult})`;
      throw makeFlashError(FLASH_ERRORS.PREPARE_INVALID_RESPONSE, `[PREPARE_INVALID_RESPONSE] 0x55 prepare failed (${reason})`, diag);
    }
    if (supportsDiag && lateGraceMs > 0 && diag && !diag.lateResponse) {
      await new Promise(resolve => {
        let timer = 0;
        const done = () => { clearTimeout(timer); offLate(); offState(); resolve(); };
        const offLate = link.on("late-reply", ev => { if (ev.diag === diag) done(); });
        const offState = link.on("state", st => { if (st && st.connected === false) done(); });
        timer = setTimeout(done, lateGraceMs);
      });
    }
    if (diag && diag.lateResponse) {
      const afterFinal = diag.lateDelayAfterFinalTimeoutMs ?? diag.lateDelayAfterTimeoutMs;
      const afterFirst = diag.lateDelayAfterFirstTimeoutMs ?? diag.lateDelayAfterTimeoutMs;
      const originNote = diag.txOriginAttribution === "ambiguous_after_retry" ? "; original TX attempt unconfirmed" : "";
      throw makeFlashError(
        FLASH_ERRORS.PREPARE_LATE_RESPONSE,
        `[PREPARE_LATE_RESPONSE] 0x55 prepare failed: late reply (${diag.latePayloadHex || "empty"}) arrived +${afterFinal} ms after final timeout (+${afterFirst} ms after first timeout${originNote}); not retroactively accepted`,
        diag
      );
    }
    throw makeFlashError(
      FLASH_ERRORS.PREPARE_TIMEOUT,
      "[PREPARE_TIMEOUT] 0x55 prepare failed (reply none). No reply within timeout (cannot confirm whether module received request or response was lost)",
      diag
    );
  }
  if (r.payload.length === 0 || r.payload.length > 1) {
    throw makeFlashError(
      FLASH_ERRORS.PREPARE_INVALID_RESPONSE,
      `[PREPARE_INVALID_RESPONSE] 0x55 prepare failed (invalid payload length ${r.payload.length}: ${lhex(r.payload) || "empty"})`,
      diag
    );
  }
  if (r.payload[0] !== 0) {
    throw makeFlashError(
      FLASH_ERRORS.PREPARE_REJECTED,
      `[PREPARE_REJECTED] 0x55 prepare failed (reply ${lhex(r.payload)}). Bootloader rejected prepare (check module ID or boot mode)`,
      diag
    );
  }
  if (diag && (
    diag.contaminatedByPriorRequest ||
    diag.framePredatedRequest ||
    diag.txOriginAttribution === "ambiguous_prior_request" ||
    diag.txOriginAttribution === "prior_attempt_late_reply"
  )) {
    const why = diag.txOriginAttribution === "prior_attempt_late_reply"
      ? "reply arrived before retry write completion (origin unconfirmed)"
      : diag.framePredatedRequest
        ? "first byte of assembled reply arrived before this prepare request started"
        : (diag.framePredatedAttempt || diag.replyPredatedFinalWrite) && !diag.priorTimedOutRequestIds?.length
          ? "reply began before the final request chunk was submitted"
          : `prior timed-out 0x55 request(s) [${(diag.priorTimedOutRequestIds || []).join(",")}] remain unresolved on this session (protocol lacks request ID)`;
    throw makeFlashError(
      FLASH_ERRORS.PREPARE_AMBIGUOUS_RESPONSE,
      `[PREPARE_AMBIGUOUS_RESPONSE] 0x55 prepare aborted: cannot confirm reply belongs to current request (${why}); reconnect before retrying`,
      diag
    );
  }
  if (diag && (diag.txOriginAttribution === "same_request_retry_attempt_ambiguous" || diag.txOriginAttribution === "ambiguous_after_retry")) {
    link.log(
      `0x55 prepare: OK (reply received during retry attempt ${diag.receivedDuringAttempt}/${diag.maxTries} of this request after timeout on attempt(s) ${diag.priorTimedOutAttempts.join(",")}; TX attempt index unconfirmed because protocol lacks sequence ID)`,
      "warn"
    );
  } else {
    link.log("0x55 prepare: OK", "ok");
  }
  onPrepareOk({ reply: r, diagnostics: diag });

  r = await link.request(0x53, arg, { timeout: 3000, tries: 3 });
  if (r === null || (r.payload.length && r.payload[0] === 0xff)) throw new Error(`0x53 start failed (reply ${r ? lhex(r.payload) : "none"})`);
  link.log("0x53 start: OK, boot flag set to update mode", "ok");

  const t0 = now();
  for (let i = 0; i < pages.length; i++) {
    r = await link.request(0x57, pages[i], { timeout: 1200, tries: link.chunk > SAFE_CHUNK ? 3 : 10 });
    if (r === null && fallbackChunk(link, `page ${i}: no reply 3 times`)) r = await link.request(0x57, pages[i], { timeout: 1200, tries: 10 });
    if (r === null) throw new Error(`page ${i} failed 10 times. The module stays in the bootloader. Retry the flash`);
    onPage(i + 1, pages.length, (now() - t0) / 1000);
  }
  link.log(`all ${pages.length} pages written`, "ok");

  r = await link.request(0x45, arg, { timeout: 3000, tries: 3 });
  if (r === null) throw new Error("0x45 finish: no reply. Power-cycle the module and read status");
  link.log("0x45 finish: OK. The module now jumps to the new runtime and drops the connection", "ok");
}

// Runtime 0x55: the runtime replies 55 01, drops BLE after 200 ms, sets boot flag mode 1 and resets after 400 ms.
// Returns the reply or null. The caller then waits for the drop and reconnects at once (see reconnectFast).
export async function requestRestart(link, status) {
  const r = await link.request(0x55, restartArg(status), { timeout: 1500, tries: 1 });
  link.log(r ? `55 reply ${lhex(r.payload)}: the module restarts into boot mode` : "no 55 reply. The module may already be restarting", r ? "ok" : "warn");
  return r;
}

// Reconnect to the same device after the restart. Keep trying, like the vendor app (it retries every 1 s).
// A connect can fail at once while the bootloader is not advertising yet, so one try is not enough.
// attach(): open GATT and read the status. keepGoing(): false stops the loop (flash started, or the user connected).
// onDropped(): called after the wait for the drop, before the loop (the page enables Connect again there).
export async function reconnectFast({ attach, connected, keepGoing, close, log, sleep, onDropped = () => {} }) {
  for (let t = 0; connected() && t < 30; t++) await sleep(100); // wait for the drop (about 200 ms)
  onDropped();
  await sleep(700);
  const deadline = Date.now() + 8000;
  for (let a = 1; keepGoing() && !connected() && Date.now() < deadline; a++) {
    const left = deadline - Date.now();
    try {
      await Promise.race([attach(), sleep(Math.min(3000, left)).then(() => { throw new Error("timeout"); })]);
    } catch (e) {
      if (connected()) break; // attach finished late
      log(`reconnect try ${a}: ${e.name || "Error"}: ${e.message}`, "warn");
      try { close(); } catch (_) { /* not connected */ }
      await sleep(500);
    }
  }
  return connected();
}
