import { types as t, type NodePath } from '@babel/core'

export type Builder = ReturnType<typeof createBuilder>

/** Maps a position in the code being rewritten to a line of the file the developer wrote, when a framework compiled it first. */
export interface Original {
  source: string
  line: (line: number, column: number) => number | undefined
}

export function createBuilder(program: NodePath<t.Program>, source: string, file: string, label: string, original?: Original) {
  const runtime = program.scope.generateUidIdentifier('inspect')
  const react = program.scope.generateUidIdentifier('inspectReact')
  let usesReact = false
  const locations = program.scope.generateUidIdentifier('locations')
  const sourceLines = (original?.source ?? source).split('\n')
  const lines = new Map<number, number>()
  const generated = new WeakSet<t.Node>()

  function call(name: string, ...args: t.Expression[]): t.CallExpression {
    const fromReact = name === 'element'
    usesReact ||= fromReact
    const callee = t.memberExpression(t.cloneNode(fromReact ? react : runtime), t.identifier(name))
    generated.add(callee)
    return t.callExpression(callee, args)
  }

  function lineOf(node: t.Node): number | undefined {
    const start = findStart(node)
    return start && (original ? original.line(start.line, start.column) : start.line)
  }

  /** Where the node was written, or else where the first of `fallbacks` that maps to a line was. */
  function location(node: t.Node, ...fallbacks: t.Node[]): t.Expression {
    const line = [node, ...fallbacks].reduce<number | undefined>((found, item) => found ?? lineOf(item), undefined)
    if (line === undefined) return t.identifier('undefined')
    if (!lines.has(line)) lines.set(line, lines.size)
    return t.memberExpression(t.cloneNode(locations), t.numericLiteral(lines.get(line)!), true)
  }

  function thunk(expression: t.Expression): t.ArrowFunctionExpression {
    const arrow = t.arrowFunctionExpression([], expression)
    generated.add(arrow)
    return arrow
  }

  function finish() {
    if (!lines.size && !usesReact && !program.toString().includes(`${runtime.name}.`)) return
    const table = [...lines.keys()].map((line) =>
      t.arrayExpression([t.numericLiteral(line), t.stringLiteral((sourceLines[line - 1] ?? '').trim())]),
    )
    program.unshiftContainer('body', [
      t.importDeclaration([t.importNamespaceSpecifier(runtime)], t.stringLiteral('hovertrace/runtime')),
      ...(usesReact ? [t.importDeclaration([t.importNamespaceSpecifier(react)], t.stringLiteral('hovertrace/element'))] : []),
      t.variableDeclaration('const', [
        t.variableDeclarator(
          locations,
          call('locations', t.stringLiteral(file), t.stringLiteral(label), t.arrayExpression(table)),
        ),
      ]),
    ])
  }

  const isCallTo = (node: t.Node | null | undefined, name: string): node is t.CallExpression =>
    t.isCallExpression(node) &&
    t.isMemberExpression(node.callee) &&
    t.isIdentifier(node.callee.object, { name: runtime.name }) &&
    t.isIdentifier(node.callee.property, { name })

  return { call, isCallTo, location, thunk, generated, finish }
}

function children(node: t.Node): t.Node[] {
  return (t.VISITOR_KEYS[node.type] ?? []).flatMap((key) => {
    const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null>)[key]
    return (Array.isArray(child) ? child : [child]).filter((item) => item != null)
  })
}

function findStart(node: t.Node): t.SourceLocation['start'] | undefined {
  if (node.loc) return node.loc.start
  for (const child of children(node)) {
    const start = findStart(child)
    if (start !== undefined) return start
  }
  return undefined
}

function unwrap(node: t.Node): t.Node {
  return t.isTSAsExpression(node) || t.isTSNonNullExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node)
    ? unwrap(node.expression)
    : node
}

function isHookCall(node: t.Node): boolean {
  if (!t.isCallExpression(node)) return false
  const callee = t.isMemberExpression(node.callee) ? node.callee.property : node.callee
  return t.isIdentifier(callee) && /^use([A-Z]|$)/.test(callee.name)
}

export function hasHookCall(node: t.Node): boolean {
  if (isHookCall(node)) return true
  if (t.isFunction(node)) return false
  return children(node).some(hasHookCall)
}

export function mustStayInline(node: t.Node): boolean {
  if (t.isAwaitExpression(node) || t.isYieldExpression(node) || isHookCall(node)) return true
  if (t.isFunction(node)) return false
  return children(node).some(mustStayInline)
}

export function canWrap(node: t.Node | null | undefined): node is t.Expression {
  if (!node || !t.isExpression(node)) return false
  const inner = unwrap(node)
  if (t.isLiteral(inner) && !t.isTemplateLiteral(inner)) return false
  if (t.isFunction(inner) || t.isClass(inner) || t.isJSX(inner) || t.isObjectExpression(inner)) return false
  return !mustStayInline(node)
}
