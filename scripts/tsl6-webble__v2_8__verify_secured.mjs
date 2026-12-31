// Node 18+. Only --fetch can use HTTPS. No Web Bluetooth or firmware writing.
// Reference: gunsight1/tsl6-webble @ efaf5b1, public/lib/tsl6-flash.js, SECURED_SHA.
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { link, lstat, mkdir, open, unlink } from 'node:fs/promises'

export const EXPECTED = '7008bd0d6802de2daa9fb7743f3cc460f21dbaa35c799c94c55082c6d93093af'
const URL = 'https://tsl6-app.surge.sh/runtime-nokey.bin'
const PAGE = 1026, COUNT = 72, SIZE = PAGE * COUNT
const DIR = join(homedir(), '.local', 'share', 'tsl6-webble', 'secured', EXPECTED)
const FILE = join(DIR, 'runtime-nokey.bin')

function fail(code) {
  const error = new Error(code)
  error.code = code
  throw error
}

// This manifest describes ONE particular published file, not every TSL6 image.
export function inspect(bytes) {
  const b = Buffer.from(bytes)
  if (b.length !== SIZE) fail('BAD_SIZE')
  for (let i = 0; i < COUNT; i++) {
    if (b.readUInt16BE(i * PAGE) !== i) fail('BAD_PAGE_INDEX')
  }
  const sha256 = createHash('sha256').update(b).digest('hex')
  if (sha256 !== EXPECTED) fail('HASH_MISMATCH')
  return {
    bytes: b.length, pages: COUNT, payloadBytes: COUNT * 1024, sha256,
    build: 'secured', compatibility: 'unverified', deviceIO: 'none'
  }
}

async function fromFile(file) {
  const s = await lstat(file)
  if (!s.isFile()) fail('NOT_REGULAR_FILE')
  if (s.size !== SIZE) fail('BAD_SIZE')
  const f = await open(file, 'r')
  try {
    if (!(await f.stat()).isFile()) fail('NOT_REGULAR_FILE')
    const buf = Buffer.alloc(SIZE + 1)
    let n = 0
    while (n < buf.length) {
      const { bytesRead } = await f.read(buf, n, buf.length - n, null)
      if (!bytesRead) break
      n += bytesRead
    }
    return inspect(buf.subarray(0, n))
  } finally { await f.close() }
}

async function download() {
  const r = await fetch(URL, {
    redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(25000), cache: 'no-store'
  })
  if (r.status !== 200 || r.url !== URL || r.redirected || !r.body) {
    await r.body?.cancel()
    fail('BAD_RESPONSE')
  }
  const parts = []
  let n = 0
  for await (const chunk of r.body) {
    n += chunk.length
    if (n > SIZE) fail('BAD_SIZE')
    parts.push(chunk)
  }
  const bytes = Buffer.concat(parts)
  inspect(bytes)
  return bytes
}

async function ensureCache() {
  try { return { source: 'existing-cache', ...await fromFile(FILE) } }
  catch (e) { if (e.code !== 'ENOENT') throw e }
  const bytes = await download()
  await mkdir(DIR, { recursive: true, mode: 0o700 })
  const tmp = join(DIR, '.' + randomUUID() + '.part')
  const f = await open(tmp, 'wx', 0o600)
  let source = 'public-https'
  try {
    try { await f.writeFile(bytes); await f.sync() } finally { await f.close() }
    await fromFile(tmp)
    // Publish atomically. No rename over someone else's existing file.
    try { await link(tmp, FILE) }
    catch (e) { if (e.code !== 'EEXIST') throw e; source = 'concurrent-cache' }
    return { source, ...await fromFile(FILE) }
  } finally { await unlink(tmp) }
}

async function main(args) {
  let result
  if (args.length === 1 && args[0] === '--fetch') result = await ensureCache()
  else if (args.length === 1 && args[0] === '--check') result = { source: 'cache', ...await fromFile(FILE) }
  else if (args.length === 2 && args[0] === '--file') result = { source: 'local', ...await fromFile(resolve(args[1])) }
  else {
    console.error('Usage: node <script> --fetch | --check | --file PATH')
    process.exitCode = 2
    return
  }
  console.log(JSON.stringify({ ok: true, ...result }))
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(e => {
    const code = e.cause?.code || e.code || e.name || 'VERIFY_FAILED'
    console.error(JSON.stringify({ ok: false, code, deviceIO: 'none' }))
    process.exitCode = 1
  })
}
