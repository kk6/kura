import fc from 'fast-check'
import { afterAll, expect, it } from 'vitest'
import { saveQueue, type SaveState } from './saveQueue'

type Origin = 'command' | 'onSaved' | 'late'
type Edit = { id: number; content: number; origin: Origin }
type Call = { edit: Edit; resolve: () => void; reject: (e: unknown) => void }
type Feature =
  | 'flush-with-nothing-to-save'
  | 'same-content-twice'
  | 'push-while-saving'
  | 'push-right-after-settle'
  | 'push-on-saved'
  | 'consecutive-failures'
  | 'flush-rejected'
  | 'flush-waited-for-new-edit'
  | 'clear-while-saving'

const seen = new Set<Feature>()
const tick = () => new Promise((r) => setImmediate(r))

class World {
  edits: Edit[] = []
  clearedAt = 0
  savedId: number | null = null
  open: Call[] = []
  errors = new Set<string>()
  failsInRow = 0
  armed: number | null = null
  state: SaveState = { kind: 'saved' }
  violations: string[] = []
  q = saveQueue<Edit>(
    (edit) => this.send(edit),
    (s) => this.notify(s),
  )

  get latest() {
    return this.edits.at(-1)
  }

  get required() {
    const latest = this.latest
    return latest && latest.id > this.clearedAt ? latest.id : null
  }

  send(edit: Edit) {
    if (this.open.length > 0) this.violations.push(`send(${edit.id}) while ${this.open[0].edit.id} is in flight`)
    if (this.required !== null && edit.id !== this.required)
      this.violations.push(`send(${edit.id}) but the latest edit is ${this.required}`)
    return new Promise<void>((resolve, reject) => this.open.push({ edit, resolve, reject }))
  }

  notify(s: SaveState) {
    this.state = s
    if (s.kind !== 'saved') return
    if (this.required !== null && this.savedId !== this.required)
      this.violations.push(`saved shown while ${this.required} is unsaved (last saved ${this.savedId})`)
    if (this.armed !== null) {
      const content = this.armed
      this.armed = null
      seen.add('push-on-saved')
      this.push(content, 'onSaved')
    }
  }

  push(content: number, origin: Origin) {
    if (this.latest?.content === content) seen.add('same-content-twice')
    if (this.open.length > 0) seen.add('push-while-saving')
    if (origin === 'late') seen.add('push-right-after-settle')
    const edit = { id: this.edits.length + 1, content, origin }
    this.edits.push(edit)
    this.q.push(edit)
  }

  settle(ok: boolean) {
    const call = this.open.shift()!
    if (ok) {
      this.failsInRow = 0
      this.savedId = call.edit.id
      call.resolve()
    } else {
      if (++this.failsInRow >= 2) seen.add('consecutive-failures')
      const error = `fail-${this.errors.size + 1}`
      this.errors.add(error)
      call.reject(error)
    }
  }

  flush() {
    const editsAtCall = this.edits.length
    if (this.open.length === 0 && this.required === this.savedId) seen.add('flush-with-nothing-to-save')
    return this.q.flush().then(
      () => {
        if (this.edits.length > editsAtCall) seen.add('flush-waited-for-new-edit')
        const required = this.required
        if (required !== null && this.savedId !== required && this.latest!.origin !== 'late')
          this.violations.push(`flush resolved while ${required} is unsaved (last saved ${this.savedId})`)
      },
      (e: unknown) => {
        seen.add('flush-rejected')
        if (typeof e !== 'string' || !this.errors.has(e)) this.violations.push(`flush rejected with ${String(e)}`)
      },
    )
  }

  async settled() {
    await tick()
    expect(this.violations).toEqual([])
  }
}

type Cmd = fc.AsyncCommand<World, World>

const later = (depth: number, f: () => void) => {
  let p = Promise.resolve()
  for (let i = 0; i < depth; i++) p = p.then(() => {})
  void p.then(f)
}

const cmd = (name: string, run: (w: World) => void, check: (w: World) => boolean = () => true): Cmd => ({
  check,
  run: async (_, w) => {
    run(w)
    await w.settled()
  },
  toString: () => name,
})

const content = fc.integer({ min: 0, max: 2 })

const commands = [
  content.map((c) => cmd(`push(${c})`, (w) => w.push(c, 'command'))),
  fc.constant(cmd('retry()', (w) => w.q.retry())),
  fc.constant(
    cmd('clear()', (w) => {
      if (w.open.length > 0) seen.add('clear-while-saving')
      w.clearedAt = w.edits.length
      w.q.clear()
    }),
  ),
  fc.constant(cmd('flush()', (w) => void w.flush())),
  content.map((c) => cmd(`pushOnNextSaved(${c})`, (w) => (w.armed = c))),
  fc
    .record({
      ok: fc.boolean(),
      pushes: fc.array(fc.record({ depth: fc.integer({ min: 0, max: 4 }), content }), { maxLength: 2 }),
    })
    .map(({ ok, pushes }) =>
      cmd(
        `${ok ? 'succeed' : 'fail'}(${pushes.map((p) => `push(${p.content})@${p.depth}`).join(', ')})`,
        (w) => {
          w.settle(ok)
          for (const p of pushes) later(p.depth, () => w.push(p.content, 'late'))
        },
        (w) => w.open.length > 0,
      ),
    ),
]

async function drain(w: World) {
  w.armed = null
  let flushed = false
  void w.flush().then(() => (flushed = true))
  for (let step = 0; step < 10 && !flushed; step++) {
    if (w.open.length > 0) w.settle(true)
    await w.settled()
  }
  expect(flushed).toBe(true)
  expect(w.state).toEqual({ kind: 'saved' })
  if (w.required !== null) expect(w.savedId).toBe(w.required)
}

it('どの順番で編集・保存の成功と失敗・再試行・flush・clear が来ても、保存の約束を守る', async () => {
  await fc.assert(
    fc.asyncProperty(fc.commands(commands, { maxCommands: 30 }), async (cmds) => {
      const w = new World()
      await fc.asyncModelRun(() => ({ model: w, real: w }), cmds)
      await drain(w)
    }),
    { numRuns: 2000 },
  )
})

afterAll(() => {
  expect([...seen].sort()).toEqual(
    [
      'flush-with-nothing-to-save',
      'same-content-twice',
      'push-while-saving',
      'push-right-after-settle',
      'push-on-saved',
      'consecutive-failures',
      'flush-rejected',
      'flush-waited-for-new-edit',
      'clear-while-saving',
    ].sort(),
  )
})
