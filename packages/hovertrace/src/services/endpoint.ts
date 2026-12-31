import { nested, type Endpoint, type Enter } from './label.ts'
import { postgrest } from './postgrest.ts'
import { cleanPath } from './secrets.ts'
import { stripeObjects } from './stripe.ts'

export interface Described {
  at: Endpoint
  enter: Enter
}

const HOSTS: [RegExp, string][] = [
  [/(^|\.)stripe\.com$/, 'Stripe'],
  [/\.supabase\.(co|in)$/, 'Supabase'],
  [/(^|\.)github\.com$/, 'GitHub'],
  [/^firestore\.googleapis\.com$/, 'Firestore'],
]

const SUPABASE_PARTS: Record<string, string> = { auth: 'Supabase Auth', storage: 'Supabase Storage', functions: 'Supabase Functions' }

export function serviceOf(hostname: string): string | undefined {
  return HOSTS.find(([pattern]) => pattern.test(hostname))?.[1]
}

/** Names the service behind a URL, and how to label its JSON: Stripe objects, PostgREST rows, or plain fields. */
export function describeUrl(url: URL, method: string | null, client: string | null): Described {
  const service = client ?? serviceOf(url.hostname) ?? url.host
  const at: Endpoint = { service, method, endpoint: cleanPath(url.pathname) }
  if (service === 'Stripe') return { at, enter: stripeObjects }
  const table = /^\/rest\/v1\/([\w$]+)\/?$/.exec(url.pathname)?.[1]
  if (table) return { at, enter: postgrest(table, url.searchParams.get('select')) }
  const part = /^\/(auth|storage|functions)\/v1\//.exec(url.pathname)?.[1]
  if (part && service === 'Supabase') at.service = SUPABASE_PARTS[part]!
  return { at, enter: nested }
}
