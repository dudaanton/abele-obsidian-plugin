import { computed, isProxy, reactive } from 'vue'
import { expect, it } from 'vitest'
import { Task } from '@/entities/Task'
import { configureAbele } from '../helpers/testEnv'

it('keeps task frontmatter metadata shallow across repeated list reads', () => {
  configureAbele().applySettings(undefined)
  const tasks = Array.from({ length: 3000 }, (_, i) =>
    reactive(
      new Task({
        wikilink: `[[Sample task ${i}]]`,
        oldProps: {
          groups: ['[[Sample group]]'],
          labels: ['sample-initial'],
        },
      })
    )
  )
  const proxies = new Set<object>()
  const lists = Array.from({ length: 3 }, () =>
    computed(() => {
      for (const task of tasks) {
        for (const value of [task.oldProps, task.oldProps.labels, task.oldProps.groups]) {
          if (isProxy(value)) proxies.add(value)
        }
        void task.labels
        void task.groups
      }
      return proxies.size
    })
  )
  for (let change = 0; change < 200; change++) {
    const task = tasks[change]
    task.oldProps = { groups: ['[[Sample group]]'], labels: [`sample-${change}`] }
    for (const list of lists) void list.value
    expect(task.labels).toEqual([`sample-${change}`])
  }
  expect(proxies.size).toBeLessThanOrEqual(tasks.length)
}, 30_000)
