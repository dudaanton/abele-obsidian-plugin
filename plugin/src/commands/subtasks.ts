import { t } from '@/i18n'
// Making and unmaking subtasks: a parent is a task named among a task's groups, so each of these
// writes one link into, or out of, the `groups` property of one task note.
import { Notice, TFile } from 'obsidian'
import type { Task } from '@/entities/Task'
import { GlobalStore } from '@/stores/GlobalStore'
import { pathToWikilink } from '@/helpers/pathsHelpers'
import { buildTaskTree, namesNote, type TaskTree, type TreeNode } from '@/helpers/taskTree'
import { NodeSuggestModal } from '@/components/nodeWork/NodeSuggestModal'
import { createTask } from './createTask'
import { computed, type ComputedRef } from 'vue'

export interface TaskNode extends TreeNode {
  task: Task
}

export const nodeOf = (task: Task): TaskNode => ({
  path: task.taskPath,
  groups: task.groups,
  get done() {
    return !!task.completedAt
  },
  task,
})

/**
 * The tree over every task the vault knows, and the node of a task in it. Tasks are matched by
 * their note, not by object: a list may hold a reactive copy of the task the store has.
 */
function buildIndex(all: Iterable<Task>) {
  const nodes = new Map<string, TaskNode>()
  const mentioned = new Map<string, TaskNode[]>()
  for (const task of all) {
    const path = task.taskPath
    if (nodes.has(path)) continue
    const node = nodeOf(task)
    nodes.set(path, node)
    for (const key of new Set(node.groups.map(groupKey))) {
      const members = mentioned.get(key)
      if (members) members.push(node)
      else mentioned.set(key, [node])
    }
  }
  return { nodes, mentioned, tree: buildTaskTree([], [...nodes.values()]) }
}

// Match the task tree's group spelling, including aliases and case-insensitive paths.
const groupKey = (link: string) =>
  link
    .trim()
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')[0]
    .replace(/\.md$/i, '')
    .trim()
    .toLowerCase()

const indexes = new WeakMap<Iterable<Task>, ComputedRef<ReturnType<typeof buildIndex>>>()

export const vaultTasks = computed(() => [
  ...(GlobalStore.getInstance().tasksList.value?.tasks.values() ?? []),
])

function indexFor(tasks: Iterable<Task>) {
  let index = indexes.get(tasks)
  if (!index) {
    index = computed(() => buildIndex(tasks))
    indexes.set(tasks, index)
  }
  return index.value
}

export function treeOf(shown: Task[], all: Iterable<Task>) {
  let index = indexFor(all)
  const visible = shown.map((task) => index.nodes.get(task.taskPath))
  if (visible.some((node) => !node)) {
    index = buildIndex([...all, ...shown])
    for (const [i, task] of shown.entries()) visible[i] = index.nodes.get(task.taskPath)
  }
  const shownNodes = new Set(visible)
  const children = new Map<TaskNode, TaskNode[]>()
  const roots: TaskNode[] = []
  for (const task of visible) {
    const parents = index.tree.parents.get(task)?.filter((parent) => shownNodes.has(parent)) ?? []
    if (!parents.length) roots.push(task)
    for (const parent of parents) {
      const siblings = children.get(parent)
      if (siblings) siblings.push(task)
      else children.set(parent, [task])
    }
  }
  return {
    tree: { ...index.tree, roots, children },
    node: (task: Task) => index.nodes.get(task.taskPath),
  }
}

const nameOf = (task: Task) => task.title || task.taskName

/** The property as a list: a single group may be written without one, and is still a group. */
function groupsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value as string[]
  return typeof value === 'string' && value.trim() ? [value] : []
}

async function editGroups(task: Task, change: (groups: string[]) => string[]) {
  const { app } = GlobalStore.getInstance()
  const file = app.vault.getAbstractFileByPath(task.taskPath)
  if (!(file instanceof TFile)) return
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    const groups = groupsOf(fm.groups)
    const next = change(groups)
    if (next.length) fm.groups = next
    else delete fm.groups
  })
}

/** A new task under the task note at this path, opened to be named. */
export async function addSubtask(parentPath: string) {
  await createTask({ oldProps: { groups: [pathToWikilink(parentPath)] } })
}

/** Done of all the subtasks of the task note at this path, or null when it has none. */
export function subtasksOfPath(path: string, all: Iterable<Task>) {
  // The header counts direct mentions, including ambiguous names and cyclic links.
  const { mentioned } = indexFor(all)
  const key = groupKey(path)
  const basename = key.split('/').pop()
  const subs = new Set([...(mentioned.get(key) ?? []), ...(mentioned.get(basename) ?? [])])
  const children = [...subs].filter((node) => node.path !== path)
  return children.length
    ? { done: children.filter((node) => node.done).length, total: children.length }
    : null
}

/** Everything under a task, so it is never offered as its own parent. */
function below(tree: TaskTree<TaskNode>, top: TaskNode): Set<TaskNode> {
  const seen = new Set<TaskNode>([top])
  const walk = (n: TaskNode) => {
    for (const s of tree.subtasks.get(n) ?? []) {
      if (!seen.has(s)) {
        seen.add(s)
        walk(s)
      }
    }
  }
  walk(top)
  return seen
}

/** Picks a parent in the quick switcher; the task itself and its subtasks are not offered. */
export function makeSubtaskOf(task: Task, all: Task[]) {
  const { tree, node } = treeOf([task], all)
  const out = below(tree, node(task))
  const already = new Set(tree.parents.get(node(task)) ?? [])
  const seen = new Set<string>()
  const offered = all.filter((t) => {
    if (seen.has(t.taskPath)) return false
    seen.add(t.taskPath)
    return !out.has(node(t)) && !already.has(node(t)) && !t.taskNotFound
  })
  new NodeSuggestModal(
    GlobalStore.getInstance().app,
    offered.map((task) => ({
      id: task.taskPath,
      icon: task.completedAt ? 'circle-check' : 'circle',
      kind: task.completedAt ? t('area.taskDone') : t('area.taskOpen'),
      title: nameOf(task),
      note: task.taskFolder || undefined,
    })),
    t('area.makeASubtaskOf'),
    (picked) => {
      const parent = offered.find((t) => t.taskPath === picked.id)
      if (!parent) return
      // Named meanwhile, on another device most often, it is not named a second time.
      void editGroups(task, (groups) =>
        groups.some((g) => namesNote(g, parent.taskPath))
          ? groups
          : [...groups, pathToWikilink(parent.taskPath)]
      )
    },
    t('area.noParentTask')
  ).open()
}

/** Takes the link to one parent out of the task's groups. */
export async function detachFrom(task: Task, parent: Task) {
  await editGroups(task, (groups) => groups.filter((g) => !namesNote(g, parent.taskPath)))
  new Notice(t('area.subtaskDetached', { task: nameOf(task), parent: nameOf(parent) }))
}
