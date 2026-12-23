import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, basename, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const defaultRepo = fileURLToPath(new URL('../..', import.meta.url))
const git = (repo, args, encoding) => execFileSync('git', ['-C', repo, ...args],
  { encoding, maxBuffer: 8 * 1024 * 1024, windowsHide: true })
export const portableFiles = Object.freeze([
  'README.md', 'DEMO-README.md', 'AUTOLOAN-DEMO.md', 'START-AUTOLOAN-DEMO.cmd', 'autoloan-demo-server.mjs', 'START-LINIA-APP.cmd', 'launch-autoloan-app.mjs', 'autoloan-demo-server-v2.mjs', 'autoloan-demo-server-v3.mjs', 'autoloan-demo-server-v4.mjs', 'autoloan-demo-server-v5.mjs', 'autoloan-demo-server-v6.mjs', 'autoloan-demo-server-v7.mjs', 'START-LINIA-APP-v7.cmd', 'launch-autoloan-app-v7.mjs', 'START-LINIA-APP-v6.cmd', 'launch-autoloan-app-v6.mjs', 'START-LINIA-APP-v5.cmd', 'launch-autoloan-app-v5.mjs', 'START-LINIA-APP-v4.cmd', 'launch-autoloan-app-v4.mjs', 'LIVE-SPEECH.md', 'live-speech.mjs', 'live-speech-worker.py', 'START-LINIA-APP-v3.cmd', 'launch-autoloan-app-v3.mjs', 'START-DEMO.cmd', 'direct.py', 'dispatch.mjs', 'lab.mjs', 'lab_bridge.py', 'narrate.mjs',
  'narrate.py', 'network-dialogue.mjs', 'network-generation.mjs', 'phone.mjs', 'qwen.mjs', 'router.mjs', 'semantic.mjs', 'semantic.py',
  'server.mjs', 'tone.py', 'voice.mjs', 'voice.py', 'Линия.html', 'Подключение.md',
  'public/addons.mjs', 'public/app.mjs', 'public/autoloan.html', 'public/autoloan.mjs', 'public/autoloan-ui.mjs', 'public/autoloan-cases.mjs', 'public/autoloan-guide.json', 'public/autoloan-crm.mjs', 'public/autoloan-db.json', 'public/live-mic.mjs', 'public/live-endpoint.mjs', 'public/audio-report.json', 'public/compact-meta.json', 'public/LINIA-AUTOLOAN-CALL-01.mp3', 'public/LINIA-AUTOLOAN-CALL-02.mp3', 'public/LINIA-AUTOLOAN-CALL-03.mp3', 'demo-audio/workflow-report.json', 'demo-audio/workflow-report-v3.json', 'demo-audio/render_calls.py', 'demo-audio/render_calls_v3.py', 'public/capture.mjs', 'public/demo.html',
  'public/demo.mjs', 'public/engine.mjs', 'public/index.html', 'public/style.css',
  'extension/card.mjs', 'extension/engine.mjs', 'extension/manifest.json',
  'extension/panel.css', 'extension/panel.html', 'extension/panel.mjs',
  'extension/popup.html', 'extension/popup.js', 'extension/worker.js',
])

export function stagePortable({repo = defaultRepo, out, ref = 'HEAD'} = {}) {
  if (!out) throw new Error('Укажите новую папку назначения: --out <путь>')
  if (!ref || ref.startsWith('-')) throw new Error('Недопустимая ссылка на коммит')
  const root = realpathSync(git(repo, ['rev-parse', '--show-toplevel'], 'utf8').trim())
  const target = resolve(out)
  const destination = join(realpathSync(dirname(target)), basename(target))
  const inWorktree = relative(root, destination)
  if (!inWorktree || (inWorktree !== '..' && !inWorktree.startsWith('..' + sep) && resolve(root, inWorktree) === destination && !inWorktree.includes(':'))) {
    throw new Error('Выберите папку вне рабочего дерева Git')
  }
  const commit = git(root, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], 'utf8').trim()
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error('Не удалось определить коммит')
  const source = new Map()
  for (const file of [...portableFiles].sort()) {
    const path = 'linia/' + file
    const info = git(root, ['ls-tree', '-z', commit, '--', path], 'utf8')
    if (!/^100(?:644|755) blob [0-9a-f]+\t/.test(info) || info.slice(info.indexOf('\t') + 1) !== path + '\0') {
      throw new Error('Отсутствует обычный отслеживаемый файл: ' + path)
    }
    source.set(file, git(root, ['cat-file', 'blob', commit + ':' + path]))
  }
  // No real or ignored worktree files, model weights, user profiles, or executables are copied.
  mkdirSync(destination)
  const files = []
  for (const [file, bytes] of source) {
    const output = join(destination, ...file.split('/'))
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(output, bytes, { flag: 'wx' })
    files.push({ path: file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  const manifest = { format: 1, kind: 'linia-portable-preview', commit, files }
  writeFileSync(join(destination, 'portable-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  return manifest
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = {}
    for (let i = 2; i < process.argv.length; i += 2) {
      const field = { '--out': 'out', '--ref': 'ref' }[process.argv[i]]
      const value = process.argv[i + 1]
      if (!field || !value || value.startsWith('--') || Object.hasOwn(options, field)) throw new Error('Использование: node build/portable-stage.mjs --out <путь> [--ref <коммит>]')
      options[field] = value
    }
    const result = stagePortable(options)
    console.log('Подготовлено файлов:', result.files.length, '| Git:', result.commit)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
