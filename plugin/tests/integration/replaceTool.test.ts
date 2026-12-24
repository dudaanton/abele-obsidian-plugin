import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TFile, type App } from 'obsidian'
import { useVault } from '../helpers/testEnv'
import { ScopeResolver } from '@/ai/ScopeResolver'
import { createReplaceTool } from '@/ai/tools/ReplaceTool'

const path = 'Notes/sample.md'
let app: App

beforeEach(() => {
  app = useVault([
    { path, frontmatter: { status: 'draft' }, content: 'Sample body\n' },
  ]) as unknown as App
  ScopeResolver.getInstance().setFullVaultAccess(true)
})

const file = () => app.vault.getAbstractFileByPath(path) as TFile
const replace = (...actions: Record<string, string>[]) =>
  createReplaceTool().execute('call', { path, actions })

describe('replace in a note that is open', () => {
  it('leaves words the editor has not saved yet alone', async () => {
    const editor = { getValue: () => 'Sample body and unsaved words', setValue: vi.fn() }
    vi.spyOn(app.workspace, 'getLeavesOfType').mockReturnValue([
      { view: { file: file(), editor } },
    ] as never)

    await replace(
      { type: 'set-property', property: 'status', value: 'done' },
      { type: 'replace-in-content', old_value: 'Sample', value: 'Example' }
    )

    expect(editor.setValue).not.toHaveBeenCalled()
    expect(await app.vault.read(file())).toContain('Example body')
  })
})
