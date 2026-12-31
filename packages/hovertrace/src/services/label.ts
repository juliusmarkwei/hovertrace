import { isPlainObject, track, untracked, type ServiceRead } from '../tracing/reads.ts'
import { shownId, shownValue } from './secrets.ts'

const MAX_NODES = 20_000

export interface Endpoint {
  service: string
  method: string | null
  endpoint: string | null
}

export interface Place {
  object: string | null
  rowId: string | null
  /** Path of the current value, from the nearest object with its own type, or from the response. */
  path: string
  /** Name of the property the current value, or the array holding it, sits under. */
  key: string | null
  /** Column names of fields renamed in the query. */
  columns?: Map<string, string>
  /** Place of the object holding the current value. */
  parentPlace?: Place
}

/** Decides what an object's fields belong to: its own type and id, or its parent's with a longer path. */
export type Enter = (node: Record<string, unknown>, at: Place) => Place

export const ROOT: Place = { object: null, rowId: null, path: '', key: null }

const join = (path: string, key: string) => (path ? `${path}.${key}` : key)

export const nested: Enter = (node, at) => ({ ...at, rowId: shownId(node.id) ?? at.rowId })

function size(root: unknown): number {
  let count = 0
  const stack = [root]
  while (stack.length > 0 && count <= MAX_NODES) {
    const value = stack.pop()
    count++
    if (Array.isArray(value)) stack.push(...value)
    else if (isPlainObject(value)) stack.push(...Object.values(value))
  }
  return count
}

export function serviceRead(at: Endpoint, place: Place, key: string, value: unknown): ServiceRead {
  return {
    kind: 'service',
    service: at.service,
    method: at.method,
    endpoint: at.endpoint,
    object: place.object,
    field: join(place.path, place.columns?.get(key) ?? key),
    rowId: place.rowId,
    value: shownValue(key, value),
    code: [],
  }
}

const isContainer = (value: unknown) => Array.isArray(value) || isPlainObject(value)

/** Copies a parsed response so that reading a field reports the service, endpoint, object and id it came from. */
export function label<T>(root: T, at: Endpoint, enter: Enter = nested): T {
  if (!isContainer(root) || size(root) > MAX_NODES) return root
  function visit(value: unknown, place: Place): unknown {
    if (Array.isArray(value)) return value.map((item, index) => visit(item, { ...place, path: `${place.path}[${index}]` }))
    if (!isPlainObject(value)) return value
    const here = enter(value, place)
    const copy: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) copy[key] = visit(item, { object: here.object, rowId: here.rowId, path: join(here.path, key), key, parentPlace: here })
    return track(copy, (key) => (Object.hasOwn(copy, key) && !isContainer(copy[key]) ? [serviceRead(at, here, key, copy[key])] : []))
  }
  return untracked(() => visit(root, ROOT)) as T
}
