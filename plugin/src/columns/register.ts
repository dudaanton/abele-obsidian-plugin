import { t } from '@/i18n'
import {
  ButtonComponent,
  Menu,
  Modal,
  Notice,
  Setting,
  MarkdownView,
  type App,
  type Editor,
  type MarkdownPostProcessorContext,
  type Plugin,
} from 'obsidian'
import type { EditorView } from '@codemirror/view'
import { columnsPostProcessor } from './render'
import { registerColumnEntry } from './editor'
import {
  createColumns,
  findColumns,
  changeColumns,
  removeColumns,
  type ColumnTemplate,
  type ColumnChange,
} from './operations'
import { parseColumnsHeader, columnWeights } from './core'
import { bindColumnRender, columnPath, columnMenuTarget, renderedColumns } from './target'
import { columnRenderContext } from './renderOrigin'
import { registerColumnWidgets } from './widget'
import type { ColumnSource } from './source'
import { columnFlight } from './flight'
import { registerColumnFlight } from './flightEditor'
import { inEveryWindow } from '@/helpers/windowDocuments'

interface Target {
  text: string
  record: ColumnSource
  write: (text: string) => void | Promise<void>
}

export class ColumnRatioModal extends Modal {
  constructor(
    app: App,
    private readonly ratio: number[],
    private readonly save: (ratio: number[]) => void
  ) {
    super(app)
  }
  onOpen(): void {
    this.setTitle(t('screens.columns.proportionsTitle'))
    let input = this.ratio.join(':')
    new Setting(this.contentEl)
      .setName(t('screens.columns.weights'))
      .setDesc(t('screens.columns.weightsDesc'))
      .addText((text) =>
        text.setValue(input).onChange((value) => {
          input = value
        })
      )
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t('kit.cancel')).onClick(() => this.close()))
      .addButton((button) =>
        button
          .setButtonText(t('screens.common.apply'))
          .setCta()
          .onClick(() => {
            const parsed = parseColumnsHeader('[!abele-columns|ratio=' + input.trim() + ']')
            if (!parsed?.ratio || !columnWeights(parsed.ratio, this.ratio.length)) {
              new Notice(t('screens.columns.weightsWrong'))
              return
            }
            this.save(parsed.ratio)
            this.close()
          })
      )
  }
  onClose(): void {
    this.contentEl.empty()
  }
}

function editorTarget(editor: Editor, record: ColumnSource): Target {
  const text = editor.getValue()
  return {
    text,
    record,
    write(next) {
      if (editor.getValue() !== text) {
        new Notice(t('screens.columns.changed'))
        return
      }
      const suffix = text.length - record.to
      const replacement = next.slice(record.from, next.length - suffix)
      editor.replaceRange(
        replacement,
        editor.offsetToPos(record.from),
        editor.offsetToPos(record.to)
      )
      editor.setCursor(editor.offsetToPos(record.from))
      editor.focus()
    },
  }
}
function columnMenu(
  plugin: Plugin,
  target: Target,
  index: number,
  position: { x: number; y: number }
): void {
  const menu = new Menu()
  const change = (action: ColumnChange) => {
    void Promise.resolve(target.write(changeColumns(target.text, target.record, action))).catch(
      (error) => new Notice(error instanceof Error ? error.message : t('screens.columns.failed'))
    )
  }
  menu.addItem((item) =>
    item
      .setTitle(t('screens.columns.add'))
      .setIcon('plus')
      .onClick(() => change({ type: 'add' }))
  )
  menu.addItem((item) =>
    item
      .setTitle(t('screens.columns.left'))
      .setIcon('arrow-left')
      .setDisabled(index <= 0)
      .onClick(() => change({ type: 'move', index, to: index - 1 }))
  )
  menu.addItem((item) =>
    item
      .setTitle(t('screens.columns.right'))
      .setIcon('arrow-right')
      .setDisabled(index >= target.record.columns.length - 1)
      .onClick(() => change({ type: 'move', index, to: index + 1 }))
  )
  menu.addSeparator()
  for (const ratio of target.record.columns.length === 2
    ? [
        [1, 1],
        [2, 1],
        [1, 2],
      ]
    : [Array<number>(target.record.columns.length).fill(1)])
    menu.addItem((item) =>
      item
        .setTitle(t('screens.columns.proportions', { ratio: ratio.join(':') }))
        .onClick(() => change({ type: 'options', ratio, mobile: target.record.options.mobile }))
    )
  menu.addItem((item) =>
    item
      .setTitle(t('screens.columns.custom'))
      .onClick(() =>
        new ColumnRatioModal(
          plugin.app,
          target.record.options.ratio ?? Array<number>(target.record.columns.length).fill(1),
          (ratio) => change({ type: 'options', ratio, mobile: target.record.options.mobile })
        ).open()
      )
  )
  menu.addSeparator()
  for (const role of ['main', 'aside'] as const)
    menu.addItem((item) =>
      item
        .setTitle(role === 'aside' ? t('screens.columns.aside') : t('screens.columns.main'))
        .onClick(() => change({ type: 'role', index, role }))
    )
  const mobileLabels = {
    stack: t('screens.columns.stack'),
    keep: t('screens.columns.keep'),
    'aside-first': t('screens.columns.asideFirst'),
    'aside-collapse': t('screens.columns.asideCollapse'),
  }
  for (const mobile of ['stack', 'keep', 'aside-first', 'aside-collapse'] as const)
    menu.addItem((item) =>
      item
        .setTitle(mobileLabels[mobile])
        .setChecked(target.record.options.mobile === mobile)
        .onClick(() =>
          change({
            type: 'options',
            ratio:
              target.record.options.ratio ?? Array<number>(target.record.columns.length).fill(1),
            mobile,
          })
        )
    )
  menu.addSeparator()
  menu.addItem((item) =>
    item
      .setTitle(t('screens.columns.remove'))
      .setIcon('columns-2')
      .onClick(() => {
        void Promise.resolve(target.write(removeColumns(target.text, target.record))).catch(
          (error) => new Notice(String(error))
        )
      })
  )
  menu.showAtPosition(position)
}

export function registerColumns(plugin: Plugin): void {
  registerColumnFlight(plugin)
  registerColumnEntry(plugin)
  registerColumnWidgets(plugin)
  const contexts = new WeakMap<HTMLElement, MarkdownPostProcessorContext>()
  const mounted = new WeakSet<HTMLElement>()
  const resolve = async (parent: HTMLElement): Promise<Target | null> => {
    const ctx = contexts.get(parent)
    if (!ctx || parent.closest('.internal-embed')) return null
    const leaf = plugin.app.workspace
      .getLeavesOfType('markdown')
      .find(
        (l) =>
          l.view instanceof MarkdownView &&
          l.view.containerEl.contains(parent) &&
          l.view.file?.path === ctx.sourcePath
      )
    if (!leaf || !(leaf.view instanceof MarkdownView) || !leaf.view.file) return null
    const view = leaf.view
    if (view.getMode() === 'source') {
      const cm = (view.editor as Editor & { cm: EditorView }).cm
      const record = renderedColumns(
        view.editor.getValue(),
        cm.posAtDOM(columnPath(parent).root),
        parent
      )
      return record ? editorTarget(view.editor, record) : null
    }
    const info = ctx.getSectionInfo(columnPath(parent).root)
    if (!info) return null
    const from = info.text
      .split('\n')
      .slice(0, info.lineStart)
      .reduce((n, line) => n + line.length + 1, 0)
    const record = renderedColumns(info.text, from, parent)
    if (!record) return null
    const file = view.file
    return {
      text: info.text,
      record,
      async write(next) {
        await plugin.app.vault.process(file, (text) => {
          if (text !== info.text) throw Error(t('screens.columns.changed'))
          return next
        })
      },
    }
  }
  const open = (parent: HTMLElement, index: number, position: { x: number; y: number }) => {
    void resolve(parent)
      .then((target) => {
        if (target) columnMenu(plugin, target, index, position)
      })
      .catch((error) => new Notice(String(error)))
  }
  plugin.registerMarkdownPostProcessor((el, original) => {
    columnFlight?.record('postprocess.in')
    const ctx = columnRenderContext(el, original)
    columnsPostProcessor(el, ctx)
    const parents = [
      ...(el.matches('.abele-columns') ? [el] : []),
      ...Array.from(el.querySelectorAll<HTMLElement>('.abele-columns')),
    ]
    for (const root of parents.filter((parent) => columnPath(parent).root === parent)) {
      const info = ctx.getSectionInfo(root)
      if (info) {
        const from = info.text
          .split('\n')
          .slice(0, info.lineStart)
          .reduce((sum, line) => sum + line.length + 1, 0)
        bindColumnRender(info.text, from, root)
      }
    }
    for (const parent of parents) {
      contexts.set(parent, ctx)
      if (mounted.has(parent)) continue
      mounted.add(parent)
      const controls = parent.ownerDocument.win.createDiv({ cls: 'abele-columns-controls', parent })
      // The frame control owns its gesture even when strict source admission refuses its menu.
      controls.addEventListener('mousedown', (event) => event.stopPropagation())
      controls.addEventListener('pointerdown', (event) => event.stopPropagation())
      new ButtonComponent(controls)
        .setIcon('columns-2')
        .setTooltip(t('screens.columns.options'))
        .onClick((event) => {
          event.preventDefault()
          event.stopPropagation()
          open(parent, 0, { x: event.clientX, y: event.clientY })
        })
    }
    columnFlight?.record('postprocess.out')
  }, -1000)
  const attach = (doc: Document) =>
    plugin.registerDomEvent(
      doc,
      'contextmenu',
      (event) => {
        const parent = columnMenuTarget(event.target as Element)
        if (!parent || !contexts.has(parent)) return
        event.preventDefault()
        event.stopImmediatePropagation()
        if (Date.now() < Number(parent.dataset.abeleTapUntil ?? 0)) return
        const columns = Array.from(
          parent.querySelectorAll(':scope > .callout-content > .abele-column')
        )
        const index = columns.indexOf((event.target as Element).closest('.abele-column')!)
        open(parent, Math.max(0, index), { x: event.clientX, y: event.clientY })
      },
      true
    )
  inEveryWindow(plugin, attach)
  const insert = (editor: Editor, kind: ColumnTemplate) => {
    const before = editor.getValue(),
      from = editor.posToOffset(editor.getCursor('from')),
      to = editor.posToOffset(editor.getCursor('to'))
    const selected = before.slice(from, to)
    const prefix = from > 0 && !before.slice(0, from).endsWith('\n\n') ? '\n\n' : ''
    const suffix = to < before.length && !before.slice(to).startsWith('\n\n') ? '\n\n' : ''
    editor.replaceSelection(prefix + createColumns(selected, kind) + suffix)
    editor.setCursor(editor.offsetToPos(from + prefix.length))
    editor.focus()
  }
  plugin.addCommand({
    id: 'insert-columns',
    name: t('commands.insert-columns'),
    editorCallback: (editor) => {
      const menu = new Menu()
      for (const [kind, name] of [
        ['two', 'screens.columns.two'],
        ['three', 'screens.columns.three'],
        ['aside', 'screens.columns.withAside'],
      ] as const)
        menu.addItem((item) => item.setTitle(t(name)).onClick(() => insert(editor, kind)))
      const cm = (editor as Editor & { cm?: EditorView }).cm,
        r = cm?.coordsAtPos(cm.state.selection.main.head)
      menu.showAtPosition({ x: r?.left ?? 0, y: r?.bottom ?? 0 })
    },
  })
  for (const [kind, name] of [
    ['two', 'commands.insert-columns-two'],
    ['three', 'commands.insert-columns-three'],
    ['aside', 'commands.insert-columns-aside'],
  ] as const)
    plugin.addCommand({
      id: 'insert-columns-' + kind,
      name: t(name),
      editorCallback: (editor) => insert(editor, kind),
    })
  plugin.addCommand({
    id: 'column-options',
    name: t('commands.column-options'),
    editorCheckCallback: (checking, editor) => {
      const record = findColumns(editor.getValue(), editor.posToOffset(editor.getCursor()))
      if (!record) return false
      if (!checking) {
        const cm = (editor as Editor & { cm?: EditorView }).cm,
          r = cm?.coordsAtPos(cm.state.selection.main.head)
        const index = Math.max(
          0,
          record.columns.findIndex(
            (c) =>
              editor.posToOffset(editor.getCursor()) >= c.from &&
              editor.posToOffset(editor.getCursor()) <= c.to
          )
        )
        columnMenu(plugin, editorTarget(editor, record), index, {
          x: r?.left ?? 0,
          y: r?.bottom ?? 0,
        })
      }
      return true
    },
  })
  plugin.addCommand({
    id: 'remove-columns',
    name: t('commands.remove-columns'),
    editorCheckCallback: (checking, editor) => {
      const record = findColumns(editor.getValue(), editor.posToOffset(editor.getCursor()))
      if (!record) return false
      if (!checking)
        void editorTarget(editor, record).write(removeColumns(editor.getValue(), record))
      return true
    },
  })
}
