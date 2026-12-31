import { label, type Enter } from './label.ts'
import { cleanPath, shownId } from './secrets.ts'
import { shared } from '../tracing/shared.ts'

type Callable = (...args: any[]) => any

interface Snapshot {
  id?: unknown
  ref?: { path?: unknown; parent?: { id?: unknown } | null }
}

const patched = shared('firestoreSnapshots', () => new WeakSet<object>())

function labelData(snapshot: Snapshot, data: unknown): unknown {
  const collection = snapshot.ref?.parent?.id
  const path = snapshot.ref?.path
  if (typeof collection !== 'string' || typeof path !== 'string') return data
  const id = shownId(snapshot.id)
  const enter: Enter = (_node, at) => (at.object === null ? { object: collection, rowId: id, path: '', key: null } : at)
  return label(data, { service: 'Firestore', method: null, endpoint: cleanPath(path) }, enter)
}

/**
 * Firestore: what `data()` returns from any document snapshot, including those from `getDocs` and `onSnapshot`,
 * is labelled with the collection, field and document id. `data()` makes a new object on every call.
 */
export function firestore<T>(result: T, ...classes: unknown[]): T {
  for (const type of classes) {
    const prototype = typeof type === 'function' ? (type as { prototype?: Record<string, unknown> }).prototype : undefined
    if (!prototype || patched.has(prototype) || typeof prototype.data !== 'function') continue
    patched.add(prototype)
    const data = prototype.data as Callable
    prototype.data = function (this: Snapshot, ...args: unknown[]) {
      const value: unknown = data.apply(this, args)
      try {
        return labelData(this, value)
      } catch {
        return value
      }
    }
  }
  return result
}
