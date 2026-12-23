/** Log frames only. Provider error messages can include private request data. */
export function logToolException(error: unknown): void {
  if (!(error instanceof Error)) return
  try {
    const frames = error.stack
      ?.replace(error.message, '')
      .split('\n')
      .filter((line) => /^\s+at |@.+:\d+/.test(line))
    if (frames?.length) console.error('[Abele] Tool exception', frames.join('\n'))
  } catch {
    // A host exception may itself throw when its stack is read.
  }
}
