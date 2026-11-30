// Dev scratch: browse app.asar read-only. Usage: PROBE_DIR=<dir> [PROBE_FILTER=<regex>]
import { readdirSync, statSync, readFileSync } from 'node:fs'

const dir = process.env.PROBE_DIR || 'D:/Apps/DeepSeekHarness/resources/app.asar'
const filter = process.env.PROBE_FILTER ? new RegExp(process.env.PROBE_FILTER) : null
try {
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const e of entries) {
    if (filter && !filter.test(e.name)) continue
    console.log(e.isDirectory() ? 'dir  ' : 'file ', e.name)
  }
  console.log('entries:', entries.length)
} catch (error) {
  console.log('FAILED:', String(error))
}
