import { readFileSync } from 'node:fs'

/**
 * A piece of the browser script an e2e file emits, as the page would receive it: from the text
 * `from` up to the text `to`, both as written in the file. `values` fill its `${…}`.
 */
export function probeSnippet(
  name: string,
  from: string,
  to: string,
  values: Record<string, unknown> = {}
): string {
  const source = readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')
  const start = source.indexOf(from)
  const end = source.indexOf(to, start + from.length)
  if (start < 0 || end < 0) throw Error(`${name}: no script between "${from}" and "${to}"`)
  return new Function(...Object.keys(values), `return \`${source.slice(start, end)}\``)(
    ...Object.values(values)
  ) as string
}

/** Runs a piece of a script with the names it uses. */
export function runProbe<T>(code: string, scope: Record<string, unknown>): Promise<T> {
  return new Function(...Object.keys(scope), `return (async () => { ${code} })()`)(
    ...Object.values(scope)
  ) as Promise<T>
}
