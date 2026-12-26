const header = /^[ \t]*circuit(?:[ \t]+(?:#|%%).*|[ \t]*)$/i
const blank = /^[ \t]*(?:(?:#|%%(?!\{)).*)?$/

export function* circuitLines(source: string): Generator<string> {
  let start = 0
  while (start <= source.length) {
    const next = source.indexOf('\n', start)
    if (next < 0) {
      yield source.slice(start)
      return
    }
    const end = source[next - 1] === '\r' ? next - 1 : next
    yield source.slice(start, end)
    start = next + 1
  }
}

export function isCircuitSource(source: string): boolean {
  let first = true
  for (const raw of circuitLines(source)) {
    const line = first ? raw.replace(/^\uFEFF/, '') : raw
    first = false
    if (!blank.test(line)) return header.test(line)
  }
  return false
}
