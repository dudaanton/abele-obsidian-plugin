import { afterEach, describe, expect, it, vi } from 'vitest'
import { shallowReactive } from 'vue'
import { Notice, type TFile } from 'obsidian'
import { DocxView } from '@/word/DocxView'
import { openDocx } from '@/word/package'
import { useVault } from '../helpers/testEnv'
import { paragraph, sampleDocx } from '../fixtures/docx/sampleDocx'

/**
 * Orders of typing, pressing Enter and clicking about while saves are held back, through the real
 * save. Whatever the order, every typed character is in the file once and in its place.
 */
type Step =
  /** Presses a paragraph, by the number it has on the page then, and puts the caret there, or at its end. */
  | ['click', number, number?]
  | ['type', string]
  | ['enter']
  | ['escape']
  /** Lets one held write through, or all of them until nothing is left to save. */
  | ['save']
  | ['saveAll']
  /** The next held write is refused; `refuse` does nothing when there is none. */
  | ['fail']
  | ['refuse']
  /** The arrow keys: moves the caret by so many letters, or chooses that many with Shift. */
  | ['move', number]
  | ['choose', number]

const views: DocxView[] = []
afterEach(() => {
  for (const view of views.splice(0)) view.contentEl.remove()
  vi.restoreAllMocks()
})

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Closes the file after the steps. The writes made from then on are counted from 1: `count` of them are refused, `first` being the first. */
async function close(
  texts: string[],
  steps: Step[],
  { first, count }: { first: number; count: number } = { first: 1, count: 0 }
): Promise<{ saved: string[]; told: string[] }> {
  Notice.shown.length = 0
  const app = useVault([])
  const file: TFile = await app.vault.createBinary(
    'sample-page.docx',
    sampleDocx(texts.map((text) => paragraph(text)).join('')).buffer as ArrayBuffer
  )
  const state = shallowReactive({ model: { blocks: [], styles: [] }, save: { state: 'idle' } })
  const view = Object.assign(Object.create(DocxView.prototype) as DocxView, {
    app,
    file,
    contentEl: document.body.createDiv(),
    token: 0,
    paragraph: 1,
    editing: false,
    saving: false,
    externalChange: false,
    document: null,
    vue: null,
    state,
    pending: Promise.resolve(),
    abort: new AbortController(),
  })
  views.push(view)
  await view.onLoadFile(file)

  const real = app.vault.modifyBinary.bind(app.vault)
  const held: { pass(): void; refuse(): void }[] = []
  let holding = true
  let closing = 0
  const refused = () => ++closing >= first && closing < first + count
  vi.spyOn(app.vault, 'modifyBinary').mockImplementation(async (...write) => {
    if (holding)
      await new Promise<void>((resolve, reject) =>
        held.push({ pass: resolve, refuse: () => reject(new Error('Sample failure')) })
      )
    else if (refused()) throw new Error('Sample failure')
    return real(...write)
  })
  const write = async () => {
    await vi.waitFor(() => expect(held).not.toHaveLength(0), { timeout: 500, interval: 5 })
    return held.shift()!
  }
  /** The page has heard of the write and the next one, if any, has got as far as the file. */
  const heard = async () => {
    for (let i = 0; i < 12; i++) await tick()
  }
  const focused = () => {
    const active = document.activeElement as HTMLTextAreaElement
    expect(active.tagName).toBe('TEXTAREA')
    return active
  }
  const type = (text: string) => {
    const active = focused()
    const at = active.selectionStart
    active.setRangeText(text, at, active.selectionEnd)
    active.setSelectionRange(at + text.length, at + text.length)
    active.dispatchEvent(new Event('input'))
  }

  for (const [step, value, at] of steps) {
    if (step === 'click') {
      const line = view.contentEl.querySelector<HTMLElement>(`[data-paragraph="${value}"]`)!
      if (!line.querySelector('textarea')) (document.activeElement as HTMLElement | null)?.blur()
      await tick()
      line.querySelector<HTMLElement>('.abele-word-line__text')?.click()
      await tick()
      const place = Math.min(at ?? Infinity, focused().value.length)
      focused().setSelectionRange(place, place)
    } else if (step === 'type') {
      // A letter at a time, as a keyboard does.
      for (const letter of value) type(letter)
    } else if (step === 'enter' || step === 'escape') {
      const key = step === 'enter' ? 'Enter' : 'Escape'
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      focused().dispatchEvent(event)
      if (step === 'enter' && !event.defaultPrevented) type('\n')
    } else if (step === 'move' || step === 'choose') {
      const { selectionStart: from, selectionEnd: to } = focused()
      const place = Math.max(0, from + value)
      if (step === 'move') focused().setSelectionRange(place, place)
      else focused().setSelectionRange(Math.min(place, to), Math.max(place, to))
      focused().dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }))
    } else if (step === 'save' || step === 'refuse') {
      // Some orders make fewer writes than an end lets through.
      await heard()
      held.shift()?.[step === 'save' ? 'pass' : 'refuse']()
    } else if (step === 'fail') (await write()).refuse()
    else
      do {
        held.shift()?.pass()
        await heard()
      } while (held.length)
    await (['save', 'fail', 'refuse'].includes(step) ? heard() : tick())
  }

  holding = false
  const unloaded = view.onUnloadFile()
  for (const one of held.splice(0)) one[refused() ? 'refuse' : 'pass']()
  await unloaded
  const saved = await openDocx(new Uint8Array(await app.vault.readBinary(file)))
  return {
    saved: saved.paragraphs.filter((p) => p.part === 'word/document.xml').map((p) => p.text),
    told: [...Notice.shown],
  }
}

/** The same where everything is saved in the end, so nothing is to be told. */
async function run(...order: Parameters<typeof close>): Promise<string[]> {
  const { saved, told } = await close(...order)
  expect(told).toEqual([])
  return saved
}

/** Where the saves come in between: the file closed at once, or some or all of them done before. */
const ENDS: [string, Step[]][] = [
  ['the file closed at once', []],
  ['one save, then closed', [['save']]],
  ['two saves, then closed', [['save'], ['save']]],
  ['everything saved, then closed', [['saveAll']]],
  ['left, everything saved, closed', [['escape'], ['saveAll']]],
  ['one save, left, saved', [['save'], ['escape'], ['saveAll']]],
]

const ORDERS: [string, string[], Step[], string[]][] = [
  [
    'Enter, a line',
    ['Sample', 'Next'],
    [['click', 1], ['enter'], ['type', 'one']],
    ['Sample', 'one', 'Next'],
  ],
  [
    'Enter, several lines',
    ['Sample', 'Next'],
    [
      ['click', 1],
      ['enter'],
      ['type', 'one'],
      ['enter'],
      ['type', 'two'],
      ['enter'],
      ['type', 'three'],
    ],
    ['Sample', 'one', 'two', 'three', 'Next'],
  ],
  [
    'Enter inside, several lines',
    ['One two', 'Next'],
    [['click', 1, 4], ['enter'], ['type', 'a'], ['enter'], ['type', 'b ']],
    ['One ', 'a', 'b two', 'Next'],
  ],
  [
    'several lines, another paragraph',
    ['Sample', 'Next'],
    [
      ['click', 1],
      ['enter'],
      ['type', 'one'],
      ['enter'],
      ['type', 'two'],
      ['click', 2],
      ['type', ' too'],
    ],
    ['Sample', 'one', 'two', 'Next too'],
  ],
  [
    'several lines inside, another paragraph',
    ['One two', 'Next'],
    [
      ['click', 1, 4],
      ['enter'],
      ['type', 'a'],
      ['enter'],
      ['type', 'b '],
      ['click', 2],
      ['type', ' too'],
    ],
    ['One ', 'a', 'b two', 'Next too'],
  ],
  [
    'a line, back at the end',
    ['Sample', 'Next'],
    [['click', 1], ['enter'], ['type', 'one'], ['click', 1], ['type', ' more']],
    ['Sample more', 'one', 'Next'],
  ],
  [
    'Enter at the start, a line, back at the end',
    ['Words', 'Next'],
    [['click', 1, 0], ['enter'], ['type', 'x'], ['click', 1], ['type', 'y']],
    ['', 'xWordsy', 'Next'],
  ],
  [
    'Enter at the start, several lines, back at the end',
    ['Words', 'Next'],
    [
      ['click', 1, 0],
      ['enter'],
      ['type', 'a'],
      ['enter'],
      ['type', 'b'],
      ['click', 1],
      ['type', 'y'],
    ],
    ['', 'a', 'bWordsy', 'Next'],
  ],
  [
    'Enter inside, a line, back at the end',
    ['One two', 'Next'],
    [['click', 1, 4], ['enter'], ['type', 'x '], ['click', 1], ['type', ' more']],
    ['One ', 'x two more', 'Next'],
  ],
  [
    'Enter inside, a line, back at the start',
    ['One two', 'Next'],
    [['click', 1, 4], ['enter'], ['type', 'x '], ['click', 1, 0], ['type', 'More ']],
    ['More One ', 'x two', 'Next'],
  ],
  [
    'Enter inside, several lines, back at both ends',
    ['One two', 'Next'],
    [
      ['click', 1, 4],
      ['enter'],
      ['type', 'a'],
      ['enter'],
      ['type', 'b '],
      ['click', 1, 0],
      ['type', 'More '],
      ['click', 1],
      ['type', ' end'],
    ],
    ['More One ', 'a', 'b two end', 'Next'],
  ],
  [
    'Enter inside, back, then another paragraph',
    ['One two', 'Next'],
    [
      ['click', 1, 4],
      ['enter'],
      ['type', 'x '],
      ['click', 1],
      ['type', ' more'],
      ['click', 2],
      ['type', '!'],
    ],
    ['One ', 'x two more', 'Next!'],
  ],
  [
    'Enter in an empty paragraph, a line, back',
    ['', 'Next'],
    [['click', 1], ['enter'], ['type', 'below'], ['click', 1], ['type', 'above']],
    ['above', 'below', 'Next'],
  ],
  [
    'a second Enter in the paragraph after',
    ['Sample', 'Next'],
    [['click', 1], ['enter'], ['type', 'one'], ['click', 2], ['enter'], ['type', 'two']],
    ['Sample', 'one', 'Next', 'two'],
  ],
  [
    'a second Enter in the paragraph after, several lines in both',
    ['One two', 'Next one'],
    [
      ['click', 1, 4],
      ['enter'],
      ['type', 'a'],
      ['enter'],
      ['type', 'b '],
      ['click', 2, 5],
      ['enter'],
      ['type', 'c'],
      ['enter'],
      ['type', 'd '],
    ],
    ['One ', 'a', 'b two', 'Next ', 'c', 'd one'],
  ],
  [
    'a second Enter in the paragraph before',
    ['First', 'Sample'],
    [
      ['click', 2],
      ['enter'],
      ['type', 'one'],
      ['enter'],
      ['type', 'two'],
      ['click', 1],
      ['enter'],
      ['type', 'zero'],
    ],
    ['First', 'zero', 'Sample', 'one', 'two'],
  ],
  [
    'a second Enter in another paragraph with words of its own',
    ['Sample', 'Next'],
    [
      ['click', 1],
      ['enter'],
      ['type', 'one'],
      ['enter'],
      ['type', 'two'],
      ['click', 2],
      ['type', ' too'],
      ['enter'],
      ['type', 'last'],
    ],
    ['Sample', 'one', 'two', 'Next too', 'last'],
  ],
  [
    'a second Enter in the same paragraph, further on',
    ['One two three', 'Next'],
    [['click', 1, 4], ['enter'], ['type', 'x '], ['click', 1, 8], ['enter'], ['type', 'y ']],
    ['One ', 'x two ', 'y three', 'Next'],
  ],
  [
    'a second Enter in the same paragraph, before the first',
    ['One two three', 'Next'],
    [
      ['click', 1, 8],
      ['enter'],
      ['type', 'x '],
      ['click', 1, 4],
      ['type', 'and '],
      ['enter'],
      ['type', 'y '],
    ],
    ['One and ', 'y two ', 'x three', 'Next'],
  ],
  [
    'a second Enter in the same paragraph, several lines in both',
    ['One two three', 'Next'],
    [
      ['click', 1, 4],
      ['enter'],
      ['type', 'a'],
      ['enter'],
      ['type', 'b '],
      ['click', 1, 8],
      ['enter'],
      ['type', 'c'],
      ['enter'],
      ['type', 'd '],
    ],
    ['One ', 'a', 'b two ', 'c', 'd three', 'Next'],
  ],
  [
    'a second Enter at the end of the same paragraph',
    ['Sample', 'Next'],
    [['click', 1], ['enter'], ['type', 'after'], ['click', 1], ['enter'], ['type', 'between']],
    ['Sample', 'between', 'after', 'Next'],
  ],
  [
    'a second Enter at the start of the same paragraph',
    ['Words', 'Next'],
    [['click', 1, 0], ['enter'], ['type', 'x'], ['click', 1, 0], ['enter'], ['type', 'q']],
    ['', 'x', 'qWords', 'Next'],
  ],
  [
    'Enter at the start, then inside the same paragraph',
    ['One two', 'Next'],
    [['click', 1, 0], ['enter'], ['type', 'x '], ['click', 1, 4], ['enter'], ['type', 'y ']],
    ['', 'x One ', 'y two', 'Next'],
  ],
  [
    'paragraphs that read alike',
    ['', '', ''],
    [
      ['click', 1],
      ['enter'],
      ['type', 'a'],
      ['click', 2],
      ['enter'],
      ['type', 'b'],
      ['click', 3],
      ['type', 'c'],
    ],
    ['', 'a', '', 'b', 'c'],
  ],
  [
    'words saved before Enter',
    ['Sample', 'Next'],
    [['click', 1], ['type', ' own'], ['enter'], ['type', 'one'], ['click', 1, 0], ['type', 'A ']],
    ['A Sample own', 'one', 'Next'],
  ],
  [
    'the caret moved back in the line after Enter',
    ['Sample', 'Next'],
    [['click', 1], ['enter'], ['type', 'abc'], ['move', -2], ['type', 'x']],
    ['Sample', 'axbc', 'Next'],
  ],
  [
    'the caret moved back a line',
    ['One two', 'Next'],
    [
      ['click', 1, 4],
      ['enter'],
      ['type', 'ab'],
      ['enter'],
      ['type', 'cd '],
      ['move', -5],
      ['type', 'x'],
    ],
    ['One ', 'axb', 'cd two', 'Next'],
  ],
]

describe.each(ORDERS)('%s', (_, texts, steps, expected) => {
  it.each(ENDS)('%s', async (_, end) => {
    expect(await run(texts, [...steps, ...end])).toEqual(expected)
  })
})

/** The paragraph of the document each line to come was parted from, by its place there. */
function origins(texts: string[], expected: string[]): number[] {
  const left = [...texts]
  let at = 0
  /** Takes what the line holds of a paragraph's text, from where the lines before it left off. */
  const takes = (line: string, from: number) => {
    let length = left[from]?.length ?? 0
    while (length && !line.includes(left[from].slice(0, length))) length--
    if (length) left[from] = left[from].slice(length)
    return length > 0
  }
  return expected.map((line) => {
    if (!takes(line, at) && !left[at] && takes(line, at + 1)) at++
    return at
  })
}

/** A paragraph of a file saved in part: one it had, or pieces of the lines to come from one
 *  paragraph, in their order. Never words of two paragraphs in one. */
function belongs(line: string, texts: string[], expected: string[]): boolean {
  const from = origins(texts, expected)
  const pieces = (rest: string, lines: string[]): boolean =>
    !rest ||
    lines.some((whole, i) =>
      [...rest].some(
        (_, k) =>
          whole.includes(rest.slice(0, k + 1)) && pieces(rest.slice(k + 1), lines.slice(i + 1))
      )
    )
  return texts.some(
    (text, at) =>
      line === text ||
      pieces(
        line,
        expected.filter((_, i) => from[i] === at)
      )
  )
}

it('tells a paragraph saved in part from two run into one', () => {
  const texts = ['One two', 'Next']
  const expected = ['One ', 'a', 'b two end', 'Next', 'c']
  expect(origins(texts, expected)).toEqual([0, 0, 0, 1, 1])
  for (const line of ['One two', 'One two end', 'atwo end', 'two', '', 'b two end', 'Next'])
    expect(belongs(line, texts, expected), line).toBe(true)
  for (const line of ['aNext', 'b Next', 'One Next', 'endNext', 'b two endNext', 'One c'])
    expect(belongs(line, texts, expected), line).toBe(false)
})

/**
 * Saves that fail once the file is being closed. A failure that passes changes nothing; when it
 * stays, what has no place in the file is told, and no paragraph gets words not typed in it.
 */
describe.each(ORDERS)('%s, a save failing at close', (_, texts, steps, expected) => {
  it.each([1, 2, 4])('write %i, once', async (first) => {
    expect(await run(texts, steps, { first, count: 1 })).toEqual(expected)
  })
  it.each([1, 3])('write %i, with one saved before', async (first) => {
    expect(await run(texts, [...steps, ['save']], { first, count: 1 })).toEqual(expected)
  })
  it.each([
    [1, 3],
    [2, 3],
    [3, 2],
    [4, 2],
    [1, Infinity],
  ])('from write %i, %i times', async (first, count) => {
    const { saved, told } = await close(texts, steps, { first, count })
    if (!told.length) return expect(saved).toEqual(expected)
    expect(saved.filter((line) => !belongs(line, texts, expected))).toEqual([])
    expect(told).toEqual([expect.stringMatching(/Not saved: Sample failure/)])
    const kept = [...saved, ...told].join('\n')
    for (const line of expected) expect(kept).toContain(line)
  })
})

it('does not put lines into the paragraph after when theirs was not made at close', async () => {
  const steps: Step[] = [['click', 1], ['enter'], ['type', 'one'], ['enter'], ['type', 'two']]
  const { saved, told } = await close(['Sample', 'Next'], steps, { first: 1, count: 3 })
  expect(saved).toEqual(['Sample', 'Next'])
  expect(told).toEqual(['Not saved: Sample failure\nSample\none\ntwo'])
})

/** What the caret does while the paragraph it waits for is being saved, and what it types after. */
describe('the caret moved during the save', () => {
  const after: Step[] = [['click', 1], ['enter'], ['type', 'abc']]
  const lines: Step[] = [['click', 1, 4], ['enter'], ['type', 'ab'], ['enter'], ['type', 'cd ']]
  it.each<[string, string[], Step[], string[]]>([
    [
      'stays between the letters',
      ['Sample', 'Next'],
      [...after, ['move', -2], ['save'], ['type', 'x']],
      ['Sample', 'axbc', 'Next'],
    ],
    [
      'at the start of the line',
      ['Sample', 'Next'],
      [...after, ['move', -3], ['save'], ['type', 'x']],
      ['Sample', 'xabc', 'Next'],
    ],
    [
      'letters chosen are written over',
      ['Sample', 'Next'],
      [...after, ['choose', -2], ['save'], ['type', 'x']],
      ['Sample', 'ax', 'Next'],
    ],
    [
      'in the last of several lines',
      ['One two', 'Next'],
      [...lines, ['move', -2], ['save'], ['type', 'x'], ['saveAll'], ['type', 'y']],
      ['One ', 'ab', 'cxyd two', 'Next'],
    ],
    [
      'back in the first of several lines',
      ['One two', 'Next'],
      [...lines, ['move', -5], ['save'], ['type', 'x'], ['saveAll'], ['type', 'y']],
      ['One ', 'axyb', 'cd two', 'Next'],
    ],
    [
      'at the end of the first of several lines',
      ['One two', 'Next'],
      [...lines, ['move', -4], ['save'], ['type', 'x'], ['saveAll'], ['type', 'y']],
      ['One ', 'abxy', 'cd two', 'Next'],
    ],
    [
      'on an empty line before the others',
      ['One two', 'Next'],
      [
        ['click', 1, 4],
        ['enter'],
        ['enter'],
        ['type', 'cd '],
        ['move', -4],
        ['save'],
        ['type', 'x'],
        ['saveAll'],
        ['type', 'y'],
      ],
      ['One ', 'xy', 'cd two', 'Next'],
    ],
    [
      'on an empty line, nothing typed before the next save',
      ['One two', 'Next'],
      [
        ['click', 1, 4],
        ['enter'],
        ['enter'],
        ['type', 'cd '],
        ['move', -4],
        ['saveAll'],
        ['type', 'x'],
      ],
      ['One ', 'x', 'cd two', 'Next'],
    ],
    [
      'the save failing',
      ['One two', 'Next'],
      [['click', 1, 4], ['enter'], ['type', 'abc '], ['move', -3], ['fail'], ['type', 'x']],
      ['One axbc two', 'Next'],
    ],
    [
      'the save failing with several lines',
      ['One two', 'Next'],
      [...lines, ['move', -5], ['fail'], ['type', 'x']],
      ['One axb cd two', 'Next'],
    ],
  ])('%s', async (_, texts, steps, expected) => {
    expect(await run(texts, steps)).toEqual(expected)
    expect(await run(texts, steps, { first: 1, count: 1 })).toEqual(expected)
    expect(await run(texts, steps, { first: 2, count: 1 })).toEqual(expected)
  })
})

describe('when a save fails', () => {
  /** The paragraphs that were not made are read as one: their words are where Enter was pressed. */
  it.each<[string, string[], Step[], string[]]>([
    [
      'a line',
      ['Sample', 'Next'],
      [['click', 1], ['enter'], ['type', ' one'], ['fail']],
      ['Sample one', 'Next'],
    ],
    [
      'a line, typing on after it',
      ['One two', 'Next'],
      [['click', 1, 4], ['enter'], ['type', 'x '], ['fail'], ['type', 'y ']],
      ['One x y two', 'Next'],
    ],
    [
      'several lines',
      ['One two', 'Next'],
      [['click', 1, 4], ['enter'], ['type', 'a'], ['enter'], ['type', 'b '], ['fail']],
      ['One a b two', 'Next'],
    ],
    [
      'back in the same paragraph',
      ['Sample', 'Next'],
      [
        ['click', 1],
        ['enter'],
        ['type', ' hello'],
        ['click', 1],
        ['type', ' more'],
        ['fail'],
        ['type', '!'],
      ],
      ['Sample more! hello', 'Next'],
    ],
    [
      'back at the start of the same paragraph',
      ['One two', 'Next'],
      [
        ['click', 1, 4],
        ['enter'],
        ['type', 'x '],
        ['click', 1, 0],
        ['type', 'A '],
        ['fail'],
        ['type', 'b '],
      ],
      ['A b One x two', 'Next'],
    ],
    [
      'after the words, back at the end of the same paragraph',
      ['One two', 'Next'],
      [
        ['click', 1, 4],
        ['enter'],
        ['type', 'x '],
        ['click', 1],
        ['type', ' m'],
        ['fail'],
        ['type', 'n'],
      ],
      ['One x two mn', 'Next'],
    ],
    [
      'another paragraph open',
      ['Sample', 'Next'],
      [
        ['click', 1],
        ['enter'],
        ['type', ' one'],
        ['click', 2],
        ['type', ' too'],
        ['fail'],
        ['type', '!'],
      ],
      ['Sample one', 'Next too!'],
    ],
    [
      'a second Enter in another paragraph',
      ['Sample', 'Next'],
      [
        ['click', 1],
        ['enter'],
        ['type', ' one'],
        ['click', 2],
        ['enter'],
        ['type', ' two'],
        ['fail'],
        ['type', '!'],
      ],
      ['Sample one', 'Next two!'],
    ],
    [
      'a second Enter in the same paragraph',
      ['One two three', 'Next'],
      [
        ['click', 1, 4],
        ['enter'],
        ['type', 'x '],
        ['click', 1, 8],
        ['enter'],
        ['type', 'y '],
        ['fail'],
        ['type', 'z '],
      ],
      ['One x two y z three', 'Next'],
    ],
    [
      'the second save, with the first landed',
      ['Sample', 'Next'],
      [
        ['click', 1],
        ['enter'],
        ['type', 'one'],
        ['enter'],
        ['type', ' two'],
        ['save'],
        ['fail'],
        ['type', '!'],
      ],
      ['Sample', 'one two!', 'Next'],
    ],
  ])('%s', async (_, texts, steps, expected) => {
    expect(await run(texts, steps)).toEqual(expected)
  })
})

/** Orders nobody thought of: the same ones on every run, told by their number. */
describe('any order', () => {
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz'
  const chance = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  function order(seed: number, moving: boolean): Step[] {
    const next = chance(seed * 7919)
    const upTo = (n: number) => Math.floor(next() * n)
    const letters = [...LETTERS]
    const press = (): Step => ['click', 1 + upTo(3), next() < 0.3 ? 0 : upTo(6)]
    const steps = [press()]
    while (letters.length > 6) {
      if (moving && next() < 0.3) steps.push(['move', -1 - upTo(4)])
      const pick = next()
      if (pick < 0.4) steps.push(['type', letters.splice(0, 1 + upTo(3)).join('')])
      else if (pick < 0.65) steps.push(['enter'])
      else if (pick < 0.85) steps.push(press())
      else if (pick < 0.97 || seed % 2) steps.push(['save'])
      else steps.push(['refuse'])
    }
    return steps
  }

  const seeds = (length: number, moving: boolean) =>
    Array.from({ length }, (_, i): [number, boolean] => [i + 1, moving])
  it.each([...seeds(60, false), ...seeds(30, true)])(
    '%i, the caret moving: %s',
    async (seed, moving) => {
      const texts = ['ABCD', 'EFGH', '']
      const steps = order(seed, moving)
      const typed = steps.flatMap(([step, value]) => (step === 'type' ? [...value] : []))
      const saved = (await run(texts, steps)).join('').replace(/ /g, '')
      expect([...saved].sort().join('')).toBe([...'ABCDEFGH', ...typed].sort().join(''))
      // What the document held is in the order it was.
      expect(saved.replace(/[a-z]/g, '')).toBe('ABCDEFGH')
      // A save failing once as the file is closed changes nothing of it.
      const again = await run(texts, steps, { first: 1 + (seed % 4), count: 1 })
      expect(again.join('').replace(/ /g, '')).toBe(saved)
      // So is what was typed at one go, whatever was put between its letters later.
      for (const step of steps)
        if (step[0] === 'type')
          expect([...saved].filter((letter) => step[1].includes(letter)).join('')).toBe(step[1])
    }
  )
})
