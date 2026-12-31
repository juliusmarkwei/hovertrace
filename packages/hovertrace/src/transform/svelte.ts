import { types as t, type NodePath } from '@babel/core'
import { mustStayInline, type Builder } from './builder.ts'
import { namespaceImport } from './frameworks.ts'
import { isWritten } from './members.ts'

const SVELTE = /^svelte\/internal\/client$/
const DERIVED = new Set(['derived', 'derived_safe_equal', 'user_derived'])
const CONTENT = new Set(['nodeValue', 'textContent'])

type Member = t.MemberExpression | t.OptionalMemberExpression

const inline = (node: t.Node | undefined): node is t.Expression => node !== undefined && t.isExpression(node) && !mustStayInline(node)

function methodOf(node: t.Node, namespace: string): string | undefined {
  if (!t.isMemberExpression(node) || node.computed || !t.isIdentifier(node.object, { name: namespace })) return undefined
  return t.isIdentifier(node.property) ? node.property.name : undefined
}

function isOutermost(path: NodePath<Member>): boolean {
  const { parent, node } = path
  return !((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === node)
}

export function rewriteSvelte(program: NodePath<t.Program>, { call, isCallTo, location, thunk }: Builder) {
  const namespace = namespaceImport(program, SVELTE)
  if (!namespace) return
  const done = new WeakSet<t.Node>()
  const ahead = new Map<t.Identifier, t.Identifier>()
  const space = () => t.identifier(namespace)
  const method = (name: string) => t.memberExpression(space(), t.identifier(name))

  function hoistDeps(path: NodePath<t.CallExpression>) {
    const [effect, deps] = path.node.arguments
    const statement = path.parentPath
    if (!t.isFunction(effect) || !t.isArrayExpression(deps) || !statement.isExpressionStatement()) return
    const names = deps.elements.map((dep, index) => {
      if (!t.isArrowFunctionExpression(dep) && !t.isFunctionExpression(dep)) return null
      const name = path.scope.generateUidIdentifier('ahead')
      statement.insertBefore(t.variableDeclaration('const', [t.variableDeclarator(name, call('svelteDep', dep, location(dep)))]))
      deps.elements[index] = t.cloneNode(name)
      return name
    })
    effect.params.forEach((parameter, index) => {
      const name = names[index]
      if (t.isIdentifier(parameter) && name) ahead.set(parameter, name)
    })
  }

  function rewriteCall(path: NodePath<t.CallExpression>) {
    const { node } = path
    const name = methodOf(node.callee, namespace!)
    const [first, second, ...rest] = node.arguments
    if (!name || done.has(node)) return
    done.add(node)
    if (name === 'get' && inline(first) && node.arguments.length === 1) {
      path.replaceWith(call('svelteGet', method('get'), first))
    } else if (name === 'state' && inline(first)) {
      path.replaceWith(call('svelteSource', method('state'), thunk(first), location(first), ...(node.arguments.slice(1) as t.Expression[])))
    } else if (name === 'set' && inline(first) && inline(second)) {
      path.replaceWith(call('svelteSet', method('set'), first, thunk(second), location(second), ...(rest as t.Expression[])))
    } else if (DERIVED.has(name) && t.isExpression(first)) {
      path.replaceWith(call('svelteDerived', method(name), first, location(first), ...(node.arguments.slice(1) as t.Expression[])))
    } else if (name === 'set_text' && inline(first) && inline(second) && node.arguments.length === 2) {
      const binding = t.isIdentifier(second) ? path.scope.getBinding(second.name) : undefined
      const dep = binding && ahead.get(binding.identifier)
      const target = isCallTo(first, 'reference') ? first.arguments[0]! : first
      const declared = t.isIdentifier(target) ? path.scope.getBinding(target.name)?.path.node : undefined
      const at = location(second, ...(declared ? [declared] : []))
      const args = [method('set_text'), first, thunk(second), at, ...(dep ? [t.cloneNode(dep)] : [])]
      path.replaceWith(call('svelteText', ...args))
    }
  }

  program.traverse({
    CallExpression: {
      enter(path) {
        if (methodOf(path.node.callee, namespace) === 'template_effect' && !done.has(path.node)) hoistDeps(path)
      },
      exit: rewriteCall,
    },
    AssignmentExpression: {
      exit(path) {
        const { left, right, operator } = path.node
        if (operator !== '=' || done.has(path.node) || !t.isMemberExpression(left) || left.computed) return
        const target = isCallTo(left.object, 'reference') ? left.object.arguments[0] : left.object
        if (!t.isIdentifier(target) || !t.isIdentifier(left.property) || !CONTENT.has(left.property.name)) return
        if (!path.getFunctionParent() || !inline(right)) return
        done.add(path.node)
        path.node.right = call('svelteContent', t.cloneNode(target), thunk(right), location(right))
      },
    },
  })

  const init = t.expressionStatement(call('svelteInit', space()))
  const imports = program.get('body').filter((statement) => statement.isImportDeclaration())
  if (imports.length) imports.at(-1)!.insertAfter(init)
  else program.unshiftContainer('body', init)
}

/** Rewrites reads such as `order.status`, which in Svelte may go through a `$state` proxy, before other rewrites add their own. */
export function rewriteStateMembers(program: NodePath<t.Program>, { call, generated }: Builder) {
  const namespace = namespaceImport(program, SVELTE)
  if (!namespace) return
  const done = new WeakSet<t.Node>()
  function rewriteMember(path: NodePath<Member>) {
    const { node } = path
    if (generated.has(node) || done.has(node) || !path.getFunctionParent() || !isOutermost(path)) return
    if (t.isOptionalMemberExpression(node) && !node.optional) return
    if (t.isSuper(node.object) || t.isPrivateName(node.property) || t.isIdentifier(node.object, { name: namespace })) return
    if (!node.computed && t.isIdentifier(node.property, { name: 'length' })) return
    if (t.isMetaProperty(node.object) || isWritten(path as NodePath<t.MemberExpression>)) return
    const key = node.computed ? (node.property as t.Expression) : t.stringLiteral((node.property as t.Identifier).name)
    const optional = t.isOptionalMemberExpression(node) ? [t.booleanLiteral(true)] : []
    const replacement = call('stateMember', node.object as t.Expression, key, ...optional)
    done.add(replacement)
    path.replaceWith(replacement)
  }
  program.traverse({ MemberExpression: rewriteMember, OptionalMemberExpression: rewriteMember })
}
