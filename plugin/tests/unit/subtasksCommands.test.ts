import { beforeEach, describe, expect, it, vi } from 'vitest'
import { detachFrom, makeSubtaskOf, treeOf } from '@/commands/subtasks'
import { load } from 'js-yaml'
import { getNoteRawFrontmatter } from '@/helpers/notesUtils'
import { Task } from '@/entities/Task'
import { TasksList } from '@/entities/TasksList'
import { GlobalStore } from '@/stores/GlobalStore'
import { useVault } from '../helpers/testEnv'

const picker = vi.hoisted(() => ({
  items: [] as { id: string }[],
  open: vi.fn(),
  pick: (_item: { id: string }) => {},
}))
vi.mock('@/components/nodeWork/NodeSuggestModal', () => ({
  NodeSuggestModal: class {
    constructor(
      _app: unknown,
      items: { id: string }[],
      _title: string,
      pick: (item: { id: string }) => void
    ) {
      picker.items = items
      picker.pick = pick
    }
    open = picker.open
  },
}))

const task = (name: string, groups: string[] = []) =>
  new Task({ wikilink: `[[Tasks/${name}]]`, oldProps: { groups } })

describe('subtask parent chooser', () => {
  beforeEach(() => {
    useVault([])
    picker.items = []
    picker.open.mockClear()
  })

  it('opens an empty chooser when the store does not yet contain the current task', () => {
    expect(() => makeSubtaskOf(task('Sample pending task'), [])).not.toThrow()
    expect(picker.items).toEqual([])
    expect(picker.open).toHaveBeenCalledOnce()
  })

  it('offers other tasks but excludes self, descendants and existing parents', () => {
    const parent = task('Sample parent')
    const current = task('Sample current', ['[[Sample parent]]'])
    const child = task('Sample child', ['[[Sample current]]'])
    const grandchild = task('Sample grandchild', ['[[Sample child]]'])
    const other = task('Sample alternative')
    makeSubtaskOf(current, [parent, current, child, grandchild, other, other])
    expect(picker.items.map((item) => item.id)).toEqual([other.taskPath])
  })

  it('excludes descendants while the current task has not reached the store yet', () => {
    const current = task('Sample pending task')
    const child = task('Sample child', ['[[Sample pending task]]'])
    const other = task('Sample alternative')
    makeSubtaskOf(current, [child, other])
    expect(picker.items.map((item) => item.id)).toEqual([other.taskPath])
  })

  it('matches list copies to stored tasks by note path', () => {
    const stored = task('Sample shared')
    const copy = task('Sample shared')
    const child = task('Sample child', ['[[Sample shared]]'])
    const { tree, node } = treeOf([copy, child], [stored, child])
    expect(tree.roots).toEqual([node(copy)])
    expect(tree.children.get(node(copy))).toEqual([node(child)])
  })

  describe('of a task whose one group is written as plain text', () => {
    const PATH = 'Tasks/Sample current.md'
    const current = () => task('Sample current', ['[[Sample project]]'])
    const vaultWithOneGroup = () => {
      const app = useVault([{ path: PATH, content: "---\ngroups: '[[Sample project]]'\n---\n" }])
      return async () => {
        const raw = getNoteRawFrontmatter(await app.vault.read(app.vault.getFileByPath(PATH)!))
        return (raw ? (load(raw) as { groups?: unknown } | null) : null)?.groups
      }
    }

    it('adds the parent beside it', async () => {
      const groups = vaultWithOneGroup()
      const parent = task('Sample parent')
      makeSubtaskOf(current(), [parent])
      picker.pick({ id: parent.taskPath })
      await vi.waitFor(async () =>
        expect(await groups()).toEqual([
          '[[Sample project]]',
          '[[Tasks/Sample parent|Sample parent]]',
        ])
      )
    })

    it('leaves a parent another device named while the chooser was open named once', async () => {
      const groups = vaultWithOneGroup()
      const parent = task('Sample parent')
      makeSubtaskOf(current(), [parent])
      const { app } = GlobalStore.getInstance()
      const theirs = "---\ngroups:\n  - '[[Sample project]]'\n  - '[[Sample parent]]'\n---\n"
      await app.vault.modify(app.vault.getFileByPath(PATH)!, theirs)
      const written = vi.spyOn(app.fileManager, 'processFrontMatter')
      picker.pick({ id: parent.taskPath })
      await written.mock.results[0].value
      expect(await groups()).toEqual(['[[Sample project]]', '[[Sample parent]]'])
    })

    it('keeps it when another parent is taken away', async () => {
      const groups = vaultWithOneGroup()
      await detachFrom(current(), task('Sample parent'))
      expect(await groups()).toEqual(['[[Sample project]]'])
    })

    it('takes it away when it is the parent itself', async () => {
      const groups = vaultWithOneGroup()
      await detachFrom(current(), task('Sample project'))
      expect(await groups()).toBeUndefined()
    })
  })

  it.each([
    ['a list', ['[[Sample parent]]']],
    ['plain text', '[[Sample parent]]'],
  ])('completing the last subtask also completes its parent named as %s', async (_as, groups) => {
    useVault([
      {
        path: 'Tasks/Sample parent.md',
        frontmatter: { type: 'task' },
        content: 'Sample parent body',
      },
      {
        path: 'Tasks/Sample final step.md',
        frontmatter: { type: 'task', groups },
        content: 'Sample task body',
      },
    ])
    const parent = task('Sample parent')
    const child = task('Sample final step', ['[[Sample parent]]'])
    child.content = 'Sample task body'
    const list = new TasksList()
    GlobalStore.getInstance().tasksList.value = list
    list.tasks.set(parent.taskPath, parent)
    list.tasks.set(child.taskPath, child)
    try {
      await child.toggle()
      expect(child.completedAt).not.toBeNull()
      expect(parent.completedAt).not.toBeNull()
    } finally {
      list.cleanup()
      GlobalStore.getInstance().tasksList.value = null
    }
  })
})
