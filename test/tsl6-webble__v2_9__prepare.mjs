// Offline ordering checks. The transport below is memory-only. No real pages or BLE.
// Stop at onPrepareOk even in the positive controls. Count any post-Prepare call as an error.
import test from "node:test";
import assert from "node:assert/strict";
import { LinkBase, encode } from "../public/app/ble.js";
import { flashPages } from "../public/lib/tsl6-flash.js";

const reply = () => encode(0x55, Uint8Array.of(0));
const observed = new Error("synthetic-positive-control");
class MemoryLink extends LinkBase {
  constructor() {
    super(); this.chunk=240; this.connected=true; this.beginSession();
    this.sent=0; this.downstream=0; this.respond=()=>{};
  }
  async rawWrite(data) {
    if (data[2] !== 0x55) { this.downstream++; throw new Error("unexpected post-prepare call"); }
    this.sent++;
    await this.respond();
  }
}
async function probe(link, tries=1) {
  let outcome;
  try {
    await flashPages(link,[],new Uint8Array(14),{
      prepareTimeoutMs:12, prepareTries:tries, lateGraceMs:0,
      onPrepareOk(){ throw observed; }
    });
    outcome="UNEXPECTED_COMPLETION";
  } catch (err) {
    if (err!==observed && !err.code) throw err;
    outcome = err===observed ? "CONTROL_OK" : err.code;
  }
  assert.equal(link.downstream,0);
  return outcome;
}
test("first attempt: immediate response during the simulated write is accepted", async()=>{
  const link=new MemoryLink();
  link.respond=()=>link.receive(reply());
  assert.equal(await probe(link),"CONTROL_OK");
});
test("after unresolved A, even a B-only reply is indistinguishable in the same session", async()=>{
  const link=new MemoryLink();
  assert.equal(await probe(link),"PREPARE_TIMEOUT");
  link.respond=()=>link.receive(reply()); // test double knows this belongs only to B
  assert.equal(await probe(link),"PREPARE_AMBIGUOUS_RESPONSE");
  assert.equal(link.lastRequestDiag.attempts[0].rawNotifyDelta,1);
  assert.equal(link.lastRequestDiag.txOriginAttribution,"ambiguous_prior_request");
});
test("no notification is different from an ambiguous notification", async()=>{
  const link=new MemoryLink();
  for(let i=0;i<2;i++){
    assert.equal(await probe(link,3),"PREPARE_TIMEOUT");
    assert.deepEqual(link.lastRequestDiag.attempts.map(a=>a.rawNotifyDelta),[0,0,0]);
  }
});
test("clean session following timeout: current approval still reaches the check", async()=>{
  const link=new MemoryLink();
  assert.equal(await probe(link),"PREPARE_TIMEOUT");
  link.dropLink(); link.beginSession(); link.connected=true;
  link.respond=()=>link.receive(reply());
  assert.equal(await probe(link),"CONTROL_OK");
});
test("same wall-clock millisecond: prefix already buffered before the request",async t=>{
  t.mock.method(Date,"now",()=>1000);
  const link=new MemoryLink();
  link.receive(reply().subarray(0,3));
  link.respond=()=>link.receive(reply().subarray(3));
  assert.equal(await probe(link),"PREPARE_AMBIGUOUS_RESPONSE");
});
test("same wall-clock millisecond: complete frame queued before actual write",async t=>{
  t.mock.method(Date,"now",()=>1234);
  const link=new MemoryLink();
  const pending=probe(link);
  assert.equal(link.sent,0);
  link.receive(reply());
  assert.equal(await pending,"PREPARE_AMBIGUOUS_RESPONSE");
});
test("session ends after a reply but before the write promise finishes",async()=>{
  const link=new MemoryLink();
  link.respond=()=>{link.receive(reply()); link.dropLink(); link.beginSession(); link.connected=true;};
  assert.equal(await probe(link),"BLE_DISCONNECTED");
});
test("queued request cannot transmit on a replacement session",async()=>{
  const link=new MemoryLink();
  link.respond=()=>link.receive(reply());
  const pending=probe(link);
  link.dropLink(); link.beginSession(); link.connected=true;
  assert.equal(await pending,"BLE_DISCONNECTED");
  assert.equal(link.sent,0);
});
test("20-byte chunks: a reply already present before the final chunk cannot confirm",async()=>{
  const link=new MemoryLink();
  link.chunk=20;
  // Use a counter for the transport chunks, never interpret the second chunk as a command.
  let chunks=0;
  link.rawWrite=async ()=>{ if(++chunks===1) link.receive(reply()); };
  assert.equal(await probe(link),"PREPARE_AMBIGUOUS_RESPONSE");
  assert.equal(chunks,2);
});
test("20-byte chunks: a callback during the final chunk is still accepted",async()=>{
  const link=new MemoryLink();
  link.chunk=20;
  let chunks=0;
  link.rawWrite=async ()=>{ if(++chunks===2) link.receive(reply()); };
  assert.equal(await probe(link),"CONTROL_OK");
  assert.equal(chunks,2);
});
test("reply only on retry, before its write promise settles: keep ambiguous",async()=>{
  const link=new MemoryLink();
  link.respond=()=>{ if(link.sent===2) link.receive(reply()); };
  assert.equal(await probe(link,2),"PREPARE_AMBIGUOUS_RESPONSE");
  assert.equal(link.lastRequestDiag.attempts[1].writeCompletedBeforeReply,false);
});
