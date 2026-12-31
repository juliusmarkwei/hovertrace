import { types as t } from '@babel/core'
import { importLine, insert, parse } from './edit.ts'

function mountsApp(node: t.Node | null | undefined): boolean {
  if (t.isAwaitExpression(node)) return mountsApp(node.argument)
  if (!t.isCallExpression(node) && !t.isNewExpression(node)) return false
  const { callee } = node
  const name = t.isMemberExpression(callee) && t.isIdentifier(callee.property) ? callee.property.name : t.isIdentifier(callee) ? callee.name : undefined
  if (name === 'mount' || name === 'hydrate' || (t.isNewExpression(node) && name === 'App')) return true
  return t.isMemberExpression(callee) && mountsApp(callee.object)
}

/** Adds `mountPanel()` from "hovertrace/panel" after the statement that mounts a Vue or Svelte app. */
export function editPanelEntry(source: string, file: string): string | null {
  const ast = parse(source, file)
  const statements = ast.program.body.filter((node) => {
    if (t.isExpressionStatement(node)) return mountsApp(node.expression)
    const declaration = t.isExportNamedDeclaration(node) || t.isExportDefaultDeclaration(node) ? node.declaration : node
    return t.isVariableDeclaration(declaration) && declaration.declarations.some(({ init }) => mountsApp(init))
  })
  const last = statements.at(-1)
  if (!last) return null
  const semicolon = source.slice(last.start!, last.end!).trimEnd().endsWith(';')
  return insert(source, [
    importLine(ast, source, 'mountPanel', 'hovertrace/panel'),
    { at: last.end!, text: `\nmountPanel()${semicolon ? ';' : ''}` },
  ])
}
