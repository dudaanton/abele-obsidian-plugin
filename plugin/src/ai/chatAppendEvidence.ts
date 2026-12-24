import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import type { ChatPrefix } from './chatRewriteIdentity'

/** What an interrupted append leaves to compare a file with, instead of a second transcript. */
export interface PendingAppend {
  chars: number
  source: string
  data: string
  history: Map<string, string[]>
  counts: Map<string, number>
}

function* prefixLines(parts: string[]) {
  let carry = ''
  for (const part of parts) {
    let start = 0
    for (let end = part.indexOf('\n'); end >= 0; end = part.indexOf('\n', start)) {
      yield carry + part.slice(start, end)
      carry = ''
      start = end + 1
    }
    carry += part.slice(start)
  }
  if (carry) yield carry
}

export function recordId(line: string): string | undefined {
  if (!line.startsWith('{"k":"msg"')) return
  try {
    return JSON.parse(line).id
  } catch {
    throw new UiError(uiMessage('streamBError.0550ea75bd'))
  }
}

/** The same where an unreadable line is only that: whatever it was, nobody can read it back. */
export function readableId(line: string): string | undefined {
  try {
    return recordId(line)
  } catch {
    return undefined
  }
}

const fingerprint = (line: string) => bytesToHex(sha256(new TextEncoder().encode(line)))

// Only a failed native write needs historical evidence. Keep counts for
// repeated internal records and ordered fingerprints for affected message IDs,
// so an uncertain writer cannot pin a second transcript after eviction.
export function* pendingAppend(
  prefix: Pick<ChatPrefix, 'parts' | 'chars'>,
  source: string,
  data: string
): Generator<void, PendingAppend> {
  const history = new Map<string, string[]>()
  const counts = new Map<string, number>()
  for (const line of data.split('\n')) {
    const id = recordId(line)
    if (id) history.set(id, [])
    else if (line) counts.set(line, 0)
  }
  for (const line of prefixLines(prefix.parts)) {
    yield
    const id = recordId(line)
    if (id) history.get(id)?.push(fingerprint(line))
    else if (counts.has(line)) counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  return { chars: prefix.chars, source, data, history, counts }
}

// Compare the raw history before consulting the last-wins projection. An
// unrelated edit can move every offset, including the end of our old prefix.
export function* reconcileAttempt(
  attempt: PendingAppend,
  content: string,
  known: boolean
): Generator<void, Map<string, number>> {
  const records = new Map<string, number>()
  const intended = new Set(attempt.data.split('\n'))
  const positions = new Map<string, number>()
  const counts = new Map(attempt.counts)
  for (const line of prefixLines([known ? content.slice(attempt.chars) : content])) {
    yield
    if (!line) continue
    const id = recordId(line)
    const prior = id && attempt.history.get(id)
    if (id && prior) {
      const index = positions.get(id) ?? 0
      if (!known && index < prior.length) {
        if (prior[index] !== fingerprint(line))
          throw new UiError(uiMessage('streamBError.0550ea75bd'))
        positions.set(id, index + 1)
        continue
      }
      if (!intended.has(line)) throw new UiError(uiMessage('streamBError.0550ea75bd'))
    } else if (!known) {
      if (!intended.has(line)) continue
      const old = counts.get(line) ?? 0
      if (old) {
        counts.set(line, old - 1)
        continue
      }
    }
    records.set(line, (records.get(line) ?? 0) + 1)
  }
  if (!known)
    for (const [id, lines] of attempt.history)
      if ((positions.get(id) ?? 0) !== lines.length)
        throw new UiError(uiMessage('streamBError.0550ea75bd'))
  return records
}
