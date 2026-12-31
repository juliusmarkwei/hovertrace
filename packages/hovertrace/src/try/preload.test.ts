import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const CLI = fileURLToPath(new URL('../cli.js', import.meta.url))
const LIB = 'export default function label(size: string): string {\n  return "size " + size\n}\n'
const MAIN = `import label from './lib.ts'
console.log(JSON.stringify({ label: label('S'), traced: String(label).includes('_inspect'), files: process.env.HOVERTRACE_TRY_CLIENT ? 'copied' : 'none' }))
process.exitCode = 3
`

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'hovertrace-try-'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module', scripts: { build: 'vite build', dev: 'node main.ts' } }))
  writeFileSync(join(root, 'lib.ts'), LIB)
  writeFileSync(join(root, 'main.ts'), MAIN)
  mkdirSync(join(root, 'node_modules'))
  return root
}

function run(root: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [CLI, 'try', '--', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'development', ...env } })
}

test('traces a Node server in a project without Hovertrace installed and removes its copy after', () => {
  const root = project()
  const result = run(root, [process.execPath, '--experimental-strip-types', '--no-warnings', 'main.ts'])
  assert.equal(result.status, 3, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout.trim().split('\n').at(-1)!), { label: 'size S', traced: true, files: 'copied' })
  assert.deepEqual(readdirSync(join(root, 'node_modules')), [])
  assert.deepEqual(readdirSync(root).sort(), ['lib.ts', 'main.ts', 'node_modules', 'package.json'])
})

test('refuses production commands without running them', () => {
  const root = project()
  for (const args of [['pnpm', 'build'], ['next', 'start'], ['vite', 'build']]) {
    const result = run(root, args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /production app/)
  }
  assert.match(run(root, ['node', 'main.ts'], { NODE_ENV: 'production' }).stderr, /NODE_ENV is production/)
  assert.equal(existsSync(join(root, 'node_modules/.cache')), false)
})

test('stays off when a child process runs in production', () => {
  const root = project()
  const preload = new URL('./preload.js', import.meta.url).href
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'main.ts'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'production', NODE_OPTIONS: `--import=${preload}` },
  })
  assert.equal(JSON.parse(result.stdout.trim()).traced, false)
})

test('explains how to use it', () => {
  const result = run(project(), [])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /hovertrace try -- pnpm dev/)
})
