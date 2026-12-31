import '../tracing/objects.ts'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import axiosLibrary from 'axios'
import ky from 'ky'
import { ofetch } from 'ofetch'
import Stripe from 'stripe'
import { axios } from './axios.ts'
import { firestore } from './firestore.ts'
import { parseSelect } from './postgrest.ts'
import { cleanPath, shownValue } from './secrets.ts'
import { stripe } from './stripe.ts'
import { getLookup, type Read } from '../tracing/reads.ts'

const customer = (id: string, email: string) => ({ id, object: 'customer', email, address: { city: 'Lisbon' }, metadata: {} })
const ORDERS = [
  { id: 1042, status: 'paid', customer: { id: 7, full_name: 'Maya Lin' }, items: [{ id: 1, quantity: 2 }] },
  { id: 1043, status: 'open', customer: { id: 8, full_name: 'Sam Roe' }, items: [] },
]

function route(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? '/', 'http://localhost')
  const send = (status: number, body: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (url.pathname === '/v1/customers/cus_123') return send(200, customer('cus_123', 'maya@example.com'))
  if (url.pathname === '/v1/customers/cus_missing') return send(404, { error: { type: 'invalid_request_error', message: 'No such customer' } })
  if (url.pathname === '/v1/customers') {
    const second = url.searchParams.has('starting_after')
    const data = second ? [customer('cus_3', 'c@example.com')] : [customer('cus_1', 'a@example.com'), customer('cus_2', 'b@example.com')]
    return send(200, { object: 'list', data, has_more: !second, url: '/v1/customers' })
  }
  if (url.pathname === '/v1/payment_intents/pi_1') return send(200, { id: 'pi_1', object: 'payment_intent', amount: 2000, client_secret: 'pi_1_secret_abc' })
  if (url.pathname === '/api/repos/7') return send(200, { id: 7, name: 'hovertrace', owner: { id: 3, login: 'maya' }, api_key: 'sk_live_abc', tags: ['a'] })
  if (url.pathname === '/api/broken') return send(500, { message: 'broken' })
  if (url.pathname === '/rest/v1/orders') {
    const single = request.headers.accept?.includes('vnd.pgrst.object')
    return send(200, single ? ORDERS[0] : ORDERS)
  }
  send(404, { error: 'not found' })
}

let base = ''
const server = createServer(route)
before(() => new Promise<void>((done) => server.listen(0, '127.0.0.1', () => {
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  done()
})))
after(() => new Promise<void>((done) => server.close(() => done())))

const describe = (read: Read) => {
  assert.equal(read.kind, 'service')
  if (read.kind !== 'service') return ''
  const request = [read.method, read.endpoint].filter(Boolean).join(' ')
  return `${read.service} ${request} ${read.object ? `${read.object}.` : ''}${read.field}#${read.rowId}=${read.value}`
}
const reads = (value: unknown, key: string) => (getLookup(value)?.(key) ?? []).map(describe)
const host = () => new URL(base).host

test('server fetch: json() is labelled with service, method, path and field, without the query string', async () => {
  const repo = await (await fetch(`${base}/api/repos/7?token=abc`, { method: 'GET' })).json()
  assert.deepEqual(JSON.parse(JSON.stringify(repo)), { id: 7, name: 'hovertrace', owner: { id: 3, login: 'maya' }, api_key: 'sk_live_abc', tags: ['a'] })
  assert.deepEqual(reads(repo, 'name'), [`${host()} GET /api/repos/7 name#7=hovertrace`])
  assert.deepEqual(reads(repo.owner, 'login'), [`${host()} GET /api/repos/7 owner.login#3=maya`])
  assert.deepEqual(reads(repo, 'api_key'), [`${host()} GET /api/repos/7 api_key#7=null`])
  assert.deepEqual(reads(repo.tags, '0'), [])
})

test('server fetch: text() and JSON.parse, as used by ky, ofetch and supabase-js, is labelled', async () => {
  const text = await (await fetch(`${base}/api/repos/7`)).text()
  assert.deepEqual(reads(JSON.parse(text), 'name'), [`${host()} GET /api/repos/7 name#7=hovertrace`])
  assert.deepEqual(reads(JSON.parse(text), 'name'), [])
  const fromKy = await ky.get(`${base}/api/repos/7`).json<{ name: string }>()
  assert.deepEqual(reads(fromKy, 'name'), [`${host()} GET /api/repos/7 name#7=hovertrace`])
  const fromOfetch = await ofetch(`${base}/api/repos/7`)
  assert.deepEqual(reads(fromOfetch, 'name'), [`${host()} GET /api/repos/7 name#7=hovertrace`])
})

test('server fetch: error responses are left alone and still behave the same', async () => {
  const response = await fetch(`${base}/api/broken`)
  assert.equal(response.status, 500)
  assert.deepEqual(reads(await response.json(), 'message'), [])
  await assert.rejects(ky.get(`${base}/api/broken`, { retry: 0 }).json(), (error: Error) => error.name === 'HTTPError')
})

test('axios: the Node http adapter, the fetch adapter and created instances are labelled', async () => {
  const viaHttp = await axios(axiosLibrary.get(`${base}/api/repos/7?token=abc`))
  assert.deepEqual(reads(viaHttp.data, 'name'), [`${host()} GET /api/repos/7 name#7=hovertrace`])
  const viaFetch = await axios(axiosLibrary.get(`${base}/api/repos/7`, { adapter: 'fetch' }))
  assert.deepEqual(reads(viaFetch.data, 'name'), [`${host()} GET /api/repos/7 name#7=hovertrace`])
  const instance = axios(axiosLibrary.create({ baseURL: `${base}/api` }))
  const fromInstance = await instance.get('/repos/7')
  assert.deepEqual(reads(fromInstance.data.owner, 'login'), [`${host()} GET /api/repos/7 owner.login#3=maya`])
  await assert.rejects(axios(axiosLibrary.get(`${base}/api/broken`)), (error: unknown) => axiosLibrary.isAxiosError(error) && error.response?.status === 500)
})

test('Supabase: PostgREST rows are labelled with table, column and row id, embedded tables with theirs', async () => {
  const supabase = createClient(base, 'sb_publishable_test', { auth: { persistSession: false } })
  const { data, error } = await supabase.from('orders').select('id, state:status, customer:customers(id, full_name), items:order_items(id, quantity)')
  assert.equal(error, null)
  const rows = data as unknown as typeof ORDERS
  const service = 'Supabase GET /rest/v1/orders'
  assert.deepEqual(reads(rows[0], 'status'), [`${service} orders.status#1042=paid`])
  assert.deepEqual(reads(rows[1]!.customer, 'full_name'), [`${service} customers.full_name#8=Sam Roe`])
  assert.deepEqual(reads(rows[0]!.items[0], 'quantity'), [`${service} order_items.quantity#1=2`])
  const { data: single } = await supabase.from('orders').select('id, status').eq('id', 1042).single()
  assert.deepEqual(reads(single, 'status'), [`${service} orders.status#1042=paid`])
})

test('PostgREST select lists name renamed columns and embedded tables', () => {
  const selection = parseSelect('id, state:status, total::text, customer:customers!inner(id, name:full_name), order_items(quantity)')
  assert.deepEqual([...selection.columns], [['state', 'status'], ['total', 'total']])
  assert.deepEqual([...selection.embeds.keys()], ['customer', 'order_items'])
  assert.deepEqual([...selection.embeds.get('customer')!.selection.columns], [['name', 'full_name']])
})

test('Stripe: SDK results are labelled with object type, id and API path, and errors and pagination are unchanged', async () => {
  const port = Number(new URL(base).port)
  for (const httpClient of [undefined, Stripe.createFetchHttpClient()]) {
    const client = stripe(new Stripe('sk_test_123', { host: '127.0.0.1', port, protocol: 'http', maxNetworkRetries: 0, httpClient }))
    const found = await client.customers.retrieve('cus_123')
    assert.equal(found.lastResponse.statusCode, 200)
    assert.deepEqual(reads(found, 'email'), ['Stripe GET /v1/customers/cus_123 customer.email#cus_123=maya@example.com'])
    assert.deepEqual(reads((found as Stripe.Customer).address, 'city'), ['Stripe GET /v1/customers/cus_123 customer.address.city#cus_123=Lisbon'])
    const intent = await client.paymentIntents.retrieve('pi_1')
    assert.deepEqual(reads(intent, 'client_secret'), ['Stripe GET /v1/payment_intents/pi_1 payment_intent.client_secret#pi_1=null'])
    await assert.rejects(client.customers.retrieve('cus_missing'), (error: unknown) => error instanceof Stripe.errors.StripeInvalidRequestError)
    const emails: unknown[] = []
    await client.customers.list({ limit: 2 }).autoPagingEach((item) => void emails.push(reads(item, 'email')[0]))
    assert.deepEqual(emails, [
      'Stripe GET /v1/customers customer.email#cus_1=a@example.com',
      'Stripe GET /v1/customers customer.email#cus_2=b@example.com',
      'Stripe GET /v1/customers customer.email#cus_3=c@example.com',
    ])
  }
})

test('Firestore: data() of any snapshot is labelled with collection, field and document id', () => {
  class DocumentSnapshot {
    constructor(readonly id: string, readonly ref: { path: string; parent: { id: string } }, private readonly fields: unknown) {}
    data(): unknown {
      return this.fields === undefined ? undefined : structuredClone(this.fields)
    }
  }
  class QueryDocumentSnapshot extends DocumentSnapshot {
    override data(): unknown {
      return super.data()
    }
  }
  const unsubscribe = () => undefined
  assert.equal(firestore(unsubscribe, DocumentSnapshot), unsubscribe)
  firestore(Promise.resolve(), DocumentSnapshot)
  const snapshot = new QueryDocumentSnapshot('abc', { path: 'orders/abc', parent: { id: 'orders' } }, { status: 'paid', address: { city: 'Lisbon' } })
  const data = snapshot.data() as { status: string; address: { city: string } }
  assert.notEqual(snapshot.data(), data)
  assert.deepEqual(reads(data, 'status'), ['Firestore orders/abc orders.status#abc=paid'])
  assert.deepEqual(reads(data.address, 'city'), ['Firestore orders/abc orders.address.city#abc=Lisbon'])
  assert.equal(new DocumentSnapshot('gone', { path: 'orders/gone', parent: { id: 'orders' } }, undefined).data(), undefined)
})

test('secrets are kept out of paths and values', () => {
  assert.equal(cleanPath('/v1/customers/cus_123?expand=x'), '/v1/customers/cus_123')
  assert.equal(cleanPath('/keys/sk_live_51Habc/charges'), '/keys/…/charges')
  assert.equal(cleanPath('/v1/payment_intents/pi_1_secret_abc'), '/v1/payment_intents/…')
  assert.equal(cleanPath('/hooks/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig'), '/hooks/…')
  assert.equal(cleanPath('/files/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8'), '/files/…')
  assert.equal(cleanPath('/rows/123e4567-e89b-12d3-a456-426614174000'), '/rows/123e4567-e89b-12d3-a456-426614174000')
  assert.equal(shownValue('access_token', 'abc'), null)
  assert.equal(shownValue('note', 'ghp_abcdef'), null)
  assert.equal(shownValue('email', 'maya@example.com'), 'maya@example.com')
})
