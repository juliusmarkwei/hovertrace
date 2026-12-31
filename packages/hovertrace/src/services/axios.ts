import { describeUrl } from './endpoint.ts'
import { label } from './label.ts'
import { getArrayReads, getLookup } from '../tracing/reads.ts'
import { shared } from '../tracing/shared.ts'

interface Config {
  url?: unknown
  baseURL?: unknown
  method?: unknown
}

interface Instance {
  interceptors: { response: { use(fulfilled: (response: unknown) => unknown): unknown } }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const instances = shared('axiosInstances', () => new WeakSet<object>())

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function urlOf({ url, baseURL }: Config): URL | null {
  const path = typeof url === 'string' ? url : ''
  const base = typeof baseURL === 'string' ? baseURL : ''
  const full = /^[a-z][\w+.-]*:\/\//i.test(path) || !base ? path : `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
  try {
    return new URL(full, typeof location === 'undefined' ? undefined : location.href)
  } catch {
    return null
  }
}

function isOwn(url: URL): boolean {
  return typeof location !== 'undefined' && (url.origin === location.origin || LOOPBACK.has(url.hostname))
}

/** Labels `response.data` from a request axios sent, unless it was already labelled on its way through `fetch`. */
export function labelAxios(response: unknown): unknown {
  try {
    if (!isObject(response) || !isObject(response.config) || !isObject(response.data)) return response
    if (getLookup(response.data) || getArrayReads(response.data)) return response
    const config = response.config as Config
    const url = urlOf(config)
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || isOwn(url)) return response
    const method = typeof config.method === 'string' ? config.method.toUpperCase() : 'GET'
    const { at, enter } = describeUrl(url, method, null)
    response.data = label(response.data, at, enter)
  } catch {
    // The response stays as axios returned it.
  }
  return response
}

const isInstance = (value: unknown): value is Instance =>
  typeof value === 'function' && isObject((value as unknown as Partial<Instance>).interceptors) &&
  typeof (value as unknown as Instance).interceptors.response?.use === 'function'

/** axios: responses from `axios.get()` and the like, and from instances made with `axios.create()`. */
export function axios<T>(value: T): T {
  if (isInstance(value)) {
    if (!instances.has(value)) {
      instances.add(value)
      value.interceptors.response.use(labelAxios)
    }
    return value
  }
  if (value instanceof Promise) return value.then(labelAxios) as T
  return value
}
