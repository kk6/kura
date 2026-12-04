import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const problems = []
const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)

const untracked = execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
const SCRATCH = /(^|[/._-])(tmp|temp|scratch)([/._-]|$)|(^|\/)zz[-_]/i
for (const path of [...tracked, ...untracked].filter((p) => SCRATCH.test(p)))
  problems.push(`作業用の一時ファイルが残っている：${path}（消すか .claude/tmp/ に置く）`)

const IMAGE = /\.(png|jpe?g|gif|webp|heic|tiff?|bmp|avif)$/i
const IMAGE_DIRS = ['docs/images/', 'src-tauri/icons/']
const DOCS_IMAGE_MAX = 300 * 1024
for (const path of tracked.filter((p) => IMAGE.test(p))) {
  if (!IMAGE_DIRS.some((dir) => path.startsWith(dir))) problems.push(`画像をコミットしている：${path}`)
  else if (path.startsWith('docs/images/') && statSync(path).size > DOCS_IMAGE_MAX)
    problems.push(`${path} が 300KB を超える`)
}

const NETWORK_CRATES = ['reqwest', 'ureq', 'hyper', 'curl', 'isahc', 'surf', 'attohttpc', 'tauri-plugin-http']
const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8')
for (const name of NETWORK_CRATES) {
  if (new RegExp(`^${name}\\s*=`, 'm').test(cargo)) problems.push(`Cargo.toml に通信のクレート ${name} がある`)
}

const DOWNLOADS_IN = 'src-tauri/src/model.rs'
for (const path of readdirSync('src-tauri/src', { recursive: true })) {
  const file = join('src-tauri/src', path)
  if (!file.endsWith('.rs') || file === DOWNLOADS_IN) continue
  if (/\/usr\/bin\/curl|"curl"|TcpStream|UdpSocket/.test(readFileSync(file, 'utf8')))
    problems.push(`${file} が外へ通信している。モデルのダウンロード（${DOWNLOADS_IN}）のほかは通信しない`)
}

for (const path of readdirSync('src', { recursive: true })) {
  if (!/\.tsx?$/.test(path) || path.startsWith('mocks') || /\.test\.tsx?$/.test(path)) continue
  if (/\bfetch\(|XMLHttpRequest|WebSocket|EventSource/.test(readFileSync(join('src', path), 'utf8')))
    problems.push(`src/${path} が外へ通信している。通信は Rust（${DOWNLOADS_IN}）だけで行う`)
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
