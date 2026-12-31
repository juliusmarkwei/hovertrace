import { PRODUCTION } from '../setup/detect.ts'

export interface TryCommand {
  command: string
  args: string[]
  shell: boolean
}

export type Env = Record<string, string | undefined>

export const CLIENT_ENV = 'HOVERTRACE_TRY_CLIENT'

export function parseTry(flags: string[]): TryCommand | null {
  const words = flags[0] === '--' ? flags.slice(1) : flags
  const [command, ...args] = words
  if (!command || command.startsWith('-')) return null
  return { command, args, shell: args.length === 0 && /\s/.test(command) }
}

const RUNNERS = new Set(['pnpm', 'npm', 'yarn', 'bun'])
const PRODUCTION_COMMAND = /(?:^|[\s;&|(/])(?:next|vite|react-router|remix|astro|nuxt|vinxi|tsc)\s+(?:build|start|preview|serve)\b/
const BUILD_SCRIPT = /^(build|prod|production|preview)(:|$)/

function expand(words: string[], scripts: Record<string, string>): { script?: string; text: string } {
  const [runner, ...rest] = words
  if (runner && RUNNERS.has(runner)) {
    const names = rest[0] === 'run' || rest[0] === 'run-script' ? rest.slice(1) : rest
    const name = names.find((word) => !word.startsWith('-'))
    if (name && scripts[name] !== undefined) return { script: name, text: `${scripts[name]} ${names.slice(names.indexOf(name) + 1).join(' ')}` }
  }
  return { text: words.join(' ') }
}

export function refusal({ command, args }: TryCommand, scripts: Record<string, string>, env: Env): string | undefined {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production. Hovertrace only runs with dev servers.'
  const words = [...command.split(/\s+/), ...args].filter(Boolean)
  const { script, text } = expand(words, scripts)
  const production =
    (script !== undefined && BUILD_SCRIPT.test(script)) || PRODUCTION.test(text) || PRODUCTION_COMMAND.test(` ${text}`) || (!RUNNERS.has(words[0]!) && /^(build|start|preview)$/.test(words[1] ?? ''))
  return production ? `"${words.join(' ')}" builds or serves a production app. Run hovertrace try with your dev command, for example: hovertrace try -- pnpm dev` : undefined
}

export function tryEnvironment(env: Env, preload: string, client: string | undefined): Env {
  const flag = `--import=${preload}`
  const options = env.NODE_OPTIONS ?? ''
  return {
    ...env,
    NODE_OPTIONS: options.includes(flag) ? options : `${options} ${flag}`.trim(),
    [CLIENT_ENV]: client ?? '',
  }
}
