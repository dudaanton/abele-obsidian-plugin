/**
 * A chat never loses what was said in it, whatever happens to its file and in whatever order.
 *
 * `CHAT_CHAOS_SEEDS=2000 CHAT_CHAOS_FROM=1` runs more seeds than the suite does; a failing one is
 * reported with the fewest steps that still go wrong.
 */
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { attempt, runOf, smallest, type Run } from '../helpers/chatChaos'

vi.mock('@/ai/client/OpenAIClient', async () => ({
  OpenAIClient: (await import('../helpers/chatChaosModel')).ScriptedClient,
}))
vi.mock('@/ai/chatReadPolicy', async (original) => {
  const { phoneLimits } = await import('../helpers/chatChaosModel')
  type Sized = { stat: { size: number } }
  return {
    ...(await original<object>()),
    pageOpenChat: (file: Sized) => phoneLimits.phone && file.stat.size > phoneLimits.page,
    deferChat: (file: Sized) => phoneLimits.phone && file.stat.size > phoneLimits.defer,
  }
})

const from = Number(process.env.CHAT_CHAOS_FROM ?? 1)
const count = Number(process.env.CHAT_CHAOS_SEEDS ?? 30)

const phone = { phone: true, turns: 40, padding: 120_000 }

describe('a chat and its file, through anything', () => {
  it.each<[string, Run]>([
    [
      'cut short on a phone',
      {
        ...phone,
        steps: [
          ['send', 399748],
          ['removed', 637139],
          ['back', 13633],
          ['foreign', 983608],
          ['foreign', 512046],
          ['removed', 947320],
          ['truncated', 533942],
        ],
      },
    ],
    [
      'removed on a phone',
      {
        ...phone,
        steps: [
          ['leftover', 147874],
          ['send', 681618],
          ['removed', 288045],
          ['removed', 633622],
        ],
      },
    ],
  ])('makes the separate file whole again when it is %s', async (_name, run) => {
    expect(await attempt(run)).toBeNull()
  })

  it('gives back what a version put there right after its own write lacks', async () => {
    const steps: Run['steps'] = [
      ['slow', 517855],
      ['older', 997748],
      ['send', 617736],
      ['foreign', 269445],
    ]
    expect(await attempt({ steps, padding: 80_000, native: true })).toBeNull()
  })

  it('does not close on a message sent while the last save was being written', async () => {
    const steps: Run['steps'] = [
      ['slow', 446631],
      ['tool', 633609],
      ['compact', 146011],
      ['ask', 340595],
      ['close', 708496],
    ]
    expect(await attempt({ steps, padding: 80_000 })).toBeNull()
  })

  it(`loses, doubles and reorders nothing (seeds ${from} to ${from + count - 1})`, async () => {
    const failures: string[] = []
    for (let seed = from; seed < from + count; seed++) {
      const run = runOf(seed)
      if (!(await attempt(run))) continue
      const least = await smallest(run)
      failures.push(`seed ${seed}: ${await attempt(least)}\n  ${JSON.stringify(least)}`)
      if (failures.length >= Number(process.env.CHAT_CHAOS_FAILURES ?? 1)) break
    }
    expect(failures.join('\n')).toBe('')
  }, 600_000)
})
