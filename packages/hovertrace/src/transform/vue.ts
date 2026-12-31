import { types as t, type NodePath } from '@babel/core'
import { mustStayInline, type Builder } from './builder.ts'
import { addImport, importedAs, namedImports } from './frameworks.ts'
import { isWritten } from './members.ts'

const VUE = /^vue$/
const NEED_PATCH = 512

function displayCalls(node: t.Node, isDisplay: (node: t.Node) => boolean): t.CallExpression[] {
  if (isDisplay(node)) return [node as t.CallExpression]
  if (t.isFunction(node)) return []
  return (t.VISITOR_KEYS[node.type] ?? []).flatMap((key) => {
    const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null>)[key]
    return (Array.isArray(child) ? child : [child]).flatMap((item) => (item ? displayCalls(item, isDisplay) : []))
  })
}

/** Makes sure Vue patches the element on every render, so its directive hears about new text. */
function patchedEveryRender(call: t.CallExpression): boolean {
  const flag = call.arguments[3]
  if (flag === undefined) {
    if (call.arguments.length !== 3) return false
    call.arguments.push(t.numericLiteral(NEED_PATCH))
    return true
  }
  if (!t.isNumericLiteral(flag)) return false
  if (flag.value === 0) call.arguments[3] = t.numericLiteral(NEED_PATCH)
  return true
}

function propsParameters(program: NodePath<t.Program>): Set<t.Identifier> {
  const found = new Set<t.Identifier>()
  program.traverse({
    Function(path) {
      const [first, , third] = path.node.params
      const name = t.isObjectMethod(path.node) || t.isClassMethod(path.node)
        ? (t.isIdentifier(path.node.key) ? path.node.key.name : undefined)
        : t.isFunctionDeclaration(path.node) ? path.node.id?.name : undefined
      if (name === 'setup' && t.isIdentifier(first, { name: '__props' })) found.add(first)
      if ((name === '_sfc_render' || name === 'render') && t.isIdentifier(third, { name: '$props' })) found.add(third)
    },
  })
  return found
}

export function rewriteVue(program: NodePath<t.Program>, { call, location, thunk, generated }: Builder) {
  const imports = namedImports(program, VUE)
  if (imports.size === 0) return
  let directives: t.Identifier | undefined
  let instance: t.Identifier | undefined
  const done = new WeakSet<t.Node>()
  const isDisplay = (path: NodePath) => (node: t.Node) =>
    t.isCallExpression(node) && importedAs(path, node.callee, imports, ['toDisplayString']) && node.arguments.length === 1 && t.isExpression(node.arguments[0])
  const isTextVNode = (path: NodePath, node: t.Node | null): node is t.CallExpression =>
    t.isCallExpression(node) && importedAs(path, node.callee, imports, ['createTextVNode'])

  function traceElement(path: NodePath<t.CallExpression>) {
    const { node } = path
    const [tag, , children] = node.arguments
    if (!t.isStringLiteral(tag) || !children || !path.getFunctionParent()) return
    const display = isDisplay(path)
    const texts = t.isArrayExpression(children)
      ? children.elements.flatMap((item) => (isTextVNode(path, item) && item.arguments[0] ? displayCalls(item.arguments[0], display) : []))
      : displayCalls(children, display)
    if (texts.length === 0 || !patchedEveryRender(node)) return
    const origins = path.scope.generateUidIdentifier('origins')
    path.scope.getFunctionParent()!.push({ id: origins, kind: 'let' })
    if (texts.some((text) => mustStayInline(text.arguments[0]!))) return
    for (const text of texts) {
      const value = text.arguments[0] as t.Expression
      text.arguments[0] = call('property', t.cloneNode(origins), t.stringLiteral('children'), thunk(value), location(value))
    }
    directives ??= addImport(program, 'vue', 'withDirectives')
    const directive = t.arrayExpression([t.arrayExpression([call('vueOrigin').callee as t.Expression, t.cloneNode(origins)])])
    const wrapped = t.callExpression(t.cloneNode(directives), [node, directive])
    done.add(node)
    done.add(wrapped)
    path.replaceWith(t.sequenceExpression([t.assignmentExpression('=', t.cloneNode(origins), t.objectExpression([])), wrapped]))
  }

  const props = propsParameters(program)
  program.traverse({
    CallExpression: {
      exit(path) {
        const { node } = path
        if (done.has(node) || generated.has(node.callee)) return
        const [first] = node.arguments
        if (importedAs(path, node.callee, imports, ['ref', 'shallowRef'])) {
          if (node.arguments.length > 1 || (first && (!t.isExpression(first) || mustStayInline(first)))) return
          done.add(node)
          const args = first ? [thunk(first as t.Expression), location(first)] : []
          path.replaceWith(call('vueRef', t.cloneNode(node.callee as t.Identifier), ...args))
        } else if (importedAs(path, node.callee, imports, ['computed'])) {
          if (!first || !t.isExpression(first)) return
          done.add(node)
          path.replaceWith(call('vueComputed', t.cloneNode(node.callee as t.Identifier), location(node), ...(node.arguments as t.Expression[])))
        } else if (importedAs(path, node.callee, imports, ['createElementVNode', 'createElementBlock'])) {
          traceElement(path)
        }
      },
    },
    MemberExpression(path) {
      const { node } = path
      if (!t.isIdentifier(node.object) || isWritten(path)) return
      const key = node.computed ? (t.isStringLiteral(node.property) ? node.property : null) : t.stringLiteral((node.property as t.Identifier).name)
      const binding = path.scope.getBinding(node.object.name)
      if (!key || !binding || !props.has(binding.identifier)) return
      instance ??= addImport(program, 'vue', 'getCurrentInstance')
      path.replaceWith(call('vueProp', t.cloneNode(node.object), key, t.cloneNode(instance)))
      path.skip()
    },
  })
}
