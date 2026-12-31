import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { probe } from '../../setup/doctor/live.ts'
import { textId } from '../../tracing/store.ts'
import { VERSION } from '../../version.ts'

const pkg = resolve(import.meta.dirname, '../../..')
const tsx = join(dirname(createRequire(import.meta.url).resolve('tsx/package.json')), 'dist/cli.mjs')
const RUNNERS = {
  native: [process.execPath, '--experimental-strip-types', '--no-warnings'],
  tsx: [process.execPath, tsx],
}

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'hovertrace-node-'))
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  mkdirSync(join(root, 'node_modules'))
  symlinkSync(pkg, join(root, 'node_modules/hovertrace'), 'dir')
  return root
}

function run(runner: keyof typeof RUNNERS, root: string, entry: string, env: Record<string, string> = {}) {
  const [command, ...args] = RUNNERS[runner]
  const result = spawnSync(command!, [...args, '--import', 'hovertrace/register', entry], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'development', ...env },
  })
  assert.equal(result.status, 0, result.stderr)
  return { output: JSON.parse(result.stdout.trim().split('\n').at(-1)!) as Record<string, unknown>, stderr: result.stderr }
}

const LIB = `export const line = (): number => Number(new Error().stack!.split('\\n')[1]!.match(/:(\\d+):\\d+\\)?$/)![1])
export enum Size { Small = 'S' }
export default function label(size: Size): string {
  return 'size ' + size
}
`
const MAIN = `import label, { line, Size } from './lib.ts'
console.log(JSON.stringify({ label: label(Size.Small), line: line(), traced: String(label).includes('_inspect'), here: HERE }))
`
const esm = () =>
  project({ 'package.json': '{"type":"module"}', 'lib.ts': LIB, 'main.ts': MAIN.replace('HERE', 'typeof import.meta.dirname') })
const cjs = () =>
  project({
    'package.json': '{}',
    'lib.cts': LIB.replace(/export enum[^\n]*\n/, 'const Size = { Small: "S" } as const\nexport { Size }\n').replace('(size: Size)', '(size: string)'),
    'main.cts': MAIN.replace("'./lib.ts'", "'./lib.cts'").replace('HERE', 'typeof __dirname'),
  })

for (const runner of ['native', 'tsx'] as const) {
  test(`traces an ES module project run with ${runner}`, () => {
    assert.deepEqual(run(runner, esm(), 'main.ts').output, { label: 'size S', line: 1, traced: true, here: 'string' })
  })

  test(`traces a CommonJS project run with ${runner}`, () => {
    assert.deepEqual(run(runner, cjs(), 'main.cts').output, { label: 'size S', line: 1, traced: true, here: 'string' })
  })
}

test('stays off in production', () => {
  const { output, stderr } = run('tsx', esm(), 'main.ts', { NODE_ENV: 'production' })
  assert.equal(output.traced, false)
  assert.match(stderr, /Hovertrace is off/)
})

test('runs a file it cannot compile without tracing it', () => {
  const root = project({
    'package.json': '{"type":"module"}',
    'tsconfig.json': '{"compilerOptions":{"experimentalDecorators":true}}',
    'main.ts': 'const seal = (target: Function) => void Object.seal(target)\n@seal class Shop {}\nconsole.log(JSON.stringify({ sealed: Object.isSealed(Shop) }))\n',
  })
  assert.deepEqual(run('tsx', root, 'main.ts').output, { sealed: true })
})

test('serves traces to the backend itself and to pages on localhost only', async () => {
  const root = project({
    'package.json': '{"type":"module"}',
    'main.ts': `import { createServer } from 'node:http'
createServer((_request, response) => response.end('app')).listen(0, '127.0.0.1', function (this: any) {
  console.log(JSON.stringify({ port: this.address().port }))
})
`,
  })
  const [command, ...args] = RUNNERS.tsx
  const server = spawn(command!, [...args, '--import', 'hovertrace/register', 'main.ts'], { cwd: root, env: { ...process.env, NODE_ENV: 'development' } })
  try {
    const port = await new Promise<number>((done) => server.stdout.on('data', (chunk) => done(JSON.parse(String(chunk)).port)))
    const url = `http://127.0.0.1:${port}/api/hovertrace/${textId('{"a":1}')}`
    const local = await fetch(url, { headers: { origin: 'http://localhost:5173' } })
    assert.equal(local.status, 200)
    assert.deepEqual(await local.json(), [])
    assert.equal(local.headers.get('access-control-allow-origin'), 'http://localhost:5173')
    assert.equal(local.headers.get('x-hovertrace-version'), VERSION)
    assert.deepEqual(await probe(`http://127.0.0.1:${port}`), { result: 'traced', version: VERSION })
    const other = await fetch(url, { headers: { origin: 'https://example.com' } })
    assert.equal(other.headers.get('access-control-allow-origin'), null)
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/hovertrace/unknown`)).status, 404)
    assert.equal(await (await fetch(`http://127.0.0.1:${port}/products`)).text(), 'app')
  } finally {
    server.kill()
  }
})

test('labels JSON a traced server fetched from an outside API, without its query string', async () => {
  const root = project({
    'package.json': '{"type":"module"}',
    'main.ts': `import { createServer } from 'node:http'
const upstream = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'cus_1', object: 'customer', city: 'Lisbon' }))
})
upstream.listen(0, '127.0.0.1', () => {
  const api = 'http://127.0.0.1:' + (upstream.address() as any).port
  createServer(async (_request, response) => {
    const customer = await (await fetch(api + '/v1/customers/cus_1?key=secret')).json()
    response.end(JSON.stringify({ city: customer.city }))
  }).listen(0, '127.0.0.1', function (this: any) {
    console.log(JSON.stringify({ port: this.address().port, upstream: api }))
  })
})
`,
  })
  const [command, ...args] = RUNNERS.tsx
  const server = spawn(command!, [...args, '--import', 'hovertrace/register', 'main.ts'], { cwd: root, env: { ...process.env, NODE_ENV: 'development' } })
  try {
    const { port, upstream } = await new Promise<{ port: number; upstream: string }>((done) => server.stdout.on('data', (chunk) => done(JSON.parse(String(chunk)))))
    const body = await (await fetch(`http://127.0.0.1:${port}/`)).text()
    assert.equal(body, '{"city":"Lisbon"}')
    const trace = (await (await fetch(`http://127.0.0.1:${port}/api/hovertrace/${textId(body)}`)).json()) as { city: [{ code: unknown[] }] }
    assert.deepEqual(trace, {
      city: [{
        kind: 'service', service: new URL(upstream).host, method: 'GET', endpoint: '/v1/customers/cus_1', object: null, field: 'city',
        rowId: 'cus_1', value: 'Lisbon', code: trace.city[0].code,
      }],
    })
    assert.ok(trace.city[0].code.length > 0)
  } finally {
    server.kill()
  }
})
