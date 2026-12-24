import { workspaceTab } from '../helpers/workspaceTab'
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import {
  FileView,
  Notice,
  Platform,
  TFile,
  type Plugin,
  type Tasks,
  type WorkspaceLeaf,
} from 'obsidian'
import { h } from 'vue'
import { mountKit, type KitMount } from '@/components/obsidian/mount'
import { readOfficeBytes } from '@/ooxml/vaultAdapter'
import { sameBytes } from '@/ooxml/write'
import WorkbookGrid from './WorkbookGrid.vue'
import type { Workbook } from './package'
import type { WorkbookEdit } from './edit'
import { applyCalculatedEdit } from './calculation'
import { loadWorkbookBytes, writeWorkbookChange, yieldWorkbookTask } from './vaultAdapter'
import './workbook.css'
export const XLSX_VIEW_TYPE = 'abele-workbook'
interface Grid {
  leave(): Promise<string | undefined>
}
/** The open cell and an edit still being saved reach the file before the sheet that would show
 *  them goes; what could not be saved is said. */
async function saveTyped(grid: Grid | null): Promise<string | undefined> {
  const failed = await grid?.leave()
  if (failed) new Notice(t('streamC.7e1efe342c6d71de', { v1: failed }))
  return failed
}
export class XlsxView extends FileView {
  workbook: Workbook | null = null
  sheetName = ''
  cell = 'A1'
  zoom = 1
  private editing = false
  private externalChange = false
  private loadedPath = ''
  private vue: KitMount | null = null
  private token = 0
  private saving = false
  /** The file is being let go: what was typed is on its way to it, and nothing draws it again. */
  private closing = false
  /** Let go of for good, not only saved because the app may be about to go. */
  private unloading = false
  /** The file was written and the grid not drawn again from it. */
  private behind = false
  private grid: Grid | null = null
  constructor(leaf: WorkspaceLeaf) {
    super(leaf)
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file instanceof TFile) void this.onWorkbookModified(file)
      })
    )
    this.registerEvent(this.app.workspace.on('quit', (tasks) => this.onQuit(tasks)))
  }
  /** Quitting saves what is typed, as closing the tab does; the grid works on if the app stays. */
  onQuit(tasks: Tasks): void {
    if (!this.workbook || this.closing) return
    tasks.add(async () => {
      const token = this.token
      this.closing = true
      const failed = await saveTyped(this.grid)
      if (token !== this.token || this.unloading) return
      this.closing = false
      // Drawn from the file again, unless words that are not in it would go with the grid.
      if (!failed && this.file && (this.behind || this.externalChange))
        await this.onLoadFile(this.file)
    })
  }
  async onWorkbookModified(file: TFile): Promise<void> {
    if (file.path !== this.file?.path || this.saving || this.closing) return
    if (this.editing) {
      this.externalChange = true
      return
    }
    const token = this.token
    try {
      const bytes = await readOfficeBytes(this.app, file)
      if (token !== this.token || this.file !== file || this.saving || this.closing) return
      if (this.editing) {
        this.externalChange = true
        return
      }
      const book = this.workbook
      if (
        book &&
        this.loadedPath === file.path &&
        !(file.extension.toLowerCase() === 'xlsm' && !book.readOnly) &&
        sameBytes(book.original, bytes)
      )
        return
      await this.onLoadFile(file)
    } catch {
      if (token === this.token && this.file === file && !this.editing) await this.onLoadFile(file)
    }
  }
  getViewType() {
    return XLSX_VIEW_TYPE
  }
  getDisplayText() {
    return this.file?.name ?? t('streamC.746c3b763c6f6777')
  }
  getIcon() {
    return 'table'
  }
  async onLoadFile(file: TFile, calculationNote?: string, focusCell = false): Promise<void> {
    const token = ++this.token
    if (this.loadedPath && this.loadedPath !== file.path) {
      this.sheetName = ''
      this.cell = 'A1'
      this.zoom = 1
    }
    this.loadedPath = file.path
    this.editing = false
    this.closing = false
    this.unloading = false
    this.behind = false
    this.externalChange = false
    this.vue?.unmount()
    this.vue = null
    this.workbook = null
    this.contentEl.empty()
    this.contentEl.addClass('abele-workbook')
    const status = this.contentEl.createDiv({
      text: t('streamC.69ed90e101909e51'),
      attr: { role: 'status' },
    })
    try {
      const book = await loadWorkbookBytes(
        await readOfficeBytes(this.app, file),
        file.extension.toLowerCase() === 'xlsm'
      )
      if (token !== this.token) return
      this.workbook = book
      book.calculationNote = calculationNote
      status.remove()
      // The workbook the next edit is made on; while closing one may follow another.
      let current = book
      const props = {
        book,
        mobile: Platform.isMobile,
        initialSheet: this.sheetName,
        initialAddress: this.cell,
        initialZoom: this.zoom,
        initialFocus: focusCell,
        context: (sheet: string, address: string, zoom: number) => {
          this.sheetName = sheet
          this.cell = address
          this.zoom = zoom
        },
        editorState: (open: boolean) => {
          this.editing = open
          if (open || this.closing || this.file !== file) return
          if (this.externalChange || this.behind) void this.onLoadFile(file)
        },
        save: async (...edits: WorkbookEdit[]) => {
          if (Platform.isMobile || book.readOnly) throw new Error(t('screens.tabs.sheetDesktop'))
          if (this.file !== file || this.workbook !== book)
            throw new Error(t('screens.tabs.sheetGone'))
          // Written once, with all of them or none.
          let updated = current.original
          let note: string | undefined
          for (const [i, edit] of edits.entries()) {
            const before = i ? await loadWorkbookBytes(updated) : current
            const calculated = await applyCalculatedEdit(before, edit, undefined, yieldWorkbookTask)
            updated = calculated.bytes
            // A format's note says nothing of the values, and hides no warning about them.
            if (!note || edit.operation !== 'format') note = calculated.note || note
          }
          if (this.file !== file || this.workbook !== book)
            throw new Error(t('screens.tabs.sheetGone'))
          this.saving = true
          try {
            await writeWorkbookChange(this.app, file, current.original, updated)
          } finally {
            this.saving = false
          }
          // Written, but no longer what this tab shows: another file is, or nothing.
          if (this.file !== file || this.workbook !== book) return
          if (this.closing) {
            this.behind = true
            current = await loadWorkbookBytes(updated)
            return
          }
          // The grid is drawn anew: whoever was working in it goes on from the chosen cell.
          const working = this.contentEl.contains(this.contentEl.ownerDocument.activeElement)
          await this.onLoadFile(file, note, working)
        },
      }
      this.vue = mountKit(this.contentEl, {
        render: () =>
          h(WorkbookGrid, {
            ...props,
            ref: (grid: unknown) => {
              this.grid = grid as Grid | null
            },
          }),
      })
    } catch (e) {
      if (token === this.token) status.setText(t('streamC.a44e9d1d09577f0e', { v1: errorWords(e) }))
    }
  }
  async onUnloadFile(): Promise<void> {
    this.unloading = true
    this.closing = true
    await saveTyped(this.grid)
    ++this.token
    this.vue?.unmount()
    this.vue = null
    this.workbook = null
    this.contentEl.empty()
  }
}
export function registerWorkbooks(plugin: Plugin): void {
  plugin.registerView(XLSX_VIEW_TYPE, (leaf) => new XlsxView(leaf))
  try {
    plugin.registerExtensions(['xlsx', 'xlsm'], XLSX_VIEW_TYPE)
  } catch {
    console.warn('[Abele] Workbook extension already handled; use Open in Abele workbook viewer')
  }
  plugin.registerEvent(
    plugin.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || !['xlsx', 'xlsm'].includes(file.extension.toLowerCase()))
        return
      menu.addItem((item) =>
        item
          .setTitle(t('streamC.5f4a459e2fbaa349'))
          .setIcon('table')
          .onClick(() => {
            void workspaceTab(plugin.app.workspace).setViewState({
              type: XLSX_VIEW_TYPE,
              state: { file: file.path },
              active: true,
            })
          })
      )
    })
  )
}
