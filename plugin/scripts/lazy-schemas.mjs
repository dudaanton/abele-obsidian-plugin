import { resolve } from 'node:path'

/** Calls that make a schema out of nothing: `z.object(...)`. */
const FACTORIES = new Set(
  `any array bigint boolean custom date discriminatedUnion enum instanceof int intersection
  json lazy literal looseObject map nan nativeEnum never null nullable number object optional
  partialRecord preprocess record set strictObject string symbol tuple undefined union unknown
  void`.split(/\s+/)
)
/** Calls on a schema that answer with another one. `describe` and `meta` register the schema
 * they return by identity, so an expression using those is left as it is written. */
const METHODS = new Set(
  `and array brand catch catchall check date datetime default email endsWith exactOptional exclude
  extend extract finite gt gte includes int length loose lowercase lt lte max merge min multipleOf
  negative nonempty nonnegative nonoptional nonpositive normalize nullable nullish omit optional or
  overwrite partial passthrough pick pipe positive prefault readonly refine regex required
  safe safeExtend size startsWith step strict strip superRefine toLowerCase toUpperCase transform
  trim uppercase url uuid`.split(/\s+/)
)
const IDENTITY = new Set(['describe', 'meta', 'register'])

/** Whether these files' top-level schemas are deferred: ours, and the protocol packages'. */
const covered = (id, src) =>
  id.startsWith(src + '/')
    ? id.endsWith('.ts') || id.endsWith('.js')
    : /\/node_modules\/@abele\/[^/]+\/dist\/.*\.js$/.test(id)

/**
 * Defers the zod schemas a module declares at its top level.
 *
 * A schema is a few kilobytes of objects and closures, and the bundle evaluates every module it
 * carries while Obsidian waits. The declaration is left where it is and its initializer wrapped:
 * `const A = z.object({...})` becomes `const A = lazySchema(() => z.object({...}))`. Only whole
 * expressions made of known zod calls qualify; everything else runs as written.
 */
export function lazySchemasPlugin(root) {
  const src = resolve(root, 'src')
  const helper = resolve(src, 'helpers/lazySchema.ts')
  return {
    name: 'abele-lazy-schemas',
    transform(code, id) {
      if (!covered(id.split('?')[0], src) || !code.includes('zod')) return null
      const result = deferSchemas(code, this.parse(code), helper)
      return result && { code: result, map: null }
    },
  }
}

/** The rewritten module, or null when it declares nothing to defer. Lines keep their numbers. */
export function deferSchemas(code, ast, helper) {
  const zod = new Set()
  const schemas = new Set()
  const changing = new Set()
  for (const node of ast.body) {
    if (node.type === 'ImportDeclaration')
      for (const one of node.specifiers) {
        if (node.source.value === 'zod') {
          if (one.type !== 'ImportSpecifier' || one.imported.name === 'z') zod.add(one.local.name)
        } else if (/Schema$/.test(one.local.name)) schemas.add(one.local.name)
      }
    const declared = node.type === 'ExportNamedDeclaration' ? node.declaration : node
    if (declared?.type === 'VariableDeclaration' && declared.kind !== 'const')
      for (const one of declared.declarations) changing.add(one.id.name)
  }
  if (!zod.size) return null

  /** A chain of schema calls down to `z` or to a schema declared before. */
  const isSchema = (node) => {
    let call = node
    let outermost = true
    while (call.type === 'CallExpression') {
      const callee = call.callee
      if (callee.type !== 'MemberExpression' || callee.computed) return false
      const name = callee.property.name
      if (callee.object.type === 'Identifier' && zod.has(callee.object.name))
        return FACTORIES.has(name)
      if (!METHODS.has(name)) return false
      call = callee.object
      outermost = false
    }
    return !outermost && call.type === 'Identifier' && schemas.has(call.name)
  }

  const found = []
  const visit = (node) => {
    if (!node) return
    if (isSchema(node) && settled(node, changing)) {
      found.push(node)
      return
    }
    // What a call is made on is used at once, so only its arguments are worth deferring.
    if (node.type === 'CallExpression' || node.type === 'NewExpression')
      node.arguments.forEach(visit)
    else if (node.type === 'ArrayExpression') node.elements.forEach(visit)
    else if (node.type === 'SpreadElement') visit(node.argument)
    else if (node.type === 'ObjectExpression')
      node.properties.forEach((one) => visit(one.type === 'Property' ? one.value : one))
  }
  for (const node of ast.body) {
    const declared = node.type === 'ExportNamedDeclaration' ? node.declaration : node
    if (declared?.type !== 'VariableDeclaration') continue
    for (const one of declared.declarations) {
      if (one.init && isSchema(one.init) && declared.kind === 'const') schemas.add(one.id.name)
      visit(one.init)
    }
  }
  if (!found.length) return null

  const parts = [`import { lazySchema as __lazySchema } from ${JSON.stringify(helper)};`]
  let at = 0
  for (const node of found) {
    // Pure, so a schema nothing refers to leaves the bundle altogether.
    parts.push(code.slice(at, node.start), '/*#__PURE__*/__lazySchema(() => (')
    parts.push(code.slice(node.start, node.end), '))')
    at = node.end
  }
  parts.push(code.slice(at))
  return parts.join('')
}

/** Whether the expression means the same later: nothing it names is reassigned meanwhile. */
function settled(node, changing) {
  if (!node || typeof node !== 'object') return true
  if (Array.isArray(node)) return node.every((one) => settled(one, changing))
  if (node.type === 'AwaitExpression' || node.type === 'YieldExpression') return false
  if (node.type === 'Identifier' && changing.has(node.name)) return false
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    IDENTITY.has(node.callee.property.name)
  )
    return false
  return Object.values(node).every((one) => settled(one, changing))
}
