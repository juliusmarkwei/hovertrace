import http from 'node:http'
import https from 'node:https'
import { collect } from '../../tracing/objects.ts'
import { shared } from '../../tracing/shared.ts'
import { load, save, textId } from '../../tracing/store.ts'
import { VERSION } from '../../version.ts'

const ROUTE = /^\/api\/hovertrace\/([^/?#]+)/
const MAX_TEXT = 2_000_000
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

function isLoopback(origin: string): boolean {
  try {
    return LOOPBACK.has(new URL(origin).hostname)
  } catch {
    return false
  }
}

export function saveSent(text: string, value: unknown) {
  if (typeof value !== 'object' || value === null || text.length > MAX_TEXT) return
  const trace = collect(value)
  if (Object.keys(trace).length > 0) save(trace, textId(text))
}

let saving = false

function patchStringify() {
  const stringify = shared('stringify', () => JSON.stringify)
  JSON.stringify = function (value: unknown, replacer?: unknown, space?: string | number): string {
    const text = stringify.call(JSON, value, replacer as never, space)
    if (!saving && typeof text === 'string' && typeof replacer !== 'function' && !Array.isArray(replacer)) {
      saving = true
      try {
        saveSent(text, value)
      } catch {
        // Tracing must never break the app.
      } finally {
        saving = false
      }
    }
    return text
  } as typeof JSON.stringify
}

export function answer(request: http.IncomingMessage, response: http.ServerResponse): boolean {
  const id = ROUTE.exec(request.url ?? '')?.[1]
  if (!id || (request.method !== 'GET' && request.method !== 'OPTIONS')) return false
  response.setHeader('x-hovertrace-version', VERSION)
  const origin = request.headers.origin
  if (origin && isLoopback(origin)) {
    response.setHeader('access-control-allow-origin', origin)
    response.setHeader('vary', 'origin')
  }
  if (request.method === 'OPTIONS') {
    response.writeHead(204).end()
    return true
  }
  const entry = load(decodeURIComponent(id)) ?? (id.startsWith('content-') ? [] : undefined)
  response.writeHead(entry ? 200 : 404, { 'content-type': 'application/json' })
  response.end(JSON.stringify(entry ?? { error: 'Trace not found' }))
  return true
}

type Emit = (event: string | symbol, ...args: unknown[]) => boolean

function patchServer(prototype: object) {
  const target = prototype as { emit: Emit }
  const emit = target.emit
  target.emit = function (this: unknown, event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'request' && answer(args[0] as http.IncomingMessage, args[1] as http.ServerResponse)) return true
    return emit.call(this, event, ...args)
  }
}

export function traceServer() {
  patchStringify()
  patchServer(http.Server.prototype)
  patchServer(https.Server.prototype)
}
