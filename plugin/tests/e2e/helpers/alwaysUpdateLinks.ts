import { evalAsync } from './githubLive'

type Evaluate = (script: string) => unknown

/** Own Obsidian's rename policy for a live test, including failure cleanup. */
export function ownAlwaysUpdateLinks(evaluate: Evaluate = evalAsync): () => void {
  const previous = evaluate("JSON.stringify(app.vault.getConfig('alwaysUpdateLinks'))")
  const restore = () => {
    evaluate(`(() => {
      app.vault.setConfig('alwaysUpdateLinks', ${JSON.stringify(previous)})
      return JSON.stringify(true)
    })()`)
  }
  try {
    evaluate(`(() => {
      app.vault.setConfig('alwaysUpdateLinks', true)
      if (app.vault.getConfig('alwaysUpdateLinks') !== true)
        throw Error('Link-update preference did not apply')
      return JSON.stringify(true)
    })()`)
  } catch (error) {
    restore()
    throw error
  }
  return restore
}

export async function withAlwaysUpdateLinks<T>(
  work: () => T | Promise<T>,
  evaluate?: Evaluate
): Promise<T> {
  const restore = ownAlwaysUpdateLinks(evaluate)
  try {
    return await work()
  } finally {
    restore()
  }
}
