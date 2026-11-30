// Dev scratch: print a catalog entry by key (fixed slice).
import { readFileSync } from 'node:fs'

const file = 'D:/Apps/DeepSeekHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-cordis-client-runner/src/client/slot-catalog.ts'
const key = process.env.PROBE_KEY || 'sidebar.right.pane.tab'
const limit = Number(process.env.PROBE_LEN || 4000)
const text = readFileSync(file, 'utf8')
const start = text.indexOf("key: '" + key + "',")
if (start < 0) { console.log('not found'); process.exit(1) }
console.log(text.slice(start, start + limit))
