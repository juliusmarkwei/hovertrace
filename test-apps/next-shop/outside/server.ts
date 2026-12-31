import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { OUTSIDE_URL } from '../lib/outside-url'
import { customer, forecast, orders, paymentIntent, rates, repo, shipments } from './fixtures'

type Handler = (url: URL, request: IncomingMessage) => unknown

const routes: Partial<Record<string, Handler>> = {
  [`/v1/customers/${customer.id}`]: () => customer,
  [`/v1/payment_intents/${paymentIntent.id}`]: () => paymentIntent,
  '/rest/v1/orders': (url, request) => {
    const id = url.searchParams.get('id')?.replace(/^eq\./, '')
    const rows = id ? orders.filter((order) => String(order.id) === id) : orders
    return request.headers.accept?.includes('vnd.pgrst.object') ? rows[0] : rows
  },
  [`/repos/${repo.id}`]: () => repo,
  '/weather/lisbon': () => forecast,
  '/rates': () => rates,
  '/shipments': () => shipments,
}

function handle(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? '/', OUTSIDE_URL)
  const route = routes[url.pathname]
  const body = route ? route(url, request) : { error: { type: 'invalid_request_error', message: 'Not found' } }
  response.writeHead(route ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

const { hostname, port } = new URL(OUTSIDE_URL)
createServer(handle).listen(Number(port), hostname, () => console.log(`Outside APIs on ${OUTSIDE_URL}`))
