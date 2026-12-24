import { GALLERY_IMAGE_EXTENSIONS as IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from '@/media/extensions'

export type MediaType = 'image' | 'video'

export interface GalleryImageEntry {
  type: 'local' | 'remote'
  path: string
  alt: string
  description: string
  raw: string
  mediaType: MediaType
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
    const isRemote = mdMatch[2].startsWith('http://') || mdMatch[2].startsWith('https://')
    const description = mdMatch[1] || ''
    return {
      type: isRemote ? 'remote' : 'local',
      path: mdMatch[2],
      alt: description || mdMatch[2],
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

export function getMediaType(path: string): MediaType {
  let ext: string
  try {
    const url = new URL(path)
    ext = getExtFromPath(url.pathname)
  } catch {
    ext = getExtFromPath(path)
  }
  return VIDEO_EXTENSIONS.includes(ext) ? 'video' : 'image'
}

export function isMediaPath(path: string): boolean {
  let pathname = path
  try {
    pathname = new URL(path).pathname
  } catch {
    // A vault path is not a URL and needs no further unwrapping.
  }
  const ext = pathname.split('.').pop()?.toLowerCase() || ''
  return MEDIA_EXTENSIONS.includes(ext)
}

export function isImageEmbed(line: string): boolean {
  const entry = parseImageLine(line.trim())
  if (!entry) return false
  if (entry.type === 'remote') {
    try {
      return isMediaPath(new URL(entry.path).pathname)
    } catch {
      return true
    }
  }
  return isMediaPath(entry.path)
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
