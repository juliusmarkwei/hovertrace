import assert from 'node:assert/strict'
import test from 'node:test'
import type { Read } from './reads.ts'

const page = globalThis as unknown as { window: unknown; location: URL }
page.window = globalThis
page.location = new URL('http://localhost:3000/orders')
const { getLookup } = await import('./reads.ts')
await import('./objects.ts')

function response(url: string, body: unknown, status = 200): Response {
  const result = new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  Object.defineProperty(result, 'url', { value: url })
  return result
}

const describe = (reads: Read[] | undefined) =>
  (reads ?? []).map((read) => (read.kind === 'service' ? `${read.service} ${read.method} ${read.endpoint} ${read.field}#${read.rowId}=${read.value}` : read.kind))

test('in the browser, JSON from another host is labelled as an outside API', async () => {
  const repo = await response('https://api.github.com/repos/7?access_token=abc', { id: 7, name: 'hovertrace' }).json()
  assert.deepEqual(describe(getLookup(repo)?.('name')), ['GitHub null /repos/7 name#7=hovertrace'])
  const text = await response('https://abc.supabase.co/rest/v1/orders?select=id,status', [{ id: 1042, status: 'paid' }]).text()
  const rows = JSON.parse(text) as { status: string }[]
  assert.equal(getLookup(rows[0])?.('status')[0]?.kind, 'service')
  assert.equal((getLookup(rows[0])?.('status')[0] as { object: string }).object, 'orders')
})

test('in the browser, JSON from the page itself and failed requests are not labelled as outside APIs', async () => {
  const own = await response('http://localhost:3000/api/orders', { status: 'paid' }).json()
  assert.deepEqual(describe(getLookup(own)?.('status')), ['response'])
  const failed = await response('https://api.github.com/repos/8', { message: 'Not Found' }, 404).json()
  assert.equal(getLookup(failed), undefined)
})
