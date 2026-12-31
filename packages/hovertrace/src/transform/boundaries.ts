import { types as t, type NodePath } from '@babel/core'
import type { Builder } from './builder.ts'
import { LIBRARIES, ROUTERS, SERVER_FUNCTIONS, type Library } from './libraries.ts'

const isServerFile = (program: NodePath<t.Program>) =>
  program.node.directives.some(({ value }) => value.value === 'use server')

function importSource(path: NodePath, name: string): string | undefined {
  const binding = path.scope.getBinding(name)
  const declaration = binding?.kind === 'module' ? binding.path.parent : undefined
  return t.isImportDeclaration(declaration) ? declaration.source.value : undefined
}

function namespaceLibrary(path: NodePath, callee: t.MemberExpression): Library | undefined {
  if (callee.computed || !t.isIdentifier(callee.object) || !t.isIdentifier(callee.property)) return undefined
  const binding = path.scope.getBinding(callee.object.name)?.path.node
  if (!t.isImportDefaultSpecifier(binding) && !t.isImportNamespaceSpecifier(binding)) return undefined
  const source = importSource(path, callee.object.name)
  const { name } = callee.property
  return LIBRARIES.find((library) => library.name === name && library.from !== undefined && source !== undefined && library.from.test(source))
}

function libraryOf(path: NodePath, callee: t.Node): Library | undefined {
  if (t.isMemberExpression(callee)) return namespaceLibrary(path, callee)
  if (!t.isIdentifier(callee)) return undefined
  const binding = path.scope.getBinding(callee.name)?.path.node
  const imported = t.isImportSpecifier(binding)
    ? [t.isIdentifier(binding.imported) ? binding.imported.name : binding.imported.value]
    : t.isImportDefaultSpecifier(binding) ? ['default', callee.name] : [callee.name]
  const source = importSource(path, callee.name)
  return LIBRARIES.find(({ name, from }) => imported.includes(name) && (!from || (source !== undefined && from.test(source))))
}

function jsonMethod(path: NodePath, callee: t.Node): 'parse' | 'stringify' | undefined {
  if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.object, { name: 'JSON' })) return undefined
  if (path.scope.hasBinding('JSON', true) || !t.isIdentifier(callee.property)) return undefined
  const { name } = callee.property
  return name === 'parse' || name === 'stringify' ? name : undefined
}

const importsFrom = (program: NodePath<t.Program>, source: RegExp) =>
  program.node.body.some((node) => t.isImportDeclaration(node) && source.test(node.source.value))

const isLoaderHook = (callee: t.Node) =>
  t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property, { name: 'useLoaderData' })

function companions(program: NodePath<t.Program>, path: NodePath, callee: t.Node, library: Library): t.Expression[] {
  const source = t.isIdentifier(callee) ? importSource(path, callee.name) : undefined
  if (!library.with || source === undefined) return []
  return library.with.map((name) => {
    const local = program.scope.generateUidIdentifier(name)
    program.unshiftContainer('body', t.importDeclaration([t.importSpecifier(local, t.identifier(name))], t.stringLiteral(source)))
    return t.cloneNode(local)
  })
}

export function rewriteBoundaries(program: NodePath<t.Program>, { call }: Builder, actionModules: ReadonlySet<string>) {
  const done = new WeakSet<t.Node>()
  const routes = importsFrom(program, ROUTERS)
  program.traverse({
    NewExpression(path) {
      if (done.has(path.node)) return
      done.add(path.node)
      const library = libraryOf(path, path.node.callee)
      if (library?.traces === 'instance') {
        path.replaceWith(call(library.runtime, path.node, ...companions(program, path, path.node.callee, library)))
      }
    },
    ObjectProperty(path) {
      const { value, computed } = path.node
      if (computed || !t.isIdentifier(value) || done.has(value) || !path.parentPath.isObjectExpression()) return
      done.add(value)
      const library = libraryOf(path, value)
      if (library?.traces === 'value') path.node.value = call(library.runtime, value)
    },
    CallExpression(path) {
      const { callee, arguments: args } = path.node
      if (done.has(path.node)) return
      done.add(path.node)
      const json = jsonMethod(path, callee)
      if (json) {
        path.node.callee = call(json).callee
        return
      }
      const curried = t.isCallExpression(callee) && callee.arguments.length === 0
      const library = libraryOf(path, curried ? callee.callee : callee)
      if (library?.traces === 'result' && !curried) {
        path.replaceWith(call(library.runtime, path.node, ...companions(program, path, callee, library)))
      } else if (library?.traces === 'argument' && t.isExpression(args[0])) {
        args[0] = call(library.runtime, args[0])
      } else if (t.isIdentifier(callee) && actionModules.has(importSource(path, callee.name) ?? '')) {
        path.replaceWith(call('action', path.node))
      } else if (routes && isLoaderHook(callee)) {
        path.replaceWith(call('loaded', path.node))
      }
    },
  })
}

function ownReturns(path: NodePath<t.Function>): NodePath<t.ReturnStatement>[] {
  const returns: NodePath<t.ReturnStatement>[] = []
  path.get('body').traverse({
    Function: (inner) => inner.skip(),
    ReturnStatement: (statement) => void returns.push(statement),
  })
  return returns
}

export function rewriteAsyncResults(program: NodePath<t.Program>, { call, isCallTo }: Builder) {
  const server = isServerFile(program)
  program.traverse({
    Function: {
      exit(path) {
        const { node } = path
        if (!node.async || node.generator || path.isMethod() || !t.isBlockStatement(node.body)) return
        const returns = ownReturns(path as NodePath<t.Function>)

        if (server && (path.parentPath.isExportNamedDeclaration() || path.parentPath.isProgram())) {
          for (const { node: statement } of returns) {
            if (statement.argument) statement.argument = call('sent', statement.argument)
          }
          return
        }

        const wrapped = returns.filter(({ node: statement }) => isCallTo(statement.argument, 'passthrough'))
        if (wrapped.length === 0) return
        const result = path.scope.generateUidIdentifier('result')
        for (const { node: statement } of wrapped) {
          const { arguments: args } = statement.argument as t.CallExpression
          statement.argument = call('returned', t.cloneNode(result), ...(args as t.Expression[]))
        }
        const inner = t.arrowFunctionExpression([], node.body, true)
        node.async = false
        node.body = t.blockStatement([
          t.variableDeclaration('const', [
            t.variableDeclarator(result, t.objectExpression([t.objectProperty(t.identifier('reads'), t.arrayExpression([]))])),
          ]),
          t.returnStatement(call('resultOf', t.callExpression(inner, []), t.cloneNode(result))),
        ])
        path.skip()
      },
    },
  })
}

function createsServerFunction(path: NodePath, node: t.Node): boolean {
  if (t.isCallExpression(node)) {
    if (t.isIdentifier(node.callee)) return SERVER_FUNCTIONS.test(importSource(path, node.callee.name) ?? '') && libraryName(path, node.callee) === 'createServerFn'
    return createsServerFunction(path, node.callee)
  }
  return t.isMemberExpression(node) && createsServerFunction(path, node.object)
}

function libraryName(path: NodePath, callee: t.Identifier): string {
  const binding = path.scope.getBinding(callee.name)?.path.node
  if (!t.isImportSpecifier(binding)) return callee.name
  return t.isIdentifier(binding.imported) ? binding.imported.name : binding.imported.value
}

function isExportedLoader(path: NodePath<t.Function>): boolean {
  if (path.isFunctionDeclaration()) return path.node.id?.name === 'loader' && path.parentPath.isExportNamedDeclaration()
  const declarator = path.parentPath
  return (
    declarator?.isVariableDeclarator() === true &&
    t.isIdentifier(declarator.node.id, { name: 'loader' }) &&
    declarator.parentPath?.parentPath?.isExportNamedDeclaration() === true
  )
}

export function findLoaders(program: NodePath<t.Program>): WeakSet<t.Function> {
  const loaders = new WeakSet<t.Function>()
  program.traverse({
    Function(path) {
      if (isExportedLoader(path)) loaders.add(path.node)
    },
    CallExpression(path) {
      const { callee, arguments: [handler] } = path.node
      const isHandler = t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property, { name: 'handler' })
      if (isHandler && t.isFunction(handler) && createsServerFunction(path, callee.object)) loaders.add(handler)
    },
  })
  return loaders
}

export function rewriteLoaders(program: NodePath<t.Program>, { call }: Builder, loaders: WeakSet<t.Function>) {
  program.traverse({
    Function(path) {
      if (!loaders.has(path.node)) return
      for (const { node: statement } of ownReturns(path)) {
        if (statement.argument) statement.argument = call('served', statement.argument)
      }
    },
  })
}
