/**
 * A PDF's ink in the vault: each page's SVG in the folder beside the book, read when the book opens
 * and again when another device's copy arrives, written a moment after drawing stops; and the
 * page's callout in the book's highlights note, added with the page's first stroke and taken out
 * with its last (`inkFile.ts` has the formats).
 *
 * The files are ordinary vault files, so they go wherever the vault goes — Obsidian Sync, git,
 * anything — and the book's note shows them on a phone without the plugin.
 */
import { TFile, TFolder, normalizePath, type App } from 'obsidian'
import { linkToPlace } from '../bookLinks'
import { companionPath, noteFor, notesOf, type NotesPlace } from '../companion'
import { BOOK_LINK_KEY, newHighlightsNote } from '../highlights'
import { assignFileType } from '@/properties/types'
import {
  inkCallout,
  inkFolderOf,
  inkPageOf,
  inkPathOf,
  inkSvg,
  inkSvgWhole,
  parseInkSvg,
  removeInkCallout,
  upsertInkCallout,
  type InkPage,
} from './inkFile'
import { mergeInk, withUnread } from './inkMerge'
import type { InkStroke } from './stroke'

export class InkStore {
  /** What was last written to each file, so the vault's news of it is not taken for a change. */
  private readonly written = new Map<string, string>()
  /** The file each page was last read from or written to: one moved is not one deleted. */
  private readonly files = new Map<number, TFile>()
  /** Where the callouts still to be taken out are, their pages' files being gone already. */
  private readonly undropped = new Map<number, string>()

  constructor(
    private readonly app: App,
    private readonly book: TFile,
    private readonly where: () => NotesPlace
  ) {}

  /** The page a vault path is the ink of, while the book has the name it has now. */
  pageOf(path: string): number | null {
    return inkPageOf(path, this.book.path)
  }

  /** Every page's ink there is. */
  async readAll(): Promise<Map<number, InkPage>> {
    const out = new Map<number, InkPage>()
    const folder = this.app.vault.getAbstractFileByPath(inkFolderOf(this.book.path))
    if (!(folder instanceof TFolder)) return out
    for (const file of folder.children) {
      if (!(file instanceof TFile)) continue
      const index = this.pageOf(file.path)
      if (index === null) continue
      const page = parseInkSvg(await this.app.vault.read(file))
      if (!page) continue
      out.set(index, page)
      this.files.set(index, file)
    }
    return out
  }

  /**
   * A page's file as it is now, after the vault said it changed: its ink, or null for a page with
   * none; undefined when it is what this device wrote, or not a page's ink at all — a file cut
   * short on its way here says nothing of what was erased.
   */
  async changed(path: string): Promise<InkPage | null | undefined> {
    const index = this.pageOf(path)
    if (index === null) return undefined
    const file = this.app.vault.getAbstractFileByPath(path)
    const text = file instanceof TFile ? await this.app.vault.read(file) : ''
    if (file instanceof TFile) this.files.set(index, file)
    if (this.written.get(path) === text) return undefined
    this.written.delete(path)
    if (file instanceof TFile)
      return inkSvgWhole(text) ? (parseInkSvg(text) ?? undefined) : undefined
    return null
  }

  /**
   * Writes a page's ink; a page left with none has its file and its callout removed. A file that
   * is not what this device wrote last is merged with, against `base`, the strokes it had when it
   * was last read; one that was deleted meanwhile takes those strokes with it, and only what was
   * drawn since is written. `landed` is told what the file holds now, before the note is seen to.
   */
  async write(
    index: number,
    page: InkPage | undefined,
    base: readonly InkStroke[] = [],
    landed: (page: InkPage | null) => void = () => {}
  ): Promise<void> {
    const { vault } = this.app
    const path = inkPathOf(this.book.path, index)
    const existing = vault.getAbstractFileByPath(path)
    const merged = (text: string): InkPage | undefined => {
      const disk = text === this.written.get(path) ? null : parseInkSvg(text)
      if (!disk) return page
      // Of a file cut short only what it holds counts, never what it lacks.
      const theirs = inkSvgWhole(text) ? disk.strokes : withUnread(disk.strokes, base)
      return { ...disk, ...page, strokes: mergeInk(base, page?.strokes ?? [], theirs) }
    }
    const before = existing instanceof TFile ? await vault.read(existing) : ''
    let out = page
    if (existing instanceof TFile) out = merged(before)
    else if (page && !this.moved(index))
      out = { ...page, strokes: mergeInk(base, page.strokes, []) }
    if (!out?.strokes.length) {
      if (existing instanceof TFile) {
        await this.app.fileManager.trashFile(existing)
        this.written.set(path, '')
        this.undropped.set(index, path)
      }
      landed(null)
      // Asked again after a failure, when there is no file left to tell of the callout.
      const callout = this.undropped.get(index)
      if (callout !== undefined) await this.dropCallout(callout)
      this.undropped.delete(index)
      return
    }
    let text = inkSvg(out)
    if (!(existing instanceof TFile)) {
      await this.ensureFolder(inkFolderOf(this.book.path))
      this.files.set(index, await vault.create(path, text))
    } else {
      this.files.set(index, existing)
      if (before !== text)
        // Another device's file may land between the read and the write: merged with there.
        await vault.process(existing, (now) => {
          if (now === before) return text
          out = merged(now)
          return (text = inkSvg(out))
        })
    }
    this.written.set(path, text)
    landed(out)
    await this.addCallout(index, path)
    this.undropped.delete(index)
  }

  /** Whether the page's file is still in the vault under another path, as while its book moves. */
  private moved(index: number): boolean {
    const file = this.files.get(index)
    return !!file && this.app.vault.getAbstractFileByPath(file.path) === file
  }

  /** The page's callout in the note new highlights go to, the note made if there is none. */
  private async addCallout(index: number, path: string): Promise<void> {
    const where = this.where()
    const note = (await noteFor(this.app, this.book, where)) ?? (await this.makeNote(where))
    const link = linkToPlace(
      this.app,
      this.book,
      { page: index + 1 },
      `Page ${index + 1}`,
      note.path
    )
    const block = inkCallout(link, path)
    const md = await this.app.vault.read(note)
    if (upsertInkCallout(md, path, block) === md) return
    await this.app.vault.process(note, (text) => upsertInkCallout(text, path, block))
  }

  /** The page's callout taken out of whichever of the book's notes has it. */
  private async dropCallout(path: string): Promise<void> {
    for (const note of notesOf(this.app, this.book, this.where())) {
      const md = await this.app.vault.read(note)
      if (removeInkCallout(md, path) === md) continue
      await this.app.vault.process(note, (text) => removeInkCallout(text, path))
    }
  }

  /** The book's highlights note, made for its first page of ink when it has none yet. */
  private async makeNote(where: NotesPlace): Promise<TFile> {
    const own = where.target.to === 'book'
    const path = own ? companionPath(this.book) : normalizePath(where.target.path)
    await this.ensureFolder(path.split('/').slice(0, -1).join('/'))
    // A wikilink whatever the link format: a property keeps its link tracked only as one.
    const bookLink = `[[${this.app.metadataCache.fileToLinktext(this.book, path, false)}]]`
    if (own) assignFileType(this.app, BOOK_LINK_KEY)
    return this.app.vault.create(path, own ? newHighlightsNote(bookLink, this.book.basename) : '')
  }

  private async ensureFolder(dir: string): Promise<void> {
    const parts = dir.split('/').filter(Boolean)
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/')
      if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.createFolder(path)
    }
  }
}

/**
 * A PDF renamed or moved: its ink folder goes with it, and each page's file takes the book's new
 * name, through Obsidian, so the links to them in the notes follow.
 */
export async function moveInk(app: App, oldPath: string, newPath: string): Promise<void> {
  const fromDir = inkFolderOf(oldPath)
  const toDir = inkFolderOf(newPath)
  const from = app.vault.getAbstractFileByPath(fromDir)
  if (!(from instanceof TFolder)) return
  if (fromDir !== toDir) {
    if (app.vault.getAbstractFileByPath(toDir)) return
    await app.fileManager.renameFile(from, toDir)
  }
  const folder = app.vault.getAbstractFileByPath(toDir)
  if (!(folder instanceof TFolder)) return
  for (const file of [...folder.children]) {
    if (!(file instanceof TFile)) continue
    const index = inkPageOf(`${fromDir}/${file.name}`, oldPath)
    if (index === null) continue
    const to = inkPathOf(newPath, index)
    if (file.path !== to && !app.vault.getAbstractFileByPath(to))
      await app.fileManager.renameFile(file, to)
  }
}
