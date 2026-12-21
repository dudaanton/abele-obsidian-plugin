import { UiError, uiMessage } from '@/i18n/streamBErrors'
/**
 * A chat file rewritten whole so that a crash at any moment leaves one whole copy of it.
 *
 * Obsidian writes a file by emptying it and then writing it a piece at a time, each piece
 * waiting its turn on the main thread. A long chat is several pieces, and an app that hangs
 * between two of them and is killed leaves the file empty or cut short — measured: a 6MB write
 * killed while the thread was busy left 0 bytes, or exactly 5MB. So the new content goes to a
 * copy in the plugin's folder first, the file second, and the copy is dropped only once the
 * file is whole. Reading the chat puts the copy back when it finds the file torn. Checked
 * owner changes instead keep the prior committed conversation until their write succeeds.
 *
 * The copy is this device's alone: it covers a write this device was making, nothing more.
 */
import type { App, TFile } from 'obsidian'
import { parseChat, parseChatCooperatively, serializeChat, type ParsedChat } from './ChatLog'

/** Where a chat's copy sits while it is rewritten: named for its path, out of the vault's sight. */
export function chatCopyPath(app: App, chatPath: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < chatPath.length; i++) {
    hash = Math.imul(hash ^ chatPath.charCodeAt(i), 0x01000193)
  }
  const name = (hash >>> 0).toString(16).padStart(8, '0')
  return `${app.vault.configDir}/plugins/abele/chat-backups/${name}.abchat`
}

/**
 * Replaces the file's content, by way of a copy. The copy's first line names the chat.
 * An optional check runs inside vault.process, retaining its external-change guard. Checked
 * writes require a copy of the previously committed chat and roll back a returned I/O failure;
 * a crash leaves that same committed conversation for readChat to recover on reopen.
 */
export async function rewriteChat(
  app: App,
  file: TFile,
  content: string,
  check?: (previous: string) => void,
  expected?: string,
  /** A journaled annotation settles acknowledgement by operation evidence, not rollback. */
  retainPublication = false,
  /** An intact prior transcript already verified by the owning writer. */
  intactPrior?: string,
  verifyCompaction = false
): Promise<void> {
  const adapter = app.vault.adapter
  const copy = chatCopyPath(app, file.path)
  // A checked owner change is not committed until process succeeds. Its recovery copy must
  // not apply an unchecked or failed annotation, including a crash before its guard runs.
  const prior = intactPrior ?? (check ? await app.vault.read(file) : undefined)
  const parsedPrior = prior === undefined || intactPrior !== undefined ? null : parseChat(prior)
  // A checked edit must not replace a recovery copy with torn main-file bytes and then
  // delete it if its guard rejects the edit. Only an ordinary open may recover that copy.
  if (
    (intactPrior !== undefined ||
      (prior !== undefined && parsedPrior && tornChat(prior, parsedPrior))) &&
    (await adapter.exists(copy))
  )
    throw new UiError(uiMessage('streamBError.2b71f61299'))
  // A readable log may still have an earlier torn append. Copying those damaged bytes
  // would make readChat reject the only backup after this rewrite truncates the main file.
  // Retain the recognised prior state as a whole v2 snapshot, never the proposed annotation.
  const copyContent =
    parsedPrior?.metadata &&
    (parsedPrior.version === 1 || parsedPrior.torn || parsedPrior.damaged > 0)
      ? serializeChat({ ...parsedPrior, metadata: parsedPrior.metadata })
      : (prior ?? content)
  let copied = false
  try {
    const folder = copy.slice(0, copy.lastIndexOf('/'))
    if (!(await adapter.exists(folder))) await adapter.mkdir(folder)
    const header = verifyCompaction ? `compaction ${copyContent.length} ${content.length}\n` : ''
    const backup = `${file.path}\n${header}${copyContent}`
    await adapter.write(copy, backup)
    if (verifyCompaction && (await adapter.read(copy)) !== backup)
      throw new UiError(uiMessage('streamBError.2b71f61299'))
    copied = true
  } catch (err) {
    // An explicit owner change must not risk the conversation if its copy cannot be kept.
    if (verifyCompaction) {
      // The main file is untouched. Remove only the incomplete copy from this attempt.
      await adapter.remove(copy).catch(() => {})
      throw err
    }
    if (check) throw err
    // The ordinary writer retains its existing best-effort behavior.
    console.warn('[Abele] Could not keep a copy of a chat being rewritten', err)
  }
  let previous: string | undefined
  let writeStarted = false
  try {
    if (check || expected !== undefined)
      await app.vault.process(file, (current) => {
        if (expected !== undefined && current !== expected)
          throw new UiError(uiMessage('streamBError.065c492383'))
        check?.(current)
        if (check) previous = current
        writeStarted = true
        return content
      })
    else await app.vault.modify(file, content)
  } catch (err) {
    if (previous !== undefined && !retainPublication) {
      // The write may have emptied or truncated the chat. Restore the committed conversation
      // while its already-durable copy stays untouched, even if restoration also fails.
      // Encode a legacy snapshot as v2, matching its recoverable rollback copy.
      const parsed = intactPrior === undefined ? parseChat(previous) : null
      const restore = parsed?.metadata
        ? serializeChat({ ...parsed, metadata: parsed.metadata })
        : previous
      try {
        await app.vault.modify(file, restore)
        try {
          await adapter.remove(copy)
        } catch {
          // A whole file wins over its leftover copy on the next read.
        }
      } catch (recoveryError) {
        console.error('[Abele] Could not restore a failed checked chat rewrite', recoveryError)
        // The restoration copy remains for readChat; the session must reconcile its writer.
      }
    } else if ((check || expected !== undefined) && !writeStarted && copied) {
      // A rejected guard (or a failure before process ran) did not touch the chat.
      try {
        await adapter.remove(copy)
      } catch {
        // The unchanged whole chat remains authoritative on the next read.
      }
    }
    throw err
  }
  if (!copied) return
  // A resolved host write can still leave a valid-looking prefix. Keep the prior
  // transcript available until the entire replacement is independently confirmed.
  if (verifyCompaction && (await app.vault.read(file)) !== content)
    throw new UiError(uiMessage('streamBError.065c492383'))
  try {
    await adapter.remove(copy)
  } catch {
    // Left behind beside a whole file, the copy is dropped by the next read, which finds
    // nothing torn to restore.
  }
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

function compactionCopy(raw: string, start: number, current: string) {
  if (!raw.startsWith('compaction ', start)) return undefined
  const end = raw.indexOf('\n', start)
  const lengths = /^compaction (\d+) (\d+)$/.exec(raw.slice(start, end))
  const previous = raw.slice(end + 1)
  if (end < 0 || !lengths || previous.length !== Number(lengths[1]))
    throw new UiError(uiMessage('streamBError.2b71f61299'))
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
  const cut = raw.indexOf('\n')
  if (cut === -1 || raw.slice(0, cut) !== file.path) return current
  const compaction = compactionCopy(raw, cut + 1, text)
  if (compaction) return compaction.incomplete ? parseChat(compaction.previous) : current
  if (!tornChat(text, current)) return current
  const copy = parseChat(raw.slice(cut + 1))
  return recoverableChat(text, current, copy) ? copy : current
}

/**
 * The chat, from its file or from the copy a rewrite left behind — whichever holds it whole.
 *
 * A copy exists only while a rewrite is under way, so finding one means the app stopped in the
 * middle. Which half it stopped in decides: a copy that is whole, beside a file that is torn or
 * empty, is the rewrite that did not finish; anything else is a copy cut short — the file was
 * not touched yet — or one that outlived a rewrite that did finish.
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
  if (!(await adapter.exists(copyPath))) return text
  const raw = await adapter.read(copyPath)
  const cut = raw.indexOf('\n')
  const sameFile = cut !== -1 && raw.slice(0, cut) === file.path
  const compaction = sameFile ? compactionCopy(raw, cut + 1, text) : undefined
  const content = compaction?.previous ?? raw.slice(cut + 1)
  if (!sameFile || !(compaction ? compaction.incomplete : recover(text, content))) {
    await adapter.remove(copyPath)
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
  } else await app.vault.modify(file, content)
  await adapter.remove(copyPath)
  return content
}
