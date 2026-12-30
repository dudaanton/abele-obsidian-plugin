import { isDomElement } from '@/helpers/viewDocument'
import { Menu, Notice } from 'obsidian'
import { onScopeDispose } from 'vue'
import { t } from '@/i18n'
import { isPrintMode } from '@/markdown/printMode'
import { GlobalStore } from '@/stores/GlobalStore'
import { storeIncoming } from '@/media/importImageFile'
import { platformRoads, saveOnPlatform } from '@/transfer/saveFile'
import { diagramFilename, diagramMenuGroups } from './diagramMenuModel'

interface DrawingExport {
  source: string
  sourcePath: string
  title?: string
  image?: () => Promise<Blob>
  svg?: () => string | Promise<string>
}

const saves = new WeakMap<object, Promise<unknown>>()

async function saveAttachment(
  blob: Blob,
  name: string,
  sourcePath: string,
  win: NonNullable<Document['defaultView']>
) {
  const app = GlobalStore.getInstance().app
  const write = async () => {
    const path = await app.fileManager.getAvailablePathForAttachment(name, sourcePath || undefined)
    return storeIncoming(app, { name: path, blob })
  }
  const pending = (saves.get(app) ?? Promise.resolve()).then(write, write)
  saves.set(app, pending)
  const release = () => {
    if (saves.get(app) === pending) saves.delete(app)
  }
  void pending.then(release, release)
  const file = await pending
  const message = win.createFragment()
  const link = win.createEl('a')
  link.href = '#'
  link.textContent = file.name
  link.addEventListener('click', (event) => {
    event.preventDefault()
    void app.workspace.getLeaf(false).openFile(file)
  })
  message.append(link)
  new Notice(message)
}

export function useDiagramMenu(
  root: () => HTMLElement | undefined | null,
  drawing: () => DrawingExport
) {
  let hold: { id: number; x: number; y: number; timer: number; win: Window } | undefined
  let held = false
  let ignoreTouchContext = false

  const cancel = () => {
    if (!hold) return
    hold.win.clearTimeout(hold.timer)
    hold.win.removeEventListener('pointerdown', cancelPinch, true)
    hold = undefined
  }
  const cancelPinch = (event: PointerEvent) => {
    if (event.pointerType === 'touch' && event.pointerId !== hold?.id) cancel()
  }
  onScopeDispose(cancel)

  async function show(position: { x: number; y: number }) {
    const element = root()
    const win = element?.ownerDocument.defaultView
    if (!element || !win || isPrintMode(element)) return
    const doc = element.ownerDocument
    let data: DrawingExport | undefined
    let png: Blob | undefined
    let renderFailed = false
    try {
      data = drawing()
      png = await data.image?.()
    } catch (error) {
      renderFailed = true
      console.debug('Abele: rendering a diagram for export failed', error)
    }
    if (!element.isConnected) return
    if (!data) {
      if (renderFailed) new Notice(t('streamC.diagramExport.failed'))
      return
    }
    let svg: string | undefined
    try {
      svg = await data.svg?.()
    } catch (error) {
      renderFailed = true
      console.debug('Abele: rendering a diagram for export failed', error)
    }
    if (!element.isConnected) return
    if (renderFailed) new Notice(t('streamC.diagramExport.failed'))
    const failure = (error: unknown) => {
      console.debug('Abele: exporting a diagram failed', error)
      new Notice(t('streamC.diagramExport.failed'))
    }
    const copyText = async (value: string, notice: string) => {
      await win.navigator.clipboard.writeText(value)
      new Notice(notice)
    }
    const save = async (blob: Blob, extension: 'png' | 'svg', vault = false) => {
      const name = diagramFilename(data.title ?? '', data.sourcePath, extension)
      if (!vault) {
        const format = { type: blob.type, extension }
        if (await saveOnPlatform(blob, name, format.type, platformRoads(win, format))) return
      }
      await saveAttachment(blob, name, data.sourcePath, win)
    }
    const actions = {
      copyImage: [
        'streamC.9623e42f39fba4e4',
        'image',
        async () => {
          if (!png) return
          const { ClipboardItem } = win
          const item = new ClipboardItem({ 'image/png': Promise.resolve(png) })
          await win.navigator.clipboard.write([item])
          new Notice(t('streamC.7e81e38e4e892e29'))
        },
      ],
      saveImage: [
        'streamC.diagramExport.saveImage',
        'download',
        async () => {
          if (png) await save(png, 'png')
        },
      ],
      saveVault: [
        'streamC.diagramExport.saveVault',
        'folder-down',
        async () => {
          if (png) await save(png, 'png', true)
        },
      ],
      copySvg: [
        'streamC.e9078c392aaa2c93',
        'file-code',
        () => copyText(svg ?? '', t('streamC.6a85f2ea3b2cfd32')),
      ],
      saveSvg: [
        'streamC.diagramExport.saveSvg',
        'download',
        () => save(new win.Blob([svg ?? ''], { type: 'image/svg+xml' }), 'svg'),
      ],
      copySource: [
        'streamC.9ea1fed5d2c1a18d',
        'code-2',
        () => copyText(data.source, t('streamC.7620eda5e4d0df49')),
      ],
    } as const
    const menu = new Menu()
    const groups = diagramMenuGroups(Boolean(png), Boolean(svg))
    groups.forEach((group, index) => {
      if (index) menu.addSeparator()
      for (const key of group) {
        const [label, icon, run] = actions[key]
        menu.addItem((item) =>
          item
            .setTitle(t(label))
            .setIcon(icon)
            .onClick(async () => {
              try {
                await run()
              } catch (error) {
                failure(error)
              }
            })
        )
      }
    })
    menu.showAtPosition(position, doc)
  }

  const open = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const button = event.currentTarget
    const box =
      event.type === 'click' && event.detail === 0 && isDomElement(button)
        ? button.getBoundingClientRect()
        : undefined
    void show({ x: box?.left ?? event.clientX, y: box?.bottom ?? event.clientY })
  }
  const context = (event: MouseEvent) => {
    if (ignoreTouchContext || ('pointerType' in event && event.pointerType === 'touch')) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    open(event)
  }
  const down = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') {
      held = false
      ignoreTouchContext = false
      return
    }
    ignoreTouchContext = true
    if (!event.isPrimary) {
      cancel()
      return
    }
    cancel()
    held = false
    const win = root()?.ownerDocument.defaultView
    if (!win) return
    const { clientX: x, clientY: y, pointerId: id } = event
    const timer = win.setTimeout(() => {
      cancel()
      held = true
      void show({ x, y })
    }, 500)
    hold = { id, x, y, timer, win }
    win.addEventListener('pointerdown', cancelPinch, true)
  }
  const move = (event: PointerEvent) => {
    if (
      hold?.id === event.pointerId &&
      Math.hypot(event.clientX - hold.x, event.clientY - hold.y) >= 4
    )
      cancel()
  }
  const click = (event: MouseEvent) => {
    if (!held) return
    held = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  return { open, context, down, move, cancel, click }
}
