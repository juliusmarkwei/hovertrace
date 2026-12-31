import { describeUrl } from '../services/endpoint.ts'
import { label } from '../services/label.ts'
import { shared } from './shared.ts'

interface Request {
  methods: Set<string>
  client: string | null
}

const MAX_REQUESTS = 200
const MAX_HANDOFFS = 20
export const MAX_TEXT = 2_000_000

const originalParse = shared('parse', () => JSON.parse)
const requests = shared('outsideRequests', () => new Map<string, Request>())
const handoffs = shared('handoffs', () => new Map<string, unknown>())

function header(headers: unknown, name: string): string | null {
  if (headers instanceof Headers) return headers.get(name)
  if (Array.isArray(headers)) return (headers.find((entry) => Array.isArray(entry) && String(entry[0]).toLowerCase() === name)?.[1] as string) ?? null
  if (typeof headers !== 'object' || headers === null) return null
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name)
  return key === undefined ? null : String((headers as Record<string, unknown>)[key])
}

function clientOf(input: unknown, init: RequestInit | undefined): string | null {
  const own = (name: string) => header(init?.headers, name) ?? (input instanceof globalThis.Request ? input.headers.get(name) : null)
  if (/^supabase-/.test(own('x-client-info') ?? '')) return 'Supabase'
  if (/^Stripe\//.test(own('user-agent') ?? '')) return 'Stripe'
  return null
}

function remember(input: unknown, init: RequestInit | undefined) {
  const raw = input instanceof globalThis.Request ? input.url : input instanceof URL ? input.href : typeof input === 'string' ? input : null
  if (raw === null) return
  const url = new URL(raw, typeof location === 'undefined' ? undefined : location.href)
  url.hash = ''
  const method = (init?.method ?? (input instanceof globalThis.Request ? input.method : 'GET')).toUpperCase()
  const known = requests.get(url.href)
  requests.delete(url.href)
  requests.set(url.href, { methods: new Set([...(known?.methods ?? []), method]), client: clientOf(input, init) ?? known?.client ?? null })
  if (requests.size > MAX_REQUESTS) requests.delete(requests.keys().next().value!)
}

const SKIPPED = new Set(['length', 'name', 'prototype', 'arguments', 'caller'])

function patchFetch() {
  const original = globalThis.fetch
  if (typeof original !== 'function') return false
  const traced = function fetch(this: unknown, ...args: Parameters<typeof globalThis.fetch>) {
    try {
      remember(args[0], args[1])
    } catch {
      // A request Hovertrace cannot read is still sent as it is.
    }
    return original.apply(this, args)
  }
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(original))) {
    if (!SKIPPED.has(key)) Object.defineProperty(traced, key, descriptor)
  }
  globalThis.fetch = traced as typeof globalThis.fetch
  return true
}

/** Labels JSON from a service outside the app with the service, method, path and field it came from. */
export function labelOutside<T>(response: Response, value: T): T {
  try {
    if (!response.ok || !response.url) return value
    const url = new URL(response.url)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return value
    const known = requests.get(url.href)
    const method = known?.methods.size === 1 ? [...known.methods][0]! : null
    const { at, enter } = describeUrl(url, method, known?.client ?? null)
    return label(value, at, enter)
  } catch {
    return value
  }
}

export function handOff(text: string, value: unknown) {
  handoffs.delete(text)
  handoffs.set(text, value)
  if (handoffs.size > MAX_HANDOFFS) handoffs.delete(handoffs.keys().next().value!)
}

export const parseJson = (text: string): unknown => originalParse(text)

export const isJson = (response: Response, body: string) => /json/.test(response.headers.get('content-type') ?? '') && body.length <= MAX_TEXT

function patchParse() {
  JSON.parse = function (text: string, reviver?: Parameters<typeof JSON.parse>[1]) {
    if (reviver === undefined && typeof text === 'string' && handoffs.has(text)) {
      const value = handoffs.get(text)
      handoffs.delete(text)
      return value
    }
    return originalParse.call(JSON, text, reviver)
  }
  return true
}

export function patchJsonParse() {
  shared('jsonParse', patchParse)
}

export function traceFetches() {
  shared('fetch', patchFetch)
}

/** On a server, every JSON response read with `json()`, or with `text()` and then `JSON.parse`, comes from outside. */
export function traceServerResponses() {
  const { json, text } = Response.prototype
  Response.prototype.json = async function (this: Response) {
    return labelOutside(this, await json.call(this))
  }
  Response.prototype.text = async function (this: Response) {
    const body = await text.call(this)
    if (this.ok && isJson(this, body)) {
      try {
        const value = labelOutside(this, originalParse(body))
        if (typeof value === 'object' && value !== null) handOff(body, value)
      } catch {
        // A body that is not JSON has nothing to follow.
      }
    }
    return body
  }
  patchJsonParse()
  traceFetches()
}
