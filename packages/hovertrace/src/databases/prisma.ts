import { catalogOf, isFieldList, traceFieldRows, type Catalog } from './catalog.ts'
import {
  databaseRead, display, ignoreQueries, queryLog, recordFields, recordQuery, replaceMethod, timed, traceRawRows, trackJson, withQueryLog,
  type QueryLog,
} from './database.ts'
import { untracedQuery } from './pg.ts'
import { promises, settled, throughCallback } from '../tracing/promises.ts'
import { isPlainObject, setArrayReads, track, type DatabaseQuery } from '../tracing/reads.ts'
import { shared } from '../tracing/shared.ts'

interface Field {
  name: string
  kind: string
  type: string
  dbName?: string | null
}

interface Model {
  dbName: string | null
  fields: Field[]
}

type Models = Record<string, Model>

const AGGREGATES = new Set(['_sum', '_avg', '_min', '_max', '_count'])
const BATCHED = new Set(['findUnique', 'findUniqueOrThrow'])

const traced = shared('prismaAdapters', () => new WeakSet<object>())
const batchable = shared('prismaBatchable', () => new Set<QueryLog>())

function createWrapper(models: Models) {
  const tableOf = (name: string) => models[name]?.dbName ?? name

  function aggregate(value: Record<string, unknown>, name: string, operation: string, queries: DatabaseQuery[]): object {
    const fields = new Map(models[name]?.fields.map((field) => [field.name, field]))
    return track(value, (key) => {
      const field = fields.get(key)
      const table = field?.kind === 'object' ? tableOf(field.type) : tableOf(name)
      const column = field?.kind === 'object' || key === '_all' ? null : (field?.dbName ?? key)
      return [databaseRead(table, { column, operation, value: display(value[key]) }, queries)]
    })
  }

  return function wrap(value: unknown, name: string, queries: DatabaseQuery[]): unknown {
    if (Array.isArray(value)) {
      const rows = value.map((item) => wrap(item, name, queries))
      setArrayReads(rows, [databaseRead(tableOf(name), { operation: 'rows', value: String(rows.length) }, queries)])
      return rows
    }
    if (!isPlainObject(value)) return value
    const fields = new Map(models[name]?.fields.map((field) => [field.name, field]))
    const row = Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        const field = fields.get(key)
        if (field?.kind === 'object') return [key, wrap(item, field.type, queries)]
        if (AGGREGATES.has(key) && isPlainObject(item)) return [key, aggregate(item, name, key.slice(1), queries)]
        if (!field || typeof item !== 'object' || item === null) return [key, item]
        const read = { column: field.dbName ?? key, rowId: display(value.id) }
        return [key, trackJson(item, (nested) => [databaseRead(tableOf(name), { ...read, value: display(nested) }, queries)])]
      }),
    )
    return track(row, (key) => {
      const field = fields.get(key)
      if (!field) return []
      const read = { column: field.dbName ?? key, rowId: display(row.id), value: display(row[key]) }
      return [databaseRead(tableOf(name), read, queries)]
    })
  }
}

interface PrismaLike {
  _runtimeDataModel: { models: Models }
  _engineConfig?: { adapter?: unknown }
}

type Callable = (...args: unknown[]) => unknown

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

function catalogFor(queryable: object): Catalog | null {
  const { client } = queryable as { client?: unknown }
  if (!isObject(client) || !('totalCount' in client)) return null
  const run = untracedQuery(client)
  return run ? catalogOf(client, run) : null
}

function traceQueryable<T>(queryable: T, catalog: Catalog | null = null): T {
  if (!isObject(queryable) || traced.has(queryable)) return queryable
  traced.add(queryable)
  for (const method of ['queryRaw', 'executeRaw']) {
    replaceMethod(queryable, method, (run) => (query: { sql?: unknown }, ...rest: unknown[]) =>
      timed(() => run(query, ...rest), (result, durationMs) => (recordQuery(query?.sql, durationMs), result)),
    )
  }
  if (catalog) {
    replaceMethod(queryable, 'performIO', (run) => (...args: unknown[]) =>
      timed(() => run(...args), (result) => {
        const { fields } = (isObject(result) ? result : {}) as { fields?: unknown }
        if (isFieldList(fields)) recordFields(fields, catalog)
        return result
      }),
    )
  }
  replaceMethod(queryable, 'startTransaction', (start) => async (...args: unknown[]) => traceQueryable(await start(...args), catalog))
  return queryable
}

function traceRaw(rows: unknown, log: QueryLog): unknown {
  const { raw } = log
  if (!raw || !Array.isArray(rows) || rows.length === 0) return traceRawRows(rows, log.queries)
  return raw.catalog.origins(raw.fields).then(
    (origins) => (traceFieldRows(rows, raw.fields, origins, log.queries), rows),
    () => traceRawRows(rows, log.queries),
  )
}

function traceAdapter(factory: unknown) {
  if (!isObject(factory) || traced.has(factory)) return
  traced.add(factory)
  replaceMethod(factory, 'connect', (connect) => async (...args: unknown[]) => {
    const adapter: unknown = await connect(...args)
    return isObject(adapter) ? traceQueryable(adapter, catalogFor(adapter)) : adapter
  })
}

/**
 * Prisma runs `findUnique` calls made in the same tick, and every query of an interactive transaction, as one batch in
 * the async context of whichever call came first. Their SQL is kept only when no other such call overlapped them.
 */
function observe(log: QueryLog, batched: boolean, start: () => Promise<unknown>): Promise<unknown> {
  if (!batched) return withQueryLog(log, start)
  if (batchable.size > 0) {
    for (const other of batchable) ignoreQueries(other)
    ignoreQueries(log)
  }
  batchable.add(log)
  const done = () => batchable.delete(log)
  const promise = withQueryLog(log, start)
  promise.then(done, done)
  return promise
}

interface TracedQuery {
  /** The query Prisma itself must receive; a batch $transaction reads its internal request, bypassing `then`. */
  original: object
  label: (value: unknown) => unknown
  log: QueryLog
}

const tracedQueries = shared('prismaTracedQueries', () => new WeakMap<object, TracedQuery>())

function wrapPromise(promise: object, wrap: (value: unknown) => unknown, log: QueryLog, batched: boolean): object {
  let started: Promise<unknown> | undefined
  const wrapped = new Proxy(promise, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key)
      if (typeof member !== 'function') return member
      if (key !== 'then') return member.bind(target)
      return (resolve?: Callable, reject?: Callable) => {
        started ??= observe(log, batched, () => (target as Promise<unknown>).then(wrap))
        return started.then(resolve, reject)
      }
    },
  })
  tracedQueries.set(wrapped, { original: promise, label: wrap, log })
  return wrapped
}

/**
 * A batch $transaction([...]) executes each query's internal request itself, so the labelling in `then` never runs.
 * Hand Prisma the original queries and label each result the way awaiting it on its own would have. SQL is kept
 * only for a batch holding a single query: with companions, traced or not (a raw $executeRaw is unwrapped), a
 * statement cannot be attributed to one query, so it is dropped, as for batched findUnique.
 */
function batchTransaction(member: Callable, target: object, work: unknown[], options: unknown[]): unknown {
  const queries = work.map((query) => (isObject(query) ? tracedQueries.get(query) : undefined))
  const traced = queries.filter((query): query is TracedQuery => query !== undefined)
  if (traced.length === 0) return member.call(target, work, ...options)
  const originals = work.map((query, index) => queries[index]?.original ?? query)
  const start = () => member.call(target, originals, ...options) as Promise<unknown>
  const running =
    traced.length === 1 && work.length === 1
      ? observe(traced[0]!.log, true, start)
      : (traced.forEach((query) => ignoreQueries(query.log)), withQueryLog(queryLog(), start))
  const result = running.then((results) =>
    Array.isArray(results) ? results.map((value, index) => queries[index]?.label(value) ?? value) : results,
  )
  promises.set(result, (index) => (index === undefined ? [] : settled(work[Number(index)])))
  return result
}

function wrapClient<T extends object>(client: T, models: Models, transaction = false): T {
  const wrap = createWrapper(models)
  const names = new Map(Object.keys(models).map((name) => [name[0]!.toLowerCase() + name.slice(1), name]))

  const wrapDelegate = (delegate: object, name: string) =>
    new Proxy(delegate, {
      get(methods, operation) {
        const method: unknown = Reflect.get(methods, operation)
        if (typeof method !== 'function' || typeof operation !== 'string' || operation.startsWith('$')) return method
        return (...args: unknown[]) => {
          const log = queryLog()
          const batched = transaction || BATCHED.has(operation)
          const promise = wrapPromise(method.apply(methods, args) as object, (value) => wrap(value, name, log.queries), log, batched)
          if (operation === 'count') {
            promises.set(promise, () => [databaseRead(models[name]?.dbName ?? name, { operation }, log.queries)])
          }
          return promise
        }
      },
    })

  return new Proxy(client, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key)
      if (key === '$extends' && typeof member === 'function') {
        return (extension: unknown) => wrapClient(member.call(target, extension) as object, models, transaction)
      }
      if ((key === '$queryRaw' || key === '$queryRawUnsafe') && typeof member === 'function') {
        return (...args: unknown[]) => {
          const log = queryLog()
          return wrapPromise(member.apply(target, args) as object, (rows) => traceRaw(rows, log), log, transaction)
        }
      }
      if (key === '$transaction' && typeof member === 'function') {
        return (work: unknown, ...options: unknown[]) =>
          typeof work === 'function'
            ? throughCallback((inner: object) => work(wrapClient(inner, models, true)), (traced) => member.call(target, traced, ...options))
            : Array.isArray(work)
              ? batchTransaction(member as Callable, target, work, options)
              : member.call(target, work, ...options)
      }
      const name = typeof key === 'string' ? names.get(key) : undefined
      return name && typeof member === 'object' && member !== null ? wrapDelegate(member, name) : member
    },
  })
}

export function prisma<T extends object>(client: T): T {
  const internals = client as T & PrismaLike
  traceAdapter(internals._engineConfig?.adapter)
  return wrapClient(client, internals._runtimeDataModel.models)
}
