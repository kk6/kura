import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (path) => readFileSync(path, 'utf8')
const norm = (v) => v.replace(/\s+/g, ' ').trim().toLowerCase()
const problems = []

const css = new Map([...read('src/styles/tokens.css').matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]))

const doc = new Map()
for (const line of read('docs/design.md').split('\n')) {
  const m = line.match(/^\|\s*`(--[\w-]+)`\s*\|(.*)\|\s*$/)
  if (!m) continue
  const cells = m[2].split('|').map((c) => c.trim())
  const quoted = cells.find((c) => /^`.*`$/.test(c))
  doc.set(m[1], quoted ? quoted.slice(1, -1) : cells.at(-1).match(/\d+(?:\.\d+)?px/)?.[0])
}

for (const [name, value] of doc) {
  if (!css.has(name)) problems.push(`design.md の ${name} が tokens.css にない`)
  else if (norm(css.get(name)) !== norm(value ?? ''))
    problems.push(`${name}：design.md は ${value}、tokens.css は ${css.get(name)}`)
}
for (const name of css.keys()) {
  if (!doc.has(name)) problems.push(`tokens.css の ${name} が design.md の表にない`)
}

const scripts = JSON.parse(read('package.json')).scripts
for (const file of ['CLAUDE.md', 'README.md']) {
  for (const [, name] of read(file).matchAll(/npm run ([\w:-]+)/g)) {
    if (!(name in scripts)) problems.push(`${file} の npm run ${name} が package.json にない`)
  }
}

const rust = new Set(
  read('src-tauri/src/main.rs')
    .match(/generate_handler!\[([^\]]*)\]/)[1]
    .match(/\w+(?=\s*(,|$))/g),
)
const mock = new Set(
  [
    ...read('src/mocks/ipc.ts')
      .match(/^const handlers\b[^\n]*\n([\s\S]*?)^\}/m)[1]
      .matchAll(/^ {2}'?([\w:|]+)'?: /gm),
  ]
    .map((m) => m[1])
    .filter((n) => !n.includes(':')),
)
const invoked = new Set()
for (const path of readdirSync('src', { recursive: true })) {
  if (!/\.tsx?$/.test(path) || path.startsWith('mocks')) continue
  for (const [, name] of read(join('src', path)).matchAll(/invoke(?:<[^>]*>)?\(\s*'(\w+)'/g)) invoked.add(name)
}
for (const name of mock) if (!rust.has(name)) problems.push(`モックの ${name} が Rust のコマンドにない`)
for (const name of rust) if (!mock.has(name)) problems.push(`Rust のコマンド ${name} のモックがない`)
for (const name of invoked) if (!rust.has(name)) problems.push(`画面が呼ぶ ${name} が Rust のコマンドにない`)

const lock = JSON.parse(read('package-lock.json'))
const versions = {
  'package.json': JSON.parse(read('package.json')).version,
  'package-lock.json': lock.version,
  'package-lock.json の packages[""]': lock.packages[''].version,
  'src-tauri/tauri.conf.json': JSON.parse(read('src-tauri/tauri.conf.json')).version,
  'src-tauri/Cargo.toml': read('src-tauri/Cargo.toml').match(/^\[package\]\nname = "kura"\nversion = "([^"]+)"/m)?.[1],
  'src-tauri/Cargo.lock': read('src-tauri/Cargo.lock').match(/^name = "kura"\nversion = "([^"]+)"/m)?.[1],
}
if (new Set(Object.values(versions)).size !== 1)
  problems.push(
    `バージョンが食い違っている（npm run version:set でそろえる）：${Object.entries(versions)
      .map(([f, v]) => `${f} は ${v}`)
      .join('、')}`,
  )

const aspects = JSON.parse(read('ml/model.json')).aspects
const mb = (files) => Math.round(files.reduce((s, f) => s + (f.archive?.size ?? f.size), 0) / 1e6)
const total = mb(aspects.flatMap((a) => a.files))
const pose = mb(aspects.filter((a) => a.kind === 'pose').flatMap((a) => a.files))
for (const file of ['README.md', 'docs/user-guide.md', 'homepage/index.html']) {
  for (const m of read(file).matchAll(/(ポーズの)?モデル[^。\n]{0,20}?約\s?(\d+)\s?MB/g)) {
    const want = m[1] ? pose : total
    if (Number(m[2]) !== want) problems.push(`${file} の「${m[0]}」が ml/model.json と合わない（${want} MB）`)
  }
}

const requirements = read('docs/requirements.md')
const phases = [...requirements.matchAll(/^\d+\. \*\*フェーズ(\d+)：[^*]+\*\*(（完了：[\d.]+）)?$/gm)]
const done = new Set(phases.filter((m) => m[2]).map((m) => m[1]))
const open = phases.filter((m) => !m[2]).map((m) => m[1])
for (const name of readdirSync('docs/tasks')) {
  const n = name.match(/^phase(\d+)/)?.[1]
  if (!done.has(n)) continue
  for (const word of ['確認待ち', '未着手', 'すべて未確認', 'に使う依頼案']) {
    if (read(`docs/tasks/${name}`).includes(word))
      problems.push(`フェーズ${n}は完了したのに、docs/tasks/${name} に「${word}」が残っている`)
  }
}
const notYet = read('README.md').match(/^## まだできないこと\n([\s\S]*?)^## /m)?.[1] ?? ''
const listed = [...notYet.matchAll(/^- フェーズ(\d+)：/gm)].map((m) => m[1])
if (listed.join() !== open.join())
  problems.push(
    `README の「まだできないこと」のフェーズ（${listed.join('、') || 'なし'}）が、要件定義書の完了していないフェーズ（${open.join('、')}）と合わない`,
  )

const semver = (v) => v.split('.').reduce((n, x) => n * 1000 + Number(x), 0)
const current = semver(versions['package.json'])
for (const file of ['README.md', 'docs/requirements.md', 'docs/development.md']) {
  for (const [text, v] of read(file).matchAll(/(\d+\.\d+\.\d+) の次の版/g)) {
    if (semver(v) < current) problems.push(`${file} の「${text}」は、もう ${versions['package.json']} が出ている`)
  }
}
const pending = requirements.match(/^## 10\. 未決事項\n([\s\S]*)/m)[1]
for (const [line, n] of pending.matchAll(/^- \[ \] .*（[^）]*フェーズ(\d+)[^）]*）.*$/gm)) {
  if (done.has(n)) problems.push(`未決事項の「${line.slice(6, 46)}…」の時期が、終わったフェーズ${n}になっている`)
}

for (const name of readdirSync('.claude/skills').filter((n) => n.startsWith('verify-'))) {
  for (const file of ['CLAUDE.md', 'docs/development.md']) {
    if (!read(file).includes(name)) problems.push(`検証のスキル ${name} が ${file} に載っていない`)
  }
}

const markdown = execFileSync('git', ['ls-files', '*.md'], { encoding: 'utf8' }).split('\n').filter(Boolean)
const texts = new Map(markdown.map((f) => [f, read(f)]))
for (const file of markdown.filter((f) => f.startsWith('docs/'))) {
  const parts = file.split('/')
  const key = parts.at(-1) === 'README.md' ? `${parts.at(-2)}/` : parts.at(-1)
  if (![...texts].some(([other, text]) => other !== file && text.includes(key)))
    problems.push(`${file} がどの文書からもリンクされていない（役目を終えたなら消す）`)
}

const bundled = new Set(readdirSync('docs/images'))
for (const [, name] of read('docs/user-guide.md').matchAll(/\]\(images\/([^)]+)\)/g)) {
  if (!bundled.has(name)) problems.push(`docs/user-guide.md の images/${name} が docs/images/ にない（ヘルプで欠ける）`)
}

if (problems.length) {
  console.error(`ドキュメントの食い違い（${problems.length}件）:\n${problems.join('\n')}`)
  process.exit(1)
}
console.log(
  `ドキュメントの検査：トークン ${doc.size}件、npm のコマンド、Tauri のコマンド ${rust.size}件、モデルの大きさ、バージョン ${versions['package.json']}、完了したフェーズ ${[...done].join('・')} の記述、検証のスキル、文書のリンク、ヘルプの画像を確かめた`,
)
