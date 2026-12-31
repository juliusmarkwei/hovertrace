import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export class SetupError extends Error {}

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun'
export type Kind = 'next' | 'vite' | 'server'
export type ViteFramework = 'react' | 'vue' | 'svelte'

const LOCKFILES = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
] as const

export function findPackageManager(folder: string): PackageManager {
  const found = LOCKFILES.find(([file]) => existsSync(join(folder, file)))
  if (found) return found[1]
  const parent = dirname(folder)
  return parent === folder ? 'npm' : findPackageManager(parent)
}

export const firstExisting = (root: string, files: string[]) => files.find((file) => existsSync(join(root, file)))

export function findLayouts(root: string, app: string): string[] {
  return readdirSync(join(root, app), { recursive: true, encoding: 'utf8' })
    .filter((file) => /(^|[\\/])layout\.[jt]sx?$/.test(file))
    .map((file) => join(app, file))
    .filter((file) => readFileSync(join(root, file), 'utf8').includes('<body'))
    .sort()
}

export interface Package {
  packages: Record<string, string>
  scripts: Record<string, string>
  module: boolean
}

export function readPackage(root: string): Package {
  const file = join(root, 'package.json')
  if (!existsSync(file)) throw new SetupError('No package.json here. Run this inside your app folder.')
  const { dependencies = {}, devDependencies = {}, scripts = {}, type } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, string>>
  return { packages: { ...devDependencies, ...dependencies }, scripts, module: (type as unknown) === 'module' }
}

export function installedVersion(root: string, name: string): string | undefined {
  for (let folder = root; ; folder = dirname(folder)) {
    const file = join(folder, 'node_modules', name, 'package.json')
    if (existsSync(file)) {
      try {
        return (JSON.parse(readFileSync(file, 'utf8')) as { version?: string }).version
      } catch {
        return undefined
      }
    }
    if (dirname(folder) === folder) return undefined
  }
}

export const major = (range: string) => Number(/^\D*(\d+)/.exec(range)?.[1] ?? Infinity)

export const NEXT_CONFIGS = ['next.config.ts', 'next.config.mts', 'next.config.mjs', 'next.config.js']
export const VITE_CONFIGS = ['ts', 'mts', 'cts', 'js', 'mjs', 'cjs'].map((extension) => `vite.config.${extension}`)
export const VITE_ROOTS = ['app/root.tsx', 'app/root.jsx', 'src/routes/__root.tsx', 'app/routes/__root.tsx']

export const findApp = (root: string) => firstExisting(root, ['app', 'src/app'])

export function findMiddleware(root: string, app: string): string | undefined {
  const source = app.startsWith('src') ? 'src/' : ''
  return firstExisting(root, [`${source}proxy.ts`, `${source}proxy.js`, `${source}middleware.ts`, `${source}middleware.js`])
}

export function findViteEntry(root: string): string | undefined {
  const html = join(root, 'index.html')
  if (!existsSync(html)) return undefined
  for (const [tag] of readFileSync(html, 'utf8').matchAll(/<script\b[^>]*>/g)) {
    const src = /\bsrc=["']([^"']+)["']/.exec(tag)?.[1]
    if (/\btype=["']module["']/.test(tag) && src && !/^[a-z]+:|^\/\//i.test(src)) {
      const file = src.replace(/^\//, '')
      if (existsSync(join(root, file))) return file
    }
  }
  return undefined
}

export const SERVERS = ['express', 'hono', '@hono/node-server', 'fastify', 'koa', 'h3', '@nestjs/core']
export const RUNNER = /(?<=^|[\s;&|("'])(?:tsx(?:\s+watch)?|node)(?=\s)/
export const REGISTER = '--import hovertrace/register'
export const PRODUCTION = /\bNODE_ENV=production\b/
export const PRODUCTION_SCRIPT = /^(start|serve|prod|production|preview)(:|$)/

export const hasServer = (packages: Record<string, string>) => SERVERS.some((name) => packages[name])
export const addRegister = (script: string) => script.replace(RUNNER, (runner) => `${runner} ${REGISTER}`)

const API_NAME = /^dev(:|$)|api|server/i
const OTHER_NAME = /^(build|test|lint|typecheck|check|format|deploy|db|migrate|seed|generate)(:|$)/

function referenced(dev: string, name: string) {
  return dev.split(/[\s"']+/).some((word) => {
    const target = word.replace(/^(p?npm|yarn|bun):/, '')
    return target === name || (target.endsWith('*') && name.startsWith(target.slice(0, -1)))
  })
}

export function apiScripts(scripts: Record<string, string>): string[] {
  const dev = scripts.dev ?? ''
  return Object.keys(scripts).filter((name) => {
    const script = scripts[name]!
    if (OTHER_NAME.test(name) || PRODUCTION_SCRIPT.test(name) || PRODUCTION.test(script)) return false
    if (!API_NAME.test(name) && !referenced(dev, name)) return false
    return RUNNER.test(script) || script.includes(REGISTER)
  })
}

export const DATABASES: [pkg: string, label: string][] = [
  ['@prisma/client', 'Prisma'],
  ['drizzle-orm', 'Drizzle'],
  ['kysely', 'Kysely'],
  ['pg', 'pg'],
  ['mongoose', 'Mongoose'],
]
export const NO_DATABASE = 'Prisma, Drizzle, Kysely, pg and Mongoose were not found.'
export const databasesIn = (packages: Record<string, string>) => DATABASES.filter(([name]) => packages[name]).map(([, label]) => label)
export const hasDatabase = (packages: Record<string, string>) => databasesIn(packages).length > 0

export function detectKind({ packages, scripts }: Package): Kind | undefined {
  if (packages.next) return 'next'
  if (packages.vite) return 'vite'
  if (hasServer(packages) || (scripts.dev && RUNNER.test(scripts.dev))) return 'server'
  return undefined
}

export function viteFramework(packages: Record<string, string>): ViteFramework {
  if (packages['@vitejs/plugin-vue'] || packages.vue) return 'vue'
  if (packages['@sveltejs/vite-plugin-svelte'] || packages['@sveltejs/kit'] || packages.svelte) return 'svelte'
  return 'react'
}

export const PANEL = 'hovertrace/panel'

export const NO_PROJECT = 'This folder has no Next.js app, Vite app or Node server. If you use a monorepo, run this inside the app folder.'
