// Actual headless Chromium, file-picker only. No radio, accounts, external requests or flash actions.
// Set PLAYWRIGHT_CORE to playwright-core/index.mjs if it is not installed locally.
// Set CHROME to a Chrome/Chromium executable. Optional TSL6_UI_PROOF is a screenshot directory.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EXPECTED, inspect } from "../scripts/tsl6-webble__v2_8__verify_secured.mjs";
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(process.env.PLAYWRIGHT_CORE).href : "playwright-core");
const image = join(homedir(), ".local", "share", "tsl6-webble", "secured", EXPECTED, "runtime-nokey.bin");
const original = await readFile(image);
inspect(original);
const proof = process.env.TSL6_UI_PROOF;
if (proof) await mkdir(proof, {recursive:true});
// Use an isolated empty HOME for the spawned server so this v2.9 test preserves its missing-404 + manual picker checks.
const emptyHome = await mkdtemp(join(tmpdir(), "tsl6-v29-nocache-"));
const server = spawn(process.execPath, [fileURLToPath(new URL("../scripts/dev-server.mjs",import.meta.url))], {
  env: {...process.env, PORT:"0", HOME: emptyHome}, stdio:["ignore","pipe","inherit"]
});
let browser;
try {
  const firstLine = (await once(server.stdout,"data",{signal:AbortSignal.timeout(6000)}))[0].toString();
  const base = firstLine.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
  assert.ok(base, "expected loopback HTTP server on a dynamic port");
  browser = await chromium.launch({executablePath:process.env.CHROME || undefined, headless:true});
  for (const [label,hash,width,height] of [["desktop","firmware",1280,960],["mobile-width","flash",393,852]]) {
    const ctx = await browser.newContext({viewport:{width,height}, serviceWorkers:"block",locale:"en-US"});
    let outside=0, errors=[], responses=[];
    await ctx.route("**/*", route=>{
      if (new URL(route.request().url()).origin === base) return route.continue();
      outside++; return route.abort();
    });
    await ctx.addInitScript(()=>{
      window.bleInvoked = 0;
      const stop=()=>{ window.bleInvoked++; throw new Error("No device access in UI test"); };
      Object.defineProperty(navigator,"bluetooth",{value:{requestDevice:stop,getDevices:stop,requestLEScan:stop}});
    });
    const page=await ctx.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>errors.push(e.name));
    page.on("response",r=>{if(r.url().endsWith(".bin")) responses.push(r.status());});
    await page.goto(base+"/#"+hash);
    const fw=k=>page.locator('[data-id="fw-'+k+'"]');
    const expectText = async s=>page.waitForFunction(t=>document.querySelector('[data-id="fw-image"]')?.innerText.includes(t),s);
    const take = async k=>{
      if(!proof) return;
      await fw("image").evaluate(el=>el.scrollIntoView({block:"center"}));
      await fw("image").screenshot({path:join(proof,label+"-"+k+".png")});
    };
    async function choose(key,file) {
      const event=page.waitForEvent("filechooser");
      await fw(key).click();
      await (await event).setFiles(file);
    }
    await fw("load").click();
    await expectText("HTTP 404");
    assert.equal(await fw("pick-local").isVisible(),true);
    await take("missing");
    await choose("pick-local",image);
    await expectText("Build identification: known");
    const msg=await fw("image").innerText();
    assert.ok(msg.includes(EXPECTED) && msg.includes("72 pages") && msg.includes("Device compatibility: unverified"));
    assert.equal(await fw("flash").isDisabled(),true);
    assert.equal(await fw("auto").isDisabled(),true);
    assert.equal(await fw("rescue").isDisabled(),true);
    await take("known");
    const changed=Buffer.from(original); changed[200]^=1;
    for (const bytes of [original.subarray(0,-1026),changed]) {
      await choose("load",{name:"runtime-nokey.bin",mimeType:"application/octet-stream",buffer:bytes});
      await expectText("Flash/arming: blocked");
      assert.match(await fw("image").innerText(),/Build identification: unknown/);
      assert.ok(await fw("rescue").isDisabled());
    }
    await take("blocked");
    await choose("load",{name:"renamed.bin",mimeType:"application/octet-stream",buffer:original});
    await expectText("Build identification: known");
    assert.equal(await page.evaluate(()=>window.bleInvoked),0);
    assert.equal(outside,0);
    assert.deepEqual(responses,[404]);
    assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1),true);
    console.log(JSON.stringify({label,hash,chromium:browser.version(),missing404:true,known:true,compatibility:"unverified",damagedBlocked:2,renamedKnown:true,external:outside,ble:0}));
    // In a separate page use only the app's built-in synthetic boot status.
    // No firmware on this page. Real navigator.bluetooth remains hard-blocked.
    await page.goto(base+"/?mock&boot#firmware");
    await fw("connect").waitFor();
    assert.ok(await page.evaluate(()=>document.body.classList.contains("is-mock")));
    await fw("connect").click();
    await page.waitForFunction(()=>document.querySelector('[data-id="fw-mode"]')?.textContent==="Boot mode detected");
    assert.ok(await fw("flash").isDisabled());
    assert.equal(await fw("prepare-status").innerText(),"");
    assert.equal(await page.evaluate(()=>window.bleInvoked),0);
    assert.equal(outside,0);
    assert.deepEqual(errors,[]);
    console.log(label+": mock boot status distinct from approval, flash disabled");
    await ctx.close();
  }
} finally { await browser?.close(); server.kill(); await rm(emptyHome, { recursive: true, force: true }); }
