import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright-core'

const apps = resolve(import.meta.dirname, '../..')
const CLI = resolve(apps, '../packages/hovertrace/dist/cli.js')
const VITE_APP = resolve(apps, 'try-shop')
const NEXT_APP = resolve(apps, 'try-next')
const port = (name: string, fallback: number) => Number(process.env[name] ?? fallback)
const WEB_PORT = port('TRY_WEB_PORT', 4470)
const API_PORT = port('TRY_API_PORT', 4471)
const NEXT_PORT = port('TRY_NEXT_PORT', 4472)

const { NODE_OPTIONS: _options, NODE_TEST_CONTEXT: _context, ...inherited } = process.env
const running: ChildProcess[] = []
const changes = new Map<string, string>()
let browser: Browser

const isOpen = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect(port, '127.0.0.1')
    socket.once('connect', () => (socket.destroy(), done(true)))
    socket.once('error', () => done(false))
  })

const status = (root: string) => execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '--', '.'], { cwd: root, encoding: 'utf8' })

async function tryApp(root: string, ports: number[], env: Record<string, string>) {
  for (const taken of ports) if (await isOpen(taken)) throw new Error(`Port ${taken} is already in use`)
  changes.set(root, status(root))
  const child = spawn(process.execPath, [CLI, 'try', '--', 'pnpm', 'dev'], {
    cwd: root,
    detached: true,
    env: { ...inherited, NODE_ENV: 'development', ...env },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  running.push(child)
  for (let attempt = 0; attempt < 240; attempt++) {
    if ((await Promise.all(ports.map(isOpen))).every(Boolean)) return
    if (child.exitCode !== null) break
    await new Promise((done) => setTimeout(done, 250))
  }
  throw new Error(`hovertrace try did not start ${root}`)
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return
  const exited = new Promise((done) => child.once('exit', done))
  process.kill(-child.pid, 'SIGINT')
  const timer = setTimeout(() => child.pid && process.kill(-child.pid, 'SIGKILL'), 15_000)
  await exited
  clearTimeout(timer)
}

before(async () => {
  if (!(await isOpen(54329))) throw new Error('The database is not running. Start it with `pnpm db`.')
  await Promise.all([
    tryApp(VITE_APP, [WEB_PORT, API_PORT], { WEB_PORT: String(WEB_PORT), API_PORT: String(API_PORT) }),
    tryApp(NEXT_APP, [NEXT_PORT], { PORT: String(NEXT_PORT) }),
  ])
  browser = await chromium.launch({ channel: 'chrome' })
})

after(async () => {
  await browser?.close()
  await Promise.all(running.map(stop))
})

async function open(url: string): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && /hydrat/i.test(message.text()) && errors.push(message.text()))
  await page.goto(url, { timeout: 90_000 })
  await page.locator('.hovertrace').waitFor({ state: 'attached', timeout: 30_000 })
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'))
  return { page, errors }
}

async function panel(page: Page, selector: string, title: string): Promise<string> {
  await page.mouse.move(2, 2)
  await page.locator('.hovertrace').waitFor({ state: 'hidden' })
  await page.locator(selector).hover()
  const section = page.locator('.hovertrace section').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  await section.waitFor({ timeout: 10_000 })
  return section.innerText()
}

test('a Vite app shows the database columns behind values from its Express API', async () => {
  const { page, errors } = await open(`http://127.0.0.1:${WEB_PORT}/`)
  assert.match(await panel(page, '#customer', 'Database'), /customers\.full_name/)
  assert.match(await panel(page, '#customer', 'Arrived through'), /\/api\/orders\/1042/)
  const subtotal = await panel(page, '#subtotal', 'Database')
  assert.match(subtotal, /order_items\.unit_price_cents/)
  assert.match(subtotal, /order_items\.quantity/)
  assert.match(await panel(page, '#subtotal', 'Code'), /api\/server\.ts:\d+\s+for \(const item of order\.items\) subtotalCents \+=/)
  assert.deepEqual(errors, [])
  await page.close()
})

test('a Next.js app shows the database columns behind server and API values', async () => {
  const { page, errors } = await open(`http://127.0.0.1:${NEXT_PORT}/`)
  assert.match(await panel(page, '#customer', 'Database'), /customers\.full_name/)
  assert.match(await panel(page, '#subtotal', 'Code'), /lib\/orders\.ts:\d+/)
  assert.match(await panel(page, '#status', 'Database'), /orders\.status/)
  assert.match(await panel(page, '#status', 'Arrived through'), /\/api\/orders/)
  assert.deepEqual(errors, [])
  await page.close()
})

test('stopping leaves every project file as it was', async () => {
  await Promise.all(running.map(stop))
  for (const [root, before] of changes) {
    assert.equal(status(root), before, root)
    assert.equal(existsSync(resolve(root, 'node_modules/.cache/hovertrace')), false, root)
  }
})
