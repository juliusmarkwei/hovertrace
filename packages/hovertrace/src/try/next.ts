import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'
import { withHovertrace } from '../integrations/next.ts'
import { CLIENT_PATHS } from './client.ts'
import { CLIENT_ENV } from './command.ts'
import { state } from './server.ts'

const DEVELOPMENT = 'phase-development-server'
const LOADER = fileURLToPath(new URL('../integrations/loader.js', import.meta.url))

type WebpackConfig = { resolve?: { alias?: Record<string, unknown> } }
type Rule = { loaders: unknown[] }

function aliases(directory: string): Record<string, string> {
  return Object.fromEntries(Object.entries(CLIENT_PATHS).map(([name, path]) => [`hovertrace/${name}`, join(directory, path)]))
}

export function tryNextConfig(config: NextConfig, dir: string): NextConfig {
  const traced = withHovertrace(config)
  const directory = process.env[CLIENT_ENV]
  if (!directory) return traced
  const targets = aliases(directory)
  const rules = traced.turbopack?.rules as Record<string, Rule> | undefined
  const webpack = traced.webpack!
  return {
    ...traced,
    turbopack: {
      ...traced.turbopack,
      rules: { ...rules, '*.ts': { ...rules!['*.ts']!, loaders: [LOADER] }, '*.tsx': { ...rules!['*.tsx']!, loaders: [LOADER] } },
      resolveAlias: { ...traced.turbopack?.resolveAlias, ...fromProject(targets, dir) },
    },
    webpack: (webpackConfig: WebpackConfig, context) => {
      const result: WebpackConfig = webpack(webpackConfig, context)
      if (context.dev && result?.resolve) result.resolve.alias = { ...result.resolve.alias, ...targets }
      return result
    },
  }
}

function fromProject(targets: Record<string, string>, dir: string): Record<string, string> {
  return Object.fromEntries(Object.entries(targets).map(([name, path]) => [name, `./${relative(dir, path).split(sep).join('/')}`]))
}

type LoadConfig = (phase: string, dir: string, options?: { rawConfig?: boolean }) => Promise<NextConfig>

export function wrapLoadConfig(loadConfig: LoadConfig): LoadConfig {
  return async (phase, dir, options) => {
    const config = await loadConfig(phase, dir, options)
    if (phase !== DEVELOPMENT || options?.rawConfig || process.env.NODE_ENV === 'production') return config
    state.answerTraces = true
    return tryNextConfig(config, dir)
  }
}
