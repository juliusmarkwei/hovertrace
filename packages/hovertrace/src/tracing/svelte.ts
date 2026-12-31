import { absorb, addUnwrap, box, isScalar, isTracing, merge, untracked, type CodeLocation, type Read } from './reads.ts'
import { shared } from './shared.ts'
import { save } from './store.ts'

interface Last {
  value: unknown
  reads: Read[]
}

interface Shown {
  reads: Read[]
  location: CodeLocation | undefined
  text: string
}

type Call = (...args: never[]) => unknown

const svelte = shared('svelte', () => ({ state: undefined as symbol | undefined }))
const signals = shared('svelteSignals', () => new WeakMap<object, Last>())
const shown = shared('svelteShown', () => new WeakMap<Node, Shown>())

/** Finds the symbol under which a `$state` proxy keeps the object it wraps, by watching which key `proxy()` checks first. */
export function svelteInit(namespace: { proxy?: unknown }) {
  if (svelte.state || typeof namespace.proxy !== 'function') return
  let found: symbol | undefined
  const probe = new Proxy({}, {
    has(target, key) {
      if (typeof key === 'symbol' && key.description === '$state') found ??= key
      return Reflect.has(target, key)
    },
  })
  try {
    untracked(() => (namespace.proxy as (value: object) => unknown)(probe))
  } catch {
    return
  }
  if (!found) return
  const symbol = found
  svelte.state = symbol
  addUnwrap((value) => (value as Record<symbol, unknown>)[symbol])
}

function stateOf(value: unknown): unknown {
  if (!svelte.state || typeof value !== 'object' || value === null) return undefined
  try {
    return (value as Record<symbol, unknown>)[svelte.state]
  } catch {
    return undefined
  }
}

/** Reads `object[key]`; for a `$state` proxy, also reads the wrapped object, so a value that came from a source keeps its reads. */
export function stateMember(object: unknown, key: PropertyKey, optional?: boolean): unknown {
  if (optional && object == null) return undefined
  const value = (object as Record<PropertyKey, unknown>)[key]
  if (!isTracing()) return value
  const raw = stateOf(object)
  if (typeof raw !== 'object' || raw === null || raw === object) return value
  const inner = untracked(() => Reflect.get(raw, key))
  if (Object.is(inner, value) || (inner !== undefined && stateOf(value) === inner)) Reflect.get(raw, key)
  return value
}

function remember(signal: unknown, last: Last) {
  if (typeof signal === 'object' && signal !== null) signals.set(signal, last)
}

export function svelteSource<T>(create: Call, evaluate: () => unknown, location: CodeLocation | undefined, ...rest: unknown[]): T {
  const last = box(evaluate, location)
  const signal = (create as (...args: unknown[]) => T)(last.value, ...rest)
  remember(signal, last)
  return signal
}

export function svelteSet<T>(set: Call, signal: unknown, evaluate: () => T, location: CodeLocation | undefined, ...rest: unknown[]): T {
  const last = box(evaluate, location)
  const result = (set as (...args: unknown[]) => T)(signal, last.value, ...rest)
  remember(signal, last)
  return result
}

export function svelteDerived<T>(create: Call, compute: () => unknown, location: CodeLocation | undefined, ...rest: unknown[]): T {
  let signal: T | undefined = undefined
  const traced = () => {
    const last = box(compute, location)
    remember(signal, last)
    return last.value
  }
  signal = (create as (...args: unknown[]) => T)(traced, ...rest)
  return signal
}

export function svelteGet<T>(get: Call, signal: unknown): T {
  const value = (get as (signal: unknown) => T)(signal)
  if (!isTracing() || !isScalar(value) || typeof signal !== 'object' || signal === null) return value
  const last = signals.get(signal)
  if (last && Object.is(last.value, value)) absorb(last.reads)
  return value
}

/** Wraps a value computed ahead of a template effect, which Svelte keeps in a derived, so its reads stay with it. */
export function svelteDep<T>(compute: () => T, location: CodeLocation | undefined): () => T {
  const traced = () => {
    const last = box(compute, location)
    signals.set(traced, last)
    return last.value
  }
  return traced
}

function mark(element: Element) {
  const parts = [element, ...Array.from(element.childNodes ?? [])].flatMap((node) => shown.get(node) ?? [])
  const reads = merge(...parts.map((part) => part.reads))
  const location = reads.length ? undefined : parts.find((part) => part.location && part.text.trim())?.location
  if (reads.length) element.setAttribute('data-origin', save(reads))
  else element.removeAttribute('data-origin')
  if (location) element.setAttribute('data-untraced', JSON.stringify(location))
  else element.removeAttribute('data-untraced')
}

const ELEMENT = 1

function show(node: unknown, value: unknown, reads: Read[], location: CodeLocation | undefined) {
  if (typeof node !== 'object' || node === null || typeof (node as Node).nodeType !== 'number') return
  const target = node as Node
  const visible = typeof value === 'string' || typeof value === 'number'
  shown.set(target, { reads: visible ? reads : [], location, text: value == null ? '' : String(value) })
  const element = target.nodeType === ELEMENT ? (target as Element) : target.parentElement
  if (element) mark(element)
  else queueMicrotask(() => target.parentElement && mark(target.parentElement))
}

export function svelteText(setText: Call, node: unknown, evaluate: () => unknown, location: CodeLocation | undefined, dep?: unknown) {
  const { value, reads } = box(evaluate, location)
  const result = (setText as (node: unknown, value: unknown) => unknown)(node, value)
  const ahead = typeof dep === 'function' ? signals.get(dep) : undefined
  show(node, value, ahead && Object.is(ahead.value, value) ? merge(reads, ahead.reads) : reads, location)
  return result
}

/** For `node.nodeValue = value` and `element.textContent = value`, which stay in the app's code. */
export function svelteContent<T>(node: unknown, evaluate: () => T, location: CodeLocation | undefined): T {
  const { value, reads } = box(evaluate, location)
  show(node, value, reads, location)
  return value
}
