const SECRET_KEY = /token|secret|passw|api_?key|apikey|authorization|cookie|credential|private_?key|signature|session/i
const SECRET_VALUE = /^(sk|rk|pk)_(test|live)_|^whsec_|_secret_|^eyJ[\w-]{6,}\.|^gh[pousr]_|^github_pat_|^xox[a-z]-|^AIza|^sbp_|^sb_(secret|publishable)_|^Bearer\s/i
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const MAX_VALUE = 200

export const REDACTED = '…'

export function looksSecret(text: string): boolean {
  if (SECRET_VALUE.test(text)) return true
  return text.length >= 32 && /^[\w-]+$/.test(text) && /\d/.test(text) && /[a-z]/i.test(text) && !UUID.test(text)
}

export const isSecretKey = (key: string) => SECRET_KEY.test(key)

export function shownValue(key: string, value: unknown): string | null {
  if (value === null || value === undefined || isSecretKey(key)) return null
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean' && typeof value !== 'bigint') {
    if (value instanceof Date) return value.toISOString()
    const { toDate, seconds, nanoseconds } = value as { toDate?: unknown; seconds?: unknown; nanoseconds?: unknown }
    if (typeof toDate !== 'function' || typeof seconds !== 'number' || typeof nanoseconds !== 'number') return null
    const date: unknown = toDate.call(value)
    return date instanceof Date ? date.toISOString() : null
  }
  const text = String(value)
  if (looksSecret(text)) return null
  return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE)}…` : text
}

export function shownId(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value)
  return looksSecret(text) ? null : text
}

/** Keeps only the path of a URL, with any segment that looks like a key replaced. */
export function cleanPath(path: string): string {
  const bare = path.split(/[?#]/, 1)[0] ?? ''
  return bare
    .split('/')
    .map((segment) => {
      let text = segment
      try {
        text = decodeURIComponent(segment)
      } catch {}
      return looksSecret(text) ? REDACTED : segment
    })
    .join('/')
}
