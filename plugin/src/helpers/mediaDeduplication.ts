import { t } from '@/i18n'
import { TFile, type App, type ReferenceCache } from 'obsidian'
import { encodeLinkPath } from '@/drawing/embedRelink'
import {
  cachedMediaReferences,
  isMediaReferenceSource,
  MediaScanBlocked,
  MediaSourceReader,
  mediaReferencesInText,
  resolveMediaTarget,
} from './mediaReferences'
import { BrokenMediaReferences } from './brokenMediaReferences'
import { markdownLinkTargets } from './markdownLinkTargets'
import { excludedRegions } from '@/editor/commentMarkers'

export function equalMediaBytes(left: ArrayBuffer, right: ArrayBuffer): boolean {
  if (left.byteLength !== right.byteLength) return false
  const a = new Uint8Array(left)
  const b = new Uint8Array(right)
  const words = Math.floor(left.byteLength / 4)
  const aw = new Uint32Array(left, 0, words)
  const bw = new Uint32Array(right, 0, words)
  for (let i = 0; i < words; i++) if (aw[i] !== bw[i]) return false
  for (let i = words * 4; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Only replace the target token; labels, sizes, fragments and titles are not paths. */
function replaceTarget(original: string, keep: string): string {
  const wiki = /^(!?\[\[)([^\]|#]*)([\s\S]*\]\])$/.exec(original)
  if (wiki) return wiki[1] + keep + wiki[3]
  const target = markdownLinkTargets(original).find(
    (span) => span.labelStart === (original.startsWith('!') ? 1 : 0)
  )
  if (target) {
    const { start: from, end: to } = target
    const fragmentAt = original.slice(from, to).indexOf('#')
    const fragment = fragmentAt < 0 ? '' : original.slice(from + fragmentAt, to)
    return original.slice(0, from) + encodeLinkPath(keep) + fragment + original.slice(to)
  }
  throw new Error(t('screens.dedup.badSyntax'))
}

/** Cached spans must still describe the text being changed, not an older cache revision. */
export function rewriteMediaLinks(
  text: string,
  links: readonly ReferenceCache[],
  resolve: (target: string) => string | null,
  remove: ReadonlySet<string>,
  keep: string
): { text: string; remainder: string } {
  let next = text
  let remainder = text
  const seen = new Set<number>()
  for (const link of [...links].sort((a, b) => b.position.start.offset - a.position.start.offset)) {
    const path = resolve(link.link)
    if (!path || !remove.has(path)) continue
    const from = link.position.start.offset
    const to = link.position.end.offset
    if (seen.has(from)) continue
    seen.add(from)
    if (text.slice(from, to) !== link.original) {
      throw new Error(t('screens.dedup.linksChanged'))
    }
    next = next.slice(0, from) + replaceTarget(link.original, keep) + next.slice(to)
    remainder = remainder.slice(0, from) + remainder.slice(to)
  }
  return { text: next, remainder }
}

export async function mergeMediaFiles(
  app: App,
  keepPath: string,
  removePaths: string[]
): Promise<void> {
  const fileAt = (path: string): TFile => {
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) throw new Error(t('screens.dedup.gone', { path }))
    return file
  }
  const assertEqual = async (path: string) => {
    const keepFile = fileAt(keepPath)
    const duplicateFile = fileAt(path)
    const keep = await mediaStorageOperation(() => app.vault.readBinary(keepFile))
    const duplicate = await mediaStorageOperation(() => app.vault.readBinary(duplicateFile))
    if (!equalMediaBytes(keep, duplicate)) throw new Error(t('screens.dedup.differ'))
  }

  const remove = new Set(removePaths)
  const plans: { file: TFile; before: string; after: string }[] = []
  const expectedSources = new Map<string, string>()
  const degradedSources = new Map<string, 'missing' | 'cached'>()
  const files = app.vault.getFiles()
  const reader = new MediaSourceReader(app, files)
  await reader.checkRoot()
  for (const path of removePaths) await assertEqual(path)
  const brokenMedia = new BrokenMediaReferences(files)
  let protectedSource: string | undefined
  // Prepare every rewrite before touching anything. Structured attachments and unsupported
  // references are a reason to keep the duplicate, not to silently break a chat or a property.
  for await (const [file, read] of reader.readSources(files.filter(isMediaReferenceSource))) {
    const ext = file.extension.toLowerCase()
    if (read.kind !== 'text') {
      if (read.kind !== 'blocked') {
        degradedSources.set(file.path, read.kind)
        if (ext === 'md') {
          const cached = cachedMediaReferences(app, file, true, read.metadata, read.resolved)
          if (removePaths.some((path) => cached.has(path))) protectedSource ??= file.path
        }
      }
      continue
    }
    const before = read.text
    const originalRefs = await mediaReferencesInText(app, before, file, brokenMedia)
    let after = before
    let remainder = before
    if (ext === 'md' && !originalRefs.incomplete) {
      const cache = app.metadataCache.getFileCache(file)
      const rewritten = rewriteMediaLinks(
        before,
        [...(cache?.links ?? []), ...(cache?.embeds ?? [])],
        (target) => resolveMediaTarget(app, target, file.path),
        remove,
        keepPath
      )
      after = rewritten.text
      remainder = rewritten.remainder
      // Code examples are not references. The actual edits above use Obsidian's parsed spans.
      // The properties are left in: a picture named there is used.
      for (const region of excludedRegions(remainder).sort((a, b) => b.from - a.from))
        if (region.kind !== 'frontmatter')
          remainder = remainder.slice(0, region.from) + remainder.slice(region.to)
    }
    const remainingRefs =
      remainder === before
        ? originalRefs
        : await mediaReferencesInText(app, remainder, file, brokenMedia)
    if (removePaths.some((path) => remainingRefs.paths.has(path))) {
      protectedSource ??= file.path
    }
    expectedSources.set(file.path, after)
    if (after !== before) plans.push({ file, before, after })
  }
  reader.finish()
  if (protectedSource) throw new Error(t('screens.dedup.cannotRewrite', { path: protectedSource }))
  await reader.checkRoot()
  for (const plan of plans) {
    await mediaStorageOperation(() =>
      app.vault.process(plan.file, (current) => {
        if (current !== plan.before) throw new MediaScanBlocked(t('screens.dedup.noteChanged'))
        return plan.after
      })
    )
  }
  for (const path of removePaths) {
    // References may have appeared while the note writes were in flight. Fail closed on any
    // changed/new source, including formats for which Obsidian has no metadata index.
    const currentFiles = app.vault.getFiles()
    const recheck = new MediaSourceReader(app, currentFiles)
    await recheck.checkRoot()
    let changed = false
    for await (const [source, current] of recheck.readSources(
      currentFiles.filter(isMediaReferenceSource)
    )) {
      if (current.kind === 'blocked') continue
      if (current.kind === 'text') {
        changed ||= current.text !== expectedSources.get(source.path)
      } else {
        const markdown = source.extension.toLowerCase() === 'md'
        if (current.kind !== 'missing' || !markdown) {
          changed ||= current.kind !== degradedSources.get(source.path)
        }
        changed ||=
          markdown &&
          cachedMediaReferences(app, source, true, current.metadata, current.resolved).has(path)
      }
    }
    recheck.finish()
    if (changed) throw new Error(t('screens.dedup.refsChanged'))
    // A scan (or the writes above) may have taken a while. Never trust preview-time bytes.
    await assertEqual(path)
    await recheck.checkRoot()
    const duplicate = fileAt(path)
    await mediaStorageOperation(() => app.fileManager.trashFile(duplicate))
    expectedSources.delete(path)
  }
}

async function mediaStorageOperation<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof MediaScanBlocked) throw error
    console.debug('[abele] Could not complete media merge storage operation', error)
    throw new MediaScanBlocked(t('screens.unusedMedia.operationFailed'))
  }
}
