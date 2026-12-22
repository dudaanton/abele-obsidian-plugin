import { describe, expect, it } from 'vitest'
import {
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  restoreDesktopWindow,
} from './helpers/obsidianCli'
import { approvalScript } from './helpers/approvalFlowScript'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')

describe('approval transitions in the running chat', () => {
  it.each(onPhone() ? ['phone'] : ['desktop', 'mobile'])(
    '%s preserves scoped listing, first trust and covered batch approvals',
    async (screen) => {
      expect(isObsidianRunning() && hasTestApi()).toBe(true)
      try {
        if (screen === 'mobile') {
          await reloadApp('app.emulateMobile(true)')
          evalRaw("require('@electron/remote').getCurrentWindow().setContentSize(390, 844)")
        }
        // Native screenshots have their own bounded host calls; the semantic waits above
        // still fail after five seconds. Allow the complete probe to return that evidence.
        const raw = await evalLong(approvalScript(screen), 180_000)
        if (raw.startsWith('Error:')) throw Error(raw)
        const report = JSON.parse(raw)
        console.info(JSON.stringify(report))
        expect(report.error).toBe('')
        expect(report.listed).toEqual(['ApprovalSample/', 'Nested/', 'visible.md'])
        expect(report.executed).toEqual(['key-first', 'batch-first', 'batch-second', 'batch-third'])
        expect(report.persisted).toEqual(['https://api.sample.example'])
        expect(report.correctHeader).toBe(true)
        expect(report.transportCalls).toBe(1)
        expect(report.downloadHops).toEqual([
          'authenticated',
          'signed redirect',
          'authenticated',
          'signed redirect',
        ])
        expect(report.redacted).toBe(true)
        expect(report.readback).toBe(true)
        expect(report.noPlaintext).toBe(true)
        expect(report.mcpChangedPending).toBe(true)
        expect(report.mcpSeparatelyAllowed).toBe(true)
        expect(report.skippedWrite).toBe(true)
        expect(report.unreadablePending).toBe(true)
        expect(report.chatViews).toBeGreaterThan(0)
        expect(report.cards).toEqual(
          [
            'key:key-first',
            'image:image-first',
            'batch:batch-first',
            'batch:uncovered',
            'mcp:mcp-first',
            'unreadable:unreadable-first',
          ].flatMap((state) => Array(report.chatViews).fill(state))
        )
        expect(report.frames.length).toBeGreaterThan(0)
        expect([...new Set(report.frames)]).toEqual([
          'key:key-first',
          'image:image-first',
          'batch:batch-first',
          'batch:uncovered',
          'mcp:mcp-first',
          'unreadable:unreadable-first',
        ])
        expect(report.shots).toHaveLength(8)
        expect(report.shots.some((path: string) => path.startsWith('no picture:'))).toBe(false)
      } finally {
        if (screen === 'mobile') await restoreDesktopWindow()
      }
    },
    240_000
  )
})
