/**
 * A chat never loses what was said in it, whatever happens to its file and in whatever order.
 *
 * Set ABELE_CHAT_CHAOS_SEEDS and ABELE_CHAT_CHAOS_FROM to sweep a range. Set
 * ABELE_CHAT_CHAOS_BATCH to divide it into individually reported batches.
 * A failing seed is reported with the fewest steps that still go wrong.
 */
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { ChatChaos, attempt, runOf, smallest, type Run } from '../helpers/chatChaos'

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

/** Also read with `VITEST_` before it, which is passed on where the tests run somewhere else. */
const setting = (name: string, otherwise: number) =>
  Number(
    process.env[name] ?? process.env[`VITEST_${name}`] ?? process.env[`ABELE_${name}`] ?? otherwise
  )
const from = setting('CHAT_CHAOS_FROM', 1)
const count = setting('CHAT_CHAOS_SEEDS', 30)
const batch = setting('CHAT_CHAOS_BATCH', count || 1)
const ranges = Array.from({ length: Math.ceil(count / batch) }, (_, index) => {
  const first = from + index * batch
  return [first, Math.min(first + batch - 1, from + count - 1)] as const
})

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

  it('opens a long chat whose last write was interrupted so that it can be saved again', async () => {
    const steps: Run['steps'] = [
      ['ask', 746057],
      ['slow', 465498],
      ['queue', 530126],
      ['reload', 612044],
      ['cut', 442555],
    ]
    expect(await attempt({ steps, padding: 80_000 })).toBeNull()
  })

  it('does not wait with a message an older version of the file lists and a tab has sent', async () => {
    const steps: Run['steps'] = [
      ['killed', 298161],
      ['queue', 849825],
      ['refused', 648288],
      ['letGo', 299122],
      ['older', 179235],
      ['open', 622414],
    ]
    expect(await attempt({ ...phone, steps })).toBeNull()
  })

  it('writes one row once when a long phone chat is renamed during a save', async () => {
    const steps: Run['steps'] = [
      ['slow', 323291],
      ['ask', 494427],
      ['rename', 952582],
      ['tool', 444724],
      ['close', 101172],
    ]
    expect(await attempt({ ...phone, steps })).toBeNull()
  })

  it('sends a waiting message once when a closed tab kept the chat in a separate file', async () => {
    const steps: Run['steps'] = [
      ['open', 622401],
      ['queue', 467633],
      ['close', 640899],
      ['open', 620329],
      ['queue', 574887],
    ]
    expect(await attempt({ ...phone, padding: 60_000, steps })).toBeNull()
  })

  it('takes an append back while another tab is rewriting the same file', async () => {
    const steps: Run['steps'] = [
      ['slow', 847900],
      ['edit', 281581],
      ['tool', 194262],
      ['remade', 472960],
      ['open', 763458],
      ['open', 487741],
      ['mark', 464960],
      ['truncated', 600660],
      ['foreign', 441888],
    ]
    expect(await attempt({ steps })).toBeNull()
  })

  it('writes what was still to be written once a file that went away is back', async () => {
    const steps: Run['steps'] = [
      ['refuse', 842133],
      ['ask', 452470],
      ['removed', 420359],
      ['back', 535801],
    ]
    expect(await attempt({ steps })).toBeNull()
  })

  it('does not keep its pages for a version that took the place of its write', async () => {
    const steps: Run['steps'] = [
      ['mark', 427619],
      ['same', 384435],
      ['killed', 976703],
      ['ask', 729501],
    ]
    expect(await attempt({ steps, padding: 80_000 })).toBeNull()
  })

  it('settles a write that was cut short before showing a chat from its pages', async () => {
    const steps: Run['steps'] = [
      ['ask', 295691],
      ['killed', 997868],
      ['tool', 859606],
      ['cut', 605413],
    ]
    expect(await attempt({ steps, padding: 80_000 })).toBeNull()
  })

  it('looks at a separate file that was replaced while it was being made', async () => {
    const steps: Run['steps'] = [
      ['remade', 947082],
      ['send', 912989],
      ['same', 469537],
      ['send', 468003],
    ]
    expect(await attempt({ steps })).toBeNull()
  })

  it('counts a remote send once when its row is later included as history', async () => {
    const steps: Run['steps'] = [
      ['queue', 987264],
      ['hold', 456549],
      ['truncated', 711872],
      ['killed', 882523],
      ['sentAway', 21203],
      ['send', 50255],
    ]
    expect(await attempt({ steps })).toBeNull()
  })

  it('remembers a remote send observed before its file is removed', async () => {
    const steps: Run['steps'] = [
      ['queue', 694643],
      ['ask', 767674],
      ['sentAway', 604599],
      ['removed', 446663],
    ]
    expect(await attempt({ steps })).toBeNull()
  })

  it('keeps saving a phone recovery file that grows through its own appends', async () => {
    const steps: Run['steps'] = [
      ['queue', 400184],
      ['foreign', 990007],
      ['markFailed', 502001],
      ['hold', 276933],
      ['killed', 894515],
      ['truncated', 31694],
      ['edit', 747343],
      ['tool', 701247],
      ['tool', 631278],
      ['hold', 549475],
    ]
    expect(await attempt({ ...phone, steps })).toBeNull()
  })

  it.each(ranges)(
    'loses, doubles and reorders nothing (seeds %i to %i)',
    async (first, last) => {
      const failures: string[] = []
      for (let seed = first; seed <= last; seed++) {
        const run = runOf(seed)
        if (!(await attempt(run))) continue
        const least = await smallest(run)
        failures.push(`seed ${seed}: ${await attempt(least)}\n  ${JSON.stringify(least)}`)
        if (failures.length >= setting('CHAT_CHAOS_FAILURES', 1)) break
      }
      expect(failures.join('\n')).toBe('')
    },
    600_000
  )
})

describe('metadata edited in two sessions', () => {
  it.each(ranges)(
    'preserves independent edits (seeds %i to %i)',
    async (first, last) => {
      for (let seed = first; seed <= last; seed++) {
        const harness = new ChatChaos({ steps: [], padding: seed % 2 ? 80_000 : 0 })
        try {
          await harness.start()
          await harness.metadataStory(seed)
          await harness.accessIntentStory(seed)
        } finally {
          await harness.end()
        }
      }
    },
    600_000
  )
})

describe('device-owned waiting messages', () => {
  it.each(Array.from({ length: 30 }, (_, index) => index + 1))(
    'preserves queue evidence through reordered peer revisions (%i)',
    async (seed) => {
      const harness = new ChatChaos({ steps: [], phone: seed % 2 === 0 })
      try {
        await harness.start()
        await harness.queueOwnershipStory(seed)
      } finally {
        await harness.end()
      }
    }
  )
})

describe('independent queue devices', () => {
  it.each(ranges)(
    'runs seeds %i through %i',
    async (first, last) => {
      const failures: string[] = []
      for (let seed = first; seed <= last; seed++) {
        try {
          await ChatChaos.independentQueueStory(seed, setting('CHAT_QUEUE_SAMPLE_CRASH', 0) === 1)
        } catch (error) {
          failures.push(String(error))
        }
      }
      expect(failures.join('\n')).toBe('')
    },
    600_000
  )
})

it.each([601, 602, 603])('retains queue settlement across revisions (seed %i)', async (seed) => {
  const { mergeQueueForWrite } = await import('@/ai/queueWithdrawals')
  const metadata = { type: 'abele-chat' as const }
  const original = { id: 'sample-original', content: 'Sample', ownerDeviceId: 'sample-peer' }
  const wake = {
    id: 'sample-wake',
    content: 'Sample wake',
    delegationWake: { sessionId: 'sample-session', generation: 1, stopEpoch: 0 },
  }
  if (seed === 602) {
    const reopened = mergeQueueForWrite(
      metadata,
      {
        ...metadata,
        queuedMessages: [{ ...original, id: 'sample-replacement', replacesQueueId: original.id }],
        withdrawnQueue: [
          { id: original.id, at: Date.now() - 31 * 86400000 },
          ...Array.from({ length: 201 }, (_, index) => ({
            id: 'sample-newer-' + index,
            at: Date.now(),
          })),
        ],
      },
      () => false,
      undefined
    )
    expect(reopened.withdrawnQueue?.map(({ id }) => id)).toContain(original.id)
    return
  }
  const queuedMessages =
    seed === 603
      ? [wake]
      : Array.from({ length: 201 + (seed % 3) }, (_, index) => ({
          ...original,
          id: 'sample-stopped-' + index,
        }))
  const disk = { ...metadata, queuedMessages }
  const settled = new Set(queuedMessages.map(({ id }) => id))
  const removed = mergeQueueForWrite(metadata, disk, () => false, settled)
  const replay = mergeQueueForWrite({ ...metadata, ...removed }, disk, () => false, undefined)
  expect(replay.queuedMessages).toBeUndefined()
  expect(replay.withdrawnQueue).toHaveLength(queuedMessages.length)
})
