import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright-core'
import { MONGO_PAGES, outside, pages, type Expected } from './expected'
import { mongoReady, startServers } from './servers'

const mongo = await mongoReady()

let browser: Browser
let stopServers: (() => void) | undefined

before(async () => {
  stopServers = await startServers()
  browser = await chromium.launch({ channel: 'chrome' })
})

after(async () => {
  await browser?.close()
  stopServers?.()
})

async function open(path: string, values: Expected): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`http://localhost:4478${path}`, { timeout: 60_000 })
  await page.locator('.hovertrace').waitFor({ state: 'attached' })
  for (const selector of Object.keys(values)) await page.locator(selector).waitFor()
  await page.waitForFunction(() => !document.body.innerText.includes('Waiting\t'))
  return { page, errors }
}

async function hover(page: Page, selector: string) {
  await page.mouse.move(2, 2)
  await page.locator('.hovertrace').waitFor({ state: 'hidden' })
  await page.locator(selector).hover()
  await page.locator('.hovertrace').waitFor({ timeout: 5_000 })
}

function section(page: Page, title: string) {
  return page.locator('.hovertrace section').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
}

for (const [path, values] of Object.entries(pages)) {
  const skip = MONGO_PAGES.has(path) && !mongo && 'MongoDB is not running. Start it with `pnpm mongo`.'
  test(`every value on ${path} shows its database columns`, { skip }, async (context) => {
    const { page, errors } = await open(path, values)
    for (const [selector, columns] of Object.entries(values)) {
      await context.test(selector, async () => {
        await hover(page, selector)
        assert.deepEqual((await section(page, 'Database').locator('code').allTextContents()).sort(), [...columns].sort())
      })
    }
    assert.deepEqual(errors, [])
    await page.close()
  })
}

test('values from outside APIs show the service, request, field and id, and no secrets', async (context) => {
  const values = Object.fromEntries(Object.keys(outside).map((selector) => [selector, []]))
  const { page, errors } = await open('/outside', values)
  for (const [selector, { call, fields }] of Object.entries(outside)) {
    await context.test(selector, async () => {
      await hover(page, selector)
      const panel = section(page, 'Outside API')
      const calls = await panel.locator('p.hovertrace-service').evaluateAll((nodes) =>
        nodes.map((node) => `${node.firstChild!.textContent} · ${node.querySelector('small')!.textContent}`),
      )
      assert.deepEqual(calls, [call])
      assert.deepEqual((await panel.locator('code').allTextContents()).sort(), [...fields].sort())
      assert.equal(await section(page, 'Database').count(), 0)
      assert.doesNotMatch((await panel.textContent())!, /sk_test|secret|access_token|local/)
    })
  }
  assert.deepEqual(errors, [])
  await page.close()
})

test('the panel follows a live price while hovering', async () => {
  const selector = '#live-1 .price'
  const { page } = await open('/live', { [selector]: [] })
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
  assert.match((await read()).panel, /ws:\/\/127\.0\.0\.1:4480\/prices/)
  await page.close()
})

test('the panel says when a value has no source', async () => {
  const { page, errors } = await open('/limits', { '#no-source': [] })
  await hover(page, '#no-source')
  assert.match((await section(page, 'No source found').textContent())!, /Prisma, Drizzle, Kysely, pg and Mongoose queries, live messages/)
  assert.match((await section(page, 'Code').textContent())!, /app\/limits\/page\.tsx:\d+.*RETURNS_WINDOW/)
  assert.deepEqual(errors, [])
  await page.close()
})

test('the panel says when a trace cannot be loaded', async () => {
  const { page } = await open('/limits', { '#raw-sql': [] })
  await page.route('**/api/hovertrace/**', (route) => route.fulfill({ status: 404, body: '{}' }))
  await hover(page, '#raw-sql')
  assert.match((await section(page, 'Trace not loaded').textContent())!, /Reload the page/)
  await page.close()
})

test('database values show the SQL that read them, collapsed and without parameter values', async () => {
  const checks = [
    ['/orders/1042', '#ship-status', 'orders'],
    ['/drizzle', '#drizzle-related', 'orders'],
    ['/kysely', '#kysely-joined', 'orders'],
    ['/pg', '#pg-customer', 'orders'],
  ] as const
  for (const [path, selector, table] of checks) {
    const { page, errors } = await open(path, { [selector]: [] })
    await hover(page, selector)
    const query = section(page, 'Database').locator('details').first()
    assert.equal(await query.evaluate((details: HTMLDetailsElement) => details.open), false)
    assert.match((await query.locator('summary').textContent())!, new RegExp(`^SELECT ${table}\\s*[\\d.]+ ms`, 'i'))
    const sql = (await query.locator('pre').textContent())!
    assert.match(sql, new RegExp(`from "?(public"?\\.)?"?${table}\\b`, 'i'))
    assert.match(sql, /\$1/)
    assert.doesNotMatch(sql, /1042/)
    assert.deepEqual(errors, [])
    await page.close()
  }
})

test('code links open in the editor picked in the panel, and the choice is remembered', async () => {
  const { page } = await open('/orders/1042', { '#ship-status': [] })
  await hover(page, '#ship-status')
  const picker = page.locator('.hovertrace footer select')
  const link = section(page, 'Code').locator('a').first()
  assert.equal(await picker.inputValue(), 'vscode')
  assert.match((await link.getAttribute('href'))!, /^vscode:\/\/file\/.+:\d+$/)
  await picker.selectOption('cursor')
  assert.match((await link.getAttribute('href'))!, /^cursor:\/\/file\//)
  await page.reload()
  await page.locator('#ship-status').waitFor()
  await hover(page, '#ship-status')
  assert.equal(await picker.inputValue(), 'cursor')
  assert.match((await section(page, 'Code').locator('a').first().getAttribute('href'))!, /^cursor:\/\/file\//)
  await page.close()
})
