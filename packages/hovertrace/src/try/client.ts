import { cpSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VERSION } from '../version.ts'

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url))
const DIST = join(PACKAGE, 'dist')
export const CLIENT_PATHS: Record<string, string> = {
  runtime: 'tracing/runtime.js',
  element: 'tracing/element.js',
  inspector: 'browser/inspector.js',
  panel: 'browser/mount.js',
}

export const CLIENT_FOLDERS = ['tracing', 'browser', 'databases', 'services']

export const ownFile = (specifier: string): string | undefined => {
  const name = /^hovertrace\/(\w+)$/.exec(specifier)?.[1]
  return name && Object.hasOwn(CLIENT_PATHS, name) ? CLIENT_PATHS[name] : undefined
}

function sameInstall(root: string): boolean {
  for (let folder = root; ; folder = dirname(folder)) {
    const installed = join(folder, 'node_modules', 'hovertrace')
    if (existsSync(join(installed, 'package.json'))) return realpathSync(installed) === realpathSync(PACKAGE)
    if (dirname(folder) === folder) return false
  }
}

export interface Client {
  directory: string | undefined
  cleanup: () => void
}

export function prepareClient(root: string): Client {
  if (sameInstall(root)) return { directory: undefined, cleanup: () => {} }
  const modules = join(root, 'node_modules')
  if (!existsSync(modules)) throw new Error('No node_modules folder here. Install the app first, then run hovertrace try in its folder.')
  const cache = join(modules, '.cache')
  const base = join(cache, 'hovertrace')
  const directory = join(base, VERSION)
  const created = [cache, base].find((folder) => !existsSync(folder))
  mkdirSync(directory, { recursive: true })
  for (const folder of CLIENT_FOLDERS) {
    cpSync(join(DIST, folder), join(directory, folder), { recursive: true, filter: (file) => !/\.test\.|\.d\.ts$|\.map$/.test(file) })
  }
  writeFileSync(join(directory, 'package.json'), '{"type":"module"}\n')
  return {
    directory,
    cleanup: () => rmSync(created ?? directory, { recursive: true, force: true }),
  }
}
