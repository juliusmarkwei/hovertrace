import { untracedText } from './objects.ts'
import { absorb, addUnwrap, box, getLookup, isScalar, isTracing, onAssign, untracked, type CodeLocation, type Read, type Trace } from './reads.ts'
import { shared } from './shared.ts'
import { save } from './store.ts'

interface Last {
  value: unknown
  reads: Read[]
}

type Create<T> = (...args: unknown[]) => T
type Instance = { vnode?: { props?: Record<string, unknown> | null } } | null

const start = () => shared('vue', () => (addUnwrap((value) => (value as { __v_raw?: unknown }).__v_raw), true))

/** Gives a ref's own `value` accessor that hands the reads behind its current value to whatever reads it. */
function follow(ref: unknown, current: () => Last | undefined) {
  if (typeof ref !== 'object' || ref === null || Object.hasOwn(ref, 'value')) return
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ref) ?? {}, 'value')
  const read = descriptor?.get
  if (!read || !descriptor.configurable) return
  const write = descriptor.set
  Object.defineProperty(ref, 'value', {
    configurable: true,
    enumerable: descriptor.enumerable,
    get(this: unknown) {
      const value: unknown = read.call(this)
      const last = isTracing() && isScalar(value) ? current() : undefined
      if (last && Object.is(last.value, value)) absorb(last.reads)
      return value
    },
    set: write && function (this: unknown, value: unknown) {
      write.call(this, value)
    },
  })
}

export function vueRef<T>(create: Create<T>, evaluate?: () => unknown, location?: CodeLocation): T {
  start()
  const initial = evaluate ? box(evaluate, location) : undefined
  const ref = initial ? create(initial.value) : create()
  let last: Last | undefined = initial
  follow(ref, () => last)
  if (typeof ref === 'object' && ref !== null) {
    onAssign(ref, (key, operator, value, reads) => {
      if (key === 'value') last = operator === '=' ? { value, reads } : undefined
    })
  }
  return ref
}

export function vueComputed<T>(create: Create<T>, location: CodeLocation | undefined, getter: unknown, ...rest: unknown[]): T {
  start()
  let last: Last | undefined
  const trace = (compute: (...args: unknown[]) => unknown) =>
    function (this: unknown, ...args: unknown[]) {
      last = box(() => compute.apply(this, args), location)
      return last.value
    }
  const options = getter as { get?: unknown } | null
  const traced =
    typeof getter === 'function' ? trace(getter as () => unknown)
    : typeof options?.get === 'function' ? { ...options, get: trace(options.get as () => unknown) }
    : getter
  const ref = create(traced, ...rest)
  if (traced !== getter) follow(ref, () => last)
  return ref
}

/** Reads `props.key` in a component, picking up the reads behind the value its parent passed. */
export function vueProp(props: Record<string, unknown>, key: string, instance: () => Instance): unknown {
  const value = props[key]
  if (!isTracing() || !isScalar(value)) return value
  start()
  const passed = instance()?.vnode?.props
  const lookup = getLookup(passed)
  if (passed && lookup && untracked(() => Object.is(passed[key], value))) absorb(lookup(key))
  return value
}

function mark(element: Element, origins: unknown) {
  if (typeof element?.setAttribute !== 'function' || typeof origins !== 'object' || origins === null) return
  const reads = (origins as Trace).children
  const location = reads?.length ? undefined : untracedText(origins as Trace)
  if (reads?.length) element.setAttribute('data-origin', save(reads))
  else element.removeAttribute('data-origin')
  if (location) element.setAttribute('data-untraced', JSON.stringify(location))
  else element.removeAttribute('data-untraced')
}

export const vueOrigin = {
  mounted: (element: Element, binding: { value: unknown }) => mark(element, binding.value),
  updated: (element: Element, binding: { value: unknown }) => mark(element, binding.value),
}
