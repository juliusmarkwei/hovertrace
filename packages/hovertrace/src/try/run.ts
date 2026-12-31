import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { constants } from 'node:os'
import { join } from 'node:path'
import { prepareClient } from './client.ts'
import { parseTry, refusal, tryEnvironment } from './command.ts'

const PRELOAD = new URL('./preload.js', import.meta.url).href

function scripts(root: string): Record<string, string> {
  const file = join(root, 'package.json')
  if (!existsSync(file)) return {}
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {}
  } catch {
    return {}
  }
}

export const TRY_USAGE = 'hovertrace try -- <your dev command>, for example: hovertrace try -- pnpm dev'

export function runTry(flags: string[], root: string): Promise<number> {
  const command = parseTry(flags)
  if (!command) {
    console.error(`Usage: ${TRY_USAGE}`)
    return Promise.resolve(1)
  }
  const refused = refusal(command, scripts(root), process.env)
  if (refused) {
    console.error(refused)
    return Promise.resolve(1)
  }
  const client = prepareClient(root)
  console.warn('Hovertrace: tracing this dev server without changing any project file. Keep it private.')
  const child = spawn(command.command, command.args, {
    cwd: root,
    stdio: 'inherit',
    env: tryEnvironment(process.env, PRELOAD, client.directory) as NodeJS.ProcessEnv,
    shell: command.shell || process.platform === 'win32',
  })
  const forward = (signal: NodeJS.Signals) => () => child.kill(signal)
  const signals = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map((signal) => [signal, forward(signal)] as const)
  for (const [signal, handler] of signals) process.on(signal, handler)
  return new Promise((done) => {
    const finish = (code: number) => {
      for (const [signal, handler] of signals) process.off(signal, handler)
      client.cleanup()
      done(code)
    }
    child.on('error', (error) => {
      console.error(`Could not run ${command.command}: ${error.message}`)
      finish(1)
    })
    child.on('exit', (code, signal) => finish(code ?? 128 + (signal ? constants.signals[signal] : 0)))
  })
}
