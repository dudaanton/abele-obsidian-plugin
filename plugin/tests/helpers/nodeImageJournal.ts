import type { JournalEvent } from '@abele/channel-protocol'

/** A portable, non-executing conversation for both the browser probe and schema checks. */
export function nodeImageJournal(first: JournalEvent, paths: string[]): JournalEvent[] {
  const events = [first]
  const scope = { run_id: 'sample-process', runtime_generation: 1 }
  const append = (type: string, data: Record<string, unknown>) =>
    events.push({
      kind: 'event',
      node_id: first.node_id,
      stream_id: first.stream_id,
      seq: events.length + 1,
      type,
      data,
      actor: { kind: 'node' },
      at: new Date().toISOString(),
    })
  for (let i = 0; i < 180; i++) {
    const turn = 'sample-turn-' + i,
      input = 'sample-input-' + i
    append('input.accepted', { input_id: input, text: 'Sample question ' + i })
    append('turn.started', { run_id: scope.run_id, turn_id: turn, trigger: 'input' })
    const content =
      i === 0
        ? '![First](' + paths[0] + ')'
        : i === 90
          ? '![Second](' + paths[1] + ')'
          : 'Sample conversation text. '.repeat(30)
    append('pi.message.final', {
      ...scope,
      message_id: 'sample-answer-' + i,
      message: { role: 'assistant', content: [{ type: 'text', text: content }] },
    })
    if (i === 179) {
      append('pi.tool.call', {
        ...scope,
        tool_use_id: 'sample-image-read',
        name: 'read',
        input: { path: paths[2] },
      })
      append('pi.tool.result', {
        ...scope,
        tool_use_id: 'sample-image-read',
        result: 'Read sample picture',
      })
    }
    append('turn.completed', {
      run_id: scope.run_id,
      turn_id: turn,
      input_ids: [input],
      outcome: 'success',
      subtype: 'success',
      num_turns: 1,
      duration_ms: 10,
      total_cost_usd: 0,
      terminal_reason: null,
    })
  }
  return events
}
