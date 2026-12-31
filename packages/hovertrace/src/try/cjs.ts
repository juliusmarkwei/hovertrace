import Module from 'node:module'
import { fileURLToPath } from 'node:url'
import { ownFile } from './client.ts'
import { wrapLoadConfig } from './next.ts'
import { wrapViteConfig } from './vite.ts'

type Load = (request: string, parent: { filename?: string | null } | undefined, isMain: boolean) => unknown
type Resolve = (request: string, parent: unknown, isMain: boolean, options?: unknown) => string

const loader = Module as unknown as { _load: Load; _resolveFilename: Resolve }
const NEXT_CONFIG = /[\\/]next[\\/]dist[\\/]server[\\/]config\.js$/
const VITE_CONFIG = /[\\/]vite\.config\.[cm]?[jt]s$/
const VITE_CHUNK = /[\\/]vite[\\/]dist[\\/]node[\\/]/

function nextModule(exports: Record<string, unknown>): object {
  const copy = Object.create(null) as Record<string, unknown>
  for (const key of Object.keys(exports).filter((name) => name !== 'default')) Object.defineProperty(copy, key, { enumerable: true, get: () => exports[key] })
  const wrapped = wrapLoadConfig(exports.default as Parameters<typeof wrapLoadConfig>[0])
  Object.defineProperty(copy, '__esModule', { value: true })
  Object.defineProperty(copy, 'default', { enumerable: true, value: wrapped })
  return copy
}

function viteModule(exports: { __esModule?: boolean; default?: unknown }): object {
  const config = exports.__esModule ? exports.default : exports
  return { __esModule: true, default: wrapViteConfig(config as Parameters<typeof wrapViteConfig>[0]) }
}

export function hookCommonJs() {
  const resolveFilename = loader._resolveFilename
  loader._resolveFilename = function (request, ...rest) {
    const own = ownFile(request)
    return own ? fileURLToPath(new URL(`../${own}`, import.meta.url)) : resolveFilename.call(this, request, ...rest)
  }
  const load = loader._load
  const replaced = new WeakMap<object, object>()
  loader._load = function (request, parent, isMain) {
    const exports = load.call(this, request, parent, isMain)
    if ((typeof exports !== 'object' && typeof exports !== 'function') || exports === null || !/config/.test(request)) return exports
    const known = replaced.get(exports as object)
    if (known) return known
    let filename: string
    try {
      filename = loader._resolveFilename(request, parent, isMain)
    } catch {
      return exports
    }
    const wrapped = NEXT_CONFIG.test(filename)
      ? nextModule(exports as Record<string, unknown>)
      : VITE_CONFIG.test(filename) && VITE_CHUNK.test(parent?.filename ?? '')
        ? viteModule(exports)
        : undefined
    if (!wrapped) return exports
    if (NEXT_CONFIG.test(filename)) replaced.set(exports as object, wrapped)
    return wrapped
  }
}
