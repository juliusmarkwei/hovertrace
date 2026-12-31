import { shared } from './shared.ts'

export interface CodeLocation {
  file: string
  label: string
  line: number
  source: string
}

export interface DatabaseQuery {
  /** Parameterized SQL, without parameter values. */
  sql: string
  durationMs: number
}

export interface DatabaseRead {
  kind: 'database'
  table: string
  column: string | null
  operation: string | null
  rowId: string | null
  value: string | null
  code: CodeLocation[]
  queries?: DatabaseQuery[]
}

export interface ResponseRead {
  kind: 'response'
  traceId: string
  /** Server to ask for the trace when it is not the page's own. */
  origin?: string
  source: string
  path: string
  code: CodeLocation[]
}

export interface MessageRead {
  kind: 'message'
  source: string
  path: string
  labels: string[]
  value: string | null
  receivedAt: number
  code: CodeLocation[]
  /** Content id of the message text, under which a traced server saved what it sent. */
  traceId?: string
  /** Server to ask for that trace when it is not the page's own. */
  origin?: string
}

export interface ServiceRead {
  kind: 'service'
  service: string
  method: string | null
  /** Path on the service, without its query string and with anything that looks like a key removed. */
  endpoint: string | null
  object: string | null
  field: string
  rowId: string | null
  value: string | null
  code: CodeLocation[]
}

export type Read = DatabaseRead | ResponseRead | MessageRead | ServiceRead
export type Trace = Record<string, Read[]>
export type Lookup = (key: string) => Read[]
export type Reads = Map<string, Read>

export interface Box<T> {
  value: T
  reads: Read[]
}

interface Frame {
  reads: Reads
  location: CodeLocation | undefined
  /** Arrays from a source, such as query results, that the calculation used. */
  arrays?: Set<unknown[]>
}

const MAX_MESSAGES = 100

const active = shared('active', () => ({ frame: null as Frame | null }))
const lookups = shared('lookups', () => new WeakMap<object, Lookup>())
const arrayReads = shared('arrayReads', () => new WeakMap<object, Read[]>())
const derivedReads = shared('derivedArrayReads', () => new WeakMap<object, Read[]>())
const assignments = shared('assigned', () => new WeakMap<object, Map<string, { value: unknown; reads: Read[] }>>())
const assignHooks = shared('assignHooks', () => new WeakMap<object, AssignHook>())
const unwrappers = shared('unwrappers', () => new Set<(value: object) => unknown>())

export type AssignHook = (key: string, operator: string, value: unknown, reads: Read[]) => void

/** Lets a framework's reactive wrappers, such as Vue's `reactive()` or Svelte's `$state`, be read as the object they wrap. */
export function addUnwrap(unwrap: (value: object) => unknown) {
  unwrappers.add(unwrap)
}

function unwrapped(target: object): object | undefined {
  for (const unwrap of unwrappers) {
    let raw: unknown
    try {
      raw = unwrap(target)
    } catch {
      continue
    }
    if (typeof raw !== 'object' || raw === null || raw === target) continue
    if (Array.isArray(raw) && untracked(() => (target as unknown[]).length !== raw.length)) return undefined
    return raw
  }
  return undefined
}

/** Keeps `target.key = value` for objects that are not plain, such as Vue refs. */
export function onAssign(target: object, hook: AssignHook) {
  assignHooks.set(target, hook)
}

function identity(read: Read): string {
  if (read.kind === 'message') return `${read.source}|${read.path}|${read.labels.join('|')}|${read.receivedAt}`
  if (read.kind === 'service') return `${read.service}|${read.method}|${read.endpoint}|${read.object}|${read.field}|${read.rowId}`
  return read.kind === 'database'
    ? `${read.table}|${read.column}|${read.operation}|${read.rowId}`
    : `${read.traceId}|${read.path}`
}

function addCode(existing: CodeLocation[], added: CodeLocation[]): CodeLocation[] {
  const seen = new Set(existing.map(({ label }) => label))
  return [...existing, ...added.filter(({ label }) => !seen.has(label))]
}

function add(target: Reads, reads: Iterable<Read>, location?: CodeLocation) {
  for (const read of reads) {
    const key = identity(read)
    const code = addCode(target.get(key)?.code ?? [], addCode(read.code, location ? [location] : []))
    target.set(key, { ...read, code })
  }
  const messages = [...target].filter(([, { kind }]) => kind === 'message')
  for (const [key] of messages.slice(0, Math.max(0, messages.length - MAX_MESSAGES))) target.delete(key)
}

export function merge(...groups: (Iterable<Read> | undefined)[]): Read[] {
  const reads: Reads = new Map()
  for (const group of groups) if (group) add(reads, group)
  return [...reads.values()]
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || '$$typeof' in value) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function isScalar(value: unknown): boolean {
  if (value === undefined || typeof value === 'function') return false
  if (typeof value !== 'object' || value === null) return true
  return !Array.isArray(value) && !isPlainObject(value) && !('then' in value) && !('$$typeof' in value)
}

export function absorb(reads: Iterable<Read> | undefined) {
  if (active.frame && reads) add(active.frame.reads, reads, active.frame.location)
}

function capture<T>(evaluate: () => T, location: CodeLocation | undefined): Box<T> & { arrays?: Set<unknown[]> } {
  const parent = active.frame
  const current: Frame = { reads: new Map(), location }
  active.frame = current
  try {
    const value = evaluate()
    return { value, reads: [...current.reads.values()], arrays: current.arrays }
  } finally {
    active.frame = parent
  }
}

export function isTracing(): boolean {
  return active.frame !== null
}

export function untracked<T>(evaluate: () => T): T {
  const parent = active.frame
  active.frame = null
  try {
    return evaluate()
  } finally {
    active.frame = parent
  }
}

function useArray(value: unknown) {
  if (!active.frame || typeof value !== 'object' || value === null) return
  const array = arrayReads.has(value) ? value : unwrapped(value)
  if (Array.isArray(array) && arrayReads.has(array)) (active.frame.arrays ??= new Set()).add(array)
}

/**
 * An array computed from one source array of the same length, such as `rows.map(...)`, keeps that source's row count.
 * Otherwise it keeps the values read while computing it, such as a filter's condition.
 */
function deriveArray(value: unknown[], reads: Read[], arrays: Set<unknown[]> | undefined) {
  if (arrayReads.has(value)) return
  const sources = [...(arrays ?? [])].filter((source) => source.length === value.length)
  if (sources.length === 1) arrayReads.set(value, arrayReads.get(sources[0]!)!)
  else if (reads.length > 0) derivedReads.set(value, merge(derivedReads.get(value), reads))
}

export function box<T>(evaluate: () => T, location: CodeLocation | undefined): Box<T> {
  const { value, reads, arrays } = capture(evaluate, location)
  if (Array.isArray(value)) deriveArray(value, reads, arrays)
  return { value, reads }
}

export function passthrough<T>(evaluate: () => T, location: CodeLocation | undefined): T {
  const { value, reads } = capture(evaluate, location)
  absorb(reads)
  return value
}

/** Evaluates an if condition, keeping its reads for the values set inside the branch. */
export function guard<T>(evaluate: () => T, location: CodeLocation | undefined): Box<T> {
  const result = capture(evaluate, location)
  absorb(result.reads)
  return result
}

export function reference<T>(value: T, reads: Read[] | undefined): T {
  if (isScalar(value)) absorb(reads)
  else useArray(value)
  return value
}

export function length(value: { length: number }): number {
  if (typeof value === 'object' && value !== null) absorb(getArrayReads(value))
  return value.length
}

function assignedReads(owner: object, key: string): Read[] | undefined {
  const entry = assignments.get(owner)?.get(key)
  if (!entry) return undefined
  const descriptor = Object.getOwnPropertyDescriptor(owner, key)
  return descriptor && 'value' in descriptor && Object.is(descriptor.value, entry.value) ? entry.reads : []
}

export function track<T extends object>(target: T, lookup: Lookup): T {
  const overwritten = new Set<string>()
  const current: Lookup = (key) => assignedReads(proxy, key) ?? (overwritten.has(key) ? [] : lookup(key))
  const proxy: T = new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key)
      if (active.frame && typeof key === 'string') {
        if (isScalar(value)) absorb(current(key))
        else useArray(value)
      }
      return value
    },
    set(object, key, value) {
      if (typeof key === 'string') overwritten.add(key)
      return Reflect.set(object, key, value)
    },
  })
  lookups.set(proxy, current)
  return proxy
}

export function setLookup(target: object, lookup: Lookup) {
  lookups.set(target, lookup)
}

export function getLookup(target: unknown): Lookup | undefined {
  if (typeof target !== 'object' || target === null) return undefined
  const lookup = lookups.get(target)
  if (lookup) return lookup
  if (assignments.has(target)) return (key) => assignedReads(target, key) ?? []
  const raw = unwrappers.size > 0 ? unwrapped(target) : undefined
  const inner = raw && lookups.get(raw)
  if (!raw || !inner) return undefined
  return (key) => (untracked(() => Object.is(Reflect.get(raw, key), Reflect.get(target, key))) ? inner(key) : [])
}

export function setArrayReads(target: object, reads: Read[]) {
  arrayReads.set(target, reads)
  derivedReads.delete(target)
}

/** Reads behind an array as a whole: its source, such as the query that returned it, or else what computed it. */
export function getArrayReads(target: object): Read[] | undefined {
  const reads = arrayReads.get(target) ?? derivedReads.get(target)
  if (reads || unwrappers.size === 0) return reads
  const raw = unwrapped(target)
  return raw && (arrayReads.get(raw) ?? derivedReads.get(raw))
}

/** Only the source of an array, not the values read while computing it, which say nothing about its rows once it leaves this process. */
export function getSourceReads(target: object): Read[] | undefined {
  const reads = arrayReads.get(target)
  if (reads || unwrappers.size === 0) return reads
  const raw = unwrapped(target)
  return raw && arrayReads.get(raw)
}

const OPERATORS: Record<string, (left: never, right: never) => unknown> = {
  '+=': (a: number, b: number) => a + b,
  '-=': (a: number, b: number) => a - b,
  '*=': (a: number, b: number) => a * b,
  '/=': (a: number, b: number) => a / b,
  '%=': (a: number, b: number) => a % b,
  '**=': (a: number, b: number) => a ** b,
  '<<=': (a: number, b: number) => a << b,
  '>>=': (a: number, b: number) => a >> b,
  '>>>=': (a: number, b: number) => a >>> b,
  '&=': (a: number, b: number) => a & b,
  '|=': (a: number, b: number) => a | b,
  '^=': (a: number, b: number) => a ^ b,
}

const isPrimitive = (value: unknown) => value === null || (typeof value !== 'object' && typeof value !== 'function' && typeof value !== 'symbol')

function isAssignable(target: unknown): target is object {
  if (Array.isArray(target)) return Object.getPrototypeOf(target) === Array.prototype
  return isPlainObject(target)
}

function stored(target: object, key: string, operator: string, right: unknown): { value: unknown } | undefined {
  if (operator === '=' || operator === '||=' || operator === '&&=' || operator === '??=') return { value: right }
  const left: unknown = Object.getOwnPropertyDescriptor(target, key)?.value
  if (!isPrimitive(left)) return undefined
  if (operator === '++' || operator === '--') {
    const step = typeof left === 'bigint' ? 1n : 1
    const start = typeof left === 'bigint' ? left : Number(left)
    return { value: operator === '++' ? (start as number) + (step as number) : (start as number) - (step as number) }
  }
  const apply = OPERATORS[operator]
  if (!apply || !isPrimitive(right)) return undefined
  try {
    return { value: apply(left as never, right as never) }
  } catch {
    return undefined
  }
}

function record(target: unknown, key: unknown, operator: string, right: unknown, reads: Read[]) {
  const hook = typeof target === 'object' && target !== null ? assignHooks.get(target) : undefined
  if (hook) {
    if (typeof key === 'string' || typeof key === 'number') hook(String(key), operator, right, reads)
    return
  }
  if ((typeof key !== 'string' && typeof key !== 'number') || key === '__proto__' || !isAssignable(target)) return
  const name = String(key)
  const descriptor = Object.getOwnPropertyDescriptor(target, name)
  if (descriptor && !('value' in descriptor)) return
  const known = assignments.get(target)
  const previous = operator === '=' ? [] : (getLookup(target)?.(name) ?? [])
  const next = stored(target, name, operator, right)
  const all = merge(previous, reads)
  if (!next || (all.length === 0 && !known?.has(name) && !lookups.has(target))) {
    known?.delete(name)
    return
  }
  const entries = known ?? new Map<string, { value: unknown; reads: Read[] }>()
  entries.set(name, { value: next.value, reads: all })
  assignments.set(target, entries)
}

/** Wraps the value of `target[key] = value`; the assignment itself stays in the app's code. */
export function assigned<T>(
  target: unknown,
  key: unknown,
  evaluate: () => T,
  location: CodeLocation | undefined,
  operator = '=',
  guard?: Read[],
): T {
  const { value, reads } = capture(evaluate, location)
  absorb(reads)
  record(target, key, operator, value, merge(guard, reads))
  return value
}

/** Runs just before `target[key]++` or `--`, which stays in the app's code. */
export function updated(target: unknown, key: unknown, operator: '++' | '--', guard?: Read[]) {
  record(target, key, operator, undefined, guard ?? [])
}

export function member<T>(target: Record<PropertyKey, T>, key: PropertyKey): T {
  const value = target[key]!
  if (active.frame && isScalar(value) && (typeof key === 'string' || typeof key === 'number') && !lookups.has(target)) {
    absorb(assignedReads(target, String(key)))
  }
  return value
}

export function from(source: unknown, ...path: string[]): Read[] {
  const key = path.at(-1)
  if (key === undefined) return []
  const owner = path.slice(0, -1).reduce<unknown>((value, part) => (value as Record<string, unknown> | null)?.[part], source)
  return getLookup(owner)?.(key) ?? []
}
