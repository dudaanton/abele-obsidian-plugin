import { compileQuery } from '@/github/search/textSearch'
import type { CodeResults } from './model'
import type { NodeReads } from './nodeReads'
import type { RepositorySearch } from './source'

/** Searches names or text at one revision; a result cut short says so. */
export async function search(reads: NodeReads, request: RepositorySearch): Promise<CodeResults> {
  const revision = await reads.at(request.ref),
    q = request.query
  if (request.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const query = q.wholeWord
    ? `(?<![\\w$])(?:${q.regex ? q.text : escape(q.text)})(?![\\w$])`
    : q.text
  const page = await reads.pages(
    (cursor) => {
      if (request.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
      return reads.client.repository.search({
        ...reads.target,
        revision,
        query,
        mode: request.scope === 'names' ? 'filename' : q.regex || q.wholeWord ? 'regex' : 'literal',
        case_sensitive: q.caseSensitive,
        path_glob: request.glob || undefined,
        scope: request.scope === 'changes' ? 'changed' : 'repository',
        cursor,
      })
    },
    1000,
    true
  )
  const files = new Map<string, CodeResults['files'][number]>(),
    ref = reads.remember(revision)
  const expression = compileQuery(q)
  for (const match of page.entries) {
    if (match.content_id) reads.rememberContent(ref, match.path, match.content_id)
    let file = files.get(match.path)
    if (!file) {
      file = { path: match.path, url: reads.navigation.file(ref, match.path), lines: [] }
      files.set(match.path, file)
    }
    if (match.line) {
      expression.lastIndex = 0
      const highlight = expression.exec(match.text)
      file.lines.push({
        label: String(match.line),
        text: match.text,
        column: highlight?.index ?? 0,
        length: highlight?.[0].length ?? 0,
        url: reads.navigation.file(ref, match.path, match.line),
      })
    }
  }
  reads.assertCurrent()
  return {
    files: [...files.values()],
    total: page.entries.length,
    capped: page.incomplete,
    note: page.omissions.join(' · ') || undefined,
  }
}

/** The node has no symbol index: a definition is a line that declares the name. */
export async function definitions(reads: NodeReads, ref: string, name: string) {
  const identifier = name.replace(/[^\w$]/g, '').replace(/[$]/g, '\\$&')
  const results = await search(reads, {
    ref,
    scope: 'repo',
    query: {
      text: `(?:function|class|const|let|interface|type)\\s+${identifier}(?![\\w$])`,
      regex: true,
    },
    glob: '',
    limitBytes: 0,
  })
  return results.files.flatMap((file) =>
    file.lines.map((line) => ({
      path: file.path,
      line: Number(line.label),
      text: line.text,
      column: 0,
      length: name.length,
    }))
  )
}
