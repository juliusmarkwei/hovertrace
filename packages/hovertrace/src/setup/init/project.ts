import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  addRegister,
  apiScripts,
  detectKind,
  findApp,
  findLayouts,
  findMiddleware,
  findPackageManager,
  findViteEntry,
  firstExisting,
  hasDatabase,
  hasServer,
  major,
  NEXT_CONFIGS,
  NO_DATABASE,
  NO_PROJECT,
  PRODUCTION,
  readPackage,
  REGISTER,
  RUNNER,
  SetupError,
  VITE_CONFIGS,
  VITE_ROOTS,
  viteFramework,
  type Package,
  type PackageManager,
} from '../detect.ts'
import { editConfig, editEntry, editLayout, editViteConfig } from './edit.ts'
import { editPanelEntry } from './panel.ts'

export { SetupError }

export interface Change {
  file: string
  content: string
  created: boolean
}

export interface Plan {
  installed: boolean
  packageManager: PackageManager
  changes: Change[]
  alreadyDone: string[]
  manual: string[]
  notes: string[]
}

function startPlan(root: string, packages: Record<string, string>) {
  const plan: Plan = {
    installed: 'hovertrace' in packages,
    packageManager: findPackageManager(root),
    changes: [],
    alreadyDone: [],
    manual: [],
    notes: [],
  }

  function edit(file: string, module: string, change: (source: string, file: string) => string | null, manual: string) {
    const source = readFileSync(join(root, file), 'utf8')
    if (source.includes(module)) {
      plan.alreadyDone.push(file)
      return
    }
    const content = change(source, file)
    if (content === null) plan.manual.push(`${file}: ${manual}`)
    else plan.changes.push({ file, content, created: false })
  }

  return { plan, edit, typescript: existsSync(join(root, 'tsconfig.json')) }
}

export function planSetup(root: string): Plan {
  const found = readPackage(root)
  const { packages, scripts } = found
  const kind = detectKind(found)
  if (kind === 'next') return planNext(root, packages)
  if (kind === 'vite') return planVite(root, found)
  if (kind === 'server') return planServer(root, packages, scripts)
  throw new SetupError(NO_PROJECT)
}

function planNext(root: string, packages: Record<string, string>): Plan {
  const next = packages.next!
  if (major(next) < 16) throw new SetupError(`Hovertrace needs Next.js 16 or later. This app uses ${next}.`)
  const app = findApp(root)
  if (!app) throw new SetupError('No app folder found. Hovertrace supports the App Router only.')
  const { plan, edit, typescript } = startPlan(root, packages)

  const config = firstExisting(root, NEXT_CONFIGS)
  if (config) {
    edit(config, 'hovertrace/next', editConfig, 'wrap your config with withHovertrace(...) from "hovertrace/next".')
  } else {
    const content = 'import { withHovertrace } from "hovertrace/next";\n\nexport default withHovertrace({});\n'
    plan.changes.push({ file: typescript ? 'next.config.ts' : 'next.config.mjs', content, created: true })
  }

  const route = join(app, 'api/hovertrace/[id]', typescript ? 'route.ts' : 'route.js')
  if (existsSync(join(root, route))) plan.alreadyDone.push(route)
  else plan.changes.push({ file: route, content: 'export { GET } from "hovertrace/route";\n', created: true })

  const layouts = findLayouts(root, app)
  const manual = 'put <Inspector /> from "hovertrace/inspector" at the end of <body>.'
  if (layouts.length === 0) plan.manual.push(`Root layout: ${manual}`)
  for (const layout of layouts) edit(layout, 'hovertrace/inspector', editLayout, manual)

  const middleware = findMiddleware(root, app)
  if (middleware) plan.notes.push(`If ${middleware} requires sign-in, let /api/hovertrace/* through during development.`)
  if (!typescript) plan.notes.push('This app has no tsconfig.json. Only values in .ts and .tsx files are followed so far.')
  if (!hasDatabase(packages)) plan.notes.push(`${NO_DATABASE} Without one of them, only WebSocket and server-sent event messages show a source so far.`)
  return plan
}

function planVite(root: string, { packages, scripts }: Package): Plan {
  const vite = packages.vite!
  if (major(vite) < 7) throw new SetupError(`Hovertrace needs Vite 7 or later. This app uses ${vite}.`)
  const { plan, edit, typescript } = startPlan(root, packages)

  const config = firstExisting(root, VITE_CONFIGS)
  if (config) {
    edit(config, 'hovertrace/vite', editViteConfig, 'add hovertrace() from "hovertrace/vite" to the start of plugins.')
  } else {
    const content = 'import { hovertrace } from "hovertrace/vite";\nimport { defineConfig } from "vite";\n\nexport default defineConfig({\n  plugins: [hovertrace()],\n});\n'
    plan.changes.push({ file: typescript ? 'vite.config.ts' : 'vite.config.mjs', content, created: true })
  }

  const framework = viteFramework(packages)
  const entry = findViteEntry(root)
  if (framework === 'react') {
    const manual = 'render <Inspector /> from "hovertrace/inspector" once, next to your app.'
    const layout = entry ? undefined : firstExisting(root, VITE_ROOTS)
    if (entry) edit(entry, 'hovertrace/inspector', editEntry, manual)
    else if (layout && readFileSync(join(root, layout), 'utf8').includes('<body')) edit(layout, 'hovertrace/inspector', editLayout, manual)
    else plan.manual.push(`App entry: ${manual}`)
  } else {
    const manual = 'call mountPanel() from "hovertrace/panel" once, after mounting your app.'
    if (entry) edit(entry, 'hovertrace/panel', editPanelEntry, manual)
    else if (packages['@sveltejs/kit']) plan.manual.push('src/routes/+layout.svelte: call mountPanel() from "hovertrace/panel" in onMount.')
    else plan.manual.push(`App entry: ${manual}`)
  }

  const api = hasServer(packages)
  if (api) planApi(root, plan, scripts)

  const files = { react: '.ts and .tsx', vue: '.ts and .vue', svelte: '.ts and .svelte' }[framework]
  if (!typescript) plan.notes.push(`This app has no tsconfig.json. Only values in ${files} files are followed so far.`)
  const state = { react: 'React state and Zustand', vue: 'Vue refs, computed values and Pinia setup stores', svelte: '$state, $derived and props' }[framework]
  const databases = hasDatabase(packages)
  if (packages['@react-router/dev'] || packages['@tanstack/react-start']) {
    plan.notes.push('Loader data read with useLoaderData() or the loaderData prop shows the database columns behind it.')
    if (!databases) plan.notes.push(`${NO_DATABASE} Without one of them, loader values show no database source.`)
  } else if (api) {
    plan.notes.push(`Live messages, ${state} and values from the API server in this folder are followed.`)
    if (!databases) plan.notes.push(`${NO_DATABASE} Only their values show a database source so far.`)
  } else {
    plan.notes.push(`Live messages, ${state} are followed. For database values from your own API server, run npx hovertrace init in its folder too.`)
  }
  if (api) plan.notes.push('Keep the production start command unchanged.')
  return plan
}

function planApi(root: string, plan: Plan, scripts: Record<string, string>) {
  const names = apiScripts(scripts)
  const manual = `add ${REGISTER} after tsx or node in the command that starts your API server in development, for example: tsx watch ${REGISTER} server/index.ts`
  if (names.length === 0) plan.manual.push(`API dev script: ${manual}`)
  else editScripts(root, plan, scripts, names, manual)
}

function editScripts(root: string, plan: Plan, scripts: Record<string, string>, names: string[], manual: string) {
  let source = readFileSync(join(root, 'package.json'), 'utf8')
  let changed = false
  for (const name of names) {
    const script = scripts[name]!
    if (script.includes(REGISTER)) continue
    const quoted = JSON.stringify(script)
    if (source.split(quoted).length === 2) {
      source = source.replace(quoted, () => JSON.stringify(addRegister(script)))
      changed = true
    } else plan.manual.push(`${name === 'dev' ? 'package.json' : `package.json "${name}" script`}: ${manual}`)
  }
  if (changed) plan.changes.push({ file: 'package.json', content: source, created: false })
  else if (names.every((name) => scripts[name]!.includes(REGISTER))) plan.alreadyDone.push('package.json')
}

function planServer(root: string, packages: Record<string, string>, scripts: Record<string, string>): Plan {
  const { plan, typescript } = startPlan(root, packages)
  const dev = scripts.dev
  const manual = `add ${REGISTER} to the command that starts your server in development, for example: tsx watch ${REGISTER} src/index.ts`
  if (dev?.includes(REGISTER)) {
    plan.alreadyDone.push('package.json')
  } else if (dev && RUNNER.test(dev) && !PRODUCTION.test(dev)) {
    editScripts(root, plan, { dev }, ['dev'], manual)
  } else {
    plan.manual.push(`Dev script: ${manual}`)
  }
  if (!typescript) plan.notes.push('This server has no tsconfig.json. Only values in .ts files are followed so far.')
  if (!hasDatabase(packages)) plan.notes.push(`${NO_DATABASE} Only their values show a database source so far.`)
  plan.notes.push('Pages on localhost see these values when they call this server directly or through the Vite proxy. Keep the production start command unchanged.')
  return plan
}
