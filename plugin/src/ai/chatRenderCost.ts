import type { ChatMessage } from './types'
import { chatBlocks, ownLine, type ChatBlock } from './toolRuns'
import { toolFilePaths } from './toolFiles'
import { toolImage } from './chatArtifacts'
import { computed } from 'vue'

/** Locate the complete group containing a row, without indexing unrelated earlier turns. */
function groupBounds(messages: readonly ChatMessage[], index: number) {
  let call = index
  while (call >= 0 && messages[call].role === 'tool-result') call--
  const member = (at: number) =>
    at >= 0 &&
    at < messages.length &&
    messages[at].role === 'tool-call' &&
    !ownLine(messages[at]) &&
    messages[at].nodeTurnId === messages[call]?.nodeTurnId
  if (!member(call)) return { start: index, end: index + 1 }
  let start = call
  for (let at = call - 1; at >= 0; ) {
    while (at >= 0 && messages[at].role === 'tool-result') at--
    if (!member(at)) break
    start = at--
  }
  let end = index + 1
  while (end < messages.length && (messages[end].role === 'tool-result' || member(end))) end++
  return { start, end }
}

/** Budget mounted rows and their bookkeeping; folded calls still require reactive processing. */
export function chatRenderCost(
  messages: readonly ChatMessage[],
  open: (run: Extract<ChatBlock, { kind: 'run' }>) => boolean
) {
  const makeGroup = (index: number) =>
    computed(() => {
      const { start, end } = groupBounds(messages, Math.min(index, messages.length - 1))
      const block = chatBlocks(messages.slice(start, end))[0]
      return {
        start,
        end,
        block,
        cost:
          block.kind === 'message'
            ? undefined
            : computed(() => {
                const paths = new Set(block.calls.flatMap(toolFilePaths))
                const compact =
                  !open(block) &&
                  paths.size <= 1 &&
                  !block.calls.some(
                    (call) => toolImage(call) || call.nodeTurnId || call.nodeAccessRefusal
                  )
                // Budget up to three call rows and the summary without computing their contents.
                const foldedRows = Math.min(4, block.calls.length)
                return {
                  header: compact ? Math.max(foldedRows, 1 + paths.size) : 1,
                  weight: compact ? 0 : 1,
                }
              }),
      }
    })
  const groups = new Map<number, ReturnType<typeof makeGroup>>()
  const groupAt = (index: number) => {
    const cached = groups.get(index)?.value
    if (cached && index >= cached.start && index < cached.end) return cached
    // A changed role, splice or group boundary can split a previously cached range.
    const entry = makeGroup(index)
    const group = entry.value
    for (let at = group.start; at < group.end; at++) groups.set(at, entry)
    return group
  }
  const cost = (start: number, end: number, ceiling = Infinity) => {
    if (end <= start) return 0
    // Sharing a preview saves DOM rows, but not grouping, summaries and reactive access.
    // Bound a 30-row page to 600 source messages, then let viewport filling request more.
    const bookkeeping = (end - start) / 20
    if (bookkeeping > ceiling) return bookkeeping
    let total = 0
    // A window search only needs to know whether its budget is exceeded. Walk from the
    // recent end so a long candidate never evaluates all of the hidden earlier history.
    for (let at = end - 1; at >= start; ) {
      const group = groupAt(at)
      const { header, weight } = group.cost?.value ?? { header: 0, weight: 1 }
      total += header + weight * (Math.min(end, group.end) - Math.max(start, group.start))
      if (total > ceiling) break
      at = group.start - 1
    }
    return Math.max(total, bookkeeping)
  }
  const runAt = (index: number) => {
    if (index < 0 || index >= messages.length) return undefined
    const block = groupAt(index).block
    return block.kind === 'run' ? block : undefined
  }
  return Object.assign(cost, {
    runAt,
    runFor(message: ChatMessage) {
      return runAt(messages.lastIndexOf(message))
    },
  })
}
