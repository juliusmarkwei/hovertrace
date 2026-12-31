import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTry, refusal, tryEnvironment, type Env } from './command.ts'

const refuses = (flags: string[], scripts: Record<string, string> = {}, env: Env = {}) => refusal(parseTry(flags)!, scripts, env) !== undefined

test('reads the dev command after try', () => {
  assert.deepEqual(parseTry(['--', 'pnpm', 'dev']), { command: 'pnpm', args: ['dev'], shell: false })
  assert.deepEqual(parseTry(['next', 'dev', '--port', '3001']), { command: 'next', args: ['dev', '--port', '3001'], shell: false })
  assert.deepEqual(parseTry(['--', 'vite --port 5190']), { command: 'vite --port 5190', args: [], shell: true })
  assert.equal(parseTry([]), null)
  assert.equal(parseTry(['--']), null)
  assert.equal(parseTry(['--dry-run']), null)
})

test('runs dev commands and dev scripts', () => {
  const scripts = { dev: 'next dev --port 3000', web: 'vite', api: 'tsx watch server.ts', start: 'vite' }
  for (const flags of [['pnpm', 'dev'], ['npm', 'run', 'dev'], ['yarn', 'web'], ['next', 'dev'], ['vite'], ['react-router', 'dev'], ['pnpm', 'start'], ['tsx', 'watch', 'server.ts']]) {
    assert.equal(refuses(flags, scripts), false, flags.join(' '))
  }
})

test('refuses production builds and servers', () => {
  const scripts = { build: 'tsc && vite build', start: 'next start', preview: 'vite preview', 'build:client': 'vite', serve: 'NODE_ENV=production node server.js' }
  for (const flags of [['next', 'build'], ['next', 'start'], ['vite', 'build'], ['vite', 'preview'], ['pnpm', 'build'], ['npm', 'run', 'start'], ['pnpm', 'preview'], ['pnpm', 'build:client'], ['pnpm', 'serve'], ['pnpm', 'exec', 'next', 'build'], ['--', 'NODE_ENV=production vite'], ['react-router', 'build']]) {
    assert.equal(refuses(flags, scripts), true, flags.join(' '))
  }
  assert.equal(refuses(['pnpm', 'dev'], { dev: 'vite' }, { NODE_ENV: 'production' }), true)
})

test('adds the preload to NODE_OPTIONS once and keeps other options', () => {
  const env = tryEnvironment({ NODE_OPTIONS: '--max-old-space-size=4096', PATH: '/bin' }, 'file:///hovertrace/dist/try/preload.js', '/app/node_modules/.cache/hovertrace/0.5.0')
  assert.equal(env.NODE_OPTIONS, '--max-old-space-size=4096 --import=file:///hovertrace/dist/try/preload.js')
  assert.equal(env.PATH, '/bin')
  assert.equal(env.HOVERTRACE_TRY_CLIENT, '/app/node_modules/.cache/hovertrace/0.5.0')
  assert.equal(tryEnvironment(env, 'file:///hovertrace/dist/try/preload.js', undefined).NODE_OPTIONS, env.NODE_OPTIONS)
  assert.equal(tryEnvironment({}, 'file:///p.js', undefined).NODE_OPTIONS, '--import=file:///p.js')
})
