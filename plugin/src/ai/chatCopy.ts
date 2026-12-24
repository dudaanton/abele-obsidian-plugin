import { deferChat } from './chatReadPolicy'
export { deferChat } from './chatReadPolicy'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { t } from '@/i18n'
import { Notice, Platform, type App, type TFile } from 'obsidian'
import { nanoid } from 'nanoid'
import {
  finishChatWorkCooperatively,
  parseChat,
  parseChatCooperatively,
  type ParsedChat,
} from './ChatLog'
import {
  appendCopy,
  matchesPrefix,
  type ChatPrefix,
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

/** Passive operations that can recover or rewrite must admit both files. */
export async function deferRecovery(app: App, file: TFile): Promise<boolean> {
  if (!Platform.isPhone) return false
  if (deferChat(file)) return true
  const path = chatCopyPath(app, file.path)
  try {
    const adapter = app.vault.adapter
    if (!(await adapter.exists(path))) return deferChat(file)
    const copy = await adapter.stat(path)
    return !copy || !Number.isFinite(copy.size) || deferChat({ stat: copy }) || deferChat(file)
  } catch {
    return true
  }
}

/** Where a chat's records name the notes they belong to: comments and links, and bound cards. */
const NOTE_FIELDS = /"(?:note|path|parent)"\s*:\s*("[^"\\]*(?:\\.[^"\\]*)*")/g
const CARD_FIELDS = /"targetPath"\s*:\s*("[^"\\]*(?:\\.[^"\\]*)*")/g

/** One walk of the text without parsing the chat, however many paths are asked about. */
function namesAny(text: string, fields: RegExp, paths: ReadonlySet<string>): boolean {
  for (const [, value] of text.matchAll(fields)) {
    try {
      if (paths.has(JSON.parse(value) as string)) return true
    } catch {
      return true
    }
  }
  return false
}

/**
 * Whether a chat's file names one of these notes, without parsing it. A file that cannot be told
 * from its own bytes, as another copy of it waits, may.
 */
export async function mayMention(
  app: App,
  file: TFile,
  notes: ReadonlySet<string>
): Promise<boolean> {
  if (namesAny(await app.vault.read(file), NOTE_FIELDS, notes)) return true
  return app.vault.adapter.exists(chatCopyPath(app, file.path))
}

/**
 * A chat's text when it may hold one of `values` as JSON text, else null, without parsing it. A
 * file that cannot be told from its own bytes — another copy of it waits, or it is escaped some
 * other way — may.
 */
export async function readMentioning(
  app: App,
  file: TFile,
  ...values: string[]
): Promise<string | null> {
  const text = await app.vault.read(file)
  const held = values.some((value) => text.includes(JSON.stringify(value).slice(1, -1)))
  if (held || /\\[u/]/.test(text)) return text
  return (await app.vault.adapter.exists(chatCopyPath(app, file.path))) ? text : null
}

const activeByVault = new WeakMap<App['vault'], Map<string, Promise<void>>>()
const recoveriesByVault = new WeakMap<App['vault'], Map<string, Promise<string>>>()
type CheckedAppend = { prior: ChatPrefix; next: ChatPrefix; data: string; changed: Error }

function activeFor(app: App) {
  let active = activeByVault.get(app.vault)
  if (!active) activeByVault.set(app.vault, (active = new Map()))
  return active
}

/** Marks a safety copy as in use until the returned function is called. */
function holdCopy(active: Map<string, Promise<void>>, copy: string): () => void {
  let done!: () => void
  active.set(copy, new Promise((resolve) => (done = resolve)))
  return () => {
    active.delete(copy)
    done()
  }
}

/** Waits for whoever is rewriting this chat: two of them at once refuse each other. */
export async function rewriteSettled(app: App, file: TFile): Promise<void> {
  const active = activeFor(app)
  const copy = chatCopyPath(app, file.path)
  for (let other = active.get(copy); other !== undefined; other = active.get(copy)) await other
}

/** Keep the exact original and the proposed bytes before touching the transcript. */
export async function rewriteChat(
  app: App,
  file: TFile,
  content: string | CheckedAppend,
  check?: (previous: string) => void,
  expected?: string,
  retainPublication = false,
  beforeConfirmation?: () => Promise<void>
): Promise<string> {
  const activeCopies = activeFor(app)
  const path = file.path
  const copy = chatCopyPath(app, path)
  if (activeCopies.has(copy)) throw recoveryError()
  const release = holdCopy(activeCopies, copy)
  try {
    return await publishRewrite(
      app,
      file,
      path,
      copy,
      content,
      check,
      expected,
      retainPublication,
      beforeConfirmation
    )
  } finally {
    release()
  }
}

function* verifyRecoveryBytes(bytes: Uint8Array, journal: RewriteCopy): Generator<void, void> {
  const encoder = new TextEncoder()
  const buffer = new Uint8Array(128 * 1024)
  let offset = 0
  for (const text of [journal.preamble, ...journal.body]) {
    for (let start = 0; start < text.length; ) {
      const { read, written } = encoder.encodeInto(text.slice(start), buffer)
      if (/\p{Surrogate}/u.test(text.slice(start, start + read))) throw recoveryError()
      for (let i = 0; i < written; i++) if (bytes[offset + i] !== buffer[i]) throw recoveryError()
      start += read
      offset += written
      yield
    }
  }
  if (offset !== bytes.length) throw recoveryError()
}

// A protected append can already hold the original, the delta and the combined
// transcript. Avoid flattening another complete journal for the adapter and verifier.
async function writeRecoveryCopy(app: App, path: string, journal: RewriteCopy): Promise<void> {
  const { adapter } = app.vault
  const limit = 4 * 1024 * 1024
  const length = journal.body.reduce((size, text) => size + text.length, journal.preamble.length)
  const encoder = new TextEncoder()
  const encodedLength =
    encoder.encode(journal.preamble).length +
    journal.target.bytes +
    (journal.shared ? 0 : journal.original.bytes)
  if (encodedLength > limit && typeof adapter.appendBinary === 'function') {
    await adapter.write(path, journal.preamble)
    // Keep the journal in UTF-8 through the adapter. A single non-Latin
    // character otherwise widens the entire read-back in the renderer.
    const buffer = new Uint8Array(limit)
    let used = 0
    for (const part of journal.body) {
      for (let at = 0; at < part.length; ) {
        const { read, written } = encoder.encodeInto(part.slice(at), buffer.subarray(used))
        used += written
        at += read
        if (used === limit || at < part.length) {
          await adapter.appendBinary(
            path,
            used === limit ? buffer.buffer : buffer.slice(0, used).buffer
          )
          used = 0
        }
      }
    }
    if (used) await adapter.appendBinary(path, buffer.slice(0, used).buffer)
    const bytes = new Uint8Array(await adapter.readBinary(path))
    await finishChatWorkCooperatively(verifyRecoveryBytes(bytes, journal))
    return
  }
  if (encodedLength <= limit || typeof adapter.append !== 'function') {
    const raw = journal.raw
    await adapter.write(path, raw)
    if (!(await exactRewriteText(await adapter.read(path), raw))) throw recoveryError()
    return
  }
  await adapter.write(path, journal.preamble)
  const buffer = new Uint8Array(limit)
  for (const text of journal.body) {
    for (let start = 0; start < text.length; ) {
      const { read } = encoder.encodeInto(text.slice(start), buffer)
      await adapter.append(path, text.slice(start, start + read))
      start += read
    }
  }
  const recorded = await adapter.read(path)
  if (recorded.length !== length || !recorded.startsWith(journal.preamble)) throw recoveryError()
  await finishChatWorkCooperatively(
    (function* (): Generator<void, void> {
      let offset = journal.preamble.length
      for (const text of journal.body) {
        for (let start = 0; start < text.length; start += 128 * 1024) {
          const end = Math.min(start + 128 * 1024, text.length)
          if (recorded.slice(offset + start, offset + end) !== text.slice(start, end))
            throw recoveryError()
          yield
        }
        offset += text.length
      }
    })()
  )
}

async function publishRewrite(
  app: App,
  file: TFile,
  path: string,
  copy: string,
  content: string | CheckedAppend,
  check: ((previous: string) => void) | undefined,
  expected: string | undefined,
  retainPublication: boolean,
  beforeConfirmation?: () => Promise<void>
): Promise<string> {
  const { adapter } = app.vault
  const prior = typeof content === 'string' ? (expected ?? (await app.vault.read(file))) : undefined
  if (await adapter.exists(copy)) {
    await clearLeftCopy(app, file, copy)
    if (await adapter.exists(copy)) throw recoveryError()
  }
  const journal =
    typeof content === 'string'
      ? await encodeRewriteCopy(path, prior ?? '', content)
      : appendCopy(path, content.prior, content.next)
  try {
    const folder = copy.slice(0, copy.lastIndexOf('/'))
    if (!(await adapter.exists(folder))) await adapter.mkdir(folder)
    await writeRecoveryCopy(app, copy, journal)
  } catch (error) {
    if (await adapter.exists(copy)) await setAside(app, copy)
    throw error
  }

  let started = false
  try {
    await app.vault.process(file, (current) => {
      check?.(current)
      if (file.path !== path) throw recoveryError()
      if (typeof content === 'string') {
        if (current !== prior) throw recoveryError()
      } else if (!matchesPrefix(current, content.prior)) throw content.changed
      started = true
      return typeof content === 'string' ? content : current + content.data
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
  await beforeConfirmation?.()
  const recorded = await app.vault.read(file)
  if (
    typeof content === 'string'
      ? !(await exactRewriteText(recorded, content))
      : !matchesPrefix(recorded, content.next)
  )
    throw recoveryError()
  await adapter.remove(copy).catch(() => {})
  return recorded
}

function recoveryError() {
  return new UiError(uiMessage('streamBError.065c492383'))
}

async function setAside(app: App, copy: string): Promise<string> {
  console.debug('[Abele] Keeping the main chat and setting its recovery copy aside')
  const retained = `${copy}.${nanoid()}.retained`
  // Failure to move the copy must never make opening the main file fail.
  return app.vault.adapter.rename(copy, retained).then(
    () => retained,
    () => copy
  )
}

/**
 * A copy an earlier write could not settle must not refuse every write after it. It goes only
 * when the chat already holds all it was going to write; otherwise it is kept, set aside.
 */
async function clearLeftCopy(app: App, file: TFile, copy: string): Promise<void> {
  try {
    const journal = await decodeRewriteCopy(await app.vault.adapter.read(copy), file.path)
    const text = journal && (await app.vault.read(file))
    if (
      text?.startsWith(journal.targetText) &&
      (journal.shared || !addsTo(text, journal.originalText))
    ) {
      await app.vault.adapter.remove(copy)
      return
    }
  } catch (error) {
    console.debug('[Abele] Could not read a safety copy left by an earlier write', error)
  }
  await setAside(app, copy)
}

/**
 * Whether `text` is a whole chat log holding everything `than` does, and more messages. A line
 * cut short in `than` is still there in `text`, and says nothing against it.
 */
function holdsMore(text: string, than: string): boolean {
  if (text === than || !text.startsWith('{"v":')) return false
  const longer = parseChat(text)
  if (longer.version !== 2 || longer.torn || !longer.metadata) return false
  const shorter = parseChat(than)
  if (longer.damaged > shorter.damaged + (shorter.torn ? 1 : 0)) return false
  const ids = new Set(longer.messages.map((message) => message.id))
  return (
    longer.messages.length > shorter.messages.length &&
    longer.internalMessages.length >= shorter.internalMessages.length &&
    shorter.messages.every((message) => ids.has(message.id))
  )
}

/** Opening a chat never drops a turn: what an interrupted write was adding is brought back. */
async function settleOpenedCopy(
  app: App,
  file: TFile,
  path: string,
  copy: RewriteCopy,
  current: string
): Promise<string> {
  const { originalText, targetText } = copy
  const identity = await identifyMain(app, file, copy, current)
  if (
    (identity === 'torn' || (identity === 'complete' && current === originalText)) &&
    holdsMore(targetText, originalText)
  ) {
    await app.vault.process(file, (latest) => {
      if (latest !== current || file.path !== copy.path) throw recoveryError()
      return targetText
    })
    const restored = await app.vault.read(file)
    if (!(await exactRewriteText(restored, targetText))) throw recoveryError()
    console.warn(`[Abele] ${file.path}: finished a write that was interrupted`)
    await app.vault.adapter.remove(path).catch(() => {})
    return restored
  }
  if (identity === 'unknown') {
    const retained = await setAside(app, path)
    const lost = addsTo(current, originalText) || addsTo(current, targetText)
    if (lost) new Notice(t('chat.copyRetained', { chat: file.path, copy: retained }), 0)
    return current
  }
  // Putting the original back would take away what is in the chat now.
  if (identity === 'torn' && addsTo(originalText, current)) {
    await setAside(app, path)
    return current
  }
  // It cannot be finished, or is over, and may still be the only place of a message.
  const final = identity === 'torn' ? originalText : current
  const keep =
    (final !== targetText && addsTo(final, targetText)) ||
    (final !== originalText && !copy.shared && addsTo(final, originalText))
  return settleRewriteCopy(app, file, path, copy, current, true, keep)
}

/** Whether `text` has a message `current` does not. */
function addsTo(current: string, text: string): boolean {
  const known = new Set(parseChat(current).messages.map((message) => message.id))
  return parseChat(text).messages.some((message) => !known.has(message.id))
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
  allowRestore = true,
  keep = false
): Promise<string> {
  const identity = await identifyMain(app, file, copy, current)
  const finish = async () => {
    if (keep) await setAside(app, path)
    else await app.vault.adapter.remove(path).catch(() => {})
  }
  if (identity === 'complete') {
    await finish()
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
  await finish()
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
): Promise<ChatFileSnapshot> {
  const { content, parsed } = await readRecovered(app, file, validate)
  return { content, parsed: parsed ?? (await parseChatCooperatively(content)) }
}

/** The same read of a chat with a card at one of `paths`. Null, and not parsed, without one. */
export async function readChatWithCards(
  app: App,
  file: TFile,
  paths: ReadonlySet<string>
): Promise<ChatFileSnapshot | null> {
  const { content, parsed } = await readRecovered(app, file)
  if (!namesAny(content, CARD_FIELDS, paths)) return null
  return { content, parsed: parsed ?? (await parseChatCooperatively(content)) }
}

interface ChatFileSnapshot {
  content: string
  parsed: ParsedChat
}

/** Parsed only when a waiting copy had to be compared with the file. */
async function readRecovered(
  app: App,
  file: TFile,
  validate?: (content: string) => void
): Promise<{ content: string; parsed?: ParsedChat }> {
  let parsed: ParsedChat | undefined
  let parsedContent: string | undefined
  const content = await readChatText(
    app,
    file,
    (text, backup) => {
      const current = parseChat(text)
      const copy = parseChat(backup)
      const recover = recoverableChat(text, current, copy)
      parsed = recover ? copy : current
      parsedContent = recover ? backup : text
      return recover
    },
    validate
  )
  return { content, parsed: parsedContent === content ? parsed : undefined }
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
  const adapter = app.vault.adapter
  const copyPath = chatCopyPath(app, file.path)
  const activeCopies = activeFor(app)
  let recoveries = recoveriesByVault.get(app.vault)
  if (!recoveries) recoveriesByVault.set(app.vault, (recoveries = new Map()))
  const existingRecovery = recoveries.get(copyPath)
  const text = existingRecovery !== undefined ? await existingRecovery : await app.vault.read(file)
  if (existingRecovery !== undefined) {
    validate?.(text)
    return text
  }
  const exists = activeCopies.has(copyPath) || (await adapter.exists(copyPath))
  const pending = recoveries.get(copyPath)
  if (pending !== undefined) {
    const recovered = await pending
    validate?.(recovered)
    return recovered
  }
  if (!exists || activeCopies.has(copyPath)) {
    validate?.(text)
    return text
  }
  const release = holdCopy(activeCopies, copyPath)
  const recovery = recoverCopy(app, file, copyPath, recover, validate)
  recoveries.set(copyPath, recovery)
  try {
    return await recovery
  } finally {
    recoveries.delete(copyPath)
    release()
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
  const path = file.path
  const text = await app.vault.read(file)
  validate?.(text)
  if (!(await adapter.exists(copyPath))) return text
  const raw = await adapter.read(copyPath)
  const journal = await decodeRewriteCopy(raw, file.path)
  if (journal === null) {
    await setAside(app, copyPath)
    return text
  }
  if (journal) return settleOpenedCopy(app, file, copyPath, journal, text)
  const cut = raw.indexOf('\n')
  const sameFile = cut !== -1 && raw.slice(0, cut) === path
  if (!sameFile) {
    await setAside(app, copyPath)
    return text
  }
  const content = raw.slice(cut + 1)
  if (!recover(text, content)) {
    await setAside(app, copyPath)
    return text
  }
  const changed = recoveryError()
  let latest = text
  try {
    await app.vault.process(file, (current) => {
      latest = current
      if (current !== text || file.path !== path) throw changed
      return content
    })
  } catch (error) {
    if (error !== changed) throw error
    await setAside(app, copyPath)
    validate?.(latest)
    return latest
  }
  if (!(await exactRewriteText(await app.vault.read(file), content))) throw recoveryError()
  console.warn(`[Abele] ${file.path}: a rewrite was cut short, restored from its copy`)
  await adapter.remove(copyPath)
  return content
}
