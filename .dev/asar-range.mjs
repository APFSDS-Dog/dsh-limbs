// Dev scratch: print a line range of a file inside app.asar.
// Usage: PROBE_FILE=<path> PROBE_FROM=<1-based> PROBE_TO=<inclusive>
import { readFileSync } from 'node:fs'

const file = process.env.PROBE_FILE
const from = Number(process.env.PROBE_FROM || 1)
const to = Number(process.env.PROBE_TO || from + 40)
const lines = readFileSync(file, 'utf8').split('\n')
for (let i = from - 1; i < to && i < lines.length; i++) console.log(`${i + 1}: ${lines[i]}`)
