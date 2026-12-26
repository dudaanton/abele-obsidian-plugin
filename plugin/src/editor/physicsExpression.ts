import Formula from 'fparser'

export type Scalar = number | string
export type Parameters = Record<string, number>

const functions = new Set(
  'abs acos asin atan atan2 ceil cos cosh exp floor ifElse log log2 log10 max min pow round sign sin sinh sqrt tan tanh'.split(
    ' '
  )
)
const identifier = /^[A-Za-z_][A-Za-z_0-9]*$/
const constants = { pi: Math.PI, e: Math.E, PI: Math.PI, E: Math.E }

/**
 * Preprocess formula:
 * - ln → log
 * - Ternary `cond ? a : b` → `ifElse(cond, a, b)` (fparser built-in)
 * - `==` → `=` (fparser comparison operator)
 */
export function preprocessFormula(expr: string): string {
  let s = String(expr)
  s = s.replace(/\bln\b/g, 'log')
  // Ternary → ifElse (handle innermost first)
  while (/\?/.test(s)) {
    const replaced = s.replace(
      /([^?,]+?)\s*\?\s*([^?,]+?)\s*:\s*([^?,]+)/,
      (_, cond, then, els) => `ifElse(${cond.trim()}, ${then.trim()}, ${els.trim()})`
    )
    if (replaced === s) break
    s = replaced
  }
  s = s.replace(/==/g, '=')
  return s
}

export function compileExpression(source: Scalar, names: readonly string[]) {
  if (typeof source === 'number') return { dependencies: [], evaluate: () => source }
  if (typeof source !== 'string' || source.length > 256) {
    throw new Error('Use a numeric expression of at most 256 characters.')
  }
  const processed = preprocessFormula(source)
  const tokens = processed.matchAll(
    /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|[+*/^=!<>(),-]|./gu
  )
  const allowed = new Set([...Object.keys(constants), ...names])
  let expression = ''
  for (const token of tokens) {
    const value = token[0]
    if (identifier.test(value)) {
      const call = /^\s*\(/.test(processed.slice(token.index + value.length))
      if (call ? !functions.has(value) : !allowed.has(value)) {
        throw new Error(`Unknown ${call ? 'function' : 'variable'} "${value}".`)
      }
      expression += call ? value : `[${value}]`
    } else {
      if (!/^(?:\s+|\d|\.\d|[+*/^=!<>(),-])/.test(value)) {
        throw new Error(`Unexpected expression token "${value}".`)
      }
      expression += value
    }
  }
  const formula = new Formula(expression.replace(/==/g, '='))
  return {
    dependencies: formula.getVariables(),
    evaluate(values: Parameters): number {
      return Number(formula.evaluate(Object.assign(Object.create(null), constants, values)))
    },
  }
}

export function resolveParameters(definitions: Record<string, Scalar> = {}): Parameters {
  if (typeof definitions !== 'object' || definitions === null || Array.isArray(definitions)) {
    throw new Error('Use params as a mapping of names to numbers or formulas.')
  }
  const names = Object.keys(definitions)
  if (names.length > 32) throw new Error('Use at most 32 parameters.')
  const resolved: Parameters = Object.create(null)
  const visiting = new Set<string>()
  function resolve(name: string) {
    if (Object.hasOwn(resolved, name) || Object.hasOwn(constants, name)) return
    if (visiting.has(name)) throw new Error(`Circular parameter "${name}".`)
    visiting.add(name)
    const expression = compileExpression(definitions[name], names)
    expression.dependencies.forEach(resolve)
    const value = expression.evaluate(resolved)
    if (!Number.isFinite(value)) throw new Error(`Parameter "${name}" must be finite.`)
    resolved[name] = value
    visiting.delete(name)
  }
  for (const name of names) {
    if (!identifier.test(name) || Object.hasOwn(constants, name)) {
      throw new Error(`Invalid parameter name "${name}".`)
    }
    resolve(name)
  }
  return resolved
}
