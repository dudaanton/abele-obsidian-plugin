import { currentLocale, t } from './index'
import { saidWords, sentencesOf } from './saidWords'
import { settingsSyncText } from './settingsSync'

/**
 * The activity list of a connection is kept in English: it is what gets copied into a report.
 * Its lines are put into the reader's language only where the window shows them.
 */

const activity = sentencesOf('screens.activity.')

const STAGES = new Set([
  'Syncing',
  'Checking the vault',
  'Comparing files',
  'Committing changes',
  'Preparing folders',
  'Receiving files',
  'Downloading',
  'Uploading',
])

/** One piece of `Downloading · 3 of 10 files · 1 of 4 MB`; nothing when it is not such a piece. */
function piece(text: string): string | undefined {
  if (STAGES.has(text)) return settingsSyncText(text)
  let found = /^(\d+) of (at least )?(\d+) (file|folder)s?$/.exec(text)
  if (found)
    return settingsSyncText(
      `{completed} of ${found[2] ?? ''}{count} ${found[4]}s`,
      { completed: Number(found[1]), count: Number(found[3]) },
      `{completed} of ${found[2] ?? ''}{count} ${found[4]}`
    )
  found = /^(\d+) (file|folder)s?$/.exec(text)
  if (found)
    return settingsSyncText(
      `{count} ${found[2]}s`,
      { count: Number(found[1]) },
      `{count} ${found[2]}`
    )
  found = /^([\d.]+) ([KMG]?B) transferred$/.exec(text)
  if (found)
    return tail(' · {bytes} {unit} transferred', { bytes: Number(found[1]), unit: found[2] })
  found = /^([\d.]+) of ([\d.]+) ([KMG]?B)$/.exec(text)
  if (found)
    return tail(' · {bytes} of {total} {unit}', {
      bytes: Number(found[1]),
      total: Number(found[2]),
      unit: found[3],
    })
  if (text === 'less than 1 min left') return tail(' · less than 1 min left')
  found = /^about (\d+) min left$/.exec(text)
  if (found) return tail(' · about {minutes} min left', { minutes: Number(found[1]) })
  return undefined
}
const tail = (template: string, values?: Record<string, string | number>) =>
  settingsSyncText(template, values).replace(/^ · /, '')

function pieces(text: string): string | undefined {
  const said = text.split(' · ').map(piece)
  return said.every((one) => one !== undefined) ? said.join(' · ') : undefined
}

/** `Uploading: started · …` and the lines that follow it until the stage ends. */
function progress(line: string): string | undefined {
  const at = line.indexOf(': ')
  const stage = line.slice(0, at)
  if (at < 0 || !STAGES.has(stage)) return pieces(line)
  const shown = settingsSyncText(stage)
  const rest = line.slice(at + 2)
  const stopped = /^stopped at (.+) — continues$/.exec(rest)
  if (stopped) {
    const reached = pieces(stopped[1])
    return reached && t('screens.activity.stopped', { stage: shown, progress: reached })
  }
  const [state, ...counts] = rest.split(' · ')
  const head =
    state === 'started'
      ? t('screens.activity.started', { stage: shown })
      : state === 'ended'
        ? t('screens.activity.ended', { stage: shown })
        : state === 'started again (inventory changed)'
          ? t('screens.activity.startedAgain', { stage: shown })
          : undefined
  if (!head || !counts.length) return head
  // The stage is named again before its counts.
  const told = pieces((counts[0] === stage ? counts.slice(1) : counts).join(' · '))
  if (counts.length === 1 && counts[0] === stage) return head
  return told && `${head} · ${told}`
}

/** A line of the activity list in the interface language; an unknown one stays as it was kept. */
export function activityWords(line: string): string {
  if (!line || currentLocale().language === 'en') return line
  return progress(line) ?? activity(line) ?? saidWords(line)
}
