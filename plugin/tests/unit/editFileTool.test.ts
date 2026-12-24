import { describe, it, expect } from 'vitest'
import type { TFile } from 'obsidian'
import { createEditFileTool } from '@/ai/tools/EditFileTool'
import { useVault } from '../helpers/testEnv'

describe('edit', () => {
  it('writes the replacement as given, dollar signs included', async () => {
    const app = useVault([{ path: 'A.md', content: 'price: TBD' }])
    await createEditFileTool({ skipScope: true }).execute('1', {
      path: 'A.md',
      old_string: 'TBD',
      new_string: "$& and $' and $1",
    })
    expect(await app.vault.read(app.vault.getAbstractFileByPath('A.md') as TFile)).toBe(
      "price: $& and $' and $1"
    )
  })
})

describe('edit of a string that is in the file more than once', () => {
  const list = '## Monday\n- [ ] Call back\n## Friday\n- [ ] Call back\n'
  const edit = (old_string: string, new_string: string, opts = {}) =>
    createEditFileTool({ skipScope: true, ...opts }).execute('1', {
      path: 'A.md',
      old_string,
      new_string,
    })
  const setup = (content = list) => {
    const app = useVault([{ path: 'A.md', content }])
    return () => app.vault.read(app.vault.getAbstractFileByPath('A.md') as TFile)
  }

  it('is refused for an agent, saying how many and what to do', async () => {
    const read = setup()
    await expect(edit('- [ ] Call back', '- [x] Call back')).rejects.toThrow(
      /found 2 times.*Nothing was changed.*surrounding text/s
    )
    expect(await read()).toBe(list)
  })

  it('goes through once the text around it names one place', async () => {
    const read = setup()
    await edit('## Friday\n- [ ] Call back', '## Friday\n- [x] Call back')
    expect(await read()).toBe('## Monday\n- [ ] Call back\n## Friday\n- [x] Call back\n')
  })

  it('counts places that overlap', async () => {
    const read = setup('aaa')
    await expect(edit('aa', 'b')).rejects.toThrow('found 2 times')
    expect(await read()).toBe('aaa')
  })

  it('is refused for an agent when the string is empty', async () => {
    const read = setup()
    await expect(edit('', 'top')).rejects.toThrow('old_string is empty')
    expect(await read()).toBe(list)
  })

  it('changes the first one for a script, as it always has', async () => {
    const read = setup()
    await edit('- [ ] Call back', '- [x] Call back', { scriptAuthor: true })
    expect(await read()).toBe('## Monday\n- [x] Call back\n## Friday\n- [ ] Call back\n')
    await edit('', 'top\n', { scriptAuthor: true })
    expect(await read()).toMatch(/^top\n## Monday/)
  })
})
