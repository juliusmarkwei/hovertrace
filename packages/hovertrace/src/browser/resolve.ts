import type { CodeLocation, DatabaseRead, MessageRead, Read, ServiceRead, Trace } from '../tracing/reads.ts'
import { load } from '../tracing/store.ts'

export interface Origins {
  messages: MessageRead[]
  responses: { source: string; path: string }[]
  code: CodeLocation[]
  database: DatabaseRead[]
  services: ServiceRead[]
}

const requests = new Map<string, Promise<Read[] | Trace>>()
/** Other servers that could not be reached, such as an untraced live server, so new messages don't ask again. */
const unreachable = new Set<string>()

function find(id: string, origin = ''): Promise<Read[] | Trace> {
  const local = load(id)
  if (local) return Promise.resolve(local)
  if (unreachable.has(origin)) return Promise.reject(new Error('This server is not traced.'))
  const url = `${origin}/api/hovertrace/${id}`
  const known = requests.get(url)
  if (known) return known
  const asked = fetch(url).catch((error: unknown) => {
    if (origin) unreachable.add(origin)
    throw error
  })
  const request = asked.then((response) => {
    if (!response.ok) throw new Error('This trace has expired. Reload the page.')
    return response.json() as Promise<Read[] | Trace>
  })
  requests.set(url, request)
  request.catch(() => requests.delete(url))
  return request
}

export async function resolveOrigins(id: string): Promise<Origins> {
  const origins: Origins = { messages: [], responses: [], code: [], database: [], services: [] }
  const labels = new Set<string>()
  const latest = new Map<string, MessageRead>()

  async function visit(reads: Read[]) {
    for (const read of reads) {
      if (read.kind === 'response') {
        origins.responses.push({ source: read.source, path: read.path })
        await follow(read.traceId, read.origin, read.path)
      } else if (read.kind === 'message') {
        origins.messages.push(read)
        const key = `${read.source}|${read.path}`
        if (read.traceId && (latest.get(key)?.receivedAt ?? -Infinity) < read.receivedAt) latest.set(key, read)
      } else if (read.kind === 'service') {
        origins.services.push(read)
      } else {
        origins.database.push(read)
      }
      for (const location of read.code) {
        if (!labels.has(location.label)) origins.code.push(location)
        labels.add(location.label)
      }
    }
  }

  async function follow(traceId: string, origin: string | undefined, path: string) {
    const trace: Read[] | Trace = await find(traceId, origin).catch(() => ({}))
    if (!Array.isArray(trace)) await visit(trace[path] ?? [])
  }

  const entry = await find(id)
  if (Array.isArray(entry)) await visit(entry)
  for (const { traceId, origin, path } of [...latest.values()]) await follow(traceId!, origin, path)
  return origins
}
