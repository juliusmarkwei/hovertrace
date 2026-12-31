import { label, nested, type Enter } from './label.ts'
import { cleanPath, shownId } from './secrets.ts'
import { shared } from '../tracing/shared.ts'

type Callable = (...args: any[]) => any

interface HttpClient {
  makeRequest: Callable
}

interface HttpResponse {
  toJSON: Callable
  getStatusCode?: () => number
}

const wrapped = shared('stripeClients', () => new WeakSet<object>())

export const stripeObjects: Enter = (node, at) =>
  typeof node.object === 'string' ? { object: node.object, rowId: shownId(node.id), path: '', key: at.key } : nested(node, at)

export function labelStripe<T>(value: T, method: unknown, path: unknown): T {
  const endpoint = typeof path === 'string' ? cleanPath(path) : null
  return label(value, { service: 'Stripe', method: typeof method === 'string' ? method.toUpperCase() : null, endpoint }, stripeObjects)
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function watch(response: unknown, method: unknown, path: unknown): unknown {
  if (!isObject(response) || typeof response.toJSON !== 'function') return response
  const target = response as unknown as HttpResponse
  const status = typeof target.getStatusCode === 'function' ? target.getStatusCode() : 0
  if (status < 200 || status >= 300) return response
  const toJSON = target.toJSON
  target.toJSON = function (this: unknown, ...args: unknown[]) {
    const result: unknown = toJSON.apply(this, args)
    if (!(result instanceof Promise)) return result
    return result.then((json: unknown) => {
      try {
        return labelStripe(json, method, path)
      } catch {
        return json
      }
    })
  }
  return response
}

/** Stripe: results the client's HTTP client parses are labelled with the Stripe object type, id and API path. */
export function stripe<T>(client: T): T {
  const target = client as { getApiField?: (name: string) => unknown } | null
  if (typeof target?.getApiField !== 'function') return client
  let http: unknown
  try {
    http = target.getApiField('httpClient')
  } catch {
    return client
  }
  if (!isObject(http) || typeof http.makeRequest !== 'function' || wrapped.has(http)) return client
  wrapped.add(http)
  const { makeRequest } = http as unknown as HttpClient
  ;(http as unknown as HttpClient).makeRequest = function (this: unknown, host: unknown, port: unknown, path: unknown, method: unknown, ...rest: unknown[]) {
    const result: unknown = makeRequest.call(this, host, port, path, method, ...rest)
    if (!(result instanceof Promise)) return result
    return result.then((response: unknown) => {
      try {
        return watch(response, method, path)
      } catch {
        return response
      }
    })
  }
  return client
}
