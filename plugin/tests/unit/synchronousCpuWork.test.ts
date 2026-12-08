import { expect, it, vi } from 'vitest'
import { measureSynchronousCpuWork } from '@/testing/synchronousCpuWork'

it('measures CPU spent by the operation without charging descheduled wall time', () => {
  const cpu = vi.fn().mockReturnValueOnce(100).mockReturnValueOnce(120)
  const work = vi.fn(() => 'resolved')
  expect(measureSynchronousCpuWork(work, cpu)).toEqual({ value: 'resolved', cpuMs: 20 })
  expect(work).toHaveBeenCalledOnce()
})

it('keeps expensive synchronous work visible', () => {
  const cpu = vi.fn().mockReturnValueOnce(100).mockReturnValueOnce(400)
  expect(measureSynchronousCpuWork(() => 1, cpu).cpuMs).toBe(300)
})
