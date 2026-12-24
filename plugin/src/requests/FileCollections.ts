import { agentText } from '@/i18n/streamBText'
import { reactive } from 'vue'
import type { HttpCapture } from '@/components/debugger/http/types'
import { SECRET_NAME, literalSecretParts } from './importers/shared'
import { nested } from './resolve'
import type { EnvironmentDoc, RequestDoc, WireResponse } from './wire'
import {
  offLines,
  parseRequestFile,
  replaceRequestBlock,
  type FileRequest,
  type FileProblem,
  type ParsedFile,
} from './files'

export interface RequestFilePort {
  list(): Promise<string[]>
  read(path: string): Promise<{ text: string; contentId: string | null }>
  write(path: string, base: { text: string; contentId: string | null }, text: string): Promise<void>
  /** The last write as the plugin unloads: everything it needs of the connection is taken in this
   * very call, and a file changed meanwhile stays as it is. */
  writeLast?(
    path: string,
    base: { text: string; contentId: string | null },
    text: string
  ): Promise<void>
  /** Sensitive payloads and their baselines must stay out of persistent drafts and outboxes. */
  writeSensitive?(
    path: string,
    base: { text: string; contentId: string | null },
    text: string
  ): Promise<void>
  resolved?(path: string): Promise<boolean>
  /** An edit of the file was kept as a draft, for the person to settle in the file itself. */
  retained?(path: string): boolean
  conflict?(
    path: string,
    base: { text: string; contentId: string | null },
    text: string
  ): Promise<void>
  watch(changed: () => void): Promise<() => void>
}
/** A file that is there but holds no text to read; anything else a read fails with is passing. */
export class UnreadableRequestFile extends Error {
  constructor(path: string) {
    super(`Cannot read ${path} as text`)
  }
}
export interface FileEnvironment {
  id: string
  name: string
  file: string
  doc: EnvironmentDoc
  locations: Record<string, string>
  exposed: { key: string; file: string }[]
}
/** An environment as it was when somebody began to change it: what a save is compared against. */
export interface FileEnvironmentBase {
  environment: Pick<FileEnvironment, 'name' | 'file' | 'locations' | 'exposed'>
  sources: Map<string, { text: string; contentId: string | null }>
}
export interface FileCollection {
  name: string
  file: { kind: 'http' | 'bruno'; path: string; folder?: string; problem?: FileProblem }
  requests: FileRequest[]
}
const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const CAPTURE = /\{\{\s*([\w.-]+\.response\.(?:body|headers)\.[^}]+?)\s*\}\}/g

/** The environments an `http-client.env.json` holds, or nothing when it is no such file. */
function environmentsOf(text: string): Record<string, unknown> | undefined {
  try {
    const data: unknown = JSON.parse(text)
    return data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/** Session-only answers and live source snapshots; no copies in saved requests. */
export class FileCollections {
  readonly state = reactive<{
    collections: FileCollection[]
    entries: Record<string, FileRequest>
    environments: FileEnvironment[]
  }>({
    collections: [],
    entries: {},
    environments: [],
  })
  private secretKeys = new Map<string, { value: string; name: Promise<string> }>()
  private resolvedEdits = new Set<string>()
  takeResolvedEdits() {
    const ids = [...this.resolvedEdits]
    this.resolvedEdits.clear()
    return ids
  }
  private readonly environmentIds = new Set<string>()
  private readonly fileVars = new Map<string, Record<string, string>>()
  private readonly sources = new Map<string, { text: string; contentId: string | null }>()
  private readonly answers = reactive(
    new Map<string, { response: Pick<WireResponse, 'status' | 'body' | 'headers'>; at: string }>()
  )
  /** `changes` counts what was typed, so a save knows whether something newer still waits. */
  private readonly edits = new Map<
    string,
    {
      request: FileRequest
      base: { text: string; contentId: string | null }
      changes: number
      conflicted?: boolean
    }
  >()
  /** The comments written for each request's switched-off headers, to take back later. */
  private readonly offComments = new Map<string, string[]>()
  /** The last save of each file: requests of one file are written one after another. */
  private readonly saving = new Map<string, Promise<void>>()
  private refreshing?: Promise<void>
  private refreshAgain = false
  constructor(readonly port: RequestFilePort) {}
  wasEnvironment(id: string) {
    return this.environmentIds.has(id)
  }
  get environments() {
    return this.state.environments
  }
  text(path: string) {
    return this.sources.get(path)?.text
  }
  isEditing(id: string) {
    return this.edits.has(id)
  }
  /** The edit is in conflict and waits as a draft of its file: writing it again changes nothing. */
  isRetained(id: string) {
    const edit = this.edits.get(id)
    return !!edit?.conflicted && !!this.port.retained?.(edit.request.origin.file)
  }
  beginEdit(id: string) {
    const edit = this.edits.get(id)
    if (edit) {
      edit.changes++
      return
    }
    const request = this.get(id)
    if (request)
      this.edits.set(id, {
        request: JSON.parse(JSON.stringify(request)),
        base: { ...this.sources.get(request.origin.file) },
        changes: 1,
      })
  }
  get collections() {
    return this.state.collections
  }
  get(id: string) {
    return this.state.entries[id]
  }
  refresh(): Promise<void> {
    this.refreshAgain = true
    return (this.refreshing ??= (async () => {
      do {
        this.refreshAgain = false
        await this.read()
      } while (this.refreshAgain)
    })().finally(() => {
      this.refreshing = undefined
    }))
  }
  /** A file's text, or nothing when it holds none; what is passing still fails. */
  private readable(path: string) {
    return this.port.read(path).catch((e): undefined => {
      if (!(e instanceof UnreadableRequestFile)) throw e
    })
  }
  private async read() {
    const paths = await this.port.list()
    // Build a complete snapshot before publishing any source or derived state.
    const sources = new Map(this.sources)
    const fileVars = new Map(this.fileVars)
    const changedAnswers = new Set<string>()
    const resolutions = new Map<string, boolean>()
    for (const [id, edit] of this.edits) {
      if (!edit.conflicted) continue
      const path = edit.request.origin.file
      if (!resolutions.has(path)) resolutions.set(path, !!(await this.port.resolved?.(path)))
      if (resolutions.get(path)) {
        this.edits.delete(id)
        this.resolvedEdits.add(id)
      }
    }
    const roots = paths.filter((p) => /(^|\/)bruno\.json$/.test(p)).map(folderOf)
    const found: FileCollection[] = []
    const entries: FileRequest[] = []
    for (const path of paths.filter(
      (p) =>
        /\.(http|rest)$/i.test(p) ||
        (/\.bru$/i.test(p) && roots.some((root) => !root || p.startsWith(`${root}/`)))
    )) {
      const source = await this.readable(path)
      const parsed: ParsedFile = source
        ? parseRequestFile(path, source.text)
        : {
            requests: [],
            vars: [],
            problems: [{ line: 1, text: agentText('requests.file.problem') }],
          }
      fileVars.set(
        path,
        Object.fromEntries(
          parsed.vars.filter((v) => v.value !== undefined).map((v) => [v.key, v.value])
        )
      )
      for (const request of parsed.requests) {
        const old = this.get(request.id)
        if (old && JSON.stringify(old.doc) !== JSON.stringify(request.doc))
          changedAnswers.add(request.id)
      }
      if (source) sources.set(path, source)
      entries.push(...parsed.requests)
      const root = /\.bru$/i.test(path)
        ? roots.filter((r) => !r || path.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0]
        : undefined
      const collectionPath = root === undefined ? path : `${root ? root + '/' : ''}bruno.json`
      let collection = found.find((c) => c.file.path === collectionPath)
      if (!collection) {
        collection = {
          name: root === undefined ? path.split('/').at(-1) : root.split('/').at(-1) || 'Bruno',
          file: {
            kind: root === undefined ? 'http' : 'bruno',
            path: collectionPath,
            folder: folderOf(collectionPath),
          },
          requests: [],
        }
        found.push(collection)
      }
      collection.requests.push(...parsed.requests)
      if (parsed.problems[0]) collection.file.problem ??= { ...parsed.problems[0], file: path }
    }
    for (const collection of found)
      if (collection.file.kind === 'bruno')
        collection.requests.sort(
          (a, b) =>
            (a.sequence ?? 0) - (b.sequence ?? 0) || a.origin.file.localeCompare(b.origin.file)
        )
    const environments: FileEnvironment[] = []
    for (const folder of new Set(entries.map((r) => folderOf(r.origin.file)))) {
      const values = new Map<string, FileEnvironment>()
      const read = new Map<string, { text: string; contentId: string | null }>()
      let broken: string | undefined
      for (const filename of ['http-client.env.json', 'http-client.private.env.json']) {
        const path = `${folder ? folder + '/' : ''}${filename}`
        if (!paths.includes(path)) continue
        const source = await this.readable(path)
        const data = source && environmentsOf(source.text)
        if (!data) {
          broken = path
          break
        }
        read.set(path, source)
        for (const [name, vars] of Object.entries(data)) {
          if (!vars || typeof vars !== 'object' || Array.isArray(vars)) continue
          let environment = values.get(name)
          if (!environment) {
            const id = `${folder ? folder + '/' : ''}http-client.env.json · ${name}`
            environment = {
              id,
              name,
              file: path,
              doc: { name: id, vars: [] },
              locations: {},
              exposed: [],
            }
            values.set(name, environment)
          }
          for (const [key, value] of Object.entries(vars)) {
            if (
              typeof value !== 'string' &&
              typeof value !== 'number' &&
              typeof value !== 'boolean'
            )
              continue
            if (
              SECRET_NAME.test(key) &&
              String(value) &&
              !/^\$\{abele_key:[^}]+\}$/.test(String(value))
            )
              environment.exposed.push({ key, file: path })
            environment.doc.vars = environment.doc.vars.filter((v) => v.key !== key)
            environment.doc.vars.push({ key, value: String(value) })
            environment.locations[key] = path
          }
        }
      }
      if (broken) {
        // Half of the values would send somewhere else: the last ones read whole stay, if any.
        environments.push(...this.environments.filter((e) => folderOf(e.file) === folder))
        const text = agentText('requests.file.environmentProblem', { file: broken })
        for (const collection of found)
          if (collection.requests.some((r) => folderOf(r.origin.file) === folder))
            collection.file.problem ??= { line: 1, text, file: broken }
        continue
      }
      for (const [path, source] of read) sources.set(path, source)
      environments.push(...values.values())
    }
    // No awaits below: sources, exposure information and request models advance together.
    this.sources.clear()
    for (const [path, source] of sources) this.sources.set(path, source)
    this.fileVars.clear()
    for (const [path, vars] of fileVars) this.fileVars.set(path, vars)
    const ids = new Set(entries.map((r) => r.id))
    for (const old of Object.values(this.state.entries))
      if (!ids.has(old.id)) {
        old.gone = true
        changedAnswers.add(old.id)
      }
    for (const id of changedAnswers) this.answers.delete(id)
    for (const entry of entries) this.state.entries[entry.id] = entry
    this.state.collections = found
    for (const environment of environments) this.environmentIds.add(environment.id)
    this.state.environments = environments
  }
  secretValues(id: string) {
    const vars = this.fileVars.get(this.get(id)?.origin.file ?? '') ?? {}
    return Object.entries(vars)
      .filter(([name, value]) => SECRET_NAME.test(name) && value)
      .flatMap(([, value]) => literalSecretParts(value))
  }
  forget(id: string) {
    this.answers.delete(id)
  }
  capture(id: string, response: Pick<WireResponse, 'status' | 'body' | 'headers'>) {
    this.answers.set(id, { response, at: new Date().toISOString() })
  }
  captures(id: string): HttpCapture[] {
    const request = this.get(id)
    if (!request) return []
    const collection = this.collections.find((c) => c.requests.some((r) => r.id === id))
    const vars = this.fileVars.get(request.origin.file) ?? {}
    const texts = [JSON.stringify(request.doc)]
    const visited = new Set<string>()
    for (let at = 0; at < texts.length; at++) {
      for (const match of texts[at].matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)) {
        const name = match[1]
        if (Object.hasOwn(vars, name) && !visited.has(name)) {
          visited.add(name)
          texts.push(vars[name])
        }
      }
    }
    const expressions = [
      ...new Set(texts.flatMap((text) => [...text.matchAll(CAPTURE)].map((m) => m[1]))),
    ]
    return expressions.map((expression) => {
      const match = /^(.*?)\.response\.(body|headers)\.(.*)$/.exec(expression)
      const from = collection?.requests.find((r) => r.captureName === match[1])
      const answer = from ? this.answers.get(from.id) : undefined
      let value: unknown
      if (answer) {
        if (match[2] === 'headers')
          value = answer.response.headers.find(
            (h) => h.key.toLowerCase() === match[3].toLowerCase()
          )?.value
        else {
          try {
            value = JSON.parse(answer.response.body)
            const path = match[3].replace(/^\$\.?/, '').replace(/\[(\d+)\]/g, '.$1')
            for (const key of path.split('.').filter(Boolean))
              value =
                value && typeof value === 'object' && Object.hasOwn(value, key)
                  ? (value as Record<string, unknown>)[key]
                  : undefined
          } catch {
            value = undefined
          }
        }
      }
      return {
        expression,
        name: match[3].split('.').at(-1),
        from: { id: from?.id ?? '', name: from?.doc.name ?? match[1] },
        ...(value !== undefined
          ? { value: typeof value === 'string' ? value : JSON.stringify(value) }
          : {}),
        ...(answer ? { at: answer.at, status: answer.response.status } : {}),
      }
    })
  }
  /** The values of a request's file, written with each other or with the environment's `plain`.
   * To be `shown`, a secret of an earlier answer stays by name: the variable it is put into may
   * have a name that says nothing of it. */
  values(id: string, plain: Record<string, string> = {}, shown = false) {
    const own = this.fileVars.get(this.get(id)?.origin.file ?? '') ?? {}
    const vars = nested(own, { ...plain, ...own })
    const captures = Object.fromEntries(
      this.captures(id).flatMap((c) =>
        c.value === undefined || (shown && SECRET_NAME.test(c.expression))
          ? []
          : [[c.expression, c.value]]
      )
    )
    const filled = Object.fromEntries(
      Object.entries(vars).map(([key, value]) => [
        key,
        value.replace(CAPTURE, (whole, expression: string) => captures[expression] ?? whole),
      ])
    )
    return { ...filled, ...captures }
  }
  async save(id: string, doc: RequestDoc) {
    const edit = this.edits.get(id)
    const path = (edit?.request ?? this.get(id))?.origin.file
    if (!path) throw new Error('The request file is gone')
    const changes = edit?.changes
    const work = (this.saving.get(path) ?? Promise.resolve()).then(async () => {
      // The conflict this edit was in was settled in the file while the save waited its turn.
      if (edit && this.edits.get(id) !== edit) return
      await this.write(id, doc, changes)
    })
    const settled = work.catch(() => {})
    this.saving.set(path, settled)
    void settled.then(() => {
      if (this.saving.get(path) === settled) this.saving.delete(path)
    })
    return work
  }
  /** Edits still waiting as the plugin unloads, one write a file: nothing can be read first, and
   * nothing comes after this turn. */
  saveLast(docs: Map<string, RequestDoc>): Promise<void>[] {
    const texts = new Map<
      string,
      { base: { text: string; contentId: string | null }; text: string }
    >()
    for (const [id, doc] of docs) {
      const edit = this.edits.get(id)
      if (!edit || edit.conflicted || this.get(id)?.gone) continue
      const path = edit.request.origin.file
      const file = texts.get(path) ?? { base: edit.base, text: edit.base.text }
      if (file.base.text !== edit.base.text) continue
      try {
        // An edit before this one in the file may have moved the lines of its block.
        const request = parseRequestFile(path, file.text).requests.find((r) => r.id === id)
        if (!request) continue
        texts.set(path, {
          ...file,
          text: replaceRequestBlock(file.text, request, doc, this.offComments.get(id)),
        })
      } catch (error) {
        console.debug('[requests] Last edit cannot be written', error)
      }
    }
    return [...texts].map(([path, { base, text }]) => this.port.writeLast!(path, base, text))
  }
  private async write(id: string, doc: RequestDoc, changes: number | undefined) {
    const edit = this.edits.get(id)
    const request = edit?.request ?? this.get(id)
    if (!request || this.get(id)?.gone) throw new Error('The request file is gone')
    const path = request.origin.file
    const base = edit?.base ?? this.sources.get(path)
    const current = await this.port.read(path)
    const ours = this.offComments.get(id) ?? []
    const text = replaceRequestBlock(base.text, request, doc, ours)
    if (current.contentId !== base.contentId || current.text !== base.text) {
      if (edit) edit.conflicted = true
      await this.port.conflict?.(path, base, text)
      throw new Error('The request file changed; open the file to review the conflict')
    }
    try {
      await this.port.write(path, base, text)
    } catch (error) {
      if (edit) edit.conflicted = true
      throw error
    }
    const before = base.text.split(/\r\n|\n|\r/).slice(request.start, request.end)
    const added = offLines(doc).filter((line) => !before.includes(line))
    const after = text.split(/\r\n|\n|\r/)
    this.offComments.set(
      id,
      [...new Set([...ours, ...added])].filter((line) => after.includes(line))
    )
    if (edit?.changes === changes) this.edits.delete(id)
    try {
      await this.refresh()
    } catch (error) {
      // The edit is in its file; the rest of the project is read again at the next refresh.
      console.debug('[requests] Project not read again after a save', error)
      await this.reread(path).catch((e) => console.debug('[requests] Saved file not read', e))
    }
    this.rebase(id, path, base.text, text)
  }
  /** Edits begun before this write go on from what it wrote, unless the file changed otherwise. */
  private rebase(saved: string, path: string, before: string, written: string) {
    const source = this.sources.get(path)
    if (source?.text !== written) return
    for (const [id, edit] of this.edits) {
      const now = this.get(id)
      if (!now || now.gone || edit.conflicted) continue
      if (edit.request.origin.file !== path || edit.base.text !== before) continue
      if (id !== saved && JSON.stringify(now.doc) !== JSON.stringify(edit.request.doc)) continue
      edit.request = JSON.parse(JSON.stringify(now))
      edit.base = { ...source }
    }
  }
  private async reread(path: string) {
    const source = await this.port.read(path)
    const parsed = new Map(parseRequestFile(path, source.text).requests.map((r) => [r.id, r]))
    this.sources.set(path, source)
    for (const [id, request] of parsed) this.state.entries[id] = request
    for (const collection of this.state.collections)
      collection.requests = collection.requests.map((r) => parsed.get(r.id) ?? r)
  }
  /** Taken when an environment is opened for editing: the files are followed meanwhile, and what
   * they say by the time it is saved is not what the person changed. */
  environmentBase(id: string): FileEnvironmentBase | undefined {
    const found = this.environments.find((e) => e.id === id)
    if (!found) return undefined
    const { name, file, locations, exposed } = found
    const paths = new Set([file, ...Object.values(locations)])
    return {
      environment: { name, file, locations: { ...locations }, exposed: [...exposed] },
      sources: new Map(
        [...paths].flatMap((path) => {
          const source = this.sources.get(path)
          return source ? [[path, { ...source }] as const] : []
        })
      ),
    }
  }
  async saveEnvironment(doc: EnvironmentDoc, base = this.environmentBase(doc.name)) {
    if (!base || !this.environments.some((e) => e.id === doc.name))
      throw new Error('The environment file is gone')
    const { environment, sources } = base
    if (
      environment.exposed.length ||
      doc.vars.some(
        (v) =>
          v.secret ||
          (SECRET_NAME.test(v.key) && v.value && !/^\$\{abele_key:[^}]+\}$/.test(v.value))
      )
    )
      throw new Error('Move secrets to keys before saving this file')
    const paths = new Set(Object.values(environment.locations))
    if (!paths.size) paths.add(environment.file)
    // All of them before any is written: a conflict in the second must not leave the first saved.
    for (const path of paths) {
      const source = sources.get(path)
      const current = await this.port.read(path)
      if (current.contentId !== source?.contentId || current.text !== source.text)
        throw Object.assign(
          new Error('The environment file changed; open it to review the conflict'),
          { code: 'environment_changed' }
        )
    }
    for (const path of paths) {
      const source = sources.get(path)!
      const data = JSON.parse(source.text)
      const values = { ...data[environment.name] }
      for (const key of Object.keys(values))
        if (!doc.vars.some((v) => v.key === key)) delete values[key]
      for (const variable of doc.vars)
        if ((environment.locations[variable.key] ?? environment.file) === path)
          values[variable.key] = variable.value ?? ''
      data[environment.name] = values
      const text = JSON.stringify(data, null, 2) + '\n'
      await this.port.write(path, source, text)
    }
    await this.refresh()
    return this.environments.find((e) => e.id === doc.name).doc
  }
  async moveSecret(
    id: string,
    key: string,
    put: (key: string, value: string) => Promise<string>,
    sourcePath?: string
  ) {
    const environment = this.environments.find((e) => e.id === id)
    const path = sourcePath ?? environment?.locations[key]
    if (!environment || !path || !environment.exposed.some((e) => e.key === key && e.file === path))
      throw new Error('No exposed secret to move')
    const base = this.sources.get(path)!
    const data = JSON.parse(base.text)
    const value = String(data[environment.name][key])
    const current = await this.port.read(path)
    if (current.contentId !== base.contentId || current.text !== base.text)
      throw new Error('The environment file changed; open it to review the conflict')
    if (!this.port.writeSensitive) throw new Error(agentText('requests.file.sensitiveUnavailable'))
    const slot = JSON.stringify([path, environment.name, key])
    let stored = this.secretKeys.get(slot)
    if (!stored || stored.value !== value) {
      stored = { value, name: Promise.resolve().then(() => put(key, value)) }
      this.secretKeys.set(slot, stored)
    }
    let name: string
    try {
      name = await stored.name
    } catch (error) {
      if (this.secretKeys.get(slot) === stored) this.secretKeys.delete(slot)
      throw error
    }
    data[environment.name][key] = '${abele_key:' + name + '}'

    try {
      await this.port.writeSensitive(path, base, JSON.stringify(data, null, 2) + '\n')
    } catch (error) {
      // Refresh the conflict view, but retain the write's failure and unknown outcome.
      await this.refresh().catch(() => {})
      throw error
    }
    try {
      await this.refresh()
    } catch (cause) {
      throw new Error(
        `Secret move saved; refresh failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause }
      )
    }
  }
}
