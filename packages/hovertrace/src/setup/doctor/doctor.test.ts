import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { VERSION } from '../../version.ts'
import { doctor, formatReport, type DoctorResult } from './index.ts'
import { normalizeUrl, probe } from './live.ts'
import { readViteConfig } from './vite-config.ts'

function project(files: Record<string, string>, installed: Record<string, string> = { hovertrace: VERSION }): string {
  const root = mkdtempSync(join(tmpdir(), 'hovertrace-doctor-'))
  const modules = Object.fromEntries(Object.entries(installed).map(([name, version]) => [`node_modules/${name}/package.json`, JSON.stringify({ version })]))
  for (const [file, content] of Object.entries({ ...files, ...modules })) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  return root
}

const problems = (result: DoctorResult) => result.checks.filter(({ mark }) => mark === 'problem').map(({ text }) => text)
const notes = (result: DoctorResult) => result.checks.filter(({ mark }) => mark === 'note').map(({ text }) => text)

const pkg = (dependencies: Record<string, string>, scripts: Record<string, string> = {}, type?: string) => JSON.stringify({ type, scripts, dependencies })
const layout = (inspector: boolean) =>
  `${inspector ? "import { Inspector } from 'hovertrace/inspector'\n" : ''}export default function RootLayout({ children }) {\n  return <html><body>{children}${inspector ? '<Inspector />' : ''}</body></html>\n}\n`

const goodNext = {
  'package.json': pkg({ next: '16.5.3', hovertrace: VERSION, '@prisma/client': '^7' }, { dev: 'next dev' }),
  'tsconfig.json': '{}',
  'next.config.ts': 'import { withHovertrace } from "hovertrace/next"\nexport default withHovertrace({})\n',
  'app/api/hovertrace/[id]/route.ts': 'export { GET } from "hovertrace/route"\n',
  'app/layout.tsx': layout(true),
}

test('passes a correct Next.js setup', async () => {
  const result = await doctor(project(goodNext, { hovertrace: VERSION, next: '16.5.3' }))
  assert.equal(result.kind, 'next')
  assert.deepEqual(problems(result), [])
  assert.equal(result.problems, 0)
  assert.match(formatReport(result, '/app'), /^Checking the Next\.js app in \/app\n\nInstall\n {2}ok {7}hovertrace .* is installed\.\n[^]*No problems found\.\n.*--url http:\/\/localhost:3000$/)
})

test('explains each problem in a broken Next.js setup', async () => {
  const root = project(
    {
      'package.json': pkg({ next: '^15.0.0' }, { dev: 'next dev --webpack' }),
      'next.config.mjs': 'export default {}\n',
      'src/app/layout.jsx': layout(false),
      'src/middleware.ts': '',
    },
    { next: '15.3.0' },
  )
  const result = await doctor(root)
  assert.deepEqual(problems(result), [
    'hovertrace is not installed.',
    'Next.js 15.3.0 is too old. Hovertrace needs Next.js 16 or later.',
    'next.config.mjs is not wrapped with withHovertrace.',
    'src/app/api/hovertrace/[id]/route.ts is missing, so the panel cannot load sources.',
    'src/app/layout.jsx has no <Inspector />.',
  ])
  assert.ok(result.checks.filter(({ mark }) => mark === 'problem').every(({ fix }) => fix))
  assert.ok(notes(result).some((note) => note.includes('src/middleware.ts')))
  const report = formatReport(result, root)
  assert.match(report, /\n {2}problem {2}src\/app\/layout\.jsx has no <Inspector \/>\.\n {11}Fix: Put <Inspector \/>/)
  assert.match(report, /5 problems found\./)
})

test('accepts an Inspector rendered from another file, with a note', async () => {
  const result = await doctor(project({ ...goodNext, 'app/layout.tsx': layout(false), 'components/Dev.tsx': layout(true) }))
  assert.deepEqual(problems(result), [])
  assert.ok(notes(result).some((note) => note.includes('components/Dev.tsx renders it')))
})

const viteConfig = (plugins: string, server = '') => `import react from '@vitejs/plugin-react'
import { hovertrace } from 'hovertrace/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [${plugins}],${server}
})
`
const main = (inspector: boolean) =>
  `${inspector ? "import { Inspector } from 'hovertrace/inspector'\n" : ''}createRoot(root).render(<><App />${inspector ? '<Inspector />' : ''}</>)\n`

const vite = (plugins: string, inspector: boolean, server = '') => ({
  'package.json': pkg({ vite: '^8.0.0', hovertrace: VERSION, '@vitejs/plugin-react': '^6' }, { dev: 'vite', api: 'tsx --import hovertrace/register api.ts' }),
  'tsconfig.json': '{}',
  'vite.config.ts': viteConfig(plugins, server),
  'index.html': '<script type="module" src="/src/main.tsx"></script>\n',
  'src/main.tsx': main(inspector),
})

test('passes a correct Vite setup and lists proxy targets', async () => {
  const result = await doctor(project(vite('hovertrace(), react()', true, "\n  server: { proxy: { '/api': { target: 'http://127.0.0.1:4000' } } },")))
  assert.equal(result.kind, 'vite')
  assert.deepEqual(problems(result), [])
  assert.ok(notes(result).includes('server.proxy sends /api to http://127.0.0.1:4000.'))
  assert.ok(result.checks.some(({ text }) => text === 'The "api" script starts an API server with --import hovertrace/register.'))
})

test('explains each problem in a broken Vite setup', async () => {
  const broken = await doctor(project({ ...vite('react(), hovertrace()', false), 'package.json': pkg({ vite: '^6.0.0' }) }, { vite: '6.2.0' }))
  assert.deepEqual(problems(broken), [
    'hovertrace is not installed.',
    'Vite 6.2.0 is too old. Hovertrace needs Vite 7 or later.',
    'In vite.config.ts, hovertrace() comes after react().',
    'src/main.tsx does not render <Inspector />.',
  ])
  const missing = await doctor(project({ ...vite('react()', true), 'vite.config.ts': viteConfig('react()').replace(/import \{ hovertrace \}.*\n/, '') }))
  assert.deepEqual(problems(missing), ['vite.config.ts does not add hovertrace() to plugins.'])
  const unreadable = await doctor(project({ ...vite('', true), 'vite.config.ts': 'import { hovertrace } from "hovertrace/vite"\nexport default { plugins: load(hovertrace()) }\n' }))
  assert.deepEqual(problems(unreadable), [])
  assert.ok(notes(unreadable).some((note) => note.includes('could not be read')))
})

test('checks the API server that shares a folder with Vite', async () => {
  const shared = (scripts: Record<string, string>) => ({
    ...vite('hovertrace(), react()', true),
    'package.json': pkg({ vite: '^8.0.0', hovertrace: VERSION, express: '^5', '@vitejs/plugin-react': '^6' }, scripts),
  })
  const missing = await doctor(project(shared({ dev: 'concurrently "vite" "tsx watch server/index.ts"', start: 'node dist/server.js' })))
  assert.equal(missing.kind, 'vite')
  assert.deepEqual(problems(missing), ['The "dev" script starts the API server without Hovertrace.'])
  assert.match(missing.checks.find(({ mark }) => mark === 'problem')!.fix!, /hovertrace init can do this/)

  const good = await doctor(project(shared({ dev: 'concurrently "pnpm:dev:*"', 'dev:web': 'vite', 'dev:api': 'tsx watch --import hovertrace/register server/index.ts' })))
  assert.deepEqual(problems(good), [])
  assert.deepEqual(good.checks.filter(({ text }) => text.includes('"dev:api"')).map(({ group }) => group), ['Setup'])

  const production = await doctor(project(shared({ dev: 'vite', start: 'node --import hovertrace/register server.js' })))
  assert.deepEqual(problems(production), ['The "start" script loads Hovertrace. It must never run in production.'])
  assert.ok(notes(production).some((note) => note.startsWith('No dev script starts the API server')))
})

test('reads plugins and proxies from many config shapes', () => {
  const cjs = readViteConfig("const react = require('@vitejs/plugin-react')\nconst { hovertrace } = require('hovertrace/vite')\nmodule.exports = { plugins: [[react()], hovertrace()] }\n", 'vite.config.cjs')
  assert.deepEqual(cjs.plugins, [{ name: 'react', source: '@vitejs/plugin-react' }, { name: 'hovertrace', source: 'hovertrace/vite' }])
  const conditional = readViteConfig("import { hovertrace as trace } from 'hovertrace/vite'\nconst plugins = [dev && trace(), ...extra]\nexport default defineConfig(({ mode }) => ({ plugins, server: { proxy: { '/a': 'http://x:1', [k]: 'http://y:2', '/b': { target: url } } } }))\n", 'vite.config.ts')
  assert.deepEqual(conditional.plugins, [{ name: 'trace', source: 'hovertrace/vite' }, { name: '(unknown)' }])
  assert.deepEqual(conditional.proxies, [{ path: '/a', target: 'http://x:1' }])
  assert.equal(readViteConfig('export default defineConfig(async () => load())\n', 'vite.config.ts').plugins, null)
})

const server = (scripts: Record<string, string>, type?: string) => ({
  'package.json': pkg({ express: '^5', hovertrace: VERSION, 'drizzle-orm': '^0.45' }, scripts, type),
  'tsconfig.json': '{}',
})

test('passes a correct Node server setup', async () => {
  const result = await doctor(project(server({ dev: 'tsx watch --import hovertrace/register src/index.ts', start: 'node dist/index.js' })))
  assert.equal(result.kind, 'server')
  assert.deepEqual(problems(result), [])
  assert.ok(result.checks.some(({ text }) => text === 'The "start" script does not load Hovertrace.'))
})

test('explains each problem in a broken Node server setup', async () => {
  const scripts = { dev: 'NODE_ENV=production tsx src/index.ts', start: 'node --import hovertrace/register dist/index.js' }
  const result = await doctor(project(server(scripts)), { nodeVersion: 'v22.10.0' })
  assert.deepEqual(problems(result), [
    'Node 22.10.0 cannot trace CommonJS files.',
    'The dev script does not load Hovertrace.',
    'The dev script sets NODE_ENV=production, which turns Hovertrace off.',
    'The "start" script loads Hovertrace. It must never run in production.',
  ])
  const esm = await doctor(project(server({ dev: 'tsx --import hovertrace/register src/index.ts' }, 'module')), { nodeVersion: 'v22.10.0' })
  assert.deepEqual(problems(esm), [])
  assert.deepEqual(problems(await doctor(project(server({ dev: 'x' })), { nodeVersion: 'v20.1.0' }))[0], 'Node 20.1.0 is too old. Hovertrace needs Node 22 or later.')
})

test('says when hovertrace is listed but not installed, or folder is not an app', async () => {
  assert.deepEqual(problems(await doctor(project(goodNext, {}))).slice(0, 1), ['hovertrace is in package.json but not installed.'])
  await assert.rejects(doctor(project({})), /No package\.json/)
  await assert.rejects(doctor(project({ 'package.json': '{}' })), /no Next\.js app, Vite app or Node server/)
})

type Mode = 'traced' | 'old' | 'redirect' | 'html' | 'production'
async function listen(mode: () => Mode): Promise<{ url: string; server: Server }> {
  const server = createServer((request, response) => {
    const current = mode()
    if (!request.url?.startsWith('/api/hovertrace/')) return response.writeHead(404).end()
    if (current === 'traced' || current === 'old') {
      response.writeHead(404, { 'content-type': 'application/json', ...(current === 'traced' ? { 'x-hovertrace-version': VERSION } : {}) })
      return response.end('{"error":"Trace not found"}')
    }
    if (current === 'redirect') return response.writeHead(307, { location: '/sign-in' }).end()
    if (current === 'html') return response.writeHead(404, { 'content-type': 'text/html' }).end('<!DOCTYPE html><p>Not found</p>')
    response.writeHead(404).end()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server }
}

test('checks the running dev server and its API servers', async () => {
  let mode: Mode = 'traced'
  const { url, server } = await listen(() => mode)
  const closed = await listen(() => 'traced')
  await new Promise((done) => closed.server.close(done))
  try {
    const proxy = `\n  server: { proxy: { '/api': '${url}', '/old': '${closed.url}' } },`
    const root = project(vite('hovertrace(), react()', true, proxy))
    const traced = await doctor(root, { url: `${url}/` })
    assert.deepEqual(problems(traced), [])
    assert.ok(traced.checks.some(({ group, text }) => group === 'Live' && text === `${url} answers trace requests (hovertrace ${VERSION}).`))
    assert.ok(traced.checks.some(({ text }) => text === `The API server at ${url} is traced.`))
    assert.ok(notes(traced).includes(`The API server at ${closed.url} is not running.`))

    mode = 'old'
    assert.deepEqual(await probe(url), { result: 'traced' })
    mode = 'redirect'
    assert.deepEqual(await probe(url), { result: 'redirect', location: '/sign-in' })
    assert.match(problems(await doctor(root, { url }))[0]!, /redirects to \/sign-in\. Sign-in middleware/)
    mode = 'html'
    assert.match(problems(await doctor(root, { url }))[0]!, /answered with a web page/)
    mode = 'production'
    assert.deepEqual(await probe(url), { result: 'other', status: 404 })
    assert.deepEqual(problems(await doctor(root, { url: closed.url })), [`Nothing answers at ${closed.url}.`])
  } finally {
    server.close()
  }
})

test('reads dev server addresses', () => {
  assert.equal(normalizeUrl('localhost:5173/'), 'http://localhost:5173')
  assert.equal(normalizeUrl('https://app.test/base/'), 'https://app.test/base')
  assert.throws(() => normalizeUrl('ftp://x'), /not a web address/)
})

test('route, Vite plugin and package agree on the version header', async () => {
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../../../package.json'), 'utf8')) as { version: string }
  assert.equal(VERSION, version)

  const env = process.env as Record<string, string | undefined>
  const environment = env.NODE_ENV
  env.NODE_ENV = 'development'
  try {
    const { GET } = await import('../../integrations/route.ts')
    const response = await GET(new Request('http://x/api/hovertrace/doctor-check'), { params: Promise.resolve({ id: 'doctor-check' }) })
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('x-hovertrace-version'), VERSION)
  } finally {
    if (environment === undefined) delete env.NODE_ENV
    else env.NODE_ENV = environment
  }

  const { hovertrace } = await import('../../integrations/vite.ts')
  type Middleware = (request: { url: string }, response: { statusCode: number; setHeader(name: string, value: string): void; end(body: string): void }, next: () => void) => void
  let middleware: Middleware | undefined
  const plugin = (hovertrace() as unknown as { configureServer?(server: unknown): void }[]).find((item) => item.configureServer)!
  assert.ok(plugin.configureServer)
  plugin.configureServer({ middlewares: { use: (handler: Middleware) => (middleware = handler) } })
  const headers: Record<string, string> = {}
  const response = { statusCode: 0, setHeader: (name: string, value: string) => (headers[name] = value), end() {} }
  middleware!({ url: '/api/hovertrace/doctor-check' }, response, () => assert.fail('should answer'))
  assert.equal(response.statusCode, 404)
  assert.equal(headers['x-hovertrace-version'], VERSION)
})

test('the CLI exits with 1 when there are problems', () => {
  const cli = join(import.meta.dirname, '../../cli.js')
  const run = (root: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' })
  const good = run(project(server({ dev: 'tsx --import hovertrace/register src/index.ts' })), 'doctor')
  assert.equal(good.status, 0, good.stdout)
  assert.match(good.stdout, /No problems found\./)
  const bad = run(project(server({ dev: 'tsx src/index.ts' })), 'doctor')
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /problem {2}The dev script does not load Hovertrace\.\n {11}Fix: Add --import hovertrace\/register/)
  assert.equal(run(project({}), 'doctor', '--url').status, 1)
  assert.match(run(project({}), 'doctor', '--url', 'localhost:1').stderr, /No package\.json/)
})
