import { workspaceTab } from '../../helpers/workspaceTab'
import type { AgentTool, UserContentPart } from '../client'
import type { App, WorkspaceLeaf } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import type { ScopeResolver } from '../ScopeResolver'
import { appOf, scopeOf } from '../toolContext'
import { TFile } from 'obsidian'
import { captureScreenshotClone } from './screenshotClone'
import { abortable, waitForImages, waitForSettledContent } from './screenshotWait'
import { findScriptView } from './scriptViewLookup'
import { saveImageToVault } from './imageUtils'
import dayjs from 'dayjs'
import { namedDeck, deckSlide } from './DeckTools'
import { parseDeck } from '@/slides/core/markdown'
import { presentationDeck } from '@/slides/core/sources'
import { inspectDeckSlide, slidePicture } from '@/slides/inspection'
import { PaintTimeout, waitForPaint } from '@/helpers/paint'

export function findLeafByFile(path: string): WorkspaceLeaf | null {
  const { app } = GlobalStore.getInstance()
  let found: WorkspaceLeaf | null = null
  app.workspace.iterateAllLeaves((leaf) => {
    if (!found && (leaf.view as any).file?.path === path) {
      found = leaf
    }
  })
  return found
}

/** A box on the screen, in CSS pixels of the window it is in. */
export interface VisibleRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The part of `el` that is on screen right now, or `null` when none of it is.
 *
 * On screen means what it says: inside the window, in a tab that is showing. An element in a
 * tab behind another, or in a collapsed sidebar, has no box at all and is not captured — the
 * person decides what is visible, and the agent gets exactly that.
 */
export function visibleRect(el: HTMLElement): VisibleRect | null {
  if (!el.isConnected) return null
  const win = el.ownerDocument.defaultView ?? window
  if (win.getComputedStyle(el).visibility === 'hidden') return null
  const r = el.getBoundingClientRect()
  const x = Math.max(r.left, 0)
  const y = Math.max(r.top, 0)
  const right = Math.min(r.right, win.innerWidth)
  const bottom = Math.min(r.bottom, win.innerHeight)
  if (right - x < 1 || bottom - y < 1) return null
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(right - x),
    height: Math.round(bottom - y),
  }
}

/** Makes a PNG data URL of `rect`, which is the visible part of `el`. */
type ScreenshotImage = string | { dataUrl: string; redrawn: true }
export type Capturer = (
  el: HTMLElement,
  rect: VisibleRect,
  signal?: AbortSignal
) => Promise<ScreenshotImage>

interface WebContents {
  id?: number
  capturePage(
    rect: VisibleRect
  ): Promise<{ toDataURL(): string; getSize?(): { width: number; height: number } }>
}

interface RemoteLike {
  getCurrentWebContents(): WebContents
}

export const captureVisible: Capturer = async (el, rect, signal) => {
  const win = el.ownerDocument.defaultView
  if (!win) throw new Error('Screenshot window is unavailable')
  signal?.throwIfAborted()
  let paintedFrame = !el.ownerDocument.hidden
  if (paintedFrame) {
    try {
      await waitForPaint(win, signal)
    } catch (error) {
      if (!(error instanceof PaintTimeout)) throw error
      paintedFrame = false
    }
  }
  const painted = visibleRect(el)
  if (
    !painted ||
    painted.x !== rect.x ||
    painted.y !== rect.y ||
    painted.width !== rect.width ||
    painted.height !== rect.height
  ) {
    throw new Error('Screenshot area changed before capture')
  }
  const contents = paintedFrame ? electronRemote(win)?.getCurrentWebContents() : undefined
  const mainContents = win === window ? undefined : electronRemote(window)?.getCurrentWebContents()
  // A popout can inherit the main window's require. Verify the renderer before capturing.
  if (
    contents &&
    (win === window || (contents.id !== undefined && contents.id !== mainContents?.id))
  ) {
    const image = await abortable(contents.capturePage(rect), signal)
    const size = image.getSize?.()
    const url = image.toDataURL()
    if ((!size || (size.width > 0 && size.height > 0)) && url !== 'data:,') return url
  }
  return { dataUrl: await captureScreenshotClone(el, rect, signal), redrawn: true }
}

function electronRemote(win: Window): RemoteLike | null {
  try {
    // Require from the element's renderer so a popout uses its own web contents.
    const req = (win as Window & { require?: (name: string) => unknown }).require
    const electron = req?.('electron') as { remote?: RemoteLike } | undefined
    const remote = electron?.remote ?? (req?.('@electron/remote') as RemoteLike | undefined)
    return typeof remote?.getCurrentWebContents === 'function' ? remote : null
  } catch {
    return null
  }
}

/**
 * The picture, kept and shown.
 *
 * What the agent sees, the person should see too: the screenshot goes into the attachments
 * folder like a generated image does, the chat shows it under the tool call, and the path in
 * the result is what the chat reads it back from. The model gets the same picture in the
 * conversation.
 */
async function picture(
  label: string,
  nameHint: string,
  image: ScreenshotImage,
  scope: ScopeResolver,
  app: App,
  signal?: AbortSignal
) {
  const redrawn = typeof image !== 'string'
  const dataUrl = typeof image === 'string' ? image : image.dataUrl
  if (redrawn) label += ' (redrawn from the visible content)'
  const path = await saveImageToVault(dataUrl, nameHint, signal, app)
  scope.addFile(path)
  return {
    content: [
      { type: 'text' as const, text: `Screenshot saved: ${path}${redrawn ? ' (redrawn)' : ''}` },
    ],
    injectMessages: [
      {
        role: 'user' as const,
        content: [
          { type: 'text', text: label },
          { type: 'image_url', image_url: { url: dataUrl } },
        ] as UserContentPart[],
        timestamp: Date.now(),
      },
    ],
  }
}

/** A file name a person can read in the attachments folder: what was shot, and when. */
const shotName = (what: string) =>
  `Screenshot ${what.replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim()} ${dayjs().format('YYYY-MM-DD HH-mm-ss')}`

export function createScreenshotTool(capture: Capturer = captureVisible): AgentTool {
  return {
    name: 'screenshot',
    label: 'Screenshot',
    description:
      'Take a screenshot of a file open in Obsidian, or of a script view. With path: shows the file tab or opens it if needed. With view (a tab title or script name): the view must already be showing. Both capture only the area on screen at the current scroll position. Ask the person to scroll more into view if needed. The picture is saved to the attachments folder and shown in the chat, so the person sees what you saw. Use this to visually inspect layout, content, or rendering. With path and slide (one-based), renders that complete presentation slide at its logical canvas size without opening or moving a tab. Steps are fully revealed; scripts and HTML are nonexecuting placeholders and other plugins’ executable blocks are inert. Uses the current theme. Pair with deck_check to measure fit.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to vault root' },
        slide: {
          type: 'integer',
          description: 'One-based presentation slide; use with path, not view',
        },
        view: {
          type: 'string',
          description:
            'A script view, by its tab title or script name. Use instead of path. Only what is on screen is captured.',
        },
      },
      required: [],
    },
    execute: async (_id, params, signal, ctx) => {
      if (params.slide !== undefined) {
        if (params.view) throw new Error('Use slide with path, not view')
        const file = namedDeck(params.path, ctx)
        const app = GlobalStore.getInstance().app
        const deck = presentationDeck(parseDeck(await app.vault.read(file)))
        const index = deckSlide(params.slide, deck.slides.length)
        return inspectDeckSlide(
          app,
          file.path,
          deck,
          index,
          async (root, report) => {
            const dataUrl = await slidePicture(root, deck.settings.aspect)
            signal?.throwIfAborted()
            const result = await picture(
              `[Presentation: ${file.path}, slide ${index + 1}. ${report.unverified.join(' ')}]`,
              shotName(`${file.basename} slide ${index + 1}`),
              dataUrl,
              scopeOf(ctx),
              appOf(ctx),
              signal
            )
            result.content[0].text += '\n' + JSON.stringify(report)
            return result
          },
          signal
        )
      }
      const viewName = params.view as string | undefined
      if (viewName) {
        // The leaf's content, not the teleport target: that is the box the person sees, with
        // the error strip and the padding the view sits in.
        const box = (m: { el: HTMLElement | null }) =>
          m.el?.closest<HTMLElement>('.view-content') ?? m.el
        // Two tabs of one script — one restored and hidden, one just opened — share a title;
        // the one on screen is the one meant.
        const { view, model } = findScriptView(viewName, (m) => {
          const b = box(m)
          return b !== null && visibleRect(b) !== null
        })
        const el = box(model)
        if (!el) throw new Error(`View "${view.title}" has no element yet; it is still starting.`)
        let rect = visibleRect(el)
        if (!rect) {
          throw new Error(
            `View "${view.title}" is not on screen — its tab is behind another, or its pane is collapsed. Only what is visible can be captured; ask the person to bring it into view.`
          )
        }
        await waitForImages(el, rect, signal)
        rect = visibleRect(el)
        if (!rect) throw new Error('The tab moved off screen while waiting for pictures.')
        const dataUrl = await abortable(capture(el, rect, signal), signal)
        return picture(
          `[Screenshot: view "${view.title}" — the visible part of the tab, ${rect.width}×${rect.height}]`,
          shotName(view.title),
          dataUrl,
          scopeOf(ctx),
          appOf(ctx),
          signal
        )
      }

      const path = params.path as string
      if (!path) throw new Error('Missing required parameter: path or view')
      if (!scopeOf(ctx).isInScope(path)) {
        throw new Error(`Access denied: ${path} is not in workspace scope`)
      }

      const { app } = GlobalStore.getInstance()
      const file = app.vault.getAbstractFileByPath(path)
      if (!(file instanceof TFile)) throw new Error(`File not found: ${path}`)

      signal?.throwIfAborted()
      const workspace = app.workspace
      let targetLeaf: WorkspaceLeaf | undefined
      let shown: WorkspaceLeaf | undefined
      let collapsedMatch = false
      workspace.iterateAllLeaves((leaf) => {
        const openPath =
          (leaf.view as { file?: TFile }).file?.path ??
          (leaf.isDeferred ? leaf.getViewState().state?.file : undefined)
        if (openPath !== path) return
        if (visibleRect(leaf.view.containerEl)) {
          shown ??= leaf
          return
        }
        const root = leaf.getRoot()
        if (
          (root === workspace.leftSplit && workspace.leftSplit.collapsed) ||
          (root === workspace.rightSplit && workspace.rightSplit.collapsed)
        ) {
          collapsedMatch = true
          return
        }
        targetLeaf ??= leaf
      })
      targetLeaf = shown ?? targetLeaf
      if (!targetLeaf && collapsedMatch) {
        throw new Error('File is not on screen. Bring its sidebar tab into view to capture it.')
      }

      const wasDeferred = targetLeaf?.isDeferred
      const previousActive = workspace.activeLeaf
      let previousTab: WorkspaceLeaf | undefined
      let previousFocus: HTMLElement | null = null
      try {
        if (!targetLeaf) {
          targetLeaf = workspaceTab(workspace)
          await abortable(targetLeaf.openFile(file), signal)
          workspace.setActiveLeaf(targetLeaf, { focus: true })
        } else if (!shown) {
          const target = targetLeaf
          workspace.iterateAllLeaves((leaf) => {
            if (leaf.parent === target.parent && visibleRect(leaf.view.containerEl))
              previousTab = leaf
          })
          if (!previousTab)
            throw new Error('File is not on screen. Bring its tab into view to capture it.')
          const doc = previousActive?.view.containerEl.ownerDocument ?? document
          previousFocus = doc.activeElement as HTMLElement | null
          await abortable(workspace.revealLeaf(targetLeaf), signal)
          workspace.setActiveLeaf(targetLeaf, { focus: false })
        }

        if (wasDeferred) await abortable(targetLeaf.loadIfDeferred(), signal)
        const el = targetLeaf.view.containerEl
        if (!shown || wasDeferred) await waitForSettledContent(el, () => visibleRect(el), signal)
        let rect = visibleRect(el)
        if (!rect) throw new Error('File is not on screen. Bring its tab into view to capture it.')
        if (shown && !wasDeferred) await waitForImages(el, rect, signal)
        rect = visibleRect(el)
        if (!rect) throw new Error('The tab moved off screen while waiting for pictures.')
        const dataUrl = await abortable(capture(el, rect, signal), signal)
        const label = `[Screenshot: ${path}, visible area at current scroll position, ${rect.width}×${rect.height}]`
        const result = await picture(
          label,
          shotName(file.basename),
          dataUrl,
          scopeOf(ctx),
          appOf(ctx),
          signal
        )
        result.content[0].text += ' (visible area at current scroll position)'
        return result
      } finally {
        if (previousTab) {
          await workspace.revealLeaf(previousTab)
          workspace.setActiveLeaf(previousTab, { focus: false })
          if (previousActive && previousActive !== previousTab) {
            workspace.setActiveLeaf(previousActive, { focus: false })
          }
          previousFocus?.focus({ preventScroll: true })
        }
      }
    },
  }
}
