import { expect, it } from 'vitest'
import { hostToolDefinitions, hostToolSchemas } from '@/ai/tools/node/hostContract'

it('offers eight compact schemas with distinct mixed-mode aliases', () => {
  const definitions = hostToolDefinitions(false)
  expect(definitions.map(({ name }) => name)).toEqual([
    'node_ls',
    'node_read',
    'node_search',
    'node_write',
    'node_edit',
    'node_command_run',
    'node_command_status',
    'node_command_cancel',
  ])
  expect(JSON.stringify(definitions).length).toBeLessThanOrEqual(4000)
  const mixed = hostToolDefinitions(true)
  expect(mixed.map(({ name }) => name)).toEqual(
    definitions.map(({ name }) => name.replace(/^node_/, 'host_'))
  )
  expect(mixed.every(({ parameters }) => (parameters.required as string[]).includes('node'))).toBe(
    true
  )
})

it('rejects legacy target and private wire fields in whole-computer calls', () => {
  const { read, edit, run, status } = hostToolSchemas
  expect(read.safeParse({ path: '/sample.txt' }).success).toBe(true)
  expect(read.safeParse({ path: '/sample.txt', project: 'sample' }).success).toBe(false)
  expect(edit.safeParse({ path: 'sample.txt', old_text: '', new_text: 'sample' }).success).toBe(
    false
  )
  expect(run.safeParse({ command: 'echo sample', op_id: 'sample-operation' }).success).toBe(false)
  expect(status.safeParse({ run_id: 'sample-run', cwd: '/sample' }).success).toBe(false)
})
