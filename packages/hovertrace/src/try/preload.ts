import { register } from 'node:module'
import { isAppFile } from '../integrations/node/compile.ts'

const HELPERS = /[\\/](?:pnpm|npm|npx|yarn|corepack|concurrently|npm-run-all2?|nodemon|wait-on|cross-env|dotenv-cli)[\\/]|[\\/](?:npm-cli|npx-cli|pnpm)\.c?js$/

async function activate() {
  const entry = process.argv[1] ?? ''
  if (HELPERS.test(entry)) return
  const dist = new URL('..', import.meta.url).href
  register('./hooks.js', import.meta.url, { data: { dist } })
  const { hookCommonJs } = await import('./cjs.ts')
  hookCommonJs()
  const { serveTryPanel } = await import('./server.ts')
  if (isAppFile(entry)) {
    const { start } = await import('../integrations/node/start.ts')
    start(process.cwd())
  }
  serveTryPanel()
}

if (process.env.NODE_ENV !== 'production') await activate()
