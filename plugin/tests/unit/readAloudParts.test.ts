/** Reading aloud goes past a part of the book that has no page of its own. */
import { afterEach, expect, it, vi } from 'vitest'
import { ReadAloud } from '@/reader/readAloud'
import { readerTestHooks } from '@/reader/viewType'

const SENTENCES = ['Words of the first part.', null, null, 'Words after the empty ones.']

const setUp = (parts: (string | null)[]) => {
  const spoken: SpeechSynthesisUtterance[] = []
  readerTestHooks.speech = {
    speech: {
      speak: (u: SpeechSynthesisUtterance) => void spoken.push(u),
      cancel: () => {},
      pause: () => {},
      resume: () => {},
      getVoices: () => [],
    },
    make: (text: string) => ({ text }) as SpeechSynthesisUtterance,
  } as unknown as typeof readerTestHooks.speech
  const docs = parts.map((text) =>
    new DOMParser().parseFromString(`<p>${text ?? ''}</p>`, 'text/html')
  )
  let index = 0
  const went: number[] = []
  const engine = {
    book: { sections: parts.map((text) => (text === null ? {} : { load: () => '' })) },
    lastLocation: null,
    renderer: {
      get index() {
        return index
      },
      getContents: () => [{ doc: docs[index], index }],
    },
    goTo: async (to: number) => {
      went.push(to)
      if (parts[to] !== null) index = to
    },
  }
  const aloud = new ReadAloud(
    engine as unknown as ConstructorParameters<typeof ReadAloud>[0],
    () => undefined,
    document.body,
    () => ({ voice: '', rate: 1 }),
    () => {}
  )
  return { aloud, spoken, went }
}

afterEach(() => void (readerTestHooks.speech = undefined as never))

it('reads on after parts with nothing in them', async () => {
  const { aloud, spoken, went } = setUp(SENTENCES)
  await aloud.narrator!.play()
  expect(spoken[0].text).toContain('first part')
  spoken[0].onend?.(new Event('end') as SpeechSynthesisEvent)
  await vi.waitFor(() => expect(spoken).toHaveLength(2))
  expect(spoken[1].text).toContain('after the empty ones')
  expect(went).toEqual([3])
})

it('ends with the book when only empty parts are left', async () => {
  const { aloud, spoken, went } = setUp([SENTENCES[0], null])
  await aloud.narrator!.play()
  spoken[0].onend?.(new Event('end') as SpeechSynthesisEvent)
  await vi.waitFor(() => expect(aloud.narrator!.state).toBe('idle'))
  expect(went).toEqual([])
})
