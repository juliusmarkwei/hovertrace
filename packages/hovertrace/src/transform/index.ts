import { relative } from 'node:path'
import { transformSync, type NodePath, type TransformOptions, type types as t } from '@babel/core'
import { originalPositionFor, TraceMap, GREATEST_LOWER_BOUND, LEAST_UPPER_BOUND, type EncodedSourceMap } from '@jridgewell/trace-mapping'
import { createBuilder, type Original } from './builder.ts'
import { findLoaders, rewriteAsyncResults, rewriteBoundaries, rewriteLoaders } from './boundaries.ts'
import { rewriteExpressions } from './expressions.ts'
import { normalizeFunctions } from './functions.ts'
import { createGuards } from './guards.ts'
import { rewriteHookResults } from './hooks.ts'
import { rewriteMembers } from './members.ts'
import { rewriteStateMembers, rewriteSvelte } from './svelte.ts'
import { rewriteVariables } from './variables.ts'
import { rewriteVue } from './vue.ts'

export interface Options {
  /** Code a framework compiled from the file, such as a `.vue` or `.svelte` component. */
  compiled?: Compiled
  /** Whether JSX is React's. Other JSX, such as Vue's, is left alone. */
  react?: boolean
}

export interface Compiled {
  /** Source map from the code being rewritten back to the file the developer wrote. */
  map: EncodedSourceMap
  /** That file's text. */
  source: string
}

function originalLines({ map, source }: Compiled): Original {
  const traced = new TraceMap(map)
  const line = (line: number, column: number) =>
    originalPositionFor(traced, { line, column, bias: GREATEST_LOWER_BOUND }).line ??
    originalPositionFor(traced, { line, column, bias: LEAST_UPPER_BOUND }).line ??
    undefined
  return { source, line }
}

export function instrument(
  source: string,
  file: string,
  root: string,
  actionModules: ReadonlySet<string> = new Set(),
  retainLines = false,
  options: Options = {},
): string {
  return instrumentWithMap(source, file, root, actionModules, retainLines, options).code
}

export function instrumentWithMap(
  source: string,
  file: string,
  root: string,
  actionModules: ReadonlySet<string> = new Set(),
  retainLines = false,
  { compiled, react = true }: Options = {},
): { code: string; map: object | null } {
  if (/\/(node_modules|generated)\/|\.d\.ts$/.test(file)) return { code: source, map: null }
  const original = compiled && originalLines(compiled)
  const result = transformSync(source, {
    filename: file,
    babelrc: false,
    configFile: false,
    retainLines,
    sourceMaps: compiled !== undefined,
    inputSourceMap: compiled?.map as TransformOptions['inputSourceMap'],
    parserOpts: { plugins: file.endsWith('x') ? ['typescript', 'jsx'] : ['typescript'] },
    plugins: [
      {
        visitor: {
          Program(program: NodePath<t.Program>) {
            const builder = createBuilder(program, source, file, relative(root, file), original)
            const loaders = findLoaders(program)
            normalizeFunctions(program, builder)
            program.scope.crawl()
            rewriteStateMembers(program, builder)
            rewriteBoundaries(program, builder, actionModules)
            const guards = createGuards(builder)
            rewriteVariables(program, builder, guards)
            program.scope.crawl()
            rewriteMembers(program, builder, guards)
            guards.finish()
            program.scope.crawl()
            rewriteExpressions(program, builder, react)
            rewriteAsyncResults(program, builder)
            rewriteHookResults(program, builder)
            rewriteLoaders(program, builder, loaders)
            program.scope.crawl()
            rewriteVue(program, builder)
            rewriteSvelte(program, builder)
            builder.finish()
          },
        },
      },
    ],
  })
  if (!result?.code) return { code: source, map: null }
  return { code: result.code, map: result.map ?? null }
}
