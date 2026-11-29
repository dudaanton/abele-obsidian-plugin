/** The source is stronger evidence than the fixed filename used by this fixture. */
export function isOwnedTextCommentsSource(source: string): boolean {
  return (
    source
      .replace(/%%c:[a-z0-9,]+%%/g, '')
      .replace('%%abele-e2e:text-comments%%', '')
      .trim() === 'A **sample passage** and another sentence.'
  )
}

/** Refuse any unknown child, even when an earlier run left the marker behind. */
export function isOwnedRecurrenceFixture(
  root: string,
  folders: string[],
  files: { path: string; content: string }[]
): boolean {
  if (!folders.includes(root) || folders.some((path) => path !== root && path !== root + '/Next'))
    return false
  let marked = false
  let legacyTask = false
  for (const file of files) {
    const relative = file.path.slice(root.length + 1)
    if (!file.path.startsWith(root + '/')) return false
    if (relative === '.abele-e2e-task-recurrence') {
      if (file.content !== 'abele-e2e-task-recurrence:v1') return false
      marked = true
    } else if (/^Card (weekly|monthly|completion)\.md$/.test(relative)) {
      const rule = /^Card (weekly|monthly|completion)\.md$/.exec(relative)?.[1]
      const expected = `[[${root}/Sample card ${rule} ${rule === 'monthly' ? '2028-01-15' : '2028-01-03'}]]`
      if (
        file.content !== `Sample card host\n\n- [ ] ${expected}\n\nEnd of sample.\n` &&
        file.content !== `Sample card host\n\n- [x] ${expected}\n\nEnd of sample.\n`
      )
        return false
    } else if (
      /^(?:Next\/)?Sample (header|card) (weekly|monthly|completion) \d{4}-\d{2}-\d{2}\.md$/.test(
        relative
      )
    ) {
      if (
        !/^---\n/.test(file.content) ||
        !/^type: task\s*$/m.test(file.content) ||
        !/^recurrence: /m.test(file.content) ||
        !/^labels:\s*(?:\[sample\]|\n\s*- sample)/m.test(file.content)
      )
        return false
      legacyTask = true
    } else return false
  }
  return marked || (folders.includes(root + '/Next') && legacyTask)
}

export const textCommentsFixtureSource = 'A **sample passage** and another sentence.'
export const recurrenceFixtureMarker = 'abele-e2e-task-recurrence:v1'
