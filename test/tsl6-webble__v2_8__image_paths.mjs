// CLI observation only. No BLE, UI, remote calls or writing any file.
// The input must be the exact published secured image. Damaged controls live in RAM only.
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { inspect, EXPECTED } from '../scripts/tsl6-webble__v2_8__verify_secured.mjs'

async function observe() {
  if (process.argv.length > 3) throw new Error('BAD_ARGUMENTS')
  globalThis.fetch = async () => { throw new Error('NETWORK_DISABLED') }
  const { inspectImage, fetchSecured, SECURED_SHA } = await import('../public/lib/tsl6-flash.js')
  if (SECURED_SHA !== EXPECTED) throw new Error('LOCAL_REFERENCE_CHANGED')
  const file = process.argv[2] ?? join(homedir(), '.local','share','tsl6-webble','secured', EXPECTED, 'runtime-nokey.bin')
  const base = await readFile(file)
  inspect(base)
  const changed = Buffer.from(base)
  changed[200] ^= 1
  for (const [id, data] of [['match', base], ['cut71', base.subarray(0, 71 * 1026)], ['bitflip', changed]]) {
    const buf = () => Uint8Array.from(data).buffer
    const row = { id, bytes: data.length, uiChecked: false, deviceIO: 'none' }
    let requests = 0
    try {
      await fetchSecured(async () => {
        requests++
        return { ok: true, status: 200, arrayBuffer: async () => buf() }
      })
      row.fetchSecured = 'resolved'
    } catch { row.fetchSecured = 'rejected' }
    row.injectedFetchCalls = requests
    try {
      const r = await inspectImage(buf(), 'runtime-nokey.bin')
      row.inspectImage = 'resolved'
      row.returnedPages = r.pages?.length ?? 0
      row.problems = r.problems?.length ?? 'unobserved'
      row.fullHashMatches = r.sha == null ? 'unobserved' : r.sha === EXPECTED
      for (const k of ['structureStatus','completenessStatus','buildStatus','compatibilityStatus','flashAllowed']) {
        row[k] = r[k] ?? 'unobserved'
      }
    } catch { row.inspectImage = 'rejected' }
    console.log(JSON.stringify(row))
    if (!requests || (id === 'match'
        ? row.fetchSecured !== 'resolved' || row.returnedPages !== 72 || row.problems !== 0
        : row.fetchSecured !== 'rejected' || row.flashAllowed === true)) process.exitCode = 1
  }
  // Absence of a flashAllowed field is no proof of a guard. Review the real UI separately.
}

observe().catch(e => {
  const known = ['ENOENT', 'ERR_MODULE_NOT_FOUND', 'BAD_SIZE', 'BAD_PAGE_INDEX','HASH_MISMATCH']
  const reason = known.includes(e.code) ? e.code : ['LOCAL_REFERENCE_CHANGED','BAD_ARGUMENTS'].includes(e.message) ? e.message : 'OBSERVATION_INCOMPLETE'
  console.error(JSON.stringify({reason,deviceIO:'none'}))
  process.exitCode = 1
})
