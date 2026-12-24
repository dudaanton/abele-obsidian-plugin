import type { ScriptParam } from './types'

const SAYS_NO = /^(false|0|no|off|)$/i

/**
 * A parameter's value as the type its script declares.
 *
 * A form, a link, a button, an automation's template and a default in the header all hold text,
 * and a script that asked for a flag or a number must get one whichever of them ran it: `'false'`
 * is truthy, and `'500' + 1` is `'5001'`. An empty number is no number rather than zero, and
 * text that is not a number is handed over as written, for the script to make sense of.
 */
export function paramValue(param: ScriptParam, value: unknown): unknown {
  if (param.type === 'boolean') {
    return typeof value === 'string' ? !SAYS_NO.test(value.trim()) : !!value
  }
  if (param.type === 'number' && typeof value === 'string') {
    if (!value.trim()) return undefined
    const number = Number(value)
    return Number.isNaN(number) ? value : number
  }
  return value
}
