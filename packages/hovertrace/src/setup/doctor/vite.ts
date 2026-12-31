import { findViteEntry, firstExisting, hasServer, installedVersion, major, REGISTER, VITE_CONFIGS, VITE_ROOTS, viteFramework, type Package } from '../detect.ts'
import { findInspector, findSource, mountsPanel, read, rendersInspector, type Checks } from './checks.ts'
import { checkApi } from './server.ts'
import { isFramework, isHovertrace, readViteConfig, type Proxy } from './vite-config.ts'

const PLUGIN_FIX = 'Add hovertrace() from "hovertrace/vite" to the start of plugins, or run hovertrace init.'

function checkConfig(root: string, checks: Checks): Proxy[] {
  const config = firstExisting(root, VITE_CONFIGS)
  if (!config) {
    checks.problem('No vite.config file found.', 'Run hovertrace init, or create vite.config.ts with plugins: [hovertrace()].')
    return []
  }
  const source = read(root, config)
  let info
  try {
    info = readViteConfig(source, config)
  } catch {
    checks.problem(`${config} could not be read.`, 'Fix the syntax error in it, then run this again.')
    return []
  }
  const index = info.plugins?.findIndex(isHovertrace) ?? -1
  if (info.plugins && index >= 0) {
    const before = info.plugins.slice(0, index).filter(isFramework)
    if (before.length > 0) {
      const names = before.map(({ name }) => `${name}()`).join(', ')
      checks.problem(`In ${config}, hovertrace() comes after ${names}.`, 'Move hovertrace() to the start of plugins.')
    } else checks.ok(`${config} adds hovertrace() before framework plugins.`)
  } else if (!info.plugins && info.imported && /\bhovertrace\s*\(/.test(source)) {
    checks.ok(`${config} uses hovertrace().`)
    checks.note(`The plugins in ${config} could not be read. Make sure hovertrace() comes before framework plugins.`)
  } else checks.problem(`${config} does not add hovertrace() to plugins.`, PLUGIN_FIX)
  return info.proxies
}

function checkInspector(root: string, checks: Checks) {
  const entry = findViteEntry(root) ?? firstExisting(root, VITE_ROOTS)
  if (entry && rendersInspector(read(root, entry))) {
    checks.ok(`<Inspector /> is rendered in ${entry}.`)
    return
  }
  const elsewhere = findInspector(root, ['src', 'app'])
  const fix = 'Render <Inspector /> from "hovertrace/inspector" once, next to your app, or run hovertrace init.'
  if (elsewhere) checks.note(`${elsewhere} renders <Inspector />. Make sure it is on every page.`)
  else checks.problem(entry ? `${entry} does not render <Inspector />.` : 'No app entry renders <Inspector />.', fix)
}

function checkPanel(root: string, checks: Checks) {
  const entry = findViteEntry(root)
  if (entry && mountsPanel(read(root, entry))) {
    checks.ok(`mountPanel() is called in ${entry}.`)
    return
  }
  const elsewhere = findSource(root, ['src'], mountsPanel)
  const fix = 'Call mountPanel() from "hovertrace/panel" once, after mounting your app, or run hovertrace init.'
  if (elsewhere) checks.ok(`mountPanel() is called in ${elsewhere}.`)
  else checks.problem(entry ? `${entry} does not call mountPanel().` : 'No app entry calls mountPanel().', fix)
}

function checkProxies(proxies: Proxy[], scripts: Record<string, string>, api: string[], checks: Checks) {
  for (const { path, target } of proxies) checks.note(`server.proxy sends ${path} to ${target}.`)
  const traced = Object.keys(scripts).filter((name) => scripts[name]!.includes(REGISTER))
  for (const name of traced.filter((name) => !api.includes(name))) checks.ok(`The "${name}" script starts an API server with ${REGISTER}.`)
  if (proxies.length > 0 && traced.length === 0) {
    checks.note(`Start the API servers behind the proxy with ${REGISTER} to see their database values.`)
  }
}

export function checkVite(root: string, { packages, scripts }: Package, checks: Checks): Proxy[] {
  const version = installedVersion(root, 'vite') ?? packages.vite!
  if (major(version) >= 7) checks.ok(`Vite ${version}.`)
  else checks.problem(`Vite ${version} is too old. Hovertrace needs Vite 7 or later.`, 'Upgrade Vite to 7 or later.')

  checks.group = 'Setup'
  const proxies = checkConfig(root, checks)
  if (viteFramework(packages) === 'react') checkInspector(root, checks)
  else checkPanel(root, checks)
  const api = hasServer(packages) ? checkApi(scripts, checks) : []
  checks.group = 'Data sources'
  checkProxies(proxies, scripts, api, checks)
  return proxies
}
