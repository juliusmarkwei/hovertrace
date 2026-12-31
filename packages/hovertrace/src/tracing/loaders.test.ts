import assert from 'node:assert/strict'
import test from 'node:test'
import ts from 'typescript'
import { getLookup, track, type DatabaseRead, type Read, type Trace } from './reads.ts'
import * as element from './element.ts'
import * as runtime from './runtime.ts'
import { contentId, load } from './store.ts'
import { instrument } from '../transform/index.ts'

type Module = Record<'loader' | 'read' | 'Order', (...args: never[]) => unknown>

function row<T extends Record<string, unknown>>(table: string, value: T): T {
  return track(value, (column): DatabaseRead[] => [
    { kind: 'database', table, column, operation: null, rowId: String(value.id), value: String(value[column]), code: [] },
  ])
}

function compile(source: string, modules: Record<string, unknown> = {}, file = '/app/routes/order.tsx'): Module {
  const { outputText } = ts.transpileModule(instrument(source, file, '/app'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const exports = {} as Module
  const require = (name: string) => modules[name] ?? (name === 'hovertrace/element' ? element : runtime)
  new Function('exports', 'require', outputText)(exports, require)
  return exports
}

const describe = (reads: Read[]) =>
  reads.map((read) => (read.kind === 'database' ? `${read.table}.${read.column}` : read.kind === 'service' ? `service:${read.field}` : `${read.kind}:${read.path}`)).sort()

const columns = (value: unknown, key: string) => describe(getLookup(value)?.(key) ?? [])

function saved(value: unknown): Trace {
  const entry = load(contentId(value)!)
  assert.ok(entry && !Array.isArray(entry), 'no trace saved for this content')
  return entry
}

function asBrowser<T>(run: () => T): T {
  const scope = globalThis as { window?: unknown }
  scope.window = globalThis
  try {
    return run()
  } finally {
    delete scope.window
  }
}

const order = () => row('orders', { id: 1042, status: 'paid', shippingCents: 650 })

test('saves what a React Router loader returns by content', async () => {
  const { loader } = compile(`
    export async function loader({ order }: any) {
      const totalCents = order.shippingCents + 100
      return { status: order.status, totalCents }
    }`)
  const result = await loader({ order: order() } as never)
  assert.deepEqual({ ...(result as object) }, { status: 'paid', totalCents: 750 })
  const trace = saved(result)
  assert.deepEqual(describe(trace.totalCents!), ['orders.shippingCents'])
  assert.deepEqual(describe(trace.status!), ['orders.status'])
})

test('saves loaders written as arrow functions or returning a query', async () => {
  const query = { status: 'open', id: 7 }
  const { loader } = compile(`export const loader = ({ find }: any) => find()`)
  const result = await loader({ find: () => Promise.resolve(row('orders', query)) } as never)
  assert.deepEqual(describe(saved(result).status!), ['orders.status'])
})

test('saves the data inside a React Router data() result', async () => {
  const { loader } = compile(`export async function loader({ order }: any) { return wrap({ status: order.status }) }
    const wrap = (data: unknown) => ({ type: 'DataWithResponseInit', data, init: { headers: {} } })`)
  const result = (await loader({ order: order() } as never)) as { data: unknown }
  assert.deepEqual(describe(saved(result.data).status!), ['orders.status'])
})

test('saves what a TanStack Start server function returns', async () => {
  let handler: (() => unknown) | undefined
  const chain = { validator: () => chain, handler: (fn: () => unknown) => ((handler = fn), chain) }
  compile(
    `import { createServerFn } from '@tanstack/react-start'
    export const getOrder = createServerFn({ method: 'GET' }).validator((id: number) => id).handler(async () => {
      const row = await find()
      return { city: row.status }
    })
    const find = async () => (globalThis as any).currentOrder`,
    { '@tanstack/react-start': { createServerFn: () => chain } },
    '/app/server/orders.ts',
  )
  ;(globalThis as { currentOrder?: unknown }).currentOrder = row('orders', { id: 9, status: 'shipped' })
  const result = await handler!()
  assert.deepEqual(describe(saved(result).city!), ['orders.status'])
})

test('reads loader data as the content the loader sent, on the server and in the browser', async () => {
  const { loader, read } = compile(
    `import { useLoaderData } from 'react-router'
    export const loader = ({ order }: any) => ({ status: order.status })
    export function read() {
      const data = useLoaderData()
      return { shown: data.status }
    }`,
    { 'react-router': { useLoaderData: () => (globalThis as { loaderData?: unknown }).loaderData } },
  )
  const sent = await loader({ order: order() } as never)
  ;(globalThis as { loaderData?: unknown }).loaderData = sent
  const server = read() as { shown: string }
  assert.deepEqual(columns(server, 'shown'), ['response:status'])

  ;(globalThis as { loaderData?: unknown }).loaderData = structuredClone({ ...(sent as object) })
  const browser = asBrowser(() => read()) as { shown: string }
  assert.deepEqual(columns(browser, 'shown'), ['response:status'])
  assert.equal(server.shown, 'paid')
})

test('reads loaderData from React Router route component props', () => {
  const { Order } = compile(`export default function Order({ loaderData }: any) { return { shown: loaderData.status } }
    export { Order }`)
  const loaderData = { status: 'open', id: 3 }
  runtime.sent(row('orders', loaderData))
  const props = { params: {}, loaderData: structuredClone(loaderData), actionData: undefined, matches: [] }
  const result = asBrowser(() => Order(props as never)) as { shown: string }
  assert.equal(result.shown, 'open')
  assert.deepEqual(columns(result, 'shown'), ['response:status'])
})

test('wraps useLoaderData only from routers it knows', () => {
  const wrapped = (source: string) => instrument(source, '/app/routes/a.tsx', '/app').includes('_inspect.loaded(')
  assert.ok(wrapped(`import { createFileRoute } from '@tanstack/react-router'\nexport const Route = createFileRoute('/')({})\nexport function A() { const data = Route.useLoaderData(); return data }`))
  assert.ok(wrapped(`import { useLoaderData } from 'react-router'\nexport function A() { return useLoaderData() }`))
  assert.ok(!wrapped(`import { useLoaderData } from './mine'\nexport function A() { return useLoaderData() }`))
  assert.ok(!wrapped(`export function A(Route: any) { return Route.useLoaderData() }`))
  const served = (source: string) => instrument(source, '/app/a.ts', '/app').includes('_inspect.served(')
  assert.ok(!served(`export async function load() { return { a: 1 } }`))
  assert.ok(!served(`import { createServerFn } from './mine'\nexport const f = createServerFn().handler(async () => ({ a: 1 }))`))
})

test('leaves loader data that is not an object or array alone', () => {
  assert.equal(runtime.loaded('text'), 'text')
  const date = new Date(0)
  assert.equal(runtime.loaded(date), date)
  assert.equal(runtime.loaded(undefined), undefined)
})
