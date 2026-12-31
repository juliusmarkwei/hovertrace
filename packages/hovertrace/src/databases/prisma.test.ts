import assert from 'node:assert/strict'
import test from 'node:test'
import { prisma } from './prisma.ts'
import { settled } from '../tracing/promises.ts'
import { getArrayReads, getLookup, type Read } from '../tracing/reads.ts'

type Row = Record<string, unknown>
const tick = () => new Promise((done) => setTimeout(done, 1))
/** Prisma's batch $transaction reads each query's internal request instead of awaiting it, so `then` never runs. */
const REQUEST = Symbol('request')
const lazy = (start: () => Promise<unknown>) =>
  ({ [REQUEST]: start, then: (resolve?: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => start().then(resolve, reject) }) as PromiseLike<unknown>

function fakeClient() {
  const driver = {
    async queryRaw(query: { sql: string; args: unknown[] }) {
      await tick()
      return query
    },
    async startTransaction() {
      return { queryRaw: driver.queryRaw }
    },
  }
  const factory = { connect: async () => driver }
  let connection: Promise<typeof driver> | undefined
  const run = (sql: string, rows: unknown, queryable = () => (connection ??= factory.connect())) =>
    queryable().then((db) => db.queryRaw({ sql, args: ['secret-value'] })).then(() => rows)

  let batch: (() => void)[] | null = null
  const batched = (sql: string, row: Row) => {
    const result = new Promise((resolve) => {
      if (!batch) {
        batch = []
        process.nextTick(() => {
          const jobs = batch!
          batch = null
          for (const job of jobs) job()
        })
      }
      batch.push(() => void run(sql, row).then(resolve))
    })
    return result
  }

  const fields = [
    { name: 'id', kind: 'scalar', type: 'Int' },
    { name: 'status', kind: 'scalar', type: 'String', dbName: 'order_status' },
  ]
  return {
    _runtimeDataModel: { models: { Order: { dbName: 'orders', fields } } },
    _engineConfig: { adapter: factory },
    order: {
      findMany: ({ status }: { status: string }) => lazy(() => run(`SELECT id, order_status FROM orders WHERE order_status = $1 -- ${status}`, [{ id: 1, status }])),
      findUnique: ({ id }: { id: number }) => lazy(() => batched(`SELECT id FROM orders WHERE id = $1 -- ${id}`, { id, status: 'paid' })),
      findUniqueOrThrow: ({ id }: { id: number }) => lazy(() => batched(`SELECT id FROM orders WHERE id = $1 -- ${id}`, { id, status: 'paid' })),
      count: () => lazy(() => run('SELECT COUNT(*) FROM orders', 3)),
    },
    $executeRaw: () => lazy(() => run("UPDATE orders SET note = 'seen' WHERE id = 1042", 1)),
    $transaction: (work: unknown) =>
      Array.isArray(work)
        ? Promise.all(work.map((query) => (query as Record<symbol, () => Promise<unknown>>)[REQUEST]!()))
        : (work as (tx: unknown) => unknown)(undefined),
  }
}

const sqlOf = (reads: Read[] | undefined) =>
  (reads ?? []).flatMap((read) => (read.kind === 'database' ? (read.queries ?? []) : [])).map(({ sql }) => sql)
const sqlAt = (row: unknown, key: string) => sqlOf(getLookup(row)?.(key))

test('records the SQL of each Prisma query, not its parameter values', async () => {
  const client = prisma(fakeClient())
  const [paid, open] = (await Promise.all([client.order.findMany({ status: 'paid' }), client.order.findMany({ status: 'open' })])) as Row[][]
  assert.deepEqual(sqlAt(paid![0], 'status'), ['SELECT id, order_status FROM orders WHERE order_status = $1 -- paid'])
  assert.deepEqual(sqlAt(open![0], 'status'), ['SELECT id, order_status FROM orders WHERE order_status = $1 -- open'])
  assert.deepEqual(sqlOf(getArrayReads(paid!)), sqlAt(paid![0], 'status'))
  assert.doesNotMatch(JSON.stringify(getLookup(paid![0])?.('status')), /secret-value/)
  const read = getLookup(paid![0])?.('status')[0]
  assert.ok(read?.kind === 'database' && read.queries![0]!.durationMs > 0)
})

test('records the SQL of counts', async () => {
  const client = prisma(fakeClient())
  const promise = client.order.count()
  assert.equal(await promise, 3)
  assert.deepEqual(sqlOf(settled(promise)), ['SELECT COUNT(*) FROM orders'])
})

test('drops the SQL of findUnique calls that Prisma may have batched together', async () => {
  const client = prisma(fakeClient())
  const alone = (await client.order.findUnique({ id: 1 })) as Row
  assert.deepEqual(sqlAt(alone, 'status'), ['SELECT id FROM orders WHERE id = $1 -- 1'])
  const [first, second] = (await Promise.all([client.order.findUnique({ id: 2 }), client.order.findUnique({ id: 3 })])) as Row[]
  assert.deepEqual(sqlAt(first, 'status'), [])
  assert.deepEqual(sqlAt(second, 'status'), [])
  assert.equal(second!.status, 'paid')
})

test('leaves clients without a driver adapter working', async () => {
  const fake = fakeClient()
  const client = prisma({ ...fake, _engineConfig: undefined })
  const [row] = (await client.order.findMany({ status: 'paid' })) as Row[]
  assert.equal(row!.status, 'paid')
})

test('labels $queryRaw rows with the columns Postgres reports through the pg adapter', async () => {
  const catalog = [{ table_id: 200, column_id: 3, column_name: 'city', table_name: 'customers', schema_name: 'public', is_primary: false }]
  const pool = { totalCount: 1, query: async () => ({ rows: catalog }) }
  const adapter = {
    client: pool,
    async performIO() {
      await tick()
      return { rows: [['Lisbon', 2]], fields: [{ name: 'city', tableID: 200, columnID: 3 }, { name: 'n', tableID: 0, columnID: 0 }] }
    },
    async queryRaw(this: { performIO: () => Promise<unknown> }) {
      await this.performIO()
      return {}
    },
  }
  let connection: Promise<typeof adapter> | undefined
  const fake = {
    _runtimeDataModel: { models: {} },
    _engineConfig: { adapter: { connect: async () => adapter } },
    $queryRaw: () =>
      lazy(() => (connection ??= _engineConfig.adapter.connect()).then((db) => db.queryRaw()).then(() => [{ city: 'Lisbon', n: 2 }])),
  }
  const { _engineConfig } = fake
  const client = prisma(fake)
  const [row] = (await client.$queryRaw()) as Row[]
  const describe = (key: string) => getLookup(row)?.(key).map((read) => (read.kind === 'database' ? `${read.table}.${read.column}` : ''))
  assert.deepEqual(describe('city'), ['customers.city'])
  assert.deepEqual(describe('n'), ['raw SQL.n'])
  assert.deepEqual(row, { city: 'Lisbon', n: 2 })
})

test('labels values from a batch $transaction like standalone queries', async () => {
  const client = prisma(fakeClient())
  const [order] = (await client.$transaction([client.order.findUniqueOrThrow({ id: 1042 })])) as Row[]
  assert.equal(order!.status, 'paid')
  const read = getLookup(order)?.('status')[0]
  assert.ok(read?.kind === 'database' && read.table === 'orders' && read.column === 'order_status' && read.rowId === '1042')
  assert.deepEqual(sqlAt(order, 'status'), ['SELECT id FROM orders WHERE id = $1 -- 1042'])
})

test('labels every value in a batch $transaction, dropping SQL it cannot attribute', async () => {
  const client = prisma(fakeClient())
  const [rows, order, count] = (await client.$transaction([
    client.order.findMany({ status: 'paid' }),
    client.order.findUniqueOrThrow({ id: 1042 }),
    client.order.count(),
  ])) as [Row[], Row, number]
  assert.equal(rows[0]!.status, 'paid')
  assert.equal(order.status, 'paid')
  assert.equal(count, 3)
  for (const row of [rows[0], order]) {
    const read = getLookup(row)?.('status')[0]
    assert.ok(read?.kind === 'database' && read.table === 'orders' && read.column === 'order_status')
    assert.deepEqual(sqlAt(row, 'status'), [])
  }
})

test('records the SQL of a count in a batch $transaction on its own', async () => {
  const client = prisma(fakeClient())
  const promise = client.$transaction([client.order.count()])
  assert.deepEqual(await promise, [3])
  assert.deepEqual(sqlOf(settled(promise, '0')), ['SELECT COUNT(*) FROM orders'])
})

test('passes a failed batch $transaction through unchanged', async () => {
  const fake = fakeClient()
  const failure = new Error('transaction failed')
  const client = prisma({ ...fake, $transaction: (_work: unknown) => Promise.reject(failure) })
  await assert.rejects(client.$transaction([client.order.findUniqueOrThrow({ id: 1042 })]), failure)
})

test('drops the SQL of a traced query batched with an untraced one', async () => {
  const client = prisma(fakeClient())
  const [order, updated] = (await client.$transaction([
    client.order.findUniqueOrThrow({ id: 1042 }),
    client.$executeRaw(),
  ])) as [Row, number]
  assert.equal(order.status, 'paid')
  assert.equal(updated, 1)
  const read = getLookup(order)?.('status')[0]
  assert.ok(read?.kind === 'database' && read.table === 'orders' && read.column === 'order_status' && read.rowId === '1042')
  assert.deepEqual(sqlAt(order, 'status'), [])
})
