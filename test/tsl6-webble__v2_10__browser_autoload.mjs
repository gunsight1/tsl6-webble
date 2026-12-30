// Actual headless Chrome verification for v2.10 Secured build automatic cache loading (HTTP 200, no file picker).
// Verifies desktop (1280x960) and mobile-width (393x852) with real navigator.bluetooth hard-blocked and 0 external requests.
// Set CHROME to Chrome executable, PLAYWRIGHT_CORE to playwright-core/index.mjs, and optional TSL6_UI_PROOF for screenshots.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EXPECTED, inspect } from "../scripts/tsl6-webble__v2_8__verify_secured.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(process.env.PLAYWRIGHT_CORE).href : "playwright-core");
const cacheFile = join(homedir(), ".local", "share", "tsl6-webble", "secured", EXPECTED, "runtime-nokey.bin");
inspect(await readFile(cacheFile));

const proof = process.env.TSL6_UI_PROOF;
if (proof) await mkdir(proof, { recursive: true });

// Spawn dev-server using the real user HOME where the verified Secured cache lives
const server = spawn(process.execPath, [fileURLToPath(new URL("../scripts/dev-server.mjs", import.meta.url))], {
  env: { ...process.env, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
});

let browser;
try {
  let stdout = "";
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("dev-server timeout")), 6000);
    server.stdout.on("data", chunk => {
      stdout += chunk.toString("utf8");
      const m = stdout.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/);
      if (m && stdout.includes("Press Ctrl+C")) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    server.on("exit", code => { clearTimeout(timer); reject(new Error(`dev-server exited ${code}`)); });
  });
  assert.match(stdout, /TSL6 WebBLE v2\.10/);
  assert.match(stdout, /Secured cache status:\s+OK/);

  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true });

  for (const [label, width, height] of [["desktop", 1280, 960], ["mobile-width", 393, 852]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block", locale: "en-US" });
    let outside = 0;
    let fileChooserOpened = 0;
    const errors = [];
    const binResponses = [];

    await ctx.route("**/*", route => {
      if (new URL(route.request().url()).origin === base) return route.continue();
      outside++;
      return route.abort();
    });
    await ctx.addInitScript(() => {
      window.bleInvoked = 0;
      const stop = () => { window.bleInvoked++; throw new Error("No BLE access in UI test"); };
      Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: stop, getDevices: stop, requestLEScan: stop } });
    });

    const page = await ctx.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror", e => errors.push(e.name));
    page.on("filechooser", () => { fileChooserOpened++; });
    page.on("response", r => {
      if (new URL(r.url()).pathname === "/runtime-nokey.bin") binResponses.push(r.status());
    });

    await page.goto(base + "/#firmware");
    const fw = k => page.locator(`[data-id="fw-${k}"]`);
    await fw("build").selectOption("secured");
    await fw("load").click();

    await page.waitForFunction(
      sha => {
        const txt = document.querySelector('[data-id="fw-image"]')?.innerText || "";
        return txt.includes("File acquisition: loaded") && txt.includes(sha);
      },
      EXPECTED
    );

    const txt = await fw("image").innerText();
    assert.ok(txt.includes("File acquisition: loaded"), `${label}: missing File acquisition: loaded`);
    assert.ok(txt.includes("Build identification: known"), `${label}: missing Build identification: known`);
    assert.ok(txt.includes("72 pages"), `${label}: missing 72 pages`);
    assert.ok(txt.includes(EXPECTED), `${label}: missing full SHA-256`);
    assert.ok(txt.includes("Device compatibility: unverified"), `${label}: compatibility must stay unverified`);
    assert.deepEqual(binResponses, [200], `${label}: expected HTTP 200 on /runtime-nokey.bin`);
    assert.equal(fileChooserOpened, 0, `${label}: file chooser must not open`);
    assert.equal(await fw("pick-local").isVisible(), false, `${label}: pick-local button hidden on 200`);
    assert.equal(await fw("flash").isDisabled(), true, `${label}: flash disabled without BLE connection`);
    assert.equal(await fw("auto").isDisabled(), true, `${label}: auto disabled without BLE connection`);
    assert.equal(await page.evaluate(() => window.bleInvoked), 0, `${label}: 0 BLE calls`);
    assert.equal(outside, 0, `${label}: 0 external network requests`);
    assert.deepEqual(errors, [], `${label}: 0 page errors`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${label}: no horizontal overflow`);

    if (proof) {
      await fw("image").evaluate(el => el.scrollIntoView({ block: "center" }));
      await fw("image").screenshot({ path: join(proof, `${label}-autoload.png`) });
    }

    console.log(JSON.stringify({
      label,
      viewport: `${width}x${height}`,
      chromium: browser.version(),
      httpStatus: binResponses[0],
      fileChooserOpened,
      fileAcquisition: "loaded",
      buildIdentification: "known",
      pages: 72,
      sha256Match: true,
      compatibility: "unverified",
      external: outside,
      ble: 0,
    }));
    await ctx.close();
  }
} finally {
  await browser?.close();
  server.kill();
}
