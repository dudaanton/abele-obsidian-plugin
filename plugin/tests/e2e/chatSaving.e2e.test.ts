/**
 * A long chat goes on being saved whatever happens to its file, and Allow pressed once runs the
 * call once.
 *
 * The integration tier proves the joining and moving over an in-memory vault. What only the app
 * can show is that it holds with a real file: one changed on disk behind Obsidian's back, one the
 * system refuses to write, the plugin really reloaded, and the line and the card that say so
 * readable on a desktop and on a phone.
 *
 * Each case makes a folder with a chat of about half a megabyte and takes it away again, together
 * with the safety copies of it in the plugin's folder. The model answers from the page.
 * Desktop only: the cases change files and their rights on disk; the phone is emulated.
 */
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  beforeScript,
  chatFileOf,
  cleanupScript,
  leftoverCopyScript,
  outsideVersionScript,
  refusedFolderScript,
  reopenScript,
  saveCopyScript,
  savedQuestions,
  TURNS,
  type Before,
  type Kept,
  type Looks,
  type Outside,
  type Refused,
  type Row,
  type SavingFixture,
  type Turns,
} from './helpers/chatSavingProbe'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { evalLong, hasTestApi, isObsidianRunning, reloadPlugin } from './helpers/obsidianCli'
import { dismissOwnNotices } from './helpers/ownNotices'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')

const shots = shotDir('abele-chat-saving')
const LONG_TITLE =
  'Sample conversation about a project whose name is far too long to fit on one line of a phone'

const read = async <T>(script: string, ms = 90_000): Promise<T> =>
  JSON.parse(await evalLong(script, ms)) as T

/** One case with a folder of its own, taken away whatever became of it. */
async function withChat(
  locale: 'en' | 'ru',
  run: (one: SavingFixture) => Promise<void>
): Promise<void> {
  const root = `Chat saving probe ${randomUUID().slice(0, 8)}`
  const title =
    locale === 'ru'
      ? 'Пример разговора о проекте, название которого не помещается в одну строку на телефоне'
      : LONG_TITLE
  const one: SavingFixture = { root, title, locale, shots }
  const before = await read<Before>(beforeScript, 20_000)
  let failures: string[] = []
  try {
    await run(one)
  } finally {
    failures = await read<string[]>(cleanupScript(one, before), 40_000)
    if (failures.length) console.warn('chatSaving cleanup', failures)
    dismissOwnNotices(
      root,
      'This chat still has unsaved changes',
      'В чате остались несохранённые изменения'
    )
  }
  expect(failures).toEqual([])
}

const words = (rows: Row[]) => rows.map(([, , text]) => text)

/** Every message of the file and of the turns since, in the chat and on disk, before and after. */
function holdsAll(before: Kept, after: Kept, said: string[]): void {
  // A question, three calls and an answer each, then what this case added.
  expect(before.shown.length).toBeGreaterThan(TURNS * 5)
  for (const kept of [before, after]) {
    for (const rows of [kept.shown, kept.onDisk]) {
      expect(words(rows)).toEqual(
        expect.arrayContaining([
          ...savedQuestions(),
          ...said.flatMap((text) => [text, `Reply to ${text}`]),
        ])
      )
      expect(rows).toHaveLength(before.shown.length)
    }
    expect(kept.waiting).toBe(0)
  }
  expect(after.shown).toEqual(before.shown)
}

const summary = ({ path, files, shown, onDisk, waiting }: Kept) => ({
  path,
  files,
  shown: shown.length,
  onDisk: onDisk.length,
  waiting,
})

/** As a person does it: the plugin goes off and on again, and the chat is opened from its file. */
async function reopened(one: SavingFixture, before: Kept) {
  reloadPlugin()
  const after = await read<Kept & { retained: boolean[] }>(reopenScript(one, before.path))
  console.info(JSON.stringify({ before: summary(before), after: summary(after) }))
  return after
}

describe.skipIf(!isObsidianRunning() || !hasTestApi())(
  'a long chat whose file is in trouble',
  () => {
    it('keeps every message beside a safety copy an earlier write left', async () => {
      await withChat('en', async (one) => {
        const before = await read<Turns>(leftoverCopyScript(one))
        expect(before.size).toBeGreaterThan(300_000)
        expect(before.unsaved).toBe('')
        expect([before.pressed, before.ran]).toEqual([1, 1])
        const after = await reopened(one, before)
        holdsAll(before, after, ['later one', 'later two', 'later three', 'later four'])
        expect(after.path).toBe(chatFileOf(one))
        expect(after.files).toEqual([chatFileOf(one)])
        // What the copy alone had is set aside rather than thrown away.
        expect(after.retained).toContain(true)
      })
    }, 240_000)

    it.each(['older', 'contradicting'] as const)(
      'runs a call allowed once and keeps every message after an %s version came from outside',
      async (kind) => {
        await withChat('en', async (one) => {
          const before = await read<Outside>(outsideVersionScript(one, kind))
          expect(before.unsaved).toBe('')
          expect([before.pressed, before.ran]).toEqual([1, 1])
          // Everything the outside version said is still at the start of the file, byte for byte.
          expect(before.intact).toBe(true)
          const after = await reopened(one, before)
          holdsAll(before, after, [
            'before the change',
            ...(kind === 'older' ? ['after the change'] : []),
            'run the script',
            'one more turn',
          ])
          if (kind === 'older') {
            expect(after.files).toEqual([chatFileOf(one)])
          } else {
            // The two cannot be joined: the chat goes on beside, and the other file is not touched.
            expect(before.untouched).toBe(true)
            expect(after.path).not.toBe(chatFileOf(one))
            expect(after.path).toContain('(saved separately)')
            expect(after.files).toHaveLength(2)
          }
        })
      },
      240_000
    )

    /** What holds of every refused write, wherever the chat went on afterwards. */
    const refusedRight = (before: Refused) => {
      expect(before.stayed).toBe(true)
      expect(before.ranUnsaved).toBe(0)
      // Pressed again once the chat was saved, and run that once.
      expect([before.pressed, before.ran]).toEqual([2, 1])
      expect(before.unsaved).toBe('')
    }

    it('says a chat is unsaved until a copy of all of it is saved by hand', async () => {
      await withChat('en', async (one) => {
        const before = await read<Refused>(saveCopyScript(one))
        refusedRight(before)
        expect(before.reason).toContain('Nothing was run')
        expect(before.diskReason).toContain('EACCES')
        expect(words(before.copied)).toEqual(
          expect.arrayContaining([...savedQuestions(), 'before the refusal', 'run the script'])
        )
        expect(before.untouched).toBe(true)
        const after = await reopened(one, before)
        holdsAll(before, after, ['before the refusal', 'run the script'])
        expect(after.path).toContain('(saved separately)')
        expect(after.files).toHaveLength(2)
      })
    }, 240_000)

    async function refusedFolder(
      device: 'desktop' | 'phone',
      locale: 'en' | 'ru',
      retries: boolean
    ) {
      await withChat(locale, async (one) => {
        const before = await read<Looks>(refusedFolderScript(one, device, retries), 150_000)
        console.info(
          JSON.stringify({
            device,
            locale,
            line: before.lineText,
            reason: before.reason,
            shots: before.shots,
          })
        )
        refusedRight(before)
        expect(before.lineText).toContain(
          locale === 'ru' ? 'Чат не сохранён' : 'This chat is not saved'
        )
        expect(before.reason).toContain(locale === 'ru' ? 'Ничего не запущено' : 'Nothing was run')
        expect(before.over).toEqual([])
        expect(before.aboveComposer).toBe(true)
        expect(before.onScreen).toBe(true)
        expect(before.shots).toHaveLength(3)
        const after = await reopened(one, before)
        holdsAll(before, after, ['run the script'])
        // Writes work again, so it went on in its own file and no other was made.
        expect(after.files).toEqual([chatFileOf(one)])
      })
    }

    it.each(['en', 'ru'] as const)(
      'keeps the line through failed attempts and takes it away once writes work, desktop %s',
      (locale) => refusedFolder('desktop', locale, locale === 'en'),
      300_000
    )

    it('shows the line and the reason on a phone, in English and in Russian', async () => {
      await withEmulatedPhone(async () => {
        for (const locale of ['en', 'ru'] as const) await refusedFolder('phone', locale, false)
      })
    }, 420_000)
  }
)
