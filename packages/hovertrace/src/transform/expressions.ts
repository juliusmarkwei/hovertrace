import { types as t, type NodePath } from '@babel/core'
import { canWrap, type Builder } from './builder.ts'

function isInsideBody(path: NodePath): boolean {
  let current: NodePath | null = path
  while (current && !current.isFunction()) {
    if (current.listKey === 'params') return false
    current = current.parentPath
  }
  return current !== null
}

const RAW_ELEMENTS = new Set(['style', 'script'])

function isRaw(name: t.JSXOpeningElement['name']): boolean {
  return t.isJSXIdentifier(name) && RAW_ELEMENTS.has(name.name)
}

function isHost(name: t.JSXOpeningElement['name']): boolean {
  return t.isJSXIdentifier(name) && /^[a-z]/.test(name.name)
}

export function rewriteExpressions(program: NodePath<t.Program>, builder: Builder, react = true) {
  const { call, location, thunk, generated } = builder
  const done = new WeakSet<t.Node>()

  function withOrigins(path: NodePath, build: (origins: () => t.Identifier) => t.Expression): t.Expression {
    const name = path.scope.generateUidIdentifier('origins')
    path.scope.getFunctionParent()!.push({ id: name, kind: 'let' })
    const reset = t.assignmentExpression('=', t.cloneNode(name), t.objectExpression([]))
    done.add(reset.right)
    const result = t.sequenceExpression([reset, build(() => t.cloneNode(name))])
    generated.add(result)
    return result
  }

  const property = (origins: t.Identifier, key: string, value: t.Expression) =>
    call('property', origins, t.stringLiteral(key), thunk(value), location(value))

  program.traverse({
    MemberExpression: {
      exit(path) {
        const { object, property: key, computed } = path.node
        if (generated.has(path.node) || computed || !t.isIdentifier(key, { name: 'length' }) || !path.getFunctionParent()) return
        const { parent } = path
        if (t.isUpdateExpression(parent) || (t.isAssignmentExpression(parent) && parent.left === path.node)) return
        path.replaceWith(call('length', object as t.Expression))
      },
    },
    ObjectExpression: {
      exit(path) {
        const { node } = path
        if (done.has(node) || !isInsideBody(path)) return
        done.add(node)
        const wrappable = node.properties.some((item) =>
          t.isSpreadElement(item) || (t.isObjectProperty(item) && !item.computed && canWrap(item.value)),
        )
        if (!wrappable) return
        path.replaceWith(
          withOrigins(path, (origins) => {
            for (const item of node.properties) {
              if (t.isSpreadElement(item)) {
                item.argument = call('spread', origins(), item.argument)
              } else if (t.isObjectProperty(item) && !item.computed && canWrap(item.value)) {
                const key = t.isIdentifier(item.key) ? item.key.name : String((item.key as t.StringLiteral).value)
                item.shorthand = false
                item.value = property(origins(), key, item.value)
              }
            }
            return call('object', origins(), node)
          }),
        )
      },
    },
    JSXElement: {
      exit(path) {
        const { node } = path
        if (!react || done.has(node) || isRaw(node.openingElement.name) || !isInsideBody(path)) return
        done.add(node)
        const attributes = isHost(node.openingElement.name) ? [] : node.openingElement.attributes
        const values = attributes.flatMap((attribute) => {
          if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name)) return []
          const { name } = attribute.name
          return name !== 'key' && name !== 'ref' && t.isJSXExpressionContainer(attribute.value)
            ? [{ key: name, container: attribute.value }]
            : []
        })
        const children = node.children.flatMap((child) =>
          t.isJSXExpressionContainer(child) ? [{ key: 'children', container: child }] : [],
        )
        const targets = [...values, ...children].filter(
          ({ container }) => canWrap(container.expression) && !generated.has(container.expression),
        )
        if (targets.length === 0) return
        const replacement = withOrigins(path, (origins) => {
          for (const { key, container } of targets) {
            container.expression = property(origins(), key, container.expression as t.Expression)
          }
          return call('element', origins(), node)
        })
        const inMarkup = path.parentPath.isJSXElement() || path.parentPath.isJSXFragment()
        path.replaceWith(inMarkup ? t.jsxExpressionContainer(replacement) : replacement)
      },
    },
    ReturnStatement: {
      exit(path) {
        const { argument } = path.node
        if (done.has(path.node) || !canWrap(argument) || generated.has(argument)) return
        done.add(path.node)
        path.node.argument = call('passthrough', thunk(argument), location(argument))
      },
    },
  })
}
