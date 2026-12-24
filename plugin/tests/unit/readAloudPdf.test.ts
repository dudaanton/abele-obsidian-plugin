/** Reading a PDF aloud (`src/reader/readAloud.ts`): pages without text are not turned to. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Notice } from 'obsidian'
import { ReadAloud } from '@/reader/readAloud'
import { readerTestHooks } from '@/reader/viewType'
import type { SpeechLike } from '@/reader/narrator'

const spoken: string[] = []

beforeEach(() => {
  spoken.length = 0
  Notice.shown.length = 0
  const speech: SpeechLike = {
    speak: (u) => spoken.push(u.text),
    cancel: () => {},
    pause: () => {},
    resume: () => {},
    getVoices: () => [],
  }
  readerTestHooks.speech = { speech, make: (text) => ({ text }) as SpeechSynthesisUtterance }
})
afterEach(() => {
  readerTestHooks.speech = null
})

/** A PDF whose pages have these words, open at its first. */
function open(texts: string[]) {
  let index = 0
  const docs = texts.map((text) => {
    const doc = document.implementation.createHTMLDocument('')
    const layer = doc.body.appendChild(doc.createElement('div'))
    layer.className = 'textLayer'
    if (text) layer.appendChild(doc.createElement('span')).textContent = text
    return doc
  })
  const engine = {
    book: { sections: texts.map(() => ({})), pageText: vi.fn(async (i: number) => texts[i]) },
    renderer: {
      get index() {
        return index
      },
      getContents: () => [{ doc: docs[index], index }],
    },
    goTo: vi.fn(async (to: number) => void (index = to)),
  }
  const reading = new ReadAloud(
    engine as never,
    () => undefined,
    document.body,
    () => ({ voice: '', rate: 1 }),
    () => {}
  )
  return { engine, reading }
}

it('goes straight to the next page with text', async () => {
  const { engine, reading } = open(['', '', '', 'Words at last.'])
  await reading.narrator.play()
  expect(engine.goTo.mock.calls).toEqual([[3]])
  expect(spoken).toEqual(['Words at last.'])
  expect(Notice.shown).toEqual([])
  reading.stop()
})

it('says there is no text in a scan, and stays on its page', async () => {
  const { engine, reading } = open(['', '', ''])
  await reading.narrator.play()
  expect(engine.goTo).not.toHaveBeenCalled()
  expect(Notice.shown).toEqual(['There is no text to read aloud from here on.'])
})

it('stops looking for text when it is stopped', async () => {
  const { engine, reading } = open(['', '', '', 'Words.'])
  engine.book.pageText.mockImplementationOnce(async () => (reading.stop(), ''))
  await reading.narrator.play()
  expect(engine.book.pageText).toHaveBeenCalledTimes(1)
  expect(engine.goTo).not.toHaveBeenCalled()
  expect(spoken).toEqual([])
  expect(Notice.shown).toEqual([])
})
