import assert from 'node:assert/strict'
import test from 'node:test'
import type { NextConfig } from 'next'
import type { Plugin, UserConfig } from 'vite'
import { wrapLoadConfig } from './next.ts'
import { state } from './server.ts'
import { wrapViteConfig } from './vite.ts'

const react = { name: 'vite:react' } as Plugin
const names = (config: UserConfig) => (config.plugins as Plugin[]).flat().map((plugin) => plugin.name)

test('puts Hovertrace first in a Vite config object, function or promise', async () => {
  delete process.env.HOVERTRACE_TRY_CLIENT
  assert.deepEqual(names(await (wrapViteConfig({ plugins: [react] }) as Promise<UserConfig>)), ['hovertrace', 'hovertrace:compiled', 'vite:react'])
  assert.deepEqual(names(await (wrapViteConfig(Promise.resolve({})) as Promise<UserConfig>)), ['hovertrace', 'hovertrace:compiled'])
  const fromFunction = wrapViteConfig(() => ({ plugins: [react] })) as (env: object) => Promise<UserConfig>
  assert.deepEqual(names(await fromFunction({ command: 'serve' })), ['hovertrace', 'hovertrace:compiled', 'vite:react'])
  assert.deepEqual(names(await fromFunction({ command: 'build' })), ['vite:react'])
})

test('leaves a Vite config that already has Hovertrace alone', async () => {
  const config = { plugins: [{ name: 'hovertrace' } as Plugin, react] }
  assert.equal(await (wrapViteConfig(config) as Promise<UserConfig>), config)
  const nested = { plugins: [[{ name: 'hovertrace' } as Plugin, { name: 'hovertrace:compiled' } as Plugin], react] }
  assert.equal(await (wrapViteConfig(nested) as Promise<UserConfig>), nested)
})

test('points Vite at the copied client files when the app has no Hovertrace', async () => {
  process.env.HOVERTRACE_TRY_CLIENT = '/app/node_modules/.cache/hovertrace/1.0.0'
  try {
    const [aliases] = (await (wrapViteConfig({}) as Promise<UserConfig>)).plugins as Plugin[]
    const config = (aliases!.config as () => UserConfig)()
    const alias = config.resolve!.alias as { find: RegExp; replacement: string }[]
    assert.deepEqual(
      alias.map(({ find, replacement }) => [String(find.test('hovertrace/runtime')), replacement]),
      [
        ['true', '/app/node_modules/.cache/hovertrace/1.0.0/tracing/runtime.js'],
        ['false', '/app/node_modules/.cache/hovertrace/1.0.0/tracing/element.js'],
        ['false', '/app/node_modules/.cache/hovertrace/1.0.0/browser/inspector.js'],
        ['false', '/app/node_modules/.cache/hovertrace/1.0.0/browser/mount.js'],
      ],
    )
  } finally {
    delete process.env.HOVERTRACE_TRY_CLIENT
  }
})

test('adds the Next.js loader only for the dev server', async () => {
  const load = wrapLoadConfig(async () => ({ reactStrictMode: true }) as NextConfig)
  assert.equal((await load('phase-production-build', '/app')).turbopack, undefined)
  assert.equal((await load('phase-production-server', '/app')).turbopack, undefined)
  assert.equal((await load('phase-development-server', '/app', { rawConfig: true })).turbopack, undefined)
  assert.equal(state.answerTraces, false)
  const dev = await load('phase-development-server', '/app')
  assert.equal(dev.reactStrictMode, true)
  assert.deepEqual(Object.keys(dev.turbopack!.rules!), ['*.ts', '*.tsx'])
  assert.equal(state.answerTraces, true)
  state.answerTraces = false
})

test('points Next.js at the copied client files from the project folder', async () => {
  process.env.HOVERTRACE_TRY_CLIENT = '/app/node_modules/.cache/hovertrace/1.0.0'
  try {
    const dev = await wrapLoadConfig(async () => ({}))('phase-development-server', '/app')
    assert.equal(dev.turbopack!.resolveAlias!['hovertrace/runtime'], './node_modules/.cache/hovertrace/1.0.0/tracing/runtime.js')
    const rule = dev.turbopack!.rules!['*.tsx'] as { loaders: string[] }
    assert.match(rule.loaders[0]!, /^\/.*\/integrations\/loader\.js$/)
    const webpack = dev.webpack!({ module: { rules: [] }, resolve: { alias: {} } }, { dev: true } as never) as { resolve: { alias: Record<string, string> } }
    assert.equal(webpack.resolve.alias['hovertrace/element'], '/app/node_modules/.cache/hovertrace/1.0.0/tracing/element.js')
  } finally {
    delete process.env.HOVERTRACE_TRY_CLIENT
    state.answerTraces = false
  }
})
