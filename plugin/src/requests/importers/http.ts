// A `.http` file of REST Client or the JetBrains client: requests apart by `###`, each the method
// and address, headers, a blank line and the body; `@name = value` lines are file variables.
import { agentText } from '@/i18n/streamBText'
import type { EnvVar } from '../wire'
import {
  SECRET_NAME,
  bodyFormat,
  credential,
  isMethod,
  leave,
  request,
  splitQuery,
  type Imported,
} from './shared'

export function importHttp(text: string, options: { source?: boolean } = {}): Imported {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const vars: EnvVar[] = []
  const leftOut: string[] = []
  const warnings: string[] = []
  const blocks: { title: string; lines: string[] }[] = [{ title: '', lines: [] }]
  for (const line of lines) {
    const fileVar = /^@([\w.-]+)\s*=\s*(.*)$/.exec(line.trim())
    if (fileVar) {
      const [, key, value] = fileVar
      if (/\{\{[^}]+\.response\./.test(value!)) {
        warnings.push(`${key}: response variables need an after-script; the chain was not imported`)
        continue
      }
      vars.push(
        SECRET_NAME.test(key!) ? { key: key!, secret: true } : { key: key!, value: value!.trim() }
      )
      if (SECRET_NAME.test(key!))
        warnings.push(`${key}: enter this secret in the environment before sending`)
      continue
    }
    const sep = /^###(.*)$/.exec(line)
    if (sep) blocks.push({ title: sep[1]!.trim(), lines: [] })
    else blocks.at(-1)!.lines.push(line)
  }
  const requests = blocks.flatMap((b, i) => {
    let name = b.title
    let at = 0
    // Scripts of the other client are neither the address nor a part of the body.
    const answered = options.source ? -1 : b.lines.findIndex((l) => /^\s*>\s*\{%/.test(l))
    let scripted = answered >= 0
    if (scripted) b.lines.splice(answered)
    for (; at < b.lines.length; at++) {
      const l = b.lines[at]!.trim()
      if (!l) continue
      if (!options.source && /^<\s*\{%/.test(l)) {
        scripted = true
        while (at < b.lines.length && !b.lines[at]!.includes('%}')) at++
        continue
      }
      const meta = /^(?:#|\/\/)\s*@name\s+(.+)$/.exec(l)
      if (meta) name ||= meta[1]!.trim()
      else if (!/^(#|\/\/)/.test(l)) break
    }
    const line = b.lines[at]?.trim()
    if (!line) return []
    const words = line.split(/\s+/)
    const method = words[0]!.toUpperCase()
    let address = (isMethod(method) ? line.slice(words[0]!.length) : line)
      .trim()
      .replace(/\s+HTTP\/[\d.]+$/i, '')
    // A long query may go on over the next lines, each starting with its `?` or `&`.
    while (!options.source && /^\s*[?&]\S/.test(b.lines[at + 1] ?? ''))
      address += b.lines[++at]!.trim().replace(/\s+HTTP\/[\d.]+$/i, '')
    const { url, params } = splitQuery(address)
    const headers = []
    for (at++; at < b.lines.length; at++) {
      const h = b.lines[at]!
      if (!h.trim()) break
      if (/^\s*(#|\/\/)/.test(h)) continue
      const colon = h.indexOf(':')
      if (colon <= 0) continue
      const key = h.slice(0, colon).trim()
      const value = h.slice(colon + 1).trim()
      if (!options.source && credential(key, value)) leave(leftOut, key)
      else headers.push({ key, value })
    }
    const body = b.lines
      .slice(at + 1)
      .filter((l) => options.source || !/^\s*(#|\/\/)/.test(l))
      .join('\n')
      .trim()
    name ||= `Request ${i}`
    if (scripted) warnings.push(agentText('requests.import.scripts', { name }))
    return [
      {
        doc: request({
          name,
          method: isMethod(method) ? method : 'GET',
          url,
          params,
          headers,
          ...(options.source
            ? {
                checks: b.lines.flatMap((l): string[] => {
                  const check = /^(?:#|\/\/)\s*@check\s+(.+)$/.exec(l.trim())?.[1]
                  return check ? [check] : []
                }),
              }
            : {}),
          ...(body ? { body: { format: bodyFormat(headers, body), text: body } } : {}),
        }),
      },
    ]
  })
  return {
    collection: 'Imported',
    requests,
    vars,
    leftOut,
    ...(warnings.length ? { warnings } : {}),
  }
}
