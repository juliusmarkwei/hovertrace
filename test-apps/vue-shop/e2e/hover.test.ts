import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { connect } from 'node:net'
import { resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')
const port = (name: string, fallback: number) => Number(process.env[name] ?? fallback)
const PORT = port('VITE_PORT', 4481)
const EXPRESS_PORT = port('EXPRESS_PORT', 4482)
const env = { ...process.env, EXPRESS_PORT: String(EXPRESS_PORT) }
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
  await page.locator(selector).first().hover()
  await page.locator('.hovertrace').waitFor({ timeout: 5_000 })
}

const section = (page: Page, title: string) =>
  page.locator('.hovertrace section').filter({ has: page.getByRole('heading', { name: title, exact: true }) })

const LINE = ['order_items.quantity', 'order_items.unit_price_cents']

const VALUES: Record<string, { columns: string[]; code: RegExp }> = {
  '#api-status': { columns: ['orders.status'], code: /src\/ApiOrder\.vue:\d+.*order\.status/ },
  '#api-customer': { columns: ['customers.full_name'], code: /src\/ApiOrder\.vue:\d+/ },
  '#api-city': { columns: ['customers.city'], code: /src\/ApiOrder\.vue:\d+.*order\.city/ },
  '#local-status': { columns: ['orders.status'], code: /src\/ApiOrder\.vue:\d+status\.value = order\.value\.status/ },
  '#api-total': { columns: LINE, code: /src\/ApiOrder\.vue:\d+const totalCents = computed/ },
  '.line-name': { columns: ['order_items.product_name'], code: /src\/OrderLine\.vue:\d+/ },
  '.line-quantity': { columns: ['order_items.quantity'], code: /src\/OrderLine\.vue:\d+/ },
  '#store-customer': { columns: ['customers.full_name'], code: /src\/stores\/order\.ts:\d+customer\.value = order\.value\.customer/ },
  '#store-count': { columns: ['order_items.quantity'], code: /src\/stores\/order\.ts:\d+const itemCount = computed/ },
  '#store-status': { columns: ['orders.status'], code: /src\/StoreOrder\.vue:\d+/ },
}

test('values from the API server show their database columns', async (context) => {
  const { page, errors } = await open()
  for (const [selector, { columns, code }] of Object.entries(VALUES)) {
    await context.test(selector, async () => {
      await hover(page, selector)
      await section(page, 'Database').waitFor()
      assert.deepEqual((await section(page, 'Database').locator('code').allTextContents()).sort(), columns)
      assert.match((await section(page, 'Arrived through').textContent())!, /\/api\/orders\/1042/)
      assert.match((await section(page, 'Code').textContent())!, /api\/express\.ts:\d+/)
      assert.match((await section(page, 'Code').textContent())!, code)
    })
  }
  assert.deepEqual(errors, [])
  await page.close()
})

test('a live message shows the database columns its server read', async () => {
  const { page, errors } = await open()
  await hover(page, '#live-order-status')
  assert.deepEqual(await section(page, 'Database').locator('code').allTextContents(), ['orders.status'])
  assert.match((await section(page, 'Live message').textContent())!, /data\.status = paid/)
  assert.match((await section(page, 'Code').textContent())!, /src\/useLiveOrder\.ts:\d+status\.value = data\.status/)
  await hover(page, '#live-order-items')
  assert.deepEqual(await section(page, 'Database').locator('code').allTextContents(), ['order_items: number of rows returned'])
  assert.deepEqual(errors, [])
  await page.close()
})

test('local state and values written in code have no source', async () => {
  const { page, errors } = await open()
  await hover(page, '#no-source')
  assert.ok(await section(page, 'No source found').count())
  assert.match((await section(page, 'Code').textContent())!, /src\/App\.vue:\d+.*FREE_SHIPPING_CENTS/)
  await page.mouse.move(2, 2)
  await page.click('#more')
  await page.waitForFunction(() => document.querySelector('#local-quantity')?.textContent === '2')
  await hover(page, '#local-quantity')
  assert.ok(await section(page, 'No source found').count())
  assert.match((await section(page, 'Code').textContent())!, /src\/ApiOrder\.vue:\d+.*\{\{ quantity \}\}/)
  assert.deepEqual(errors, [])
  await page.close()
})
