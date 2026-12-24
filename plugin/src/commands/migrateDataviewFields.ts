import { GlobalStore } from '@/stores/GlobalStore'
import { TFile } from 'obsidian'
import { codeAt } from '@/helpers/markdownCode'
import { dumpCalendarYaml, loadCalendarYaml } from '@/helpers/yamlDates'

/**
 * One `[key:: value]` occurrence.
 *
 * Written without lookbehind, which iOS does not support before 16.4 and which Obsidian's
 * guidelines therefore rule out. The two conditions lookbehind used to express are handled
 * differently:
 *
 *   - "not part of a `[[wiki link]]`" — the character before the bracket is checked in
 *     `isFieldStart` rather than in the pattern, because a pattern that consumed it would
 *     miss the second of two fields written back to back.
 *   - "the key does not end in a space" — spelled out as "allowed characters, the last of
 *     which is not a space".
 */
const INLINE_FIELD_RE = /\[([^[\]:]*[^[\]: ]):: ([^\]]*)\](?!\])/g

/** True unless the `[` at `index` is the second bracket of a `[[wiki link]]`. */
function isFieldStart(content: string, index: number): boolean {
  return index === 0 || content[index - 1] !== '['
}

interface FieldOccurrence {
  key: string
  value: string
}

export interface MigrateDataviewFieldsResult {
  migratedPaths: string[]
  skippedPaths: string[]
}

export function parseInlineFields(content: string): FieldOccurrence[] {
  const fields: FieldOccurrence[] = []
  const inCode = codeAt(content)
  for (const match of content.matchAll(INLINE_FIELD_RE)) {
    if (!isFieldStart(content, match.index) || inCode(match.index)) continue
    fields.push({ key: match[1].trim(), value: match[2].trim() })
  }
  return fields
}

/** Removes the same occurrences `parseInlineFields` reports, leaving the rest untouched. */
export function stripInlineFields(content: string): string {
  const inCode = codeAt(content)
  return content.replace(INLINE_FIELD_RE, (whole, _key, _value, index: number) =>
    isFieldStart(content, index) && !inCode(index) ? '' : whole
  )
}

/** Closes the gaps the fields left; code keeps its blank lines as written. */
function tidyBlankLines(body: string): string {
  const inCode = codeAt(body)
  const collapsed = body.replace(/\n{3,}/g, (gap, at: number) => (inCode(at) ? gap : '\n\n'))
  const stillInCode = codeAt(collapsed)
  let at = 0
  return collapsed
    .split('\n')
    .map((line) => {
      const from = at
      at += line.length + 1
      return line.trim() === '' && !stillInCode(from) ? '' : line
    })
    .join('\n')
}

function hasFrontmatter(content: string): { start: number; end: number; yaml: string } | null {
  if (!content.startsWith('---')) return null
  const closeIdx = content.indexOf('\n---', 3)
  if (closeIdx === -1) return null
  return {
    start: 0,
    end: closeIdx + 4,
    yaml: content.slice(4, closeIdx),
  }
}

function coerceValue(raw: string): any {
  if (raw === '') return null
  if (raw === 'true') return true
  if (raw === 'false') return false
  // The field is taken out of the text, so a number has to read back as it was written: one that
  // would not, such as `007`, `1.50` or an id too long for a number, stays text.
  const num = Number(raw)
  if (Number.isFinite(num) && String(num) === raw) return num
  return raw
}

const SKIP = Symbol('skip')

/**
 * The note with its inline fields moved into its properties: null when it has none, SKIP when
 * they cannot be moved without losing something. The properties already there stay as written.
 */
function migrateNote(content: string): string | typeof SKIP | null {
  const fm = hasFrontmatter(content)
  const body = fm ? content.slice(fm.end) : content
  const fields = parseInlineFields(body)
  if (!fields.length) return null
  if (new Set(fields.map((f) => f.key)).size !== fields.length) return SKIP

  let existing: Record<string, unknown> = {}
  if (fm) {
    try {
      const loaded = loadCalendarYaml(fm.yaml) || {}
      if (typeof loaded !== 'object' || Array.isArray(loaded)) return SKIP
      existing = loaded as Record<string, unknown>
    } catch {
      return SKIP
    }
  }
  if (fields.some((f) => f.key in existing)) return SKIP

  const added = Object.fromEntries(fields.map((f) => [f.key, coerceValue(f.value)]))
  const options = { quotingType: "'", lineWidth: -1 } as const
  let yaml = dumpCalendarYaml(added, options)
  if (fm?.yaml.trim()) {
    const appended = `${fm.yaml}\n${yaml}`
    try {
      loadCalendarYaml(appended)
      yaml = appended
    } catch {
      // Properties in a form that takes no more lines, such as `{a: 1}`, are written out anew.
      yaml = dumpCalendarYaml({ ...existing, ...added }, options)
    }
  }
  const newBody = tidyBlankLines(stripInlineFields(body))
  return `---\n${yaml}---${fm ? '' : '\n'}${newBody}`
}

export async function migrateDataviewFields(dryRun = false): Promise<MigrateDataviewFieldsResult> {
  const { app } = GlobalStore.getInstance()
  const files = app.vault.getMarkdownFiles()

  const migratedPaths: string[] = []
  const skippedPaths: string[] = []

  for (const file of files) {
    const planned = migrateNote(await app.vault.read(file))
    if (planned === null) continue
    if (planned === SKIP) {
      skippedPaths.push(file.path)
      continue
    }
    if (dryRun) {
      migratedPaths.push(file.path)
      continue
    }

    // Worked out again from the note as it is when written: it may have changed since the read.
    let migrated = false
    try {
      await app.vault.process(file, (current) => {
        const next = migrateNote(current)
        if (next === null || next === SKIP) return current
        migrated = true
        return next
      })
    } catch (error) {
      // The rest are still migrated, and the report says which note was not.
      migrated = false
      console.error(`Could not migrate the Dataview fields of ${file.path}`, error)
    }
    ;(migrated ? migratedPaths : skippedPaths).push(file.path)
  }

  const reportPath = 'dataview-migration-report.md'
  const sections: string[] = [
    dryRun ? '# Dataview Fields Migration — Dry Run\n' : '# Dataview Fields Migration — Report\n',
  ]

  if (migratedPaths.length) {
    sections.push(
      `## ${dryRun ? 'Will migrate' : 'Migrated'} (${migratedPaths.length})\n\n` +
        migratedPaths.map((p) => `- [[${p.replace(/\.md$/, '')}]]`).join('\n')
    )
  }

  if (skippedPaths.length) {
    sections.push(
      `## Skipped (${skippedPaths.length})\n\n` +
        skippedPaths.map((p) => `- [[${p.replace(/\.md$/, '')}]]`).join('\n')
    )
  }

  const reportContent = sections.join('\n\n') + '\n'
  const existing = app.vault.getAbstractFileByPath(reportPath)
  if (existing instanceof TFile) {
    await app.vault.modify(existing, reportContent)
  } else {
    await app.vault.create(reportPath, reportContent)
  }

  return { migratedPaths, skippedPaths }
}
