import { onPluginLayoutReady } from '@/helpers/pluginLayoutReady'
import { t } from '@/i18n'
import { saidWords } from '@/i18n/saidWords'
import { ViewPlugin } from '@codemirror/view'
import { editorInfoField, Notice, TFile, TFolder, type Plugin } from 'obsidian'
import { AbeleConfig } from '../services/AbeleConfig'
import { CanvasView } from './CanvasView'
import { adoptCanvasLeaves, CANVAS_VIEW_TYPE, openCanvas } from './opening'
import { canvasEmbedProcessor, canvasEmbedsInEditor, CanvasEmbed } from './embed'
import { canvasDocuments } from './documentRegistry'
import { newCanvas } from './editorControls'
import { canvasNewFileLocation } from './newFileLocation'
import { registerExcalidrawMigration } from './excalidrawAdapter'
import { installCanvasFallback } from './registry'
import './viewer.css'
import { CanvasImageView } from './CanvasImageView'
import { CANVAS_IMAGE_VIEW_TYPE } from './imageOpening'

export function registerCanvas(plugin: Plugin): void {
  const { app } = plugin
  canvasDocuments(app).registerLifecycle(plugin)
  plugin.registerView(CANVAS_VIEW_TYPE, (leaf) => new CanvasView(leaf))
  let restoreNewFileLocation = () => {}
  const patchNewFileLocation = () => {
    restoreNewFileLocation()
    restoreNewFileLocation = canvasNewFileLocation(
      app,
      () => AbeleConfig.getInstance().canvasViewer
    )
  }
  plugin.register(() => restoreNewFileLocation())
  plugin.register(
    installCanvasFallback(
      app,
      CANVAS_VIEW_TYPE,
      (leaf: ConstructorParameters<typeof CanvasView>[0]) => new CanvasView(leaf),
      ({ containerEl }: { containerEl: HTMLElement }, file: TFile) =>
        new CanvasEmbed(app, containerEl, () => '', file),
      patchNewFileLocation
    )
  )
  plugin.registerView(CANVAS_IMAGE_VIEW_TYPE, (leaf) => new CanvasImageView(leaf))
  onPluginLayoutReady(plugin, patchNewFileLocation)
  let pending = 0,
    adopting = false
  const adopt = () => {
    window.clearTimeout(pending)
    pending = window.setTimeout(() => {
      if (!AbeleConfig.getInstance().canvasViewer) return
      // A save/layout event during a slow read still needs a pass after that read.
      if (adopting) {
        adopt()
        return
      }
      adopting = true
      void adoptCanvasLeaves(app)
        .catch(
          (error) => new Notice(t('streamC.44302fa7e19be922', { v1: saidWords(String(error)) }))
        )
        .finally(() => {
          adopting = false
        })
    }, 40)
  }
  onPluginLayoutReady(plugin, adopt)
  plugin.registerEvent(app.workspace.on('file-open', adopt))
  plugin.registerEvent(app.workspace.on('layout-change', adopt))
  plugin.registerEvent(
    app.vault.on('modify', (file) => {
      if (file instanceof TFile && file.extension === 'canvas') adopt()
    })
  )
  plugin.register(() => window.clearTimeout(pending))
  plugin.registerMarkdownPostProcessor(canvasEmbedProcessor(app))
  plugin.registerEditorExtension(
    ViewPlugin.define(
      canvasEmbedsInEditor(
        app,
        (view) => view.state.field(editorInfoField, false)?.file?.path ?? ''
      )
    )
  )
  plugin.registerEvent(
    app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== 'canvas') return
      menu.addItem((item) =>
        item
          .setTitle(t('streamC.e430527f9b5a7603'))
          .setIcon('workflow')
          .onClick(() => void openCanvas(app, file))
      )
    })
  )
  plugin.addCommand({
    id: 'new-canvas',
    name: t('commands.new-canvas'),
    icon: 'workflow',
    callback: () => void newCanvas(app),
  })
  plugin.registerEvent(
    app.workspace.on('file-menu', (menu, file) => {
      if (file instanceof TFolder)
        menu.addItem((item) =>
          item
            .setTitle(t('streamC.c2b7bc99f518dd81'))
            .setIcon('workflow')
            .onClick(() => void newCanvas(app, file))
        )
    })
  )
  registerExcalidrawMigration(plugin)
  plugin.addCommand({
    id: 'open-canvas-viewer',
    name: t('commands.open-canvas-viewer'),
    checkCallback: (checking) => {
      const file = app.workspace.getActiveFile()
      if (file?.extension !== 'canvas') return false
      if (!checking) void openCanvas(app, file)
      return true
    },
  })
}
