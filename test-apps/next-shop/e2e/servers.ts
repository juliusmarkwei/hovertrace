import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { resolve } from 'node:path'
import { OUTSIDE_URL } from '../lib/outside-url'
import { seedMongo } from '../mongo/seed'

const root = resolve(import.meta.dirname, '..')
if (!process.env.MONGODB_URL && existsSync(resolve(root, '.env'))) process.loadEnvFile(resolve(root, '.env'))
const MONGODB_URL = process.env.MONGODB_URL ?? 'mongodb://127.0.0.1:27017/shop'

function isOpen(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(port, host)
    socket.once('connect', () => (socket.destroy(), done(true)))
    socket.once('error', () => done(false))
  })
}

async function start(port: number, command: string, args: string[]): Promise<ChildProcess | undefined> {
  if (await isOpen(port)) return undefined
  const server = spawn(resolve(root, 'node_modules/.bin', command), args, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await isOpen(port)) return server
    if (server.exitCode !== null) break
    await new Promise((done) => setTimeout(done, 250))
  }
  server.kill()
  throw new Error(`${command} did not start on port ${port}`)
}

/** MongoDB is only needed for the Mongoose page, so its tests are skipped when it is not running, except on CI. */
export async function mongoReady(): Promise<boolean> {
  const { hostname, port } = new URL(MONGODB_URL)
  if (await isOpen(Number(port || 27017), hostname)) return true
  if (process.env.CI) throw new Error('MongoDB is not running. Start it with `pnpm mongo`.')
  return false
}

export async function startServers(): Promise<() => void> {
  if (!(await isOpen(54329))) throw new Error('The database is not running. Start it with `pnpm db`.')
  if (await mongoReady()) await seedMongo(MONGODB_URL)
  const live = await start(4480, 'tsx', ['live/server.ts'])
  const outside = await start(Number(new URL(OUTSIDE_URL).port), 'tsx', ['outside/server.ts'])
  const shop = await start(4478, 'next', ['dev', '--hostname', '127.0.0.1', '--port', '4478'])
  return () => {
    live?.kill()
    outside?.kill()
    shop?.kill()
  }
}
