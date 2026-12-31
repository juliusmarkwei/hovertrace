import { types as t, type NodePath } from '@babel/core'
import { canWrap, type Builder } from './builder.ts'
import type { Guards } from './guards.ts'

const OPERATORS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '**=', '<<=', '>>=', '>>>=', '&=', '|=', '^=', '||=', '&&=', '??='])

type Member = t.MemberExpression & { property: t.Expression }

const isWrapper = (node: t.Node) =>
  t.isTSNonNullExpression(node) || t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isTSTypeAssertion(node) || t.isParenthesizedExpression(node)

export function isWritten(member: NodePath<t.MemberExpression>): boolean {
  let path: NodePath = member
  while (path.parentPath && isWrapper(path.parent)) path = path.parentPath
  const { parent, node } = path
  return (
    (t.isAssignmentExpression(parent) && parent.left === node) ||
    t.isUpdateExpression(parent) ||
    (t.isUnaryExpression(parent) && parent.operator === 'delete') ||
    ((t.isForInStatement(parent) || t.isForOfStatement(parent)) && parent.left === node) ||
    t.isArrayPattern(parent) ||
    t.isRestElement(parent) ||
    (t.isAssignmentPattern(parent) && parent.left === node) ||
    (t.isObjectProperty(parent) && parent.value === node && path.parentPath?.parentPath?.isObjectPattern() === true) ||
    ((t.isCallExpression(parent) || t.isOptionalCallExpression(parent) || t.isNewExpression(parent)) && parent.callee === node) ||
    (t.isTaggedTemplateExpression(parent) && parent.tag === node)
  )
}

/** Follows `object[key] = value` for objects and arrays: the value's reads are kept for that key, and reads of such objects pick them up. */
export function rewriteMembers(program: NodePath<t.Program>, { call, isCallTo, location, thunk, generated }: Builder, guards: Guards) {
  const owner = (node: t.Node): t.Identifier | null => {
    if (t.isIdentifier(node)) return node
    return isCallTo(node, 'reference') && t.isIdentifier(node.arguments[0]) ? node.arguments[0] : null
  }
  const bindingOf = (path: NodePath, node: t.Node) => {
    const name = owner(node)
    return name ? path.scope.getBinding(name.name)?.identifier : undefined
  }

  const written = new Set<t.Identifier>()
  const steps: (() => void)[] = []

  function keyOf(path: NodePath, member: Member, first = false): t.Expression {
    if (!member.computed) return t.stringLiteral((member.property as t.Identifier).name)
    if (t.isStringLiteral(member.property) || t.isNumericLiteral(member.property)) return t.cloneNode(member.property)
    const simple = owner(member.property)
    if (simple) return t.cloneNode(simple)
    const temporary = path.scope.generateUidIdentifier('key')
    path.scope.getFunctionParent()!.push({ id: temporary, kind: 'let' })
    const evaluated = t.assignmentExpression('=', t.cloneNode(temporary), member.property)
    member.property = first ? t.cloneNode(temporary) : evaluated
    return first ? evaluated : t.cloneNode(temporary)
  }

  program.traverse({
    AssignmentExpression: {
      exit(path) {
        const { left, right, operator } = path.node
        if (!t.isMemberExpression(left) || t.isPrivateName(left.property) || !OPERATORS.has(operator) || !path.getFunctionParent()) return
        const object = owner(left.object)
        const binding = bindingOf(path, left.object)
        const value = t.isTSAsExpression(right) || t.isTSNonNullExpression(right) ? right.expression : right
        if (!object || !binding || !(canWrap(right) || t.isLiteral(value))) return
        written.add(binding)
        steps.push(() => {
          const key = keyOf(path, left as Member)
          const guard = guards.reads(path)
          const args = [t.cloneNode(object), key, thunk(path.node.right), location(path.node.right), t.stringLiteral(operator)]
          path.node.right = call('assigned', ...args, ...(guard ? [guard] : []))
        })
      },
    },
    UpdateExpression: {
      exit(path) {
        const { argument, operator } = path.node
        if (!t.isMemberExpression(argument) || t.isPrivateName(argument.property) || !path.getFunctionParent()) return
        const object = owner(argument.object)
        const binding = bindingOf(path, argument.object)
        if (!object || !binding) return
        written.add(binding)
        steps.push(() => {
          const key = keyOf(path, argument as Member, true)
          const guard = guards.reads(path)
          const update = call('updated', t.cloneNode(object), key, t.stringLiteral(operator), ...(guard ? [guard] : []))
          path.replaceWith(t.sequenceExpression([update, path.node]))
        })
      },
    },
    MemberExpression: {
      exit(path) {
        const { node } = path
        if (generated.has(node) || t.isPrivateName(node.property) || !path.getFunctionParent() || isWritten(path)) return
        if (!node.computed && t.isIdentifier(node.property, { name: 'length' })) return
        const binding = bindingOf(path, node.object)
        if (!binding) return
        steps.push(() => {
          if (!written.has(binding)) return
          const key = node.computed ? node.property : t.stringLiteral((node.property as t.Identifier).name)
          const replacement = call('member', node.object, key as t.Expression)
          replacement.loc = node.loc
          path.replaceWith(replacement)
        })
      },
    },
  })
  for (const step of steps) step()
}
