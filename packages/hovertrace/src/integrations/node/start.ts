import Module, { register } from 'node:module'
import { readFileSync } from 'node:fs'
import { compile, isAppFile } from './compile.ts'
import { shared } from '../../tracing/shared.ts'
import { traceServer } from './server.ts'

type Loader = (module: Module & { _compile(code: string, file: string): void }, file: string) => void
const extensions = (Module as unknown as { _extensions: Record<string, Loader> })._extensions

function traceRequire(root: string) {
  for (const extension of ['.ts', '.cts']) {
    const fallback = extensions[extension]
    extensions[extension] = (module, file) => {
      if (!isAppFile(file)) return fallback ? fallback(module, file) : module._compile(readFileSync(file, 'utf8'), file)
      let code: string
      try {
        code = compile(readFileSync(file, 'utf8'), file, root, 'commonjs')
      } catch (error) {
        if (fallback) return fallback(module, file)
        throw error
      }
      module._compile(code, file)
    }
  }
}

export function start(root: string) {
  const started = shared('serverTracing', () => ({ on: false }))
  if (started.on) return
  started.on = true
  register('./hooks.js', import.meta.url, { data: { root } })
  if (process.features.require_module) traceRequire(root)
  else console.warn('Hovertrace needs Node 22.12 or later to trace CommonJS files. ES modules are still traced.')
  traceServer()
  console.warn('Hovertrace is tracing this server. Keep it private, and never run it in production.')
}
