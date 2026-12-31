import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import type { EncodedSourceMap } from '@jridgewell/trace-mapping'
import { loadEnv, type Plugin, type ResolvedConfig } from 'vite'
import { configuredEditor, type HovertraceOptions } from '../browser/editors.ts'
import { load } from '../tracing/store.ts'
import { instrument, instrumentWithMap } from '../transform/index.ts'
import { VERSION } from '../version.ts'

export type { Editor, HovertraceOptions } from '../browser/editors.ts'

const ROUTE = /^\/api\/hovertrace\/([^/?#]+)/
const SKIPPED = [/\/node_modules\//, /[?&](raw|url|worker|sharedworker|inline)\b/]
const COMPILED = /\.(vue|svelte)(\?|$)|\.svelte\.[jt]s(\?|$)/

function proxyOrigins(config: ResolvedConfig): string[] {
  const origins = Object.values(config.server.proxy ?? {}).map((entry) => {
    const target = typeof entry === 'string' ? entry : entry.target
    try {
      return typeof target === 'string' ? new URL(target).origin : undefined
    } catch {
      return undefined
    }
  })
  return [...new Set(origins.filter((origin) => origin !== undefined))]
}

function resolvable(root: string, name: string): boolean {
  try {
    createRequire(join(root, 'package.json')).resolve(name)
    return true
  } catch {
    return false
  }
}

function prebundled(root: string): string[] {
  if (!resolvable(root, 'hovertrace/runtime')) return []
  return resolvable(root, 'react')
    ? ['hovertrace/runtime', 'hovertrace/element', 'hovertrace/inspector', 'hovertrace/panel']
    : ['hovertrace/runtime', 'hovertrace/panel']
}

async function askBackends(origins: string[], id: string): Promise<unknown> {
  for (const origin of origins) {
    try {
      const response = await fetch(`${origin}/api/hovertrace/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(2000) })
      const entry: unknown = response.ok ? await response.json() : undefined
      if (entry && !(Array.isArray(entry) && entry.length === 0)) return entry
    } catch {
      // A backend that is down or not traced has nothing to add.
    }
  }
  return undefined
}

/** Moves `plugin` after the one named `name`, so it sees that plugin's output whatever order the app lists them in. */
function runAfter(plugins: Plugin[], plugin: Plugin, name: string) {
  const own = plugins.indexOf(plugin)
  const other = plugins.findIndex((item) => item.name === name)
  if (own === -1 || other === -1 || own > other) return
  plugins.splice(own, 1)
  plugins.splice(other, 0, plugin)
}

function readSource(file: string, fallback: string | null | undefined): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return fallback ?? undefined
  }
}

export function hovertrace(options: HovertraceOptions = {}): Plugin[] {
  let config: ResolvedConfig
  let react = true
  const compiled: Plugin = {
    name: 'hovertrace:compiled',
    apply: 'serve',
    enforce: 'post',
    configResolved(resolved) {
      runAfter(resolved.plugins as Plugin[], compiled, 'vite-plugin-svelte:compile-module')
    },
    transform: {
      filter: { id: { include: COMPILED, exclude: [...SKIPPED, /[?&]type=style\b/, /[?&]lang\.css\b/] } },
      handler(code, id) {
        const file = id.replace(/\?.*$/, '')
        if (!/^import .* from ['"](svelte\/internal\/client|vue)['"]/m.test(code)) return undefined
        const map = JSON.parse(JSON.stringify(this.getCombinedSourcemap())) as EncodedSourceMap
        const source = readSource(file, map.sourcesContent?.[0])
        if (source === undefined) return undefined
        try {
          const result = instrumentWithMap(code, file, config.root, new Set(), false, { compiled: { map, source }, react: false })
          return { code: result.code, map: result.map as never }
        } catch (error) {
          this.warn(`Hovertrace left ${file} as it is: ${error instanceof Error ? error.message : String(error)}`)
          return undefined
        }
      },
    },
  }
  const main: Plugin = {
    name: 'hovertrace',
    apply: 'serve',
    enforce: 'pre',
    config(user, { mode }) {
      const directory = user.envDir === false ? undefined : (user.envDir ?? user.root ?? process.cwd())
      const fromEnv = process.env.HOVERTRACE_EDITOR ?? (directory ? loadEnv(mode, directory, 'HOVERTRACE_').HOVERTRACE_EDITOR : undefined)
      const editor = configuredEditor(options.editor, 'hovertrace()') ?? configuredEditor(fromEnv, 'HOVERTRACE_EDITOR')
      return {
        define: { 'process.env.HOVERTRACE_EDITOR': JSON.stringify(editor ?? '') },
        optimizeDeps: { include: prebundled(resolve(user.root ?? '.')) },
      }
    },
    configResolved(resolved) {
      config = resolved
      react = resolvable(resolved.root, 'react')
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const match = ROUTE.exec(request.url ?? '')?.[1]
        if (!match) return next()
        const id = decodeURIComponent(match)
        const send = (entry: unknown) => {
          response.statusCode = entry ? 200 : 404
          response.setHeader('content-type', 'application/json')
          response.setHeader('x-hovertrace-version', VERSION)
          response.end(JSON.stringify(entry ?? { error: 'Trace not found' }))
        }
        const local = load(id)
        if (local || !id.startsWith('content-')) return send(local)
        void askBackends(proxyOrigins(config), id).then((entry) => send(entry ?? []))
      })
    },
    transform: {
      filter: { id: { include: /\.tsx?(\?|$)/, exclude: [...SKIPPED, /\.svelte\.ts(\?|$)/, /[?&](vue|svelte)\b/] } },
      handler(code, id) {
        return instrument(code, id.replace(/\?.*$/, ''), config.root, new Set(), false, { react })
      },
    },
  }
  return [main, compiled]
}
