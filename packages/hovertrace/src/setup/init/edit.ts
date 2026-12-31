import { parseSync, traverse, types as t } from '@babel/core'

export interface Insertion {
  at: number
  text: string
}

export function parse(source: string, file: string): t.File {
  const plugins: ('jsx' | 'typescript')[] = /\.[cm]?ts$/.test(file) ? ['typescript'] : file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['jsx']
  const ast = parseSync(source, { filename: file, babelrc: false, configFile: false, sourceType: 'unambiguous', parserOpts: { plugins } })
  if (!ast) throw new Error(`Could not read ${file}`)
  return ast
}

export function insert(source: string, insertions: Insertion[]): string {
  return [...insertions]
    .sort((first, second) => second.at - first.at)
    .reduce((text, { at, text: added }) => text.slice(0, at) + added + text.slice(at), source)
}

export function importLine(ast: t.File, source: string, name: string, module: string, commonJs = false): Insertion {
  const first = ast.program.body.find((node) => t.isImportDeclaration(node))
  const sample = first ? source.slice(first.start!, first.end!) : source
  const quote = sample.includes("'") && !(first && sample.includes('"')) ? "'" : '"'
  const semicolon = first ? sample.endsWith(';') : /;\s*$/m.test(source)
  const path = `${quote}${module}${quote}`
  const statement = commonJs ? `const { ${name} } = require(${path})` : `import { ${name} } from ${path}`
  const directive = ast.program.directives.at(-1)
  const at = first?.start ?? (directive ? directive.end! : (ast.program.interpreter?.end ?? 0))
  const separated = !first && at > 0
  return { at, text: `${separated ? '\n' : ''}${statement}${semicolon ? ';' : ''}${separated ? '' : '\n'}` }
}

export function editConfig(source: string, file: string): string | null {
  const ast = parse(source, file)
  let target: t.Node | undefined
  let commonJs = false
  for (const node of ast.program.body) {
    if (t.isExportDefaultDeclaration(node) && !t.isClassDeclaration(node.declaration)) target = node.declaration
    if (!t.isExpressionStatement(node) || !t.isAssignmentExpression(node.expression)) continue
    const { left, right } = node.expression
    if (t.isMemberExpression(left) && t.isIdentifier(left.object, { name: 'module' }) && t.isIdentifier(left.property, { name: 'exports' })) {
      target = right
      commonJs = true
    }
  }
  if (!target) return null
  return insert(source, [
    importLine(ast, source, 'withHovertrace', 'hovertrace/next', commonJs),
    { at: target.start!, text: 'withHovertrace(' },
    { at: target.end!, text: ')' },
  ])
}

function appendInspector(source: string, element: t.JSXElement | t.JSXFragment): Insertion {
  const [opening, closing] = t.isJSXElement(element)
    ? [element.openingElement, element.closingElement]
    : [element.openingFragment, element.closingFragment]
  const end = closing!.start!
  const lineStart = source.lastIndexOf('\n', end - 1) + 1
  const ownLine = source.slice(lineStart, end).trim() === ''
  const indent = /^[^\S\n]*\n([^\S\n]*)\S/.exec(source.slice(opening.end!, end))?.[1]
  return ownLine ? { at: lineStart, text: `${indent ?? `${source.slice(lineStart, end)}  `}<Inspector />\n` } : { at: end, text: '<Inspector />' }
}

export function editLayout(source: string, file: string): string | null {
  const ast = parse(source, file)
  const bodies: t.JSXElement[] = []
  traverse(ast, {
    JSXElement({ node }) {
      if (t.isJSXIdentifier(node.openingElement.name, { name: 'body' }) && node.closingElement) bodies.push(node)
    },
  })
  if (bodies.length === 0) return null
  return insert(source, [importLine(ast, source, 'Inspector', 'hovertrace/inspector'), ...bodies.map((body) => appendInspector(source, body))])
}

export function editEntry(source: string, file: string): string | null {
  const ast = parse(source, file)
  const roots: (t.JSXElement | t.JSXFragment)[] = []
  traverse(ast, {
    CallExpression({ node: { callee, arguments: args } }) {
      const render = t.isMemberExpression(callee) && t.isIdentifier(callee.property, { name: 'render' })
      const root = render ? args[0] : t.isIdentifier(callee, { name: 'hydrateRoot' }) ? args[1] : undefined
      if (t.isJSXElement(root) || t.isJSXFragment(root)) roots.push(root)
    },
  })
  if (roots.length !== 1) return null
  const [root] = roots as [t.JSXElement | t.JSXFragment]
  const selfClosing = t.isJSXElement(root) && !root.closingElement
  return insert(source, [
    importLine(ast, source, 'Inspector', 'hovertrace/inspector'),
    ...(selfClosing ? [{ at: root.start!, text: '<>' }, { at: root.end!, text: '<Inspector /></>' }] : [appendInspector(source, root)]),
  ])
}

function configObjects(ast: t.File, node: t.Node | null | undefined): t.ObjectExpression[] {
  if (!node) return []
  if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node)) return configObjects(ast, node.expression)
  if (t.isObjectExpression(node)) return [node]
  if (t.isCallExpression(node) && t.isIdentifier(node.callee, { name: 'defineConfig' })) return configObjects(ast, node.arguments[0])
  if (t.isIdentifier(node)) {
    for (const statement of ast.program.body) {
      const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement
      if (!t.isVariableDeclaration(declaration)) continue
      const found = declaration.declarations.find(({ id }) => t.isIdentifier(id, { name: node.name }))
      if (found) return configObjects(ast, found.init)
    }
    return []
  }
  if (t.isArrowFunctionExpression(node) || t.isFunctionExpression(node) || t.isFunctionDeclaration(node)) {
    if (!t.isBlockStatement(node.body)) return configObjects(ast, node.body)
    return node.body.body.flatMap((statement) => (t.isReturnStatement(statement) ? configObjects(ast, statement.argument) : []))
  }
  return []
}

export function viteConfigObject(ast: t.File): { config: t.ObjectExpression | null; commonJs: boolean } {
  let target: t.Node | undefined
  let commonJs = false
  for (const node of ast.program.body) {
    if (t.isExportDefaultDeclaration(node)) target = node.declaration
    if (!t.isExpressionStatement(node) || !t.isAssignmentExpression(node.expression)) continue
    const { left, right } = node.expression
    if (t.isMemberExpression(left) && t.isIdentifier(left.object, { name: 'module' }) && t.isIdentifier(left.property, { name: 'exports' })) {
      target = right
      commonJs = true
    }
  }
  const objects = configObjects(ast, target)
  return { config: objects.length === 1 ? objects[0]! : null, commonJs }
}

export function findProperty(object: t.ObjectExpression, name: string): t.ObjectProperty | undefined {
  return object.properties.find(
    (property): property is t.ObjectProperty =>
      t.isObjectProperty(property) && !property.computed && (t.isIdentifier(property.key, { name }) || t.isStringLiteral(property.key, { value: name })),
  )
}

export function editViteConfig(source: string, file: string): string | null {
  const ast = parse(source, file)
  const { config, commonJs } = viteConfigObject(ast)
  if (!config) return null
  const plugins = findProperty(config, 'plugins')
  let insertion: Insertion
  if (plugins) {
    if (!t.isArrayExpression(plugins.value)) return null
    const [first] = plugins.value.elements
    if (!first) insertion = { at: plugins.value.start! + 1, text: 'hovertrace()' }
    else {
      const lineStart = source.lastIndexOf('\n', first.start! - 1) + 1
      const indent = source.slice(lineStart, first.start!)
      const ownLine = lineStart > plugins.value.start! && indent.trim() === ''
      insertion = { at: first.start!, text: ownLine ? `hovertrace(),\n${indent}` : 'hovertrace(), ' }
    }
  } else {
    const [first] = config.properties
    if (!first) insertion = { at: config.start! + 1, text: ' plugins: [hovertrace()] ' }
    else {
      const lineStart = source.lastIndexOf('\n', first.start! - 1) + 1
      const indent = source.slice(lineStart, first.start!)
      insertion = indent.trim() === '' ? { at: first.start!, text: `plugins: [hovertrace()],\n${indent}` } : { at: first.start!, text: 'plugins: [hovertrace()], ' }
    }
  }
  return insert(source, [importLine(ast, source, 'hovertrace', 'hovertrace/vite', commonJs), insertion])
}
