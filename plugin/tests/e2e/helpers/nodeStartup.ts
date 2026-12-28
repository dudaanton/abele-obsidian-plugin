export async function nodeStartup(
  read: () => { output: string; errors: string; exited: boolean },
  budgetMs = 60_000
) {
  const started = Date.now()
  for (;;) {
    const state = read()
    for (const line of state.output.split('\n')) {
      if (!line.includes('"listening"')) continue
      try {
        JSON.parse(line)
        return line
      } catch {
        // A pipe can split the ready notification across multiple reads.
      }
    }
    const elapsed = Date.now() - started
    if (elapsed >= budgetMs || state.exited)
      throw Error(
        `Daemon ${state.exited ? 'exited' : 'startup deadline'} after ${elapsed} ms; stdout: ${state.output.slice(-4000) || '(empty)'}; stderr: ${state.errors.slice(-4000) || '(empty)'}`
      )
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
