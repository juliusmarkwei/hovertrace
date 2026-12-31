import { join } from 'node:path'
import type { Plugin, PluginOption, UserConfig } from 'vite'
import { hovertrace } from '../integrations/vite.ts'
import { CLIENT_PATHS } from './client.ts'
import { CLIENT_ENV } from './command.ts'

type Env = { command?: string }
type Exported = UserConfig | Promise<UserConfig> | ((env: Env) => UserConfig | Promise<UserConfig>)

function clientAliases(): Plugin | undefined {
  const directory = process.env[CLIENT_ENV]
  if (!directory) return undefined
  const alias = Object.entries(CLIENT_PATHS).map(([name, path]) => ({ find: new RegExp(`^hovertrace/${name}$`), replacement: join(directory, path) }))
  return {
    name: 'hovertrace:try',
    apply: 'serve',
    config: () => ({ resolve: { alias } }),
  }
}

const hasHovertrace = (plugins: PluginOption[]) =>
  plugins.flat(Infinity as 1).some((plugin) => typeof plugin === 'object' && plugin !== null && !Array.isArray(plugin) && 'name' in plugin && plugin.name === 'hovertrace')

async function withPlugins(pending: UserConfig | Promise<UserConfig>, env: Env | undefined): Promise<UserConfig> {
  const config = await pending
  if (typeof config !== 'object' || config === null || (env && env.command !== 'serve')) return config
  const plugins = config.plugins ?? []
  if (hasHovertrace(plugins)) return config
  const added = [clientAliases(), hovertrace()].filter((plugin) => plugin !== undefined)
  return { ...config, plugins: [...added, ...plugins] }
}

export function wrapViteConfig(exported: Exported): Exported {
  if (typeof exported === 'function') return (env: Env) => withPlugins(exported(env), env)
  return withPlugins(exported, undefined)
}
