import { agentText } from '@/i18n/streamBText'
import { importHttp } from './importers/http'
import { importBruno, otherAssertions } from './importers/bruno'
import { credential, isMethod, scrubSecrets } from './importers/shared'
import { addressOf } from './resolve'
import type { EnvVar, RequestDoc } from './wire'

export interface FileRequest {
  id: string
  doc: RequestDoc
  origin: { file: string; line: number }
  sequence?: number
  captureName?: string
  script?: string
  /** The query of a Bruno address as its file writes it. */
  query?: string
  start: number
  end: number
  gone?: boolean
}
export interface FileProblem {
  file?: string
  line: number
  text: string
}
export interface ParsedFile {
  requests: FileRequest[]
  problems: FileProblem[]
  vars: EnvVar[]
}

/** Source coordinates stay separate from the editable request document. */
export function parseRequestFile(file: string, text: string): ParsedFile {
  const lines = text.split(/\r\n|\n|\r/)
  const problems: FileProblem[] = []
  const requests: FileRequest[] = []
  const vars: EnvVar[] = []
  if (/\.bru$/i.test(file)) {
    try {
      const parsed = importBruno(text, { source: true })
      const query = /^\s*url:[^?\r\n]*\?(.+)$/m.exec(text)?.[1].trim()
      const line =
        lines.findIndex((l) => /^(get|post|put|patch|delete|head|options)\s*\{/i.test(l)) + 1
      requests.push({
        id: fileRequestId(file, 0),
        doc: parsed.requests[0].doc,
        origin: { file, line },
        ...(query ? { query } : {}),
        sequence: Number(/^\s*seq:\s*(\d+)/m.exec(text)?.[1] ?? 0),
        start: 0,
        end: lines.length,
      })
      for (const name of parsed.leftOut)
        problems.push({ line, text: `Credential omitted: ${name}` })
    } catch (e) {
      problems.push({ line: 1, text: e instanceof Error ? e.message : String(e) })
    }
    return { requests, problems, vars }
  }
  const starts = [0, ...lines.flatMap((l, i) => (/^###/.test(l) ? [i + 1] : []))]
  for (let index = 0; index < starts.length; index++) {
    const start = starts[index]
    const end = index + 1 < starts.length ? starts[index + 1] - 1 : lines.length
    const block = lines.slice(start, end)
    let method = -1
    for (let i = 0; i < block.length; i++) {
      const line = block[i].trim()
      const variable = /^@([\w.-]+)\s*=\s*(.*)$/.exec(line)
      if (variable) {
        vars.push({ key: variable[1], value: variable[2] })
        continue
      }
      if (!line || /^(#|\/\/)/.test(line)) continue
      method = i
      break
    }
    if (method < 0) continue
    const first = block[method].trim().split(/\s+/)
    if (!isMethod(first[0].toUpperCase()) || !first[1]) {
      problems.push({ line: start + method + 1, text: agentText('requests.file.methodProblem') })
      continue
    }
    for (let i = method + 1; i < block.length && block[i].trim(); i++) {
      if (!/^\s*(#|\/\/)/.test(block[i]) && block[i].indexOf(':') <= 0)
        problems.push({ line: start + i + 1, text: agentText('requests.file.headerProblem') })
    }
    const scriptAt = block.findIndex((l) => /^\s*>\s*\{%/.test(l))
    const title = start > 0 ? lines[start - 1].replace(/^###\s*/, '') : ''
    const parsed = importHttp(
      [`### ${title}`, ...block.slice(0, scriptAt < 0 ? undefined : scriptAt)].join('\n'),
      { source: true }
    )
    const doc = parsed.requests[0]?.doc
    if (!doc) continue
    const captureName = block
      .map((l) => /^(?:#|\/\/)\s*@name\s+([\w.-]+)\s*$/.exec(l.trim())?.[1])
      .find(Boolean)
    // A name given twice, a block copied most often, still means two requests.
    const named = captureName && !requests.some((r) => r.captureName === captureName)
    requests.push({
      id: fileRequestId(file, named ? `name:${captureName}` : requests.length),
      doc,
      origin: { file, line: start + method + 1 },
      start,
      end,
      ...(captureName ? { captureName } : {}),
      ...(scriptAt >= 0 ? { script: block.slice(scriptAt).join('\n') } : {}),
    })
    for (const name of parsed.leftOut)
      problems.push({ line: start + method + 1, text: `Credential omitted: ${name}` })
  }
  return { requests, problems, vars }
}
export const fileRequestId = (file: string, block: number | string) =>
  `file:${encodeURIComponent(file)}:${block}`

/** Headers switched off, as a `.http` file keeps them: the format has none, so each a comment. */
export const offLines = (doc: RequestDoc) =>
  doc.headers.filter((p) => p.off).map((p) => `# ${p.key}: ${p.value}`)

/** Replace one block, leaving its neighbours and source-only script text intact. `written` are
 * the comments the plugin made of switched-off headers before: one goes once its header is
 * written again, while a comment of the file's own stays. */
export function replaceRequestBlock(
  text: string,
  request: FileRequest,
  doc: RequestDoc,
  written: string[] = []
): string {
  if (
    doc.headers.some(
      (h) =>
        credential(h.key, h.value) &&
        !request.doc.headers.some((old) => old.key === h.key && old.value === h.value)
    )
  )
    throw new Error('Use a key reference instead of writing a credential into the file')
  const scrubbed = scrubSecrets({ collection: '', requests: [{ doc }], vars: [], leftOut: [] })
    .requests[0].doc
  if (
    JSON.stringify(doc.body) !== JSON.stringify(request.doc.body) &&
    JSON.stringify(scrubbed.body) !== JSON.stringify(doc.body)
  )
    throw new Error('Use key references for secrets in the request body')
  if (
    doc.params.some(
      (p) =>
        scrubbed.params.some((q) => q.key === p.key && q.value !== p.value) &&
        !request.doc.params.some((old) => old.key === p.key && old.value === p.value)
    )
  )
    throw new Error('Use key references for secrets in the request address')
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  if (/\.bru$/i.test(request.origin.file)) {
    const replace = (source: string, name: string, body: string) => {
      const pattern = new RegExp(`^${name}\\s*\\{[^]*?^\\}`, 'm')
      const block = `${name} {${newline}${body}${newline}}`
      return pattern.test(source)
        ? source.replace(pattern, () => block)
        : `${source}${newline}${block}${newline}`
    }
    let next = text.replace(
      /^(get|post|put|patch|delete|head|options)(\s*\{)/im,
      (_, _verb: string, brace: string) => doc.method.toLowerCase() + brace
    )
    const verb = doc.method.toLowerCase()
    const httpBlock = new RegExp(`^${verb}\\s*\\{([^]*?)^\\}`, 'm')
    next = next.replace(httpBlock, (whole: string) => {
      let block = whole
      if (
        doc.url !== request.doc.url ||
        JSON.stringify(doc.params) !== JSON.stringify(request.doc.params)
      )
        block = block.replace(
          /^(\s*url:[ \t]*)(.*)$/m,
          (_, prefix: string, old: string) =>
            prefix + (old.includes('?') ? addressOf(doc, {}, request.query) : doc.url)
        )
      if (JSON.stringify(doc.body) !== JSON.stringify(request.doc.body))
        block = block.replace(
          /^(\s*body:\s*).*$/m,
          (_, prefix: string) =>
            prefix +
            (doc.body?.format === 'form' ? 'form-urlencoded' : (doc.body?.format ?? 'none'))
        )
      return block
    })
    if (doc.name !== request.doc.name)
      next = next.replace(
        /^(meta\s*\{[^]*?^\s*name:\s*).*$/m,
        (_, prefix: string) => prefix + doc.name
      )
    const pairs = (rows: RequestDoc['headers']) =>
      rows.map((p) => `  ${p.off ? '~' : ''}${p.key}: ${p.value}`).join(newline)
    if (JSON.stringify(doc.params) !== JSON.stringify(request.doc.params))
      next = replace(next, 'params:query', pairs(doc.params))
    if (JSON.stringify(doc.headers) !== JSON.stringify(request.doc.headers))
      next = replace(next, 'headers', pairs(doc.headers))
    if (JSON.stringify(doc.body) !== JSON.stringify(request.doc.body)) {
      next = next.replace(/^body:[\w-]+\s*\{[^]*?^\}\r?\n?/gm, '')
      if (doc.body)
        next = replace(
          next,
          `body:${doc.body.format === 'form' ? 'form-urlencoded' : doc.body.format}`,
          (doc.body.format === 'form'
            ? [...new URLSearchParams(doc.body.text)]
                .map(([key, value]) => {
                  if (/[\r\n:]/.test(key) || /[\r\n]/.test(value))
                    throw new Error(agentText('requests.file.formUnsupported'))
                  return `${key}: ${value}`
                })
                .join('\n')
            : doc.body.text
          )
            .split('\n')
            .map((l) => `  ${l}`)
            .join(newline)
        )
    }
    if (JSON.stringify(doc.checks) !== JSON.stringify(request.doc.checks)) {
      const ops: Record<string, string> = {
        '==': 'eq',
        '!=': 'neq',
        '>': 'gt',
        '>=': 'gte',
        '<': 'lt',
        '<=': 'lte',
        contains: 'contains',
      }
      next = replace(
        next,
        'assert',
        [
          ...doc.checks.map((check) => {
            const match = /^(\S+)\s+(==|!=|>=|<=|>|<|contains)\s+(.+)$/.exec(check)
            if (!match) throw new Error('This check cannot be written as a Bruno assertion')
            return `  res.${match[1]}: ${ops[match[2]]} ${match[3]}`
          }),
          ...otherAssertions(next).map((line) => `  ${line}`),
        ].join(newline)
      )
    }
    if (
      doc.body?.format === 'form' &&
      JSON.stringify(doc.body) !== JSON.stringify(request.doc.body)
    ) {
      const expected = [...new URLSearchParams(doc.body.text)]
      const body = importBruno(next, { source: true }).requests[0].doc.body
      const actual = body?.format === 'form' ? [...new URLSearchParams(body.text)] : []
      if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(agentText('requests.file.formUnsupported'))
    }
    return next
  }
  const lines = text.split(/\r\n|\n|\r/)
  const block = lines.slice(request.start, request.end)
  const method = request.origin.line - request.start - 1
  const original = request.doc
  if (
    doc.method !== original.method ||
    doc.url !== original.url ||
    JSON.stringify(doc.params) !== JSON.stringify(original.params)
  )
    block[method] = `${doc.method} ${addressOf(doc, {})}`
  const blank = block.findIndex((line, index) => index > method && !line.trim())
  const scriptAt = block.findIndex((line) => /^\s*>\s*\{%/.test(line))
  const headerEnd = blank < 0 ? (scriptAt < 0 ? block.length : scriptAt) : blank
  const bodyAt = blank < 0 ? block.length : blank + 1
  if (JSON.stringify(doc.body) !== JSON.stringify(original.body)) {
    const end = scriptAt < 0 ? block.length : scriptAt
    block.splice(
      bodyAt,
      end - bodyAt,
      ...(doc.body ? doc.body.text.split('\n') : []),
      ...(end < block.length || lines[request.end] !== undefined ? [''] : [])
    )
    if (blank < 0 && doc.body) block.splice(bodyAt, 0, '')
  }
  if (JSON.stringify(doc.headers) !== JSON.stringify(original.headers)) {
    const end = headerEnd
    const off = offLines(doc)
    const stale = written.filter(
      (line) => !off.includes(line) && doc.headers.some((p) => line.startsWith(`# ${p.key}: `))
    )
    const comments = block
      .slice(method + 1, end)
      .filter((line) => /^\s*(#|\/\/)/.test(line) && !stale.includes(line))
    block.splice(
      method + 1,
      end - method - 1,
      ...comments,
      ...off.filter((line) => !comments.includes(line)),
      ...doc.headers.filter((p) => !p.off).map((p) => `${p.key}: ${p.value}`)
    )
  }
  let methodLine = method
  if (doc.name !== original.name) {
    if (request.start > 0) lines[request.start - 1] = `### ${doc.name}`
    else {
      block.unshift(`### ${doc.name}`)
      methodLine++
    }
  }
  if (JSON.stringify(doc.checks) !== JSON.stringify(original.checks)) {
    const prefix = block
      .slice(0, methodLine)
      .filter((l) => !/^(?:#|\/\/)\s*@check\s/.test(l.trim()))
    block.splice(0, methodLine, ...prefix, ...doc.checks.map((check) => `# @check ${check}`))
  }
  return [...lines.slice(0, request.start), ...block, ...lines.slice(request.end)].join(newline)
}
