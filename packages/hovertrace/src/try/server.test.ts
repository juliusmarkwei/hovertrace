import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { serveTryPanel, state } from './server.ts'

serveTryPanel()
const PAGE = { accept: 'text/html,application/xhtml+xml', 'accept-encoding': 'gzip' }
const SCRIPT = '<script type="module" src="/__hovertrace/panel.js"></script>'

async function serve(handler: RequestListener, path = '/', headers: Record<string, string> = PAGE) {
  const server = createServer(handler)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers })
    return { status: response.status, headers: response.headers, body: await response.text() }
  } finally {
    server.close()
  }
}

test('adds the panel to a page sent at once and drops its old length', async () => {
  const html = '<!doctype html><html><head><title>Shop</title></head><body>ok</body></html>'
  const { body, headers } = await serve((_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.setHeader('content-length', Buffer.byteLength(html))
    response.end(html)
  })
  assert.equal(body, html.replace('</head>', `${SCRIPT}</head>`))
  assert.notEqual(headers.get('content-length'), String(Buffer.byteLength(html)))
})

test('adds the panel to a streamed page once', async () => {
  const { body } = await serve((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html', 'Content-Length': '999' })
    response.write(Buffer.from('<html><head><meta charset="utf-8"></head>'))
    response.write('<body><p>£5</p><head></head>')
    response.end('</body></html>')
  })
  assert.equal(body, `<html><head><meta charset="utf-8">${SCRIPT}</head><body><p>£5</p><head></head></body></html>`)
})

test('leaves other responses alone', async () => {
  const page = '<html><head></head></html>'
  const json = await serve((_request, response) => response.writeHead(200, { 'content-type': 'application/json' }).end('{"a":"</head>"}'))
  assert.equal(json.body, '{"a":"</head>"}')
  const fetched = await serve((_request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(page), '/', {})
  assert.equal(fetched.body, page)
  const missing = await serve((_request, response) => response.writeHead(404, { 'content-type': 'text/html' }).end(page))
  assert.equal(missing.body, page)
})

test('asks the app for an uncompressed page', async () => {
  const { body } = await serve((request, response) => response.end(String(request.headers['accept-encoding'])))
  assert.equal(body, 'undefined')
  const api = await serve((request, response) => response.end(String(request.headers['accept-encoding'])), '/api', { 'accept-encoding': 'gzip' })
  assert.equal(api.body, 'gzip')
})

test('serves the panel files and nothing else from the package', async () => {
  const app: RequestListener = (_request, response) => response.end('app')
  const panel = await serve(app, '/__hovertrace/panel.js', {})
  assert.match(panel.headers.get('content-type')!, /javascript/)
  assert.match(panel.body, /import \{ watch \} from '\/__hovertrace\/browser\/watch\.js'/)
  assert.match((await serve(app, '/__hovertrace/browser/watch.js', {})).body, /export function watch/)
  assert.match((await serve(app, '/__hovertrace/tracing/store.js', {})).body, /export function load/)
  assert.equal((await serve(app, '/__hovertrace/../cli.js', {})).body, 'app')
  assert.equal((await serve(app, '/__hovertrace/try/preload.js', {})).body, 'app')
})

test('answers trace requests only for apps without their own route', async () => {
  const app: RequestListener = (_request, response) => response.end('app')
  assert.equal((await serve(app, '/api/hovertrace/missing', {})).body, 'app')
  state.answerTraces = true
  try {
    assert.equal((await serve(app, '/api/hovertrace/missing', {})).status, 404)
    assert.equal((await serve(app, '/api/hovertrace/content-abc', {})).body, '[]')
  } finally {
    state.answerTraces = false
  }
})
