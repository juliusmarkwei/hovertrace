import { pathToFileURL } from 'node:url'
import { ownFile } from './client.ts'

interface ResolveContext {
  parentURL?: string
  conditions?: string[]
}
interface ResolveResult {
  url: string
  format?: string | null
  shortCircuit?: boolean
}
type NextResolve = (specifier: string, context?: ResolveContext) => Promise<ResolveResult>
interface LoadResult {
  format?: string | null
  source?: string | ArrayBuffer | Uint8Array | null
  shortCircuit?: boolean
}
type NextLoad = (url: string, context?: object) => Promise<LoadResult>

const SCHEME = 'hovertrace-try:'
const VITE_CHUNK = /\/vite\/dist\/node\//
const BUNDLED_CONFIG = /\/[^/]+\.timestamp-\d+-[0-9a-f]+\.mjs$/
const NATIVE_CONFIG = /\/vite\.config\.[cm]?[jt]s$/

let dist = ''
let lastConfig: string | undefined

export function initialize(data: { dist: string }) {
  dist = data.dist
}

const isViteConfig = (url: string) => {
  const path = url.split('?')[0]!
  return BUNDLED_CONFIG.test(path) || NATIVE_CONFIG.test(path)
}

export async function resolve(specifier: string, context: ResolveContext, nextResolve: NextResolve): Promise<ResolveResult> {
  const parent = context.parentURL ?? ''
  const own = ownFile(specifier)
  if (own && !parent.startsWith(dist)) return { url: new URL(own, dist).href, shortCircuit: true }
  if (specifier === 'vite' && parent.startsWith(dist)) {
    try {
      return await nextResolve(specifier, context)
    } catch {
      return nextResolve(specifier, { ...context, parentURL: lastConfig ?? pathToFileURL(`${process.cwd()}/`).href })
    }
  }
  const result = await nextResolve(specifier, context)
  if (VITE_CHUNK.test(parent) && result.url.startsWith('file:') && isViteConfig(result.url)) {
    lastConfig = result.url
    return { url: `${SCHEME}vite-config?${encodeURIComponent(result.url)}`, format: 'module', shortCircuit: true }
  }
  return result
}

export async function load(url: string, context: object, nextLoad: NextLoad): Promise<LoadResult> {
  if (!url.startsWith(`${SCHEME}vite-config?`)) return nextLoad(url, context)
  const original = decodeURIComponent(url.slice(url.indexOf('?') + 1))
  const wrapper = new URL('try/vite.js', dist).href
  return {
    format: 'module',
    shortCircuit: true,
    source: `import config from ${JSON.stringify(original)}
import { wrapViteConfig } from ${JSON.stringify(wrapper)}
export default wrapViteConfig(config)
`,
  }
}
