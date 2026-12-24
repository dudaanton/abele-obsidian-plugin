import { expect, it } from 'vitest'
import type { App } from 'obsidian'
import { sha256 } from '@abele/sync-sdk/core'
import {
  agentScriptWaiting,
  confirmAgentScript,
  noteAgentScriptWrite,
} from '@/scripting/trust/agentScriptWrites'

it('leaves a script waiting when the storage refuses its confirmation', async () => {
  const data = new Map<string, unknown>()
  let full = false
  const app = {
    loadLocalStorage: (key: string) => data.get(key) ?? null,
    saveLocalStorage: (key: string, value: unknown) => {
      if (full) throw new Error('Sample storage is full')
      data.set(key, structuredClone(value))
    },
  } as unknown as App
  await noteAgentScriptWrite(app, 'Scripts/sample.js', 'one')
  const hash = await sha256(new TextEncoder().encode('typed here'))
  full = true
  expect(() => confirmAgentScript(app, hash)).toThrow('Sample storage is full')
  expect(agentScriptWaiting(app, 'Scripts/sample.js', hash)).toBe(true)
  full = false
  confirmAgentScript(app, hash)
  expect(agentScriptWaiting(app, 'Scripts/sample.js', hash)).toBe(false)
})
