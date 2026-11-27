import { expect, it, vi } from 'vitest'
import {
  acquirePerformanceMetrics,
  releasePerformanceMetrics,
} from '../e2e/helpers/performanceMetricsLease'

it('shares one thread-time domain until the last metrics reader releases it', async () => {
  const calls: string[] = []
  const debuggerApi = {
    sendCommand: vi.fn(async (method: string, params?: { timeDomain?: string }) => {
      calls.push(method + (params?.timeDomain ? ':' + params.timeDomain : ''))
    }),
  }
  const owner = {}
  await acquirePerformanceMetrics(debuggerApi, owner)
  await acquirePerformanceMetrics(debuggerApi, owner)
  expect(calls).toEqual(['Performance.enable:threadTicks'])
  await releasePerformanceMetrics(debuggerApi, owner)
  expect(calls).toEqual(['Performance.enable:threadTicks'])
  await releasePerformanceMetrics(debuggerApi, owner)
  expect(calls).toEqual(['Performance.enable:threadTicks', 'Performance.disable'])
})

it('waits for a final disable before starting a new metrics reader', async () => {
  const calls: string[] = []
  let finishDisable!: () => void
  const api = {
    sendCommand: async (method: string) => {
      calls.push(method)
      if (method === 'Performance.disable' && calls.filter((call) => call === method).length === 1)
        await new Promise<void>((resolve) => {
          finishDisable = resolve
        })
    },
  }
  const host = {}
  await acquirePerformanceMetrics(api, host)
  const closing = releasePerformanceMetrics(api, host)
  const opening = acquirePerformanceMetrics(api, host)
  await Promise.resolve()
  expect(calls).toEqual(['Performance.enable', 'Performance.disable'])
  finishDisable()
  await Promise.all([closing, opening])
  expect(calls).toEqual(['Performance.enable', 'Performance.disable', 'Performance.enable'])
  await releasePerformanceMetrics(api, host)
})
