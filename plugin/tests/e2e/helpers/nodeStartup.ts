export async function nodeStartup(read: () => { output: string; errors: string; exited: boolean }) {
  const started = Date.now()
  for (;;) {
    const state = read()
    if (state.output.includes('"listening"')) return state.output
    const elapsed = Date.now() - started
    if (elapsed >= 60_000 || state.exited)
      throw Error(
        `Daemon ${state.exited ? 'exited' : 'startup deadline'} after ${elapsed} ms; stdout: ${state.output.slice(-4000) || '(empty)'}; stderr: ${state.errors.slice(-4000) || '(empty)'}`
      )
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
