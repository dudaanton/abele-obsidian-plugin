import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const source = readFileSync('tests/e2e/taskRecurrence.e2e.test.ts', 'utf8')
const cleanup = source
  .slice(source.indexOf('    config.tasksFolder = oldFolder'), source.indexOf('\n})()`'))
  .replace(/\n {2}}\s*$/, '')

it.each(['retained', 'detached', 'fixture'])(
  'restores only a still attached original leaf: %s',
  async (state) => {
    const active = {},
      leaf = { detach: vi.fn() }
    const setActiveLeaf = vi.fn()
    const config = { tasksFolder: 'Next' }
    const app = {
      workspace: {
        iterateRootLeaves: (visit: (leaf: unknown) => void) => {
          if (state === 'retained') visit(active)
        },
        setActiveLeaf,
        leftSplit: { expand: vi.fn() },
        rightSplit: { expand: vi.fn() },
      },
      vault: { getAbstractFileByPath: () => null },
    }
    await new Function(
      'config',
      'oldFolder',
      'leaf',
      'activeLeaf',
      'app',
      'left',
      'right',
      'folder',
      `return (async()=>{${cleanup}})()`
    )(config, 'Previous', leaf, state === 'fixture' ? leaf : active, app, true, true, 'Sample')
    expect(config.tasksFolder).toBe('Previous')
    expect(leaf.detach).toHaveBeenCalledOnce()
    expect(setActiveLeaf).toHaveBeenCalledTimes(state === 'retained' ? 1 : 0)
  }
)

it('does not send a completion tap while the native preview or another overlay covers the control', async () => {
  const pressBody = source.slice(
    source.indexOf('  const press = async el =>'),
    source.indexOf('  const shoot = async label =>')
  )
  const tap = vi.fn()
  const el = {
    scrollIntoView: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 40, height: 40 }),
    contains: () => false,
  }
  const press = new Function(
    'document',
    'requestAnimationFrame',
    'until',
    'host',
    'innerHeight',
    `${pressBody};return press`
  )(
    { elementFromPoint: () => ({}) },
    (work: () => void) => work(),
    async (ready: () => boolean) => {
      if (!ready()) throw Error('covered')
    },
    { tap },
    844
  )
  await expect(press(el)).rejects.toThrow('covered')
  expect(tap).not.toHaveBeenCalled()
})
