// Offline, no real BLE, no user folders. Run with node --test <this-file>.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXPECTED, inspect } from '../scripts/tsl6-webble__v2_8__verify_secured.mjs'

const script = fileURLToPath(new URL('../scripts/tsl6-webble__v2_8__verify_secured.mjs', import.meta.url))
const fake = Buffer.alloc(72 * 1026, 0x5a)
for (let i = 0; i < 72; i++) fake.writeUInt16BE(i, i * 1026)

test('rejects 71 aligned pages, extra page, empty and short files', () => {
  for (const b of [fake.subarray(0, 71 * 1026), Buffer.concat([fake, fake.subarray(0,1026)]), Buffer.alloc(0), fake.subarray(1)]) {
    assert.throws(() => inspect(b), {code:'BAD_SIZE'})
  }
})
test('rejects duplicated index', () => {
  const b = Buffer.from(fake)
  b.writeUInt16BE(0, 1026)
  assert.throws(() => inspect(b), {code:'BAD_PAGE_INDEX'})
})
test('valid size and indexes do not imply build identity', () => {
  assert.throws(() => inspect(fake), {code:'HASH_MISMATCH'})
})
test('only an explicit --fetch can use the fixed public URL, invalid downloads leave no cache', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tsl6-offline-'))
  try {
    const guard = join(dir, 'guard.cjs')
    writeFileSync(guard, `global.fetch = async (url, opts) => {
      if (url !== "https://tsl6-app.surge.sh/runtime-nokey.bin" ||
          opts.redirect !== "error" || opts.credentials !== "omit") throw Error("unexpected request")
      if (process.env.STUB !== "html") process.exit(94)
      return {status:200, url, redirected:false, body:[Buffer.from("<html>404</html>")]}
    }`)
    const run = (args, stub = 'no') => spawnSync(process.execPath, ['--require', guard, script, ...args], {
      encoding:'utf8', env: { HOME:dir, STUB:stub }, timeout:5000
    })
    const offline = run(['--check'])
    assert.equal(offline.status, 1)
    assert.equal(JSON.parse(offline.stderr).code, 'ENOENT')
    assert.equal(run(['--fetch','http://example.invalid']).status, 2)
    const bad = run(['--fetch'], 'html')
    assert.equal(bad.status, 1)
    assert.equal(JSON.parse(bad.stderr).code, 'BAD_SIZE')
    assert.deepEqual(readdirSync(dir), ['guard.cjs'])
    const dest = join(dir, '.local','share','tsl6-webble','secured',EXPECTED)
    mkdirSync(dest, {recursive:true})
    const file = join(dest, 'runtime-nokey.bin')
    writeFileSync(file, fake)
    for (const args of [['--check'],['--fetch'],['--file',file]]) {
      const r = run(args)
      assert.equal(r.status, 1)
      assert.equal(JSON.parse(r.stderr).code, 'HASH_MISMATCH')
    }
    assert.deepEqual(readFileSync(file), fake)
    assert.deepEqual(readdirSync(dest), ['runtime-nokey.bin'])
  } finally { rmSync(dir, {recursive:true,force:true}) }
})
