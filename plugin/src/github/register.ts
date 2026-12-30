import { t } from '@/i18n'
/**
 * Everything the GitHub integration hooks into Obsidian, in one call from `onload`.
 *
 * The tab type is registered whether or not the feature is on, so a tab left open survives a
 * restart; everything that acts — the click, the menu item, the command — asks the settings
 * first, so switching the feature off takes effect at once without a reload.
 */
import { MarkdownView, Menu, Platform, type App, type Plugin } from 'obsidian'
import type { EditorView } from '@codemirror/view'
import { GithubView } from './GithubView'
import {
  GITHUB_VIEW_TYPE,
  githubSettings,
  noteActiveLeaf,
  openGithubUrl,
  parseForSettings,
} from './GithubService'
import { githubLinkClick, linkAtClick, paneForClick, urlAtCursor } from './links'
import { openExternal } from '@/helpers/openExternal'
import { registerSnippetBlock, registerForgeSnippetBlock } from './snippetCard'
import { OpenPicker } from './open/OpenPicker'
import { RepoPicker } from './open/RepoPicker'
import { initGithubUsers } from './users'
import {
  GITHUB_NOTIFICATIONS_VIEW_TYPE,
  NotificationsView,
} from './notifications/NotificationsView'
import { revealSidebarView } from '@/views/revealSidebarView'
import { chooseNodeRepository, openNodeRepositoryTarget } from '@/node/openRepository'
import { parseNodeRepositoryLink } from '@/repository/nodeLinks'
import { inEveryWindow } from '@/helpers/windowDocuments'

/**
 * Where a click is taken as a click on a note's link. The settings window and dialogs are left
 * alone: a GitHub link there is documentation, and it should go where it always went.
 */
const NOTE_SURFACES = '.workspace-leaf-content, .abele-markdown, .markdown-rendered'

/**
 * The event Obsidian itself opens a link on. Desktop and iOS answer the click; Android answers the
 * `mousedown` before it, and taking the click there would be too late — the browser is already
 * open. Mirrors `onEditorClick` in Obsidian's own editor.
 */
const OPENING_EVENT: 'click' | 'mousedown' = Platform.isAndroidApp ? 'mousedown' : 'click'

/** Kept here too: this is where it was first exported from. */
export { paneForClick }

/**
 * The click listener that takes a GitHub link from Obsidian: in a note, its properties, a chat,
 * a GitHub tab. Registered in the capture phase on every window's document.
 */
export function linkClickHandler(app: App) {
  return (evt: MouseEvent) => {
    const settings = githubSettings()
    if (evt.defaultPrevented || (evt.button !== 0 && (evt.button !== 1 || Platform.isMobile)))
      return

    const target = evt.target as Element | null
    if (!target?.closest?.(NOTE_SURFACES)) return

    const anchor = target?.closest('a[href], .external-link[data-href]')
    const raw = anchor?.getAttribute('href') ?? anchor?.getAttribute('data-href')
    const nodeTarget = raw ? parseNodeRepositoryLink(raw) : null
    if (nodeTarget) {
      if (evt.button !== 0) return
      const pane = paneForClick(evt, false)
      if (pane === null) return
      evt.preventDefault()
      evt.stopImmediatePropagation()
      void openNodeRepositoryTarget(app, nodeTarget, pane)
      return
    }
    if (!settings.enabled || !settings.openLinks) return
    const link = linkAtClick(target)
    if (!link) return
    const pane = Platform.isMobile
      ? paneForClick(evt, link.sourceMode)
      : githubLinkClick(evt, link.sourceMode)
    if (pane === null) return
    if (!parseForSettings(link.url)) return

    evt.preventDefault()
    evt.stopImmediatePropagation()
    if (pane === 'browser') {
      openExternal(link.url, '_external')
      return
    }
    const source = (app.workspace?.getLeavesOfType?.(GITHUB_VIEW_TYPE) ?? [])
      .map((leaf) => leaf.view as GithubView)
      .find((view) => view.containerEl?.contains(target))
    if (source?.model?.connectionId)
      void openGithubUrl(app, link.url, pane, {
        sourceId: source.model.connectionId,
        sourceIntent: source.model.connectionIntent,
      })
    else void openGithubUrl(app, link.url, pane)
  }
}

export function registerGithub(plugin: Plugin): void {
  const { app } = plugin

  plugin.registerView(GITHUB_VIEW_TYPE, (leaf) => new GithubView(leaf))
  plugin.addCommand({
    id: 'open-node-repository',
    name: t('commands.open-node-repository'),
    icon: 'folder-git-2',
    callback: () => chooseNodeRepository(app),
  })
  plugin.registerObsidianProtocolHandler('abele-node-repository', (params) => {
    const target = parseNodeRepositoryLink(
      `obsidian://abele-node-repository?target=${encodeURIComponent(params.target || '')}`
    )
    if (target) void openNodeRepositoryTarget(app, target)
  })
  plugin.registerView(GITHUB_NOTIFICATIONS_VIEW_TYPE, (leaf) => new NotificationsView(leaf))
  // People's names and pictures, kept on this device; what was met last is written on the way out.
  const users = initGithubUsers(plugin)
  plugin.register(() => void users.save())
  // Code and comments kept in notes, drawn as cards.
  registerSnippetBlock((lang, handler) => plugin.registerMarkdownCodeBlockProcessor(lang, handler))
  registerForgeSnippetBlock((lang, handler) =>
    plugin.registerMarkdownCodeBlockProcessor(lang, handler)
  )

  // Capture phase, so this runs before Obsidian's own handler on the link and can stop it.
  const onClick = linkClickHandler(app)
  inEveryWindow(plugin, (doc) => {
    plugin.registerDomEvent(doc, OPENING_EVENT, onClick, { capture: true })
    if (!Platform.isMobile) {
      plugin.registerDomEvent(
        doc,
        'auxclick',
        (evt) => {
          if (evt.button === 1) onClick(evt)
        },
        { capture: true }
      )
      // Obsidian's rendered note links already populate a URL menu and cancel the
      // event. Supply the browser action for links rendered outside that pipeline.
      plugin.registerDomEvent(doc, 'contextmenu', (evt) => {
        const target = evt.target as Element | null
        if (evt.defaultPrevented || !target?.closest?.(NOTE_SURFACES)) return
        if (!githubSettings().enabled) return
        const link = linkAtClick(target)
        if (!link || !parseForSettings(link.url)) return
        evt.preventDefault()
        const menu = new Menu()
        menu.addItem((item) =>
          item
            .setTitle(t('settings.git.openBrowser'))
            .setIcon('globe')
            .onClick(() => openExternal(link.url, '_external'))
        )
        menu.showAtMouseEvent(evt)
      })
    }
  })

  plugin.registerEvent(
    app.workspace.on('url-menu', (menu, url) => {
      if (!githubSettings().enabled || !parseForSettings(url)) return
      menu.addItem((item) =>
        item
          .setTitle(t('streamB.openInObsidian.1a4d2f'))
          .setIcon('github')
          .setSection('open')
          .onClick(() => void openGithubUrl(app, url))
      )
      menu.addItem((item) =>
        item
          .setTitle(t('streamB.openInObsidianInANewTab.a77e57'))
          .setIcon('github')
          .setSection('open')
          .onClick(() => void openGithubUrl(app, url, 'tab'))
      )
    })
  )

  // Which GitHub tab was used last, so a plain click keeps landing in it.
  plugin.registerEvent(app.workspace.on('active-leaf-change', noteActiveLeaf))

  plugin.addCommand({
    id: 'chat-about-github-item',
    name: t('commands.chat-about-github-item'),
    icon: 'message-square-plus',
    checkCallback: (checking) => {
      const view = app.workspace.getActiveViewOfType(GithubView)
      if (!githubSettings().enabled || !view?.canChatAbout()) return false
      if (!checking) view.chatAbout()
      return true
    },
  })

  plugin.addCommand({
    id: 'open-github-repository',
    name: t('commands.open-github-repository'),
    icon: 'book-marked',
    checkCallback: (checking) => {
      if (!githubSettings().enabled) return false
      if (!checking) new RepoPicker(app).open()
      return true
    },
  })

  plugin.addCommand({
    id: 'show-github-notifications',
    name: t('commands.show-github-notifications'),
    icon: 'bell',
    checkCallback: (checking) => {
      if (!githubSettings().enabled) return false
      if (!checking) void revealSidebarView(app, GITHUB_NOTIFICATIONS_VIEW_TYPE)
      return true
    },
  })

  plugin.addCommand({
    id: 'open-github-link',
    name: t('commands.open-github-link'),
    icon: 'github',
    checkCallback: (checking) => {
      if (!githubSettings().enabled) return false
      if (checking) return true

      // A GitHub link under the cursor opens straight away; otherwise the picker asks.
      const view = app.workspace.getActiveViewOfType(MarkdownView)
      const cm = (view?.editor as unknown as { cm?: EditorView } | undefined)?.cm
      const underCursor = cm ? urlAtCursor(cm) : null
      if (underCursor && parseForSettings(underCursor)) {
        void openGithubUrl(app, underCursor)
        return true
      }
      new OpenPicker(app, underCursor ?? '').open()
      return true
    },
  })
}
