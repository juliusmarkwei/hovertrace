import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { connect } from 'node:net'
import { resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')
const port = (name: string, fallback: number) => Number(process.env[name] ?? fallback)
const PORT = port('VITE_PORT', 4490)
const EXPRESS_PORT = port('EXPRESS_PORT', 4492)
const HONO_PORT = port('HONO_PORT', 4493)
const DATA_PORT = port('DATA_PORT', 4498)
const env = {
  ...process.env,
  EXPRESS_PORT: String(EXPRESS_PORT),
  HONO_PORT: String(HONO_PORT),
  VITE_HONO_PORT: String(HONO_PORT),
  DATA_PORT: String(DATA_PORT),
}
let browser: Browser
const servers: ChildProcess[] = []

const isOpen = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect(port, '127.0.0.1')
    socket.once('connect', () => (socket.destroy(), done(true)))
    socket.once('error', () => done(false))
  })

async function start(port: number, command: string, args: string[]) {
  if (await isOpen(port)) return
  const server = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] })
  servers.push(server)
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await isOpen(port)) return
    if (server.exitCode !== null) break
    await new Promise((done) => setTimeout(done, 250))
  }
  throw new Error(`${command} did not start on port ${port}`)
}

before(async () => {
  if (!(await isOpen(54329))) throw new Error('The database is not running. Start it with `pnpm db`.')
  const bin = (name: string) => resolve(root, 'node_modules/.bin', name)
  await Promise.all([
    start(PORT, bin('vite'), ['--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--force']),
    start(EXPRESS_PORT, bin('tsx'), ['--import', 'hovertrace/register', 'api/express.ts']),
    start(DATA_PORT, bin('tsx'), ['--import', 'hovertrace/register', 'api/data.ts']),
    start(HONO_PORT, process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', 'hovertrace/register', 'api/hono.cts']),
  ])
  browser = await chromium.launch({ channel: 'chrome' })
})

after(async () => {
  await browser?.close()
  for (const server of servers) server.kill()
})

async function open(): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${PORT}/`, { timeout: 60_000 })
  await page.locator('.hovertrace').waitFor({ state: 'attached' })
  await page.waitForFunction(() => !/Waiting|Loading/.test(document.body.innerText))
  return { page, errors }
}

async function hover(page: Page, selector: string) {
  await page.mouse.move(2, 2)
  await page.locator('.hovertrace').waitFor({ state: 'hidden' })
  await page.locator(selector).hover()
  await page.locator('.hovertrace').waitFor({ timeout: 5_000 })
}

const section = (page: Page, title: string) =>
  page.locator('.hovertrace section').filter({ has: page.getByRole('heading', { name: title, exact: true }) })

test('the panel follows a live price while hovering', async () => {
  const selector = '#live-1 .price'
  const { page, errors } = await open()
  await hover(page, selector)
  const read = () =>
    page.evaluate((target) => {
      const cents = Math.round(Number(document.querySelector(target)!.textContent!.replace(/[^0-9.]/g, '')) * 100)
      return { cents, panel: document.querySelector('.hovertrace')!.textContent! }
    }, selector)

  const seen = new Set<number>()
  for (let attempt = 0; attempt < 60 && seen.size < 3; attempt++) {
    const { cents, panel } = await read()
    if (panel.includes(`data.priceCents = ${cents}`)) seen.add(cents)
    await page.waitForTimeout(150)
  }
  assert.equal(seen.size, 3)
  assert.match((await read()).panel, new RegExp(`ws://127\\.0\\.0\\.1:${PORT}/prices`))
  const earlier = await section(page, 'Earlier').locator('li').allTextContents()
  const prices = earlier.filter((value) => /^\$\d+\.\d{2}\s*\d{1,2}:\d{2}:\d{2}(\s?[AP]M)?$/.test(value))
  assert.ok(prices.length >= 2 && earlier.length <= 5, `expected 2 to 5 earlier values with 2 prices, got ${earlier.join(' | ')}`)
  for (const value of earlier) assert.match(value, /\d{1,2}:\d{2}:\d{2}(\s?[AP]M)?$/)
  assert.deepEqual(errors, [])
  await page.close()
})

test('a total adds up every live price it read', async () => {
  const { page } = await open()
  await hover(page, '#live-total')
  const messages = await section(page, 'Live message').textContent()
  assert.match(messages!, /Desk lamp/)
  assert.match(messages!, /Dot grid notebook/)
  assert.match((await section(page, 'Code').textContent())!, /src\/LiveBasket\.tsx:\d+.*total \+=/)
  await page.close()
})

test('a live message shows the database columns its server read', async () => {
  const { page, errors } = await open()
  await hover(page, '#live-order-status')
  assert.deepEqual(await section(page, 'Database').locator('code').allTextContents(), ['orders.status'])
  assert.match((await section(page, 'Live message').textContent())!, /data\.status = paid/)
  assert.match((await section(page, 'Code').textContent())!, /api\/express\.ts:\d+/)
  await hover(page, '#live-order-items')
  assert.deepEqual(await section(page, 'Database').locator('code').allTextContents(), ['order_items: number of rows returned'])
  assert.deepEqual(errors, [])
  await page.close()
})

test('the panel says when a value has no source', async () => {
  const { page } = await open()
  await hover(page, '#no-source')
  assert.ok(await section(page, 'No source found').count())
  assert.match((await section(page, 'Code').textContent())!, /src\/App\.tsx:\d+.*FREE_SHIPPING_CENTS/)
  await page.close()
})

const API_VALUES: Record<string, { columns: string[]; through: string }> = {
  '#api-status': { columns: ['orders.status'], through: '/api/orders/1042' },
  '#api-customer': { columns: ['customers.full_name'], through: '/api/orders/1042' },
  '#api-subtotal': { columns: ['order_items.quantity', 'order_items.unit_price_cents'], through: '/api/orders/1042' },
  '#hono-name': { columns: ['customers.full_name'], through: `http://127.0.0.1:${HONO_PORT}/customers/7` },
  '#hono-city': { columns: ['customers.city'], through: `http://127.0.0.1:${HONO_PORT}/customers/7` },
}

test('values from separate API servers show their database columns', async (context) => {
  const { page, errors } = await open()
  for (const [selector, { columns, through }] of Object.entries(API_VALUES)) {
    await context.test(selector, async () => {
      await hover(page, selector)
      await section(page, 'Database').waitFor()
      assert.deepEqual((await section(page, 'Database').locator('code').allTextContents()).sort(), columns)
      assert.match((await section(page, 'Arrived through').textContent())!, new RegExp(through.replace(/[.]/g, '\\.')))
      assert.match((await section(page, 'Code').textContent())!, /api\/(express\.ts|hono\.cts):\d+/)
    })
  }
  assert.deepEqual(errors, [])
  await page.close()
})

type Expected = Record<string, { columns: string[]; through: string }>

const LINE = ['order_items.quantity', 'order_items.unit_price_cents']
const TRPC = '/trpc/order,customer?batch=1'
const SUPERJSON = '/trpc-superjson/order?batch=1'

const LIBRARY_VALUES: Expected = {
  '#query-status': { columns: ['orders.status'], through: '/api/basket/1042' },
  '#query-customer': { columns: ['customers.full_name'], through: '/api/basket/1042' },
  '#query-item': { columns: ['order_items.product_name'], through: '/api/basket/1042' },
  '#query-line': { columns: LINE, through: '/api/basket/1042' },
  '#swr-status': { columns: ['orders.status'], through: '/api/basket/1042?client=swr' },
  '#swr-city': { columns: ['customers.city'], through: '/api/basket/1042?client=swr' },
  '#swr-item': { columns: ['order_items.product_name'], through: '/api/basket/1042?client=swr' },
  '#trpc-status': { columns: ['orders.status'], through: TRPC },
  '#trpc-item': { columns: ['order_items.product_name'], through: TRPC },
  '#trpc-customer': { columns: ['customers.full_name'], through: TRPC },
  '#trpc-city': { columns: ['customers.city'], through: TRPC },
  '#trpc-superjson-status': { columns: ['orders.status'], through: SUPERJSON },
  '#trpc-superjson-customer': { columns: ['customers.full_name'], through: SUPERJSON },
  '#apollo-status': { columns: ['orders.status'], through: '/graphql' },
  '#apollo-customer': { columns: ['customers.full_name'], through: '/graphql' },
  '#apollo-city': { columns: ['customers.city'], through: '/graphql' },
  '#apollo-item': { columns: ['order_items.product_name'], through: '/graphql' },
  '#apollo-total': { columns: LINE, through: '/graphql' },
  '#urql-status': { columns: ['orders.status'], through: '/graphql?query=query+UrqlOrder' },
  '#urql-customer': { columns: ['customers.full_name'], through: '/graphql?query=query+UrqlOrder' },
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

async function expectColumns(page: Page, expected: Expected, context: { test: (name: string, run: () => Promise<void>) => Promise<void> }) {
  for (const [selector, { columns, through }] of Object.entries(expected)) {
    await context.test(selector, async () => {
      await hover(page, selector)
      await section(page, 'Database').waitFor()
      assert.deepEqual((await section(page, 'Database').locator('code').allTextContents()).sort(), columns)
      assert.match((await section(page, 'Arrived through').textContent())!, new RegExp(escape(through)))
    })
  }
}

async function refresh(page: Page, button: string, counter: string) {
  await page.mouse.move(2, 2)
  await page.locator('.hovertrace').waitFor({ state: 'hidden' })
  const before = await page.locator(counter).textContent()
  await page.click(button)
  await page.waitForFunction(([target, text]) => document.querySelector(target!)?.textContent !== text, [counter, before])
}

test('values read through data libraries show their database columns', async (context) => {
  const { page, errors } = await open()
  await expectColumns(page, LIBRARY_VALUES, context)
  assert.deepEqual(errors, [])
  await page.close()
})

test('values copied by structural sharing on a refetch keep their database columns', async (context) => {
  const { page, errors } = await open()
  await refresh(page, '#query-refresh', '#query-requests')
  await refresh(page, '#swr-refresh', '#swr-requests')
  const refetched = Object.fromEntries(Object.entries(LIBRARY_VALUES).filter(([selector]) => /^#(query|swr)-/.test(selector)))
  await expectColumns(page, refetched, context)
  await context.test('a value with no database column still shows its request', async () => {
    await hover(page, '#query-checked')
    assert.match((await section(page, 'Arrived through').textContent())!, /items\[0\]\.checkedAt/)
    assert.equal(await section(page, 'Database').count(), 0)
  })
  assert.deepEqual(errors, [])
  await page.close()
})
