import { TFile, type App } from 'obsidian'
import { externalLinkPath, prepareExternalFile } from '@/sync/external/fileAccess'
import { stepScene } from './core/steps'
import { canvasVisibility } from './core/visibility'
import { rasterScale } from '../drawing/rasterize'
import { vaultUrl } from '../helpers/vaultUrl'
import {
  canvasMetrics,
  paintCanvas,
  pictureRegion,
  textResolutionWarnings,
  type CanvasTheme,
  type ImageAsset,
} from './core/painter'
import { defaultMetrics, type TextMetricsPort } from './core/scene'
import { labelOf, type CanvasGraph, type Rect } from './core/model'
import { EXPORT_LIMITS, imageDimensions } from './core/export'

export function canvasTheme(doc: Document): CanvasTheme {
  const css = doc.defaultView.getComputedStyle(doc.body)
  const value = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
  return {
    paper: value('--background-primary', css.backgroundColor),
    card: value('--background-primary', css.backgroundColor),
    text: value('--text-normal', css.color),
    border: value('--background-modifier-border', css.color),
    accent: value('--interactive-accent', css.color),
    muted: value('--text-muted', css.color),
    font: value('--font-text', css.fontFamily),
    size: parseFloat(value('--font-text-size', css.fontSize)) || 16,
    lineHeight: parseFloat(value('--line-height-normal', '')) || 1.4,
    presets: ['red', 'orange', 'yellow', 'green', 'cyan', 'purple'].map((color) =>
      value(`--color-${color}`, css.color)
    ),
  }
}
export function hostMetrics(): TextMetricsPort {
  const doc = typeof activeDocument === 'undefined' ? document : activeDocument
  const canvas = doc.win.createEl('canvas'),
    ctx = canvas.getContext('2d')
  return ctx ? canvasMetrics(ctx, canvasTheme(doc)) : defaultMetrics
}
export function notePart(text: string, subpath?: string): string {
  const clean = text.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '')
  if (!subpath) return clean
  const heading = subpath.replace(/^#/, '')
  if (heading.startsWith('^')) {
    const block = clean
      .split(/\n\s*\n/)
      .find((p) => p.trimEnd().endsWith(` ${heading}`) || p.trimEnd().endsWith(`\n${heading}`))
    return block
      ? block.trimEnd().slice(0, -heading.length).trimEnd()
      : `[Missing block ${heading}]`
  }
  const lines = clean.split('\n'),
    start = lines.findIndex(
      (line) => /^#+\s+/.test(line) && line.replace(/^#+\s+/, '').trim() === heading
    )
  if (start < 0) return `[Missing heading ${heading}]`
  const level = /^#+/.exec(lines[start])[0].length
  const end = lines.findIndex(
    (line, i) => i > start && /^#+\s+/.test(line) && /^#+/.exec(line)[0].length <= level
  )
  return lines.slice(start, end < 0 ? undefined : end).join('\n')
}
/**
 * `![](…)`: the path, bare or in angle brackets, may hold brackets of its own; a title follows it.
 * Words and the spaces between them are told apart, so that an unfinished one is given up quickly.
 */
const MARKDOWN_PICTURE =
  /!\[[^\]]*\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\n]*\))+(?:[^\S\n]+(?:[^()\s]|\([^()\n]*\))+)*?)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g
const IMAGE = /^(png|jpe?g|gif|webp|svg|bmp|avif)$/i
export async function canvasAssets(
  app: App,
  graph: CanvasGraph,
  sourcePath: string,
  inScope: (path: string) => boolean,
  doc: Document,
  signal?: AbortSignal,
  bounded = false,
  onLink?: (link: string) => void
) {
  let decodedPixels = 0,
    encodedBytes = 0
  const urls: string[] = []
  const release = () => {
    for (const list of images.values())
      for (const image of list) (image.source as HTMLImageElement).src = ''
    for (const url of urls) URL.revokeObjectURL(url)
  }
  const contents = new Map<string, string>(),
    images = new Map<string, ImageAsset[]>(),
    warnings: { code: string; ids: string[]; message: string }[] = []
  const load = async (node: string, path: string, relative: string): Promise<void> => {
    onLink?.(path)
    const original = externalLinkPath(app, path, relative)
    if (original && inScope(original)) {
      try {
        await prepareExternalFile(app, original)
      } catch {
        warnings.push({
          code: 'unavailable-image',
          ids: [node],
          message: `${original}: offloaded content is unavailable offline or through current connections`,
        })
        return
      }
    }
    const file = app.metadataCache.getFirstLinkpathDest(path, relative)
    if (!(file instanceof TFile) || !IMAGE.test(file.extension) || !inScope(file.path)) {
      warnings.push({
        code: 'unavailable-image',
        ids: [node],
        message: `${node}: local image is missing or outside scope`,
      })
      return
    }
    signal?.throwIfAborted()
    try {
      let source = vaultUrl(app, file)
      if (bounded) {
        if (file.stat.size > EXPORT_LIMITS.assetBytes)
          throw new Error('Image exceeds the export byte limit')
        const bytes = new Uint8Array(await app.vault.readBinary(file))
        signal?.throwIfAborted()
        if (
          bytes.length > EXPORT_LIMITS.assetBytes ||
          encodedBytes + bytes.length > EXPORT_LIMITS.totalAssetBytes
        )
          throw new Error('Image exceeds the export byte limit')
        encodedBytes += bytes.length
        const size =
          file.extension.toLowerCase() === 'svg'
            ? svgDimensions(bytes, doc)
            : imageDimensions(bytes, file.extension.toLowerCase())
        if (!size || ![size.width, size.height].every((v) => Number.isFinite(v) && v > 0))
          throw new Error('Image dimensions cannot be bounded for export')
        const pixels = size.width * size.height
        if (decodedPixels + pixels > EXPORT_LIMITS.decodedPixels)
          throw new Error('Image exceeds the export decoded-memory limit')
        decodedPixels += pixels
        source = URL.createObjectURL(
          new Blob([bytes], {
            type:
              file.extension.toLowerCase() === 'svg'
                ? 'image/svg+xml'
                : `image/${file.extension.toLowerCase()}`,
          })
        )
        urls.push(source)
      }
      const image = doc.win.createEl('img')
      // Vault resource URLs can have a different origin from the app document.
      // Set this before src so a successfully loaded asset remains exportable.
      image.crossOrigin = 'anonymous'
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => {
          window.clearTimeout(timer)
          image.onload = null
          image.onerror = null
          signal?.removeEventListener('abort', abort)
          if (error) image.src = ''
          error ? reject(error) : resolve()
        }
        const abort = () => {
          image.src = ''
          finish(new Error('Image load aborted'))
        }
        const timer = window.setTimeout(() => finish(new Error('Local image did not load')), 8000)
        image.onload = () => finish()
        image.onerror = () => finish(new Error('Local image could not be drawn'))
        signal?.addEventListener('abort', abort, { once: true })
        image.src = source
      })
      const list = images.get(node) ?? []
      list.push({ source: image, width: image.naturalWidth, height: image.naturalHeight })
      images.set(node, list)
    } catch (error) {
      signal?.throwIfAborted()
      warnings.push({
        code: 'unavailable-image',
        ids: [node],
        message: `${node}: ${error instanceof Error ? error.message : 'image unavailable'}`,
      })
    }
  }
  try {
    for (const node of graph.nodes) {
      signal?.throwIfAborted()
      let text = labelOf(node),
        relative = sourcePath
      if (node.type === 'file' && node.file) {
        if (!inScope(node.file)) {
          text = '[Note content outside scope]'
          warnings.push({
            code: 'outside-scope',
            ids: [node.id],
            message: `${node.id}: linked file content is outside scope`,
          })
        } else {
          try {
            await prepareExternalFile(app, node.file)
          } catch {
            contents.set(node.id, '[Offloaded file unavailable]')
            warnings.push({
              code: 'missing-file',
              ids: [node.id],
              message: `${node.file}: offloaded content is unavailable offline or through current connections`,
            })
            continue
          }
          const file = app.vault.getAbstractFileByPath(node.file)
          if (!(file instanceof TFile)) {
            text = '[Missing file]'
            warnings.push({
              code: 'missing-file',
              ids: [node.id],
              message: `${node.id}: linked file is missing`,
            })
          } else if (IMAGE.test(file.extension)) {
            text = ''
            await load(node.id, file.path, sourcePath)
          } else if (file.extension === 'md') {
            text = notePart(await app.vault.read(file), node.subpath)
            relative = file.path
          } else
            text = `${file.name}${file.extension === 'canvas' ? '\nSub-diagram (open for detail)' : ''}`
        }
      }
      contents.set(node.id, text)
      // In a table the bar before a size is escaped; the backslash is not part of the name.
      for (const match of text.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g))
        await load(node.id, match[1].replace(/\\$/, '').split('#')[0], relative)
      for (const match of text.matchAll(MARKDOWN_PICTURE)) {
        const path = match[1].replace(/^<|>$/g, '')
        if (!/^[a-z]+:/i.test(path)) {
          let decoded = path
          try {
            decoded = decodeURIComponent(path)
          } catch {
            /* A literal percent sign is valid in vault filenames. */
          }
          await load(node.id, decoded, relative)
        } else
          warnings.push({
            code: 'remote-image',
            ids: [node.id],
            message: `${node.id}: remote images are not fetched for a canvas picture`,
          })
      }
    }
    return { contents, images, warnings, release }
  } catch (error) {
    release()
    throw error
  }
}
/** Pure vector SVG drawings remain available; nested assets cannot bypass the decode budget. */
function svgDimensions(bytes: Uint8Array, doc: Document) {
  const xml = new doc.defaultView.DOMParser().parseFromString(
    new TextDecoder().decode(bytes),
    'image/svg+xml'
  )
  const root = xml.documentElement
  if (
    root.localName !== 'svg' ||
    xml.querySelector('parsererror, image, foreignObject, use, filter')
  )
    return null
  const view = root
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  const number = (name: string) => {
    const value = root.getAttribute(name) ?? ''
    return /^\d+(?:\.\d+)?(?:px)?$/.test(value) ? parseFloat(value) : undefined
  }
  return {
    width: number('width') ?? view?.[2] ?? 300,
    height: number('height') ?? view?.[3] ?? 150,
  }
}
export async function canvasRegionAssets(
  app: App,
  graph: CanvasGraph,
  path: string,
  inScope: (path: string) => boolean,
  doc: Document,
  region: Rect,
  signal?: AbortSignal,
  bounded = false,
  onLink?: (link: string) => void
) {
  const nodes = canvasVisibility(graph, region).visible
  return canvasAssets(app, { ...graph, nodes }, path, inScope, doc, signal, bounded, onLink)
}

export async function canvasPicture(
  app: App,
  graph: CanvasGraph,
  path: string,
  options: {
    region?: Rect
    node?: string
    step?: number
    maxSide?: number
    boundedAssets?: boolean
    /** Told every picture link the drawing holds, found or not. */
    onLink?: (link: string) => void
  },
  inScope: (path: string) => boolean,
  signal?: AbortSignal
) {
  const doc = typeof activeDocument === 'undefined' ? document : activeDocument,
    region = pictureRegion(graph, options)
  const source = graph
  const playback = options.step === undefined ? null : stepScene(graph, options.step)
  if (playback) graph = playback.graph
  const canvas = doc.win.createEl('canvas'),
    ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D is unavailable')
  const maxSide = options.maxSide ?? 2048
  if (!Number.isFinite(maxSide) || maxSide < 64 || maxSide > 4096)
    throw new Error('maxSide must be between 64 and 4096')
  const scale = rasterScale(
    { x: region.x, y: region.y, w: region.width, h: region.height },
    { maxSide }
  )
  canvas.width = Math.max(1, Math.round(region.width * scale))
  canvas.height = Math.max(1, Math.round(region.height * scale))
  ctx.setTransform(scale, 0, 0, scale, -region.x * scale, -region.y * scale)
  const assets = await canvasRegionAssets(
    app,
    graph,
    path,
    inScope,
    doc,
    region,
    signal,
    options.boundedAssets,
    options.onLink
  )
  try {
    signal?.throwIfAborted()
    const theme = canvasTheme(doc)
    const result = paintCanvas(ctx, graph, region, theme, {
      ...assets,
      highlight: playback?.highlight,
      diagnosticGraph: source,
    })
    return {
      canvas,
      region,
      warnings: [
        ...result.warnings,
        ...assets.warnings,
        ...textResolutionWarnings(scale, theme.size),
      ],
      visible: result.visible,
      say: playback?.say,
    }
  } finally {
    assets.release()
  }
}
