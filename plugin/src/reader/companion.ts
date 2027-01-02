/**
 * The notes a book's highlights are kept in: where the settings send them, found again by what
 * they say.
 *
 * A book's highlights go to a note of its own — `<book> highlights.md` beside it, marked
 * `type: book-highlights` with a `file` link back (`book` in notes made before) — or to one note named in the settings, which
 * several books may share; each book may choose for itself (`notesTargetFor`). A note of the book's
 * own is found by that link rather than by its name, so it stays the book's when either file is
 * renamed or moved. In a shared note a book's highlights are the callouts whose place links to it.
 *
 * A template, when one is set, makes the note the first time, and its body is what each highlight
 * adds after that (`noteTemplate.ts`); a body with a comment field of its own has comments read
 * from it and written to it (`entryComment.ts`). Highlights written before the choice changed stay where they
 * are: the book still shows them, and they are changed and removed there.
 */
import { t } from '@/i18n'
import { Notice, TFile, normalizePath, type App } from 'obsidian'
import { compare } from '@/vendor/foliate-js/epubcfi.js'
import { linkToPlace } from './bookLinks'
import { assignFileType } from '@/properties/types'
import {
  BOOK_LINK_KEY,
  BOOK_LINK_KEYS,
  HIGHLIGHTS_TYPE,
  highlightBlock,
  highlightLines,
  patchHighlightLinks,
  repairableHighlights,
  type HighlightLinkRepair,
  newHighlightsNote,
  parseHighlights,
  removeHighlight,
  upsertHighlight,
  withCompanionProps,
  type EntryFrame,
  type Highlight,
  type OfBook,
} from './highlights'
import {
  entryFrame,
  entryFrom,
  hasCommentField,
  hasFormsField,
  newNoteFrom,
  parseNoteTemplate,
  type NoteTemplate,
} from './noteTemplate'
import type { BookNotesTarget } from './settings'
import { formsLine } from './vocab/words'
import type { HighlightRepairCandidate } from './highlightRepair'

/** What writing a book's highlights needs beyond the book: its name, and where they go. */
export interface NotesPlace {
  title: string
  author: string
  target: BookNotesTarget
}

/** Where a book's own highlights note is put when it is made. */
export function companionPath(book: TFile): string {
  const dir = book.parent && book.parent.path !== '/' ? `${book.parent.path}/` : ''
  return normalizePath(`${dir}${book.basename} highlights.md`)
}

/** Whether this one note's properties name the book as its companion. */
export function isCompanionFor(app: App, book: TFile, file: TFile): boolean {
  const fm = app.metadataCache.getFileCache(file)?.frontmatter
  if (!fm || fm.type !== HIGHLIGHTS_TYPE) return false
  // `file` in notes made now, `book` in the ones made before: either says whose it is.
  return BOOK_LINK_KEYS.some((key) => {
    const value: unknown = fm[key]
    if (typeof value !== 'string') return false
    const linkpath = value
      .replace(/^\[\[|\]\]$/g, '')
      .split('|')[0]
      .split('#')[0]
      .trim()
    return app.metadataCache.getFirstLinkpathDest(linkpath, file.path)?.path === book.path
  })
}

/** The book's own highlights note, if there is one. */
export function findCompanion(app: App, book: TFile): TFile | null {
  const byName = app.vault.getAbstractFileByPath(companionPath(book))
  if (byName instanceof TFile && isCompanionFor(app, book, byName)) return byName
  for (const file of app.vault.getMarkdownFiles()) if (isCompanionFor(app, book, file)) return file
  // A note of that name that has not been indexed yet, or lost its properties: still the one.
  return byName instanceof TFile ? byName : null
}

/** The note new highlights go to, if it is there yet; `own` is the book's own note, if found. */
function targetNote(
  app: App,
  book: TFile,
  where: NotesPlace,
  own = findCompanion(app, book)
): TFile | null {
  if (where.target.to === 'book') return own
  const file = app.vault.getAbstractFileByPath(normalizePath(where.target.path))
  return file instanceof TFile ? file : null
}

/**
 * Every note the book's highlights may be in — where new ones go first, then the book's own, then
 * the other notes the settings name — with which of its callouts are the book's: all of its own
 * note's, the ones linking to it elsewhere.
 */
function sources(app: App, book: TFile, where: NotesPlace): { note: TFile; ofBook?: OfBook }[] {
  const own = findCompanion(app, book)
  const out: { note: TFile; ofBook?: OfBook }[] = []
  const named = where.target.alsoIn.map((p) => app.vault.getAbstractFileByPath(normalizePath(p)))
  for (const note of [targetNote(app, book, where, own), own, ...named]) {
    if (!(note instanceof TFile)) continue
    if (out.some((s) => s.note.path === note.path)) continue
    out.push({ note, ofBook: note.path === own?.path ? undefined : linkingTo(app, book, note) })
  }
  return out
}

/** The callouts of a note that is not the book's own that are the book's: those linking to it. */
const linkingTo =
  (app: App, book: TFile, note: TFile): OfBook =>
  (target) =>
    target === book.path ||
    app.metadataCache.getFirstLinkpathDest(target, note.path)?.path === book.path

/** Every note the book's highlights may be in: where new ones go first, then the book's own. */
export function notesOf(app: App, book: TFile, where: NotesPlace): TFile[] {
  return sources(app, book, where).map((s) => s.note)
}

/** The book's highlights, from every note they are in; one place is one highlight. */
export async function readHighlights(
  app: App,
  book: TFile,
  where: NotesPlace
): Promise<Highlight[]> {
  const out: Highlight[] = []
  const frame = await frameOf(app, where)
  for (const { note, ofBook } of sources(app, book, where))
    for (const h of parseHighlights(await app.vault.cachedRead(note), ofBook, frame))
      if (!out.some((x) => x.cfi === h.cfi)) out.push(h)
  return out
}

/** Frozen source identity for a confirmed, surgical repair. */
export interface PreparedHighlightRepair extends HighlightLinkRepair {
  note: TFile
  label: string
  context: HighlightRepairCandidate['context']
  anchored: boolean
}

async function repairSources(app: App, book: TFile, where: NotesPlace) {
  return Promise.all(sources(app, book, where).map(async ({ note }) => {
    const ofBook = linkingTo(app, book, note) // Strict even for a book's own note.
    return { note, ofBook, highlights: repairableHighlights(await app.vault.read(note), ofBook) }
  }))
}

/** Identify the sole source of each found mismatch; never create a target note. */
export async function prepareHighlightRepairs(
  app: App, book: TFile, where: NotesPlace, candidates: HighlightRepairCandidate[]
): Promise<PreparedHighlightRepair[]> {
  const all = await repairSources(app, book, where)
  const highlights = all.flatMap((s) => s.highlights.map((h) => ({ note: s.note, h })))
  return candidates.filter((r) =>
    highlights.filter((x) => x.h.cfi === r.cfi).length === 1 &&
    highlights.find((x) => x.h.cfi === r.cfi)?.h.text === r.text &&
    !highlights.some((x) => x.h.cfi === r.suggested) &&
    candidates.filter((x) => x.suggested === r.suggested).length === 1 &&
    candidates.filter((x) => x.cfi === r.cfi).length === 1
  ).map((r) => ({ ...r, note: highlights.find((x) => x.h.cfi === r.cfi)!.note }))
}

/** Recheck global identity after confirmation and patch CURRENT text once per source file. */
export async function repairHighlightLinks(
  app: App, book: TFile, where: NotesPlace, prepared: PreparedHighlightRepair[]
): Promise<{ applied: string[]; skipped: string[]; failed: string[] }> {
  const valid = await prepareHighlightRepairs(app, book, where, prepared)
  const current = new Map(valid.filter((r) =>
    prepared.some((p) => p.cfi === r.cfi && p.note.path === r.note.path && p.note === r.note)
  ).map((r) => [r.cfi, r]))
  const result = { applied: [] as string[], skipped: prepared.filter((r) => !current.has(r.cfi)).map((r) => r.cfi), failed: [] as string[] }
  const groups = new Map<TFile, PreparedHighlightRepair[]>()
  for (const r of current.values()) groups.set(r.note, [...(groups.get(r.note) ?? []), r])
  for (const [note, requests] of groups) {
    if (app.vault.getAbstractFileByPath(note.path) !== note) {
      result.skipped.push(...requests.map((r) => r.cfi))
      continue
    }
    // Another source may acquire a proposed CFI while an earlier file is being processed.
    // Check all sources again before this file's write; the callback checks its own live text.
    let safe: PreparedHighlightRepair[]
    try {
      const stillValid = new Set((await prepareHighlightRepairs(app, book, where, requests))
        .filter((r) => r.note === note).map((r) => r.cfi))
      safe = requests.filter((r) => stillValid.has(r.cfi))
      result.skipped.push(...requests.filter((r) => !stillValid.has(r.cfi)).map((r) => r.cfi))
    } catch {
      result.failed.push(...requests.map((r) => r.cfi))
      continue
    }
    if (!safe.length) continue
    let patch: ReturnType<typeof patchHighlightLinks> | undefined
    try {
      await app.vault.process(note, (md) => {
        patch = patchHighlightLinks(md, safe, linkingTo(app, book, note))
        return patch.markdown
      })
      result.applied.push(...(patch?.applied ?? []))
      result.skipped.push(...(patch?.skipped ?? []))
    } catch {
      result.failed.push(...safe.map((r) => r.cfi))
    }
  }
  return result
}

/** The note holding the highlight at `cfi`, with what it has there. */
async function holding(
  app: App,
  book: TFile,
  where: NotesPlace,
  cfi: string
): Promise<{ note: TFile; ofBook?: OfBook; found: Highlight } | null> {
  const frame = await frameOf(app, where)
  for (const { note, ofBook } of sources(app, book, where)) {
    const md = await app.vault.cachedRead(note)
    const found = parseHighlights(md, ofBook, frame).find((h) => h.cfi === cfi)
    if (found) return { note, ofBook, found }
  }
  return null
}

/** The note to open for a highlight: the one it is in, else where new ones go. */
export async function noteFor(
  app: App,
  book: TFile,
  where: NotesPlace,
  cfi?: string
): Promise<TFile | null> {
  const held = cfi ? await holding(app, book, where, cfi) : null
  return held?.note ?? notesOf(app, book, where)[0] ?? null
}

/** The note holding the highlight at `cfi` and the lines its callout takes there; null if none. */
export async function highlightAt(
  app: App,
  book: TFile,
  where: NotesPlace,
  cfi: string
): Promise<{ note: TFile; lines: { from: number; to: number } } | null> {
  for (const { note, ofBook } of sources(app, book, where)) {
    const lines = highlightLines(await app.vault.cachedRead(note), cfi, ofBook)
    if (lines) return { note, lines }
  }
  return null
}

/**
 * The template set, read; null when there is none, or it is not there — which is said when a
 * highlight is being written, not when they are only read.
 */
async function templateOf(
  app: App,
  where: NotesPlace,
  quiet = false
): Promise<NoteTemplate | null> {
  const path = where.target.template
  if (!path) return null
  const file = app.vault.getAbstractFileByPath(normalizePath(path))
  if (!(file instanceof TFile)) {
    if (!quiet)
      new Notice(t('screens.book.noTemplate', { path }))
    return null
  }
  return parseNoteTemplate(await app.vault.cachedRead(file))
}

/** The frame of the template's body, if one is set: where it keeps a comment of its own. */
async function frameOf(app: App, where: NotesPlace): Promise<EntryFrame | undefined> {
  const template = await templateOf(app, where, true)
  return template ? entryFrame(template) : undefined
}

/**
 * Writes a highlight: where it is already, or — a new one — where the settings send it, making the
 * note if there is none yet. `chatPath` is the file of the discussion it carries, if it carries
 * one, linked after its place.
 */
export async function saveHighlight(
  app: App,
  book: TFile,
  where: NotesPlace,
  h: Highlight,
  chatPath?: string,
  signal?: AbortSignal,
  onCreate?: (file: TFile) => void
): Promise<TFile> {
  signal?.throwIfAborted()
  // In a note several books share, and no template to say whose it is, the link says.
  const title = where.title || book.basename
  const chapter = h.label.trim()
  const held = await holding(app, book, where, h.cfi)
  if (held) {
    // The label as the note has it: in a shared note it names the book too. Never none — a link
    // with no label reads as the book's file name and its place.
    const kept = { ...h, label: held.found.label || chapter || title }
    await write(
      app,
      book,
      held.note,
      held.ofBook,
      kept,
      chatPath,
      undefined,
      await frameOf(app, where),
      signal
    )
    return held.note
  }
  const template = await templateOf(app, where)
  // A body with a field for the comment keeps it there, and the callout holds the words alone;
  // so with the forms.
  const callout = {
    ...h,
    ...(hasCommentField(template) ? { comment: '' } : {}),
    ...(hasFormsField(template) ? { forms: undefined } : {}),
  }
  const own = where.target.to === 'book'
  const label = !chapter ? title : !own && !template ? `${title} · ${chapter}` : chapter
  const fresh = { ...h, label }
  const block = { ...callout, label }
  const existing = targetNote(app, book, where)
  const path = existing?.path ?? (own ? companionPath(book) : normalizePath(where.target.path))
  const link = linkToPlace(app, book, { cfi: h.cfi }, fresh.label, path)
  const chat = fresh.discussion && chatPath ? chatLink(app, chatPath, path) : undefined
  // A wikilink whatever the link format: a property keeps its link tracked only as one.
  const bookLink = `[[${app.metadataCache.fileToLinktext(book, path, false)}]]`
  const quote = highlightBlock(block, link, chat)
  const vars = {
    title,
    author: where.author,
    book: bookLink,
    chapter: h.label,
    color: h.color,
    link,
    highlight: quote,
    quote,
    comment: h.comment,
    forms: formsLine(h.forms ?? []),
  }
  if (existing) {
    // A book's own note without a template keeps its highlights in the order of the book; any
    // other grows at the end.
    const entry = own && !template ? undefined : entryFrom(template, vars)
    await write(
      app,
      book,
      existing,
      own ? undefined : linkingTo(app, book, existing),
      fresh,
      chatPath,
      entry,
      template ? entryFrame(template) : undefined,
      signal
    )
    return existing
  }
  await ensureFolder(app, path, signal)
  signal?.throwIfAborted()
  // The link back is a File property, drawn as the book's card.
  if (own) assignFileType(app, BOOK_LINK_KEY)
  if (template) {
    const md = newNoteFrom(template, vars)
    const note = await app.vault.create(path, own ? withCompanionProps(md, bookLink) : md)
    onCreate?.(note)
    return note
  }
  if (!own) {
    const note = await app.vault.create(path, `${vars.highlight}\n`)
    onCreate?.(note)
    return note
  }
  const note = await app.vault.create(path, newHighlightsNote(bookLink, book.basename))
  onCreate?.(note)
  await write(app, book, note, undefined, fresh, chatPath, undefined, undefined, signal)
  return note
}

/** The highlight written into `note`: in place of the one at its place, or added as `entry`. */
async function write(
  app: App,
  book: TFile,
  note: TFile,
  ofBook: OfBook | undefined,
  h: Highlight,
  chatPath?: string,
  entry?: string,
  frame?: EntryFrame,
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted()
  const link = linkToPlace(app, book, { cfi: h.cfi }, h.label, note.path)
  const chat = h.discussion && chatPath ? chatLink(app, chatPath, note.path) : undefined
  await app.vault.process(note, (md) => {
    signal?.throwIfAborted()
    return upsertHighlight(md, h, link, compare, chat, { ofBook, entry, frame })
  })
}

/** The folders a new note's path needs, made. */
async function ensureFolder(app: App, path: string, signal?: AbortSignal): Promise<void> {
  const parts = path.split('/').slice(0, -1)
  for (let i = 1; i <= parts.length; i++) {
    const dir = parts.slice(0, i).join('/')
    signal?.throwIfAborted()
    if (!app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir)
  }
}

/** A link to a discussion's chat, the way the person's settings write links. */
function chatLink(app: App, path: string, from: string): string {
  const file = app.vault.getAbstractFileByPath(path)
  return file instanceof TFile
    ? app.fileManager.generateMarkdownLink(file, from, '', 'Discussion')
    : `[[${path}|Discussion]]`
}

/**
 * Removes a highlight from the note it is in; what the template wrote around it goes with it,
 * while it still reads as written.
 */
export async function deleteHighlight(
  app: App,
  book: TFile,
  where: NotesPlace,
  cfi: string
): Promise<void> {
  const held = await holding(app, book, where, cfi)
  if (!held) return
  const frame = await frameOf(app, where)
  await app.vault.process(held.note, (md) =>
    removeHighlight(md, cfi, { ofBook: held.ofBook, frame })
  )
}
