import { readFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { configuredEditor } from '../browser/editors.ts'
import { answer } from '../integrations/node/server.ts'
import { shared } from '../tracing/shared.ts'

const DIST = fileURLToPath(new URL('..', import.meta.url))
const PREFIX = '/__hovertrace/'
const FILE = /^\/__hovertrace\/((?:browser|tracing)\/[\w-]+\.js)$/
const SCRIPT = Buffer.from(`<script type="module" src="${PREFIX}panel.js"></script>`)
const SEARCH_LIMIT = 256 * 1024

export const state = shared('try', () => ({ answerTraces: false }))

function panelModule(): string {
  const editor = configuredEditor(process.env.HOVERTRACE_EDITOR, 'HOVERTRACE_EDITOR')
  return `import { watch } from '${PREFIX}browser/watch.js'
if (!globalThis.__hovertraceTryPanel) {
  globalThis.__hovertraceTryPanel = true
  watch(${JSON.stringify(editor ?? null)} ?? undefined)
}
`
}

function sendScript(response: http.ServerResponse, code: string | Buffer) {
  response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
  response.end(code)
}

function servePanel(request: http.IncomingMessage, response: http.ServerResponse): boolean {
  const path = (request.url ?? '').split('?')[0]!
  if (!path.startsWith(PREFIX) || request.method !== 'GET') return false
  if (path === `${PREFIX}panel.js`) {
    sendScript(response, panelModule())
    return true
  }
  const file = FILE.exec(path)?.[1]
  if (!file) return false
  readFile(join(DIST, file)).then(
    (code) => sendScript(response, code),
    () => response.writeHead(404).end(),
  )
  return true
}

const isPage = (request: http.IncomingMessage) => request.method === 'GET' && /\btext\/html\b/.test(request.headers.accept ?? '')

type Headers = Record<string, unknown>

const header = (headers: Headers | undefined, name: string) =>
  headers ? Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1] : undefined

type Write = (chunk: unknown, ...rest: unknown[]) => boolean

function injectPanel(response: http.ServerResponse) {
  let decided: boolean | undefined
  let searched = 0
  let done = false
  const writeHead = response.writeHead as (...args: unknown[]) => http.ServerResponse
  const write = response.write as Write
  const end = response.end as (...args: unknown[]) => http.ServerResponse

  const decide = (status: number, headers?: Headers) => {
    if (decided === undefined) {
      const type = String(header(headers, 'content-type') ?? response.getHeader('content-type') ?? '')
      const encoded = header(headers, 'content-encoding') ?? response.getHeader('content-encoding')
      decided = status === 200 && /\btext\/html\b/.test(type) && !encoded
      if (decided && !response.headersSent) response.removeHeader('content-length')
    }
    return decided
  }

  const inject = (chunk: unknown, encoding: unknown): unknown => {
    if (done || !decide(response.statusCode) || chunk == null) return chunk
    const bytes =
      typeof chunk === 'string'
        ? Buffer.from(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8')
        : chunk instanceof Uint8Array
          ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
          : undefined
    if (!bytes) return chunk
    const at = bytes.indexOf('</head>')
    searched += bytes.length
    if (at === -1) {
      if (searched > SEARCH_LIMIT) done = true
      return chunk
    }
    done = true
    return Buffer.concat([bytes.subarray(0, at), SCRIPT, bytes.subarray(at)])
  }

  response.writeHead = function (this: http.ServerResponse, ...args: unknown[]) {
    const index = args.findIndex((value, position) => position > 0 && typeof value === 'object' && value !== null && !Array.isArray(value))
    const headers = index === -1 ? undefined : (args[index] as Headers)
    if (decide(typeof args[0] === 'number' ? args[0] : this.statusCode, headers) && headers) {
      args[index] = Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== 'content-length'))
    }
    return writeHead.apply(this, args)
  } as typeof response.writeHead

  const rest = (changed: unknown, chunk: unknown, values: unknown[]) => (changed !== chunk && typeof values[0] === 'string' ? values.slice(1) : values)

  response.write = function (this: http.ServerResponse, chunk: unknown, ...values: unknown[]) {
    const changed = inject(chunk, values[0])
    return write.call(this, changed, ...rest(changed, chunk, values))
  } as typeof response.write

  response.end = function (this: http.ServerResponse, ...args: unknown[]) {
    const [chunk, ...values] = args
    if (typeof chunk === 'function' || chunk === undefined) return end.apply(this, args)
    const changed = inject(chunk, values[0])
    return end.call(this, changed, ...rest(changed, chunk, values))
  } as typeof response.end
}

type Emit = (event: string | symbol, ...args: unknown[]) => boolean

function patch(prototype: object) {
  const target = prototype as { emit: Emit }
  const emit = target.emit
  target.emit = function (this: unknown, event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'request') {
      const [request, response] = args as [http.IncomingMessage, http.ServerResponse]
      try {
        if (servePanel(request, response)) return true
        if (state.answerTraces && answer(request, response)) return true
        if (isPage(request)) {
          delete request.headers['accept-encoding']
          injectPanel(response)
        }
      } catch {
        // Tracing must never break the app.
      }
    }
    return emit.call(this, event, ...args)
  }
}

export function serveTryPanel() {
  if (shared('tryServer', () => ({ patched: false })).patched) return
  shared('tryServer', () => ({ patched: false })).patched = true
  patch(http.Server.prototype)
  patch(https.Server.prototype)
}
