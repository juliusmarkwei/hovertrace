import assert from 'node:assert/strict'
import test from 'node:test'
import { gql } from '@apollo/client'
import { InMemoryCache } from '@apollo/client/cache'
import { QueryClient, replaceEqualDeep } from '@tanstack/query-core'
import SuperJSON from 'superjson'
import { apolloCache, queryClient, superjson } from './clients.ts'
import { adopt, carry, remember } from './content.ts'
import { mark } from './objects.ts'
import { getArrayReads, getLookup, track, type DatabaseRead, type Read } from './reads.ts'

const describe = (reads: Read[] | undefined) =>
  (reads ?? []).map((read) => (read.kind === 'database' ? `${read.table}.${read.column}` : read.kind === 'service' ? `service:${read.field}` : `${read.kind}:${read.path}`)).sort()
const reads = (value: unknown, key: string) => describe(getLookup(value)?.(key))

function response<T>(body: T, source = '/api/order', traceId = 'content-test'): T {
  const result = mark(structuredClone(body), (path) => [{ kind: 'response', traceId, source, path, code: [] }])
  remember(result, source)
  return result
}

function row<T extends Record<string, unknown>>(table: string, value: T): T {
  return track(value, (column): DatabaseRead[] => [
    { kind: 'database', table, column, operation: null, rowId: String(value.id), value: String(value[column]), code: [] },
  ])
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

test('recognises a frozen copy of a response by its content, whatever the key order', () => {
  response({ order: { id: 'o-1', status: 'paid', items: [{ id: 'i-1', name: 'Desk lamp' }] } })
  const copy = deepFreeze({ order: { status: 'paid', items: [{ name: 'Desk lamp', id: 'i-1' }], id: 'o-1' } })
  const adopted = adopt(copy)
  assert.notEqual(adopted, copy)
  assert.deepEqual(adopted, copy)
  assert.ok(Object.isFrozen(adopted) && Object.isFrozen(adopted.order.items[0]))
  assert.deepEqual(reads(adopted.order, 'status'), ['response:order.status'])
  assert.deepEqual(reads(adopted.order.items[0], 'name'), ['response:order.items[0].name'])
  assert.deepEqual(describe(getArrayReads(adopted.order.items)), ['response:order.items'])
  assert.equal(adopt(copy), adopted, 'the same input gives the same copy')
})

test('keeps unknown parts as they are and only copies what holds a match', () => {
  response({ customer: { id: 'c-7', fullName: 'Maya Chen' } }, '/api/customer')
  const untouched = deepFreeze({ note: 'written here' })
  const copy = deepFreeze({ customer: { fullName: 'Maya Chen', id: 'c-7' }, extra: untouched })
  const adopted = adopt(copy)
  assert.equal(adopted.extra, untouched)
  assert.deepEqual(reads(adopted.customer, 'fullName'), ['response:customer.fullName'])
  assert.equal(getLookup(adopted), undefined)
})

test('shows nothing for content that arrived through two different requests, or that can change', () => {
  response({ shared: { id: 's-1', label: 'same everywhere' } }, '/api/first')
  response({ shared: { id: 's-1', label: 'same everywhere' } }, '/api/second')
  const copy = deepFreeze({ id: 's-1', label: 'same everywhere' })
  assert.equal(adopt(copy), copy)
  response({ id: 'm-1', label: 'mutable' })
  const mutable = { id: 'm-1', label: 'mutable' }
  assert.equal(adopt(mutable), mutable)
})

test('carries traces onto objects a library has just copied, leaving earlier objects alone', () => {
  const earlier = { status: 'open', items: [{ id: 1, name: 'Desk lamp' }], plain: { id: 9 } }
  const next = response({ status: 'paid', items: [{ id: 1, name: 'Desk lamp' }], plain: { id: 9 } })
  const shared = replaceEqualDeep(earlier, next)
  const result = carry(shared, next, earlier)
  assert.equal(result.items, earlier.items)
  assert.equal(result.plain, earlier.plain)
  assert.equal(getLookup(earlier.plain), undefined)
  assert.deepEqual(reads(result, 'status'), ['response:status'])
  assert.deepEqual({ ...result }, { ...shared })
})

test('TanStack Query keeps the trace of data copied by structural sharing, and what it shares', async () => {
  const client = queryClient(new QueryClient(), replaceEqualDeep)
  let fetches = 0
  const queryFn = async () => {
    fetches++
    return response({ status: 'paid', requests: fetches, customer: { id: 7, fullName: 'Maya Chen' } }, '/api/basket', `content-${fetches}`)
  }
  const first = await client.fetchQuery({ queryKey: ['basket'], queryFn })
  await client.refetchQueries({ queryKey: ['basket'] })
  const second = client.getQueryData<typeof first>(['basket'])!
  assert.notEqual(second, first)
  assert.equal(second.customer, first.customer, 'unchanged objects are still shared')
  assert.equal(second.requests, 2)
  assert.deepEqual(reads(second, 'status'), ['response:status'])
  assert.equal(getLookup(second)!('status')[0]!.kind === 'response' && (getLookup(second)!('status')[0] as { traceId: string }).traceId, 'content-2')
})

test('TanStack Query keeps a structural sharing setting of its own', () => {
  const own = () => undefined
  const client = queryClient(new QueryClient({ defaultOptions: { queries: { structuralSharing: own } } }), replaceEqualDeep)
  assert.equal(client.getDefaultOptions().queries?.structuralSharing, own)
  const off = queryClient(new QueryClient({ defaultOptions: { queries: { structuralSharing: false } } }), replaceEqualDeep)
  assert.equal(off.getDefaultOptions().queries?.structuralSharing, false)
})

test('Apollo Client results rebuilt by the normalized cache keep the response trace', () => {
  const query = gql`
    query Order {
      order {
        id
        status
        customer {
          id
          fullName
        }
      }
    }
  `
  const body = {
    data: { order: { id: '1042', status: 'paid', customer: { id: '7', fullName: 'Maya Chen', __typename: 'Customer' }, __typename: 'Order' } },
  }
  const received = response(body, '/graphql', 'content-graphql')
  const cache = apolloCache(new InMemoryCache())
  cache.writeQuery({ query, data: received.data })
  const read = cache.readQuery<typeof body.data>({ query })!
  assert.deepEqual(reads(read.order, 'status'), ['response:data.order.status'])
  assert.deepEqual(reads(read.order.customer, 'fullName'), ['response:data.order.customer.fullName'])
  assert.equal(cache.readQuery({ query }), read)
  const diff = cache.diff<typeof body.data>({ query, optimistic: false })
  assert.equal(diff.result, read)
  assert.equal(diff.complete, true)
})

test('superjson keeps traces through serialize and deserialize', () => {
  const transformer = superjson(SuperJSON)
  assert.equal(superjson(SuperJSON), transformer)
  const order = row('orders', { id: 1043, status: 'open', loadedAt: new Date(0) })
  const payload = transformer.serialize({ order })
  assert.deepEqual(reads((payload.json as { order: unknown }).order, 'status'), ['orders.status'])
  const sent = response(JSON.parse(JSON.stringify(payload)) as typeof payload, '/trpc')
  const value = transformer.deserialize<{ order: typeof order }>(sent)
  assert.ok(value.order.loadedAt instanceof Date)
  assert.deepEqual(reads(value.order, 'status'), ['response:json.order.status'])
  assert.deepEqual(reads(value.order, 'loadedAt'), ['response:json.order.loadedAt'])
  assert.equal(transformer.stringify({ a: 1 }), SuperJSON.stringify({ a: 1 }))
})
