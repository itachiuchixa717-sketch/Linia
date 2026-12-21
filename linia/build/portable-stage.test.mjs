import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { portableFiles, stagePortable } from './portable-stage.mjs'

test('portable package is reproducible and contains only allowlisted source assets', t => {
  const temp = mkdtempSync(join(tmpdir(), 'linia-stage-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const first = join(temp, 'one'), second = join(temp, 'two')
  const manifest = stagePortable({ out: first })
  assert.deepEqual(stagePortable({ out: second, ref: manifest.commit }), manifest)
  assert.deepEqual(manifest.files.map(x => x.path), [...portableFiles].sort())
  for (const file of manifest.files) {
    const b = readFileSync(join(first, file.path))
    assert.equal(b.length, file.bytes)
    assert.equal(createHash('sha256').update(b).digest('hex'), file.sha256)
  }
  for (const file of ['.git', '.env', 'Linia.exe', 'Speak.exe', 'demo', 'modules.json', 'network-generation.mjs', 'checks', 'Предложение.html']) {
    assert.equal(existsSync(join(first, file)), false, file)
  }
})

test('existing output is never reused; bad refs do not create output', t => {
  const temp = mkdtempSync(join(tmpdir(), 'linia-stage-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  writeFileSync(join(temp, 'keep.me'), 'original')
  assert.throws(() => stagePortable({ out: temp }), { code: 'EEXIST' })
  assert.equal(readFileSync(join(temp, 'keep.me'), 'utf8'), 'original')
  const dest = join(temp, 'not-created')
  assert.throws(() => stagePortable({ out: dest, ref: '--all' }), /Недопустимая/)
  assert.equal(existsSync(dest), false)
})
