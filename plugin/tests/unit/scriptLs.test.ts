/** `ls()` in a script: the names in a folder, whatever they start with. */
import { describe, expect, it } from 'vitest'
import { buildScriptContext } from '@/scripting/ScriptContext'
import { useVault } from '../helpers/testEnv'

const context = () =>
  buildScriptContext({ params: {}, logs: [], signal: new AbortController().signal })

describe('listing a folder from a script', () => {
  it('keeps every name when the first starts with a bracket', async () => {
    useVault([{ path: 'Reports/(2024) Summary.md' }, { path: 'Reports/Plan.md' }])

    expect(await context().ls('Reports')).toEqual(['(2024) Summary.md', 'Plan.md'])
  })

  it('keeps a lone one, and one at the top of the vault', async () => {
    useVault([{ path: '(2024) Summary.md' }])

    expect(await context().ls()).toEqual(['(2024) Summary.md'])
  })

  it('is empty for an empty folder and an empty vault', async () => {
    const app = useVault([])
    expect(await context().ls()).toEqual([])
    await app.vault.createFolder('Empty')
    expect(await context().ls('Empty')).toEqual([])
  })
})
