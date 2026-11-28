import { describe, expect, it } from 'vitest'
import { ownAlwaysUpdateLinks, withAlwaysUpdateLinks } from '../e2e/helpers/alwaysUpdateLinks'

describe('e2e link-update preference ownership', () => {
  it('enables the preference for a rename and restores the prior value after an error', async () => {
    let value = false
    const app = {
      vault: {
        getConfig: () => value,
        setConfig: (_key: string, next: boolean) => {
          value = next
        },
      },
    }
    const evaluate = (script: string): unknown =>
      JSON.parse(Function('app', `return ${script}`)(app) as string)
    await expect(
      withAlwaysUpdateLinks(async () => {
        expect(value).toBe(true)
        throw Error('rename failed')
      }, evaluate)
    ).rejects.toThrow('rename failed')
    expect(value).toBe(false)
    const restore = ownAlwaysUpdateLinks(evaluate)
    expect(value).toBe(true)
    restore()
    expect(value).toBe(false)
  })
  it('refuses to run when the host does not apply the preference', async () => {
    const app = { vault: { getConfig: () => false, setConfig: () => {} } }
    const evaluate = (script: string): unknown =>
      JSON.parse(Function('app', `return ${script}`)(app) as string)
    let ran = false
    await expect(
      withAlwaysUpdateLinks(() => {
        ran = true
      }, evaluate)
    ).rejects.toThrow('Link-update preference did not apply')
    expect(ran).toBe(false)
  })
})
