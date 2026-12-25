const header = /^[ \t]*circuit(?:[ \t]+(?:#|%%).*|[ \t]*)$/i
const blank = /^[ \t]*(?:(?:#|%%(?!\{)).*)?$/

export function isCircuitSource(source: string): boolean {
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!blank.test(line)) return header.test(line)
  }
  return false
}
