import { computed, reactive } from 'vue'
import { expect, it, vi } from 'vitest'
import { subtasksOfPath, treeOf } from '@/commands/subtasks'
import { Task } from '@/entities/Task'
import { configureAbele, useVault } from '../helpers/testEnv'

it('shares task relationships between lists and headers across label changes', () => {
  useVault(
    ['Sample parent.md', 'Sample first.md', 'Sample second.md'].map((path) => ({
      path,
      content: '',
    }))
  )
  configureAbele().applySettings(undefined)
  const task = (name: string, groups: string[]) =>
    reactive(new Task({ wikilink: `[[${name}]]`, oldProps: { groups } }))
  const parent = task('Sample parent', [])
  const first = task('Sample first', ['[[Sample parent]]'])
  const second = task('Sample second', ['[[Sample parent]]'])
  const all = [parent, first, second]
  const groups = vi.spyOn(Task.prototype, 'groups', 'get')
  try {
    const list = computed(() => treeOf(first.labels.length ? [parent, first] : all, all))
    const reversed = computed(() => treeOf([parent, second, first], all))
    const header = computed(() => subtasksOfPath(parent.taskPath, all))
    expect(list.value.tree.children.get(list.value.node(parent))?.map((node) => node.task)).toEqual(
      [first, second]
    )
    expect(
      reversed.value.tree.children.get(reversed.value.node(parent))?.map((node) => node.task)
    ).toEqual([second, first])
    expect(header.value).toEqual({ done: 0, total: 2 })
    expect(groups).toHaveBeenCalledTimes(3)

    first.oldProps = { groups: ['[[Sample parent]]'], labels: ['sample-status'] }
    expect(list.value.tree.children.get(list.value.node(parent))?.map((node) => node.task)).toEqual(
      [first]
    )
    expect(header.value?.total).toBe(2)
    expect(groups).toHaveBeenCalledTimes(3)

    first.oldProps = { groups: [] }
    expect(list.value.tree.roots.map((node) => node.task)).toEqual([parent, first])
    expect(header.value?.total).toBe(1)
  } finally {
    groups.mockRestore()
  }
})
