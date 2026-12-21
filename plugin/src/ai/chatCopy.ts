import { UiError, uiMessage } from '@/i18n/streamBErrors'
import type { App, TFile } from 'obsidian'
import { nanoid } from 'nanoid'
import { parseChat, parseChatCooperatively, type ParsedChat } from './ChatLog'
import {
  decodeRewriteCopy,
  encodeRewriteCopy,
  exactRewriteText,
  identifyRewriteBytes,
  identifyRewriteText,
  type RewriteCopy,
} from './chatRewriteIdentity'

/** Where a chat's copy sits while it is rewritten: named for its path, out of the vault's sight. */
export function chatCopyPath(app: App, chatPath: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < chatPath.length; i++) {
    hash = Math.imul(hash ^ chatPath.charCodeAt(i), 0x01000193)
  }
  const name = (hash >>> 0).toString(16).padStart(8, '0')
  return `${app.vault.configDir}/plugins/abele/chat-backups/${name}.abchat`
}

const activeByVault = new WeakMap<App['vault'], Set<string>>()
// Keep at most one digest per vault. Repeated protected appends can hash just the new suffix.
const lastRewrite = new WeakMap<
  App['vault'],
  {
    path: string
    text: string
    digest: RewriteCopy['digest']
  }
>()
function activeFor(app: App) {
  let active = activeByVault.get(app.vault)
  if (!active) activeByVault.set(app.vault, (active = new Set()))
  return active
}

/** Keep the exact original and the proposed bytes before touching the transcript. */
export async function rewriteChat(
  app: App,
  file: TFile,
  content: string,
  check?: (previous: string) => void,
  expected?: string,
  retainPublication = false
): Promise<string> {
  const activeCopies = activeFor(app)
  const path = file.path
  const copy = chatCopyPath(app, path)
  if (activeCopies.has(copy)) throw recoveryError()
  activeCopies.add(copy)
  try {
    return await publishRewrite(app, file, path, copy, content, check, expected, retainPublication)
  } finally {
    activeCopies.delete(copy)
  }
}

async function publishRewrite(
  app: App,
  file: TFile,
  path: string,
  copy: string,
  content: string,
  check: ((previous: string) => void) | undefined,
  expected: string | undefined,
  retainPublication: boolean
): Promise<string> {
  const { adapter } = app.vault
  const prior = expected ?? (await app.vault.read(file))
  if (await adapter.exists(copy)) throw recoveryError()
  const last = lastRewrite.get(app.vault)
  const known =
    last?.path === path && (await exactRewriteText(last.text, prior)) ? last.digest : undefined
  const journal = await encodeRewriteCopy(path, prior, content, known)
  try {
    const folder = copy.slice(0, copy.lastIndexOf('/'))
    if (!(await adapter.exists(folder))) await adapter.mkdir(folder)
    await adapter.write(copy, journal.raw)
    if (!(await exactRewriteText(await adapter.read(copy), journal.raw))) throw recoveryError()
  } catch (error) {
    if (await adapter.exists(copy)) await setAside(app, copy)
    throw error
  }

  let started = false
  try {
    await app.vault.process(file, (current) => {
      check?.(current)
      if (file.path !== path || current !== prior) throw recoveryError()
      started = true
      return content
    })
  } catch (error) {
    if ((!retainPublication || !started) && (await adapter.exists(copy))) {
      try {
        await settleRewriteCopy(app, file, copy, journal, await app.vault.read(file), started)
      } catch (recoveryFailure) {
        console.error('[Abele] Could not restore a failed checked chat rewrite', recoveryFailure)
      }
    }
    throw error
  }
  const recorded = await app.vault.read(file)
  if (!(await exactRewriteText(recorded, content))) throw recoveryError()
  lastRewrite.set(app.vault, { path, text: recorded, digest: journal.digest })
  await adapter.remove(copy).catch(() => {})
  return recorded
}

function recoveryError() {
  return new UiError(uiMessage('streamBError.065c492383'))
}

async function setAside(app: App, copy: string): Promise<void> {
  console.debug('[Abele] Keeping the main chat and setting its recovery copy aside')
  // Failure to move the copy must never make opening the main file fail.
  await app.vault.adapter.rename(copy, `${copy}.${nanoid()}.retained`).catch(() => {})
}

async function identifyMain(app: App, file: TFile, copy: RewriteCopy, text: string) {
  if (!text.includes('\ufffd')) return identifyRewriteText(copy, text)
  return identifyRewriteBytes(copy, new Uint8Array(await app.vault.adapter.readBinary(file.path)))
}

async function settleRewriteCopy(
  app: App,
  file: TFile,
  path: string,
  copy: RewriteCopy,
  current: string,
  allowRestore = true
): Promise<string> {
  const identity = await identifyMain(app, file, copy, current)
  if (identity === 'complete') {
    await app.vault.adapter.remove(path).catch(() => {})
    return current
  }
  if (identity !== 'torn' || !allowRestore) {
    await setAside(app, path)
    return current
  }
  await app.vault.process(file, (latest) => {
    if (latest !== current || file.path !== copy.path) throw recoveryError()
    return copy.originalText
  })
  const restored = await app.vault.read(file)
  if (
    (await identifyMain(app, file, copy, restored)) !== 'complete' ||
    !(await exactRewriteText(restored, copy.originalText))
  )
    throw recoveryError()
  await app.vault.adapter.remove(path).catch(() => {})
  return restored
}

/**
 * A transform of a chat without an owning session. Read through recovery, then compare exact
 * bytes inside the protected rewrite so an external edit cannot be lost during computation.
 * The extra check keeps ownership races (a tab opening during I/O) out of the same write.
 */
export async function transformChat(
  app: App,
  file: TFile,
  change: (content: string) => string,
  check?: () => void
): Promise<void> {
  check?.()
  await readChat(app, file)
  const previous = await app.vault.read(file)
  const content = change(previous)
  if (content === previous) return
  await rewriteChat(app, file, content, (current) => {
    check?.()
    if (current !== previous) throw new UiError(uiMessage('streamBError.c85c1160fb'))
  })
}

function tornChat(text: string, parsed: ParsedChat): boolean {
  return (
    parsed.torn || parsed.damaged > 0 || !text.trim() || (parsed.version === 1 && !parsed.metadata)
  )
}

function recoverableChat(text: string, current: ParsedChat, copy: ParsedChat): boolean {
  return (
    copy.version === 2 &&
    !copy.torn &&
    copy.damaged === 0 &&
    tornChat(text, current) &&
    copy.records >= current.records
  )
}

/** Older compaction copies carried a length but no target bytes. */
function legacyCompactionCopy(raw: string, start: number, current: string) {
  if (!raw.startsWith('compaction ', start)) return undefined
  const end = raw.indexOf('\n', start)
  const lengths = /^compaction (\d+) (\d+)$/.exec(raw.slice(start, end))
  const previous = raw.slice(end + 1)
  if (end < 0 || !lengths || previous.length !== Number(lengths[1])) return null
  const expectedLength = Number(lengths[2])
  // A failed restoration can leave a prefix of the longer original, too.
  const incomplete =
    current !== previous &&
    (current.length < expectedLength ||
      (current.length !== expectedLength &&
        current.length < previous.length &&
        previous.startsWith(current)))
  return { previous, incomplete }
}

/** Main-file inspection only: a torn file is not a committed snapshot of the session. */
export async function inspectMainChat(app: App, file: TFile): Promise<ParsedChat | null> {
  const text = await app.vault.read(file)
  const parsed = parseChat(text)
  return tornChat(text, parsed) ? null : parsed
}

/** Read-only discovery: a live writer's safety copy must never be repaired or removed here. */
export async function inspectChat(app: App, file: TFile): Promise<ParsedChat> {
  const text = await app.vault.read(file)
  const current = parseChat(text)
  const adapter = app.vault.adapter
  const path = chatCopyPath(app, file.path)
  if (!(await adapter.exists(path))) return current
  const raw = await adapter.read(path)
  const journal = await decodeRewriteCopy(raw, file.path)
  if (journal !== undefined)
    return journal && (await identifyMain(app, file, journal, text)) === 'torn'
      ? parseChatCooperatively(journal.originalText)
      : current
  const cut = raw.indexOf('\n')
  if (cut === -1 || raw.slice(0, cut) !== file.path) return current
  const compaction = legacyCompactionCopy(raw, cut + 1, text)
  if (compaction === null) return current
  if (compaction) return compaction.incomplete ? parseChat(compaction.previous) : current
  if (!tornChat(text, current)) return current
  const copy = parseChat(raw.slice(cut + 1))
  return recoverableChat(text, current, copy) ? copy : current
}

/**
 * The chat from its main file, restoring the original only when the recovery copy
 * identifies the main file as an interrupted local write.
 */
export async function readChat(app: App, file: TFile): Promise<ParsedChat> {
  return (await readChatSnapshot(app, file)).parsed
}

/** One recovery-aware read supplies both the transformation snapshot and its guard bytes. */
export async function readChatSnapshot(
  app: App,
  file: TFile,
  validate?: (content: string) => void
): Promise<{ content: string; parsed: ParsedChat }> {
  let parsed: ParsedChat | undefined
  const content = await readChatText(
    app,
    file,
    (text, backup) => {
      const current = parseChat(text)
      const copy = parseChat(backup)
      const recover = recoverableChat(text, current, copy)
      parsed = recover ? copy : current
      return recover
    },
    validate
  )
  return { content, parsed: parsed ?? (await parseChatCooperatively(content)) }
}

/**
 * Raw transcript recovery shared by chat logs and delegated-run JSON. The caller supplies
 * its format's whole-file test; a copy is never taken over another path or a valid newer file.
 */
export async function readChatText(
  app: App,
  file: TFile,
  recover: (current: string, backup: string) => boolean,
  validate?: (content: string) => void
): Promise<string> {
  const text = await app.vault.read(file)
  validate?.(text)
  const adapter = app.vault.adapter
  const copyPath = chatCopyPath(app, file.path)
  const activeCopies = activeFor(app)
  if (activeCopies.has(copyPath) || !(await adapter.exists(copyPath)) || activeCopies.has(copyPath))
    return text
  activeCopies.add(copyPath)
  try {
    return await recoverCopy(app, file, copyPath, recover, validate)
  } finally {
    activeCopies.delete(copyPath)
  }
}

async function recoverCopy(
  app: App,
  file: TFile,
  copyPath: string,
  recover: (current: string, backup: string) => boolean,
  validate?: (content: string) => void
): Promise<string> {
  const { adapter } = app.vault
  const text = await app.vault.read(file)
  validate?.(text)
  const raw = await adapter.read(copyPath)
  const journal = await decodeRewriteCopy(raw, file.path)
  if (journal === null) {
    await setAside(app, copyPath)
    return text
  }
  if (journal) return settleRewriteCopy(app, file, copyPath, journal, text)
  const cut = raw.indexOf('\n')
  const sameFile = cut !== -1 && raw.slice(0, cut) === file.path
  const compaction = sameFile ? legacyCompactionCopy(raw, cut + 1, text) : undefined
  if (!sameFile || compaction === null) {
    await setAside(app, copyPath)
    return text
  }
  const content = compaction?.previous ?? raw.slice(cut + 1)
  if (!(compaction ? compaction.incomplete : recover(text, content))) {
    await setAside(app, copyPath)
    return text
  }
  console.warn(`[Abele] ${file.path}: a rewrite was cut short, restored from its copy`)
  if (compaction) {
    await app.vault.process(file, (current) => {
      if (current !== text) throw new UiError(uiMessage('streamBError.065c492383'))
      return content
    })
    if ((await app.vault.read(file)) !== content)
      throw new UiError(uiMessage('streamBError.065c492383'))
  } else {
    await app.vault.modify(file, content)
    if (!(await exactRewriteText(await app.vault.read(file), content))) throw recoveryError()
  }
  await adapter.remove(copyPath)
  return content
}
