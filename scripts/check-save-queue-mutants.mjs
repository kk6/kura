import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const file = 'src/board/saveQueue.ts'
const test = 'src/board/saveQueue.property.test.ts'

const mutants = {
  savedOnFail: [["onState({ kind: 'failed', error: String(e) })", "onState({ kind: 'saved' })"]],
  dropOnFail: [['pending ??= { snapshot }', '']],
  failOverwrites: [['pending ??= { snapshot }', 'pending = { snapshot }']],
  noRunningGuard: [['if (running) return running', '']],
  flushNoLoop: [['while (running || pending) {', 'if (running || pending) {']],
  flushSwallowsFailure: [['if (pending && !running) throw error', 'if (pending && !running) return']],
  lateRunningReset: [
    ['error = e\n        running = null', 'error = e'],
    ['error = null\n    running = null', 'error = null'],
    ['running = run()', 'running = run().finally(() => (running = null))'],
  ],
}

const original = readFileSync(file, 'utf8')
let survived = 0
try {
  for (const [name, edits] of Object.entries(mutants)) {
    let code = original
    for (const [from, to] of edits) {
      if (code.split(from).length !== 2) throw new Error(`${name}: "${from}" must occur exactly once in ${file}`)
      code = code.replace(from, to)
    }
    writeFileSync(file, code)
    const run = spawnSync('npx', ['vitest', 'run', test], { encoding: 'utf8' })
    const killed = run.status !== 0
    if (!killed) survived++
    const out = (run.stdout + run.stderr).replace(/\x1b\[[0-9;]*m/g, '')
    const why = out.match(/^\+\s+"(.+)",?$/m)?.[1] ?? out.match(/AssertionError: .*/)?.[0] ?? ''
    console.log(`${killed ? 'killed  ' : 'SURVIVED'} ${name}  ${why}`)
  }
} finally {
  writeFileSync(file, original)
}
process.exit(survived ? 1 : 0)
