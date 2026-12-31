// Real headless Chrome verification for v2.10.1 BLE connection state model & Device UI.
// Uses fake navigator.bluetooth (real WebLink path) + ?mock&boot + ?mock (zero real radio / BLE hardware).
// Usage: CHROME=... PLAYWRIGHT_CORE=... node test/tsl6-webble__v2_10_1__browser_ble.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(process.env.PLAYWRIGHT_CORE).href : "playwright-core");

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

  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, headless: true });

  // Scenario A: Real WebLink + fake navigator.bluetooth returning TSL6-BOOT (18B boot status)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 960 }, locale: "en-US", serviceWorkers: "block" });
    await ctx.addInitScript(() => {
      window.__writtenCmds = [];
      const encode = (cmd, payload) => {
        const n = payload.length;
        const f = new Uint8Array(6 + n);
        f.set([0x55, 0x7f, cmd, n >> 8, n & 0xff]);
        f.set(payload, 5);
        let s = 0;
        for (let i = 2; i < 5 + n; i++) s += f[i];
        f[5 + n] = s & 0xff;
        return f;
      };
      const boot18 = new Uint8Array([0x00, 0x10, 0x10, 0x00, 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xab, 0xa0, 0xa1]);
      const makeDevice = (failNotify = false) => {
        const listeners = new Set();
        const disc = new Set();
        let up = false;
        const chr = {
          uuid: "0000fff1-0000-1000-8000-00805f9b34fb",
          properties: { write: true, notify: true },
          addEventListener(ev, fn) { if (ev === "characteristicvaluechanged") listeners.add(fn); },
          removeEventListener(ev, fn) { if (ev === "characteristicvaluechanged") listeners.delete(fn); },
          async startNotifications() { if (failNotify) throw new Error("Simulated notify failure"); },
          async writeValueWithResponse(buf) {
            const u8 = new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength || buf.length);
            if (u8[0] === 0x55 && u8[1] === 0x7f) {
              window.__writtenCmds.push(u8[2]);
              if (u8[2] === 0xa0) {
                const reply = encode(0xa0, boot18);
                setTimeout(() => {
                  chr.value = new DataView(reply.buffer);
                  for (const fn of [...listeners]) fn({ target: chr });
                }, 10);
              }
            }
          },
        };
        return {
          name: "TSL6-BOOT",
          id: "fake-boot-chrome",
          gatt: {
            get connected() { return up; },
            async connect() {
              up = true;
              return { async getPrimaryService() { return { async getCharacteristics() { return [chr]; } }; } };
            },
            disconnect() { if (up) { up = false; for (const fn of [...disc]) fn(); } },
          },
          addEventListener(ev, fn) { if (ev === "gattserverdisconnected") disc.add(fn); },
          removeEventListener(ev, fn) { if (ev === "gattserverdisconnected") disc.delete(fn); },
        };
      };
      window.__failNotify = false;
      Object.defineProperty(navigator, "bluetooth", {
        value: { async requestDevice() { return makeDevice(window.__failNotify); } },
      });
    });

    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(base + "/#me");
    await page.waitForSelector("[data-id=diag-ble-conn]");
    assert.equal(await page.textContent("[data-id=diag-ble-conn]"), "DISCONNECTED");

    // Connect to TSL6-BOOT (real WebLink!)
    await page.click("[data-id=connect]");
    // Auto-navigates to firmware on boot; switch back to Device tab
    await page.waitForSelector("[data-page=firmware]");
    await page.click("[data-id=tab-me]");
    await page.waitForSelector("[data-id=diag-ble-conn]");

    assert.equal(await page.textContent("[data-id=diag-ble-conn]"), "CONNECTED_BOOTLOADER");
    assert.equal(await page.textContent("[data-id=diag-gatt]"), "connected");
    assert.equal(await page.textContent("[data-id=diag-service]"), "ok");
    assert.equal(await page.textContent("[data-id=diag-char]"), "ok");
    assert.equal(await page.textContent("[data-id=diag-notify]"), "started");
    assert.equal(await page.textContent("[data-id=diag-dev-name]"), "TSL6-BOOT");
    assert.equal(await page.textContent("[data-id=diag-mode]"), "Bootloader");
    assert.equal(await page.textContent("[data-id=diag-boot-ver]"), "V1.0.00");
    assert.equal(await page.textContent("[data-id=diag-last-len]"), "18 bytes");
    assert.match(await page.textContent("[data-id=module-reply-text]"), /Bootloader status received \(18 bytes\)/);
    assert.equal(await page.isDisabled("[data-id=restart]"), true);
    assert.match(await page.textContent("[data-id=restart-reason]"), /Unsupported in Bootloader mode/);

    // Switch tab to Car and back to Device -> state preserved
    await page.click("[data-id=tab-status]");
    await page.click("[data-id=tab-me]");
    assert.equal(await page.textContent("[data-id=diag-ble-conn]"), "CONNECTED_BOOTLOADER");

    // Disconnect -> cleanly reset to DISCONNECTED
    await page.click("[data-id=disconnect]");
    await page.waitForFunction(() => document.querySelector("[data-id=diag-ble-conn]")?.textContent === "DISCONNECTED");
    assert.equal(await page.textContent("[data-id=diag-gatt]"), "disconnected");
    assert.equal(await page.textContent("[data-id=diag-notify]"), "stopped");

    // Notification start failure -> CONNECTION_ERROR with exact failed step
    await page.evaluate(() => { window.__failNotify = true; });
    await page.click("[data-id=connect]");
    await page.waitForFunction(() => document.querySelector("[data-id=diag-ble-conn]")?.textContent === "CONNECTION_ERROR");
    assert.equal(await page.textContent("[data-id=diag-notify]"), "failed");
    assert.match(await page.textContent("[data-id=diag-last-err]"), /\[notify_start\].*Simulated notify failure/);
    assert.equal(await page.evaluate(() => window.__writtenCmds.includes(0xa5)), false);
    console.log("ok 1 - Chrome real WebLink TSL6-BOOT connect, Bootloader diagnostics, Restart disabled, tab persistence, disconnect, notify_start error");
    await ctx.close();
  }

  // Scenario B: ?mock#me Runtime connect + password auth -> CONNECTED_RUNTIME + Restart enabled
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 960 }, locale: "en-US", serviceWorkers: "block" });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(base + "/?mock#me");
    await page.waitForSelector("[data-id=connect]");
    await page.click("[data-id=connect]");
    await page.waitForSelector(".dlg-input");
    await page.fill(".dlg-input", "1234");
    await page.click(".dlg .dlg-btn.primary");
    await page.waitForFunction(() => document.querySelector("[data-id=diag-ble-conn]")?.textContent === "CONNECTED_RUNTIME");
    assert.match(await page.textContent("[data-id=module-reply-text]"), /Runtime status received \(76 bytes\)/);
    assert.equal(await page.textContent("[data-id=diag-mode]"), "Runtime");
    assert.equal(await page.isDisabled("[data-id=restart]"), false);
    console.log("ok 2 - Chrome ?mock Runtime auth -> CONNECTED_RUNTIME, 76B reply, Restart enabled");
    await ctx.close();
  }
} finally {
  await browser?.close();
  server.kill();
}
