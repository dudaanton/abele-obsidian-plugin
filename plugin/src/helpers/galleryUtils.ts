import { isHttpUrl } from './resourceUrl'
import { shallowReactive } from 'vue'
import { GALLERY_IMAGE_EXTENSIONS as IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from '@/media/extensions'

export type MediaType = 'image' | 'video'

/** Give WebKit a seek target so metadata preload also decodes the first frame. */
export function videoPlaybackUrl(src: string): string
export function videoPlaybackUrl(src: string | null | undefined): string | undefined
export function videoPlaybackUrl(src: string | null | undefined): string | undefined {
  if (!src) return src ?? undefined
  const hash = src.indexOf('#')
  if (hash === -1) return src + '#t=0.001'
  const fragment = src.slice(hash + 1)
  if (new URLSearchParams(fragment).has('t')) return src
  return src + (fragment && !fragment.endsWith('&') ? '&' : '') + 't=0.001'
}

export interface GalleryImageEntry {
  type: 'local' | 'remote'
  path: string
  alt: string
  description: string
  raw: string
  mediaType: MediaType
}

export function galleryItemName(path: string, type: GalleryImageEntry['type'] | 'node'): string {
  let name = path.slice(path.lastIndexOf('/') + 1)
  if (type !== 'remote' || !/^https?:\/\//i.test(path)) return name
  try {
    const url = new URL(path)
    name = url.pathname.split('/').filter(Boolean).pop() || url.host
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

const GALLERY_HEADER_REGEX = /^::abele-gallery(?:\{([^}]*)\})?::$/
const WIKILINK_IMAGE_REGEX = /^!\[\[([^\]]+)\]\]$/
const SIZE_REGEX = /^\s*\d+(?:x\d+)?\s*$/
const MARKDOWN_IMAGE_REGEX = /^!\[([^\]]*)\]\(([^)]+)\)$/

export interface GalleryOptions {
  layout: string
  height: number
  bg: boolean
}

export function parseGalleryHeader(line: string): GalleryOptions | null {
  const match = line.trim().match(GALLERY_HEADER_REGEX)
  if (!match) return null

  const optionsStr = match[1] || ''
  let layout = 'grid'
  let height = 400
  let bg = true

  if (optionsStr) {
    const layoutMatch = optionsStr.match(/layout\s*=\s*(\w+)/)
    if (layoutMatch) layout = layoutMatch[1]
    const heightMatch = optionsStr.match(/height\s*=\s*(\d+)/)
    if (heightMatch) height = parseInt(heightMatch[1])
    const bgMatch = optionsStr.match(/bg\s*=\s*(\w+)/)
    if (bgMatch) bg = bgMatch[1] !== 'false'
  }

  return { layout, height, bg }
}

export function parseImageLine(line: string): GalleryImageEntry | null {
  const trimmed = line.trim()

  const wikiMatch = trimmed.match(WIKILINK_IMAGE_REGEX)
  if (wikiMatch) {
    const parts = wikiMatch[1].split('|')
    const path = parts[0]
    const description = parts[1]?.trim() || ''
    return {
      type: 'local',
      path,
      alt: description || path,
      description,
      raw: trimmed,
      mediaType: getMediaType(path),
    }
  }

  const mdMatch = trimmed.match(MARKDOWN_IMAGE_REGEX)
  if (mdMatch) {
    const type = /^https?:\/\//i.test(mdMatch[2]) ? 'remote' : 'local'
    const description = mdMatch[1] || ''
    return {
      type,
      path: mdMatch[2],
      alt: description || (type === 'remote' ? galleryItemName(mdMatch[2], type) : mdMatch[2]),
      description,
      raw: trimmed,
      mediaType: getMediaType(mdMatch[2]),
    }
  }

  return null
}

const MEDIA_EXTENSIONS = [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS]

function getExtFromPath(path: string): string {
  return path.split('.').pop()?.toLowerCase() || ''
}

const confirmedVideos = shallowReactive(new Set<string>())
export type GalleryMediaAttempt = 'trying-video' | 'broken' | undefined

export function galleryMedia(path: string, attempt?: GalleryMediaAttempt) {
  let ext = getExtFromPath(path)
  let src = path
  let remote = false
  let mark: string | undefined
  let poster: string | undefined
  try {
    const url = new URL(path)
    ext = getExtFromPath(url.pathname)
    remote = url.protocol === 'http:' || url.protocol === 'https:'
    if (remote) {
      const parts = url.hash.slice(1).split('&')
      const isMark = (part: string) => {
        const token = part.toLowerCase()
        return (
          token === 'image' ||
          token === 'video' ||
          (token.startsWith('.') && VIDEO_EXTENSIONS.includes(token.slice(1)))
        )
      }
      mark = parts.find(isMark)?.toLowerCase()
      const isVideo = mark ? mark !== 'image' : VIDEO_EXTENSIONS.includes(ext)
      const isPoster = (part: string) => isVideo && /^poster=/i.test(part)
      const posterPart = parts.find(isPoster)
      if (mark || posterPart) {
        const fragment = parts.filter((part) => !isMark(part) && !isPoster(part)).join('&')
        src = path.slice(0, path.indexOf('#')) + (fragment ? '#' + fragment : '')
      }
      if (posterPart) {
        const value = new URLSearchParams('poster=' + posterPart.slice('poster='.length))
          .get('poster')
          ?.trim()
        if (value) {
          const resolved = new URL(value, url)
          if (resolved.protocol === 'http:' || resolved.protocol === 'https:')
            poster = resolved.href
        }
      }
    }
  } catch {
    // Keep vault paths as written.
  }
  const known = MEDIA_EXTENSIONS.includes(ext)
  const ambiguous = remote && !mark && !known
  const video =
    attempt === 'trying-video' ||
    (ambiguous && confirmedVideos.has(path)) ||
    VIDEO_EXTENSIONS.includes(ext)
  const kind: MediaType = mark ? (mark === 'image' ? 'image' : 'video') : video ? 'video' : 'image'
  return {
    kind,
    known: known || !!mark,
    ambiguous,
    broken: attempt === 'broken',
    src,
    poster,
    markedExtension: mark?.startsWith('.') ? mark.slice(1) : undefined,
  }
}

export function galleryCoverAddress(media: ReturnType<typeof galleryMedia>, imageSrc = media.src) {
  const address = media.kind === 'video' ? media.poster : imageSrc
  return !media.broken && address && isHttpUrl(address) ? address : undefined
}

/** Only an actual image error starts an attempt. Only decoded video metadata is shared. */
export function reportGalleryMedia(
  path: string,
  attempt: GalleryMediaAttempt,
  kind: MediaType,
  loaded: boolean
): GalleryMediaAttempt {
  const media = galleryMedia(path, attempt)
  if (!media.ambiguous) return attempt
  if (kind === 'image' && !loaded && !attempt && media.kind === 'image') return 'trying-video'
  if (kind === 'video' && attempt === 'trying-video') {
    if (!loaded) return 'broken'
    confirmedVideos.add(path)
    return undefined
  }
  return attempt
}

const videoExtensions: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/ogg': 'ogv',
}

export function remoteGalleryFileName(
  path: string,
  contentType: string,
  attempt?: GalleryMediaAttempt
): string {
  const media = galleryMedia(path, attempt)
  const name = new URL(path).pathname.split('/').pop() || `media-${Date.now()}`
  const mime = contentType.split(';')[0].trim().toLowerCase()
  const extension = media.markedExtension ?? videoExtensions[mime]
  if (extension) return name.replace(/\.[^.]+$/, '') + '.' + extension
  if (media.kind === 'video' || mime.startsWith('video/') || name.includes('.')) return name
  return name + (mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg')
}

export function getMediaType(path: string): MediaType {
  return galleryMedia(path).kind
}

export function isMediaPath(path: string): boolean {
  return galleryMedia(path).known
}

export function isImageEmbed(line: string): boolean {
  const entry = parseImageLine(line)
  if (!entry) return false
  const media = galleryMedia(entry.path)
  return media.known || (entry.type === 'remote' && media.ambiguous)
}

/** Words that can stand inside a picture's link: a bracket or a line break would end it early. */
export function linkCaption(text: string): string {
  return text
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
}

/**
 * What follows the path in a wikilink: the caption, then the size. A bar inside the caption would
 * cut it short on the next read, so it becomes a slash; a size typed at the end stays a size, and
 * otherwise the one the line had is kept, also where it stood alone in the caption's place.
 */
function wikilinkSuffix(entry: GalleryImageEntry): string {
  const typed = linkCaption(entry.description).match(/^(.*?)(\|\s*\d+(?:x\d+)?\s*)?$/)
  const caption = (typed?.[1] ?? '').replace(/\s*\|\s*/g, ' / ')
  const [, second = '', ...rest] = entry.raw.match(WIKILINK_IMAGE_REGEX)?.[1].split('|') ?? []
  const onlySize = rest.length === 0 && SIZE_REGEX.test(second)
  const kept = onlySize && caption.trim() && !SIZE_REGEX.test(caption) ? [second] : rest
  const size = typed?.[2] ?? kept.map((part) => `|${part}`).join('')
  return caption || size ? `|${caption}${size}` : ''
}

export function buildImageLine(entry: GalleryImageEntry): string {
  if (entry.type === 'local') return `![[${entry.path}${wikilinkSuffix(entry)}]]`
  return `![${linkCaption(entry.description)}](${entry.path})`
}

/** One gallery in a note: the header line, the image lines under it, and what the header asked for. */
export interface GalleryTextBlock extends GalleryOptions {
  /** Zero-based line of the `::abele-gallery::` header. */
  headerLine: number
  /** Zero-based line of the last image, or the header's own line when it has none. */
  lastLine: number
  images: GalleryImageEntry[]
}

/**
 * Every gallery block in a note's lines.
 *
 * A block is the header and the image lines that follow it; blank lines between images are
 * part of the block, anything else ends it. The editor extension and the reading-mode
 * post-processor both work from this, so a gallery is the same set of lines wherever it is
 * drawn.
 */
export function findGalleryBlocks(lines: string[]): GalleryTextBlock[] {
  const blocks: GalleryTextBlock[] = []
  let i = 0
  while (i < lines.length) {
    const header = parseGalleryHeader(lines[i])
    if (!header) {
      i++
      continue
    }
    const images: GalleryImageEntry[] = []
    let lastLine = i
    for (let j = i + 1; j < lines.length; j++) {
      const trimmed = lines[j].trim()
      if (trimmed === '') continue
      const image = parseImageLine(trimmed)
      if (!image) break
      images.push(image)
      lastLine = j
    }
    blocks.push({ ...header, headerLine: i, lastLine, images })
    i = lastLine + 1
  }
  return blocks
}
