import { types as t, type NodePath } from '@babel/core'

/** Local names of a module's named imports from `source`, by the name each import has in that module. */
export function namedImports(program: NodePath<t.Program>, source: RegExp): Map<string, string> {
  const names = new Map<string, string>()
  for (const node of program.node.body) {
    if (!t.isImportDeclaration(node) || node.importKind === 'type' || !source.test(node.source.value)) continue
    for (const specifier of node.specifiers) {
      if (!t.isImportSpecifier(specifier) || specifier.importKind === 'type') continue
      const imported = t.isIdentifier(specifier.imported) ? specifier.imported.name : specifier.imported.value
      names.set(specifier.local.name, imported)
    }
  }
  return names
}

export function namespaceImport(program: NodePath<t.Program>, source: RegExp): string | undefined {
  for (const node of program.node.body) {
    if (!t.isImportDeclaration(node) || !source.test(node.source.value)) continue
    const namespace = node.specifiers.find((specifier) => t.isImportNamespaceSpecifier(specifier))
    if (namespace) return namespace.local.name
  }
  return undefined
}

export function addImport(program: NodePath<t.Program>, source: string, name: string): t.Identifier {
  const local = program.scope.generateUidIdentifier(name)
  program.unshiftContainer('body', t.importDeclaration([t.importSpecifier(local, t.identifier(name))], t.stringLiteral(source)))
  return local
}

/** Whether an identifier is a module binding imported under one of the given names, not shadowed where it is used. */
export function importedAs(path: NodePath, node: t.Node, imports: Map<string, string>, names: string[]): boolean {
  if (!t.isIdentifier(node)) return false
  const imported = imports.get(node.name)
  return imported !== undefined && names.includes(imported) && path.scope.getBinding(node.name)?.kind === 'module'
}
