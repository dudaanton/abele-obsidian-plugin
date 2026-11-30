import { evalJson } from './obsidianCli'

/** Readiness checks used by suite hooks, where Vitest's expect.poll is unavailable. */
export async function waitForEval(expression: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown
  while (Date.now() <= deadline) {
    try {
      if (evalJson<boolean>(expression)) return
    } catch (error) {
      // Reload may briefly leave the eval command unavailable.
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for ${expression}${lastError ? `: ${String(lastError)}` : ''}`)
}
