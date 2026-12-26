import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import DesktopIncidents from '@/components/settings/DesktopIncidents.vue'
import { parseIncidents } from '@/diagnostics/healthRecords'

const sample = JSON.stringify({
  kind: 'sample',
  at: 100,
  heapUsed: 104857600,
  heapLimit: 2147483648,
  privateKiB: null,
  tabs: 3,
  working: 2,
  branches: 1,
  largestBytes: 1200,
  action: 'send',
  ageMs: 200,
})
const crash = '{"kind":"incident","at":200,"reason":"oom"}'
const recovered = '{"kind":"recovered","at":200}'
const gpu = '{"kind":"incident","at":50,"reason":"gpu"}'

it.each([
  ['crashed', 120000, 70, 'Probably out of memory'],
  ['abnormal-exit', 1000, 80, 'Probably out of memory'],
  ['crashed', 120001, 95, 'Crashed'],
  ['crashed', 1000, 69, 'Crashed'],
  ['oom', 1000, 95, 'Out of memory'],
])('labels %s with a sample %d ms old at %d percent', (reason, age, used, label) => {
  const at = 200000
  const rows = parseIncidents([
    [
      JSON.stringify({ kind: 'incident', at, reason, contentsId: 1, exitCode: -5 }),
      JSON.stringify({
        ...JSON.parse(sample),
        at: at - Number(age),
        contentsId: 1,
        heapUsed: used,
        heapLimit: 100,
      }),
    ],
  ])
  const view = mount(DesktopIncidents, { props: { incidents: rows } })
  expect(view.text().toLowerCase()).toContain(String(label).toLowerCase())
  expect(rows[0].exitCode).toBe(-5)
  view.unmount()
})

it('matches only the same contents id for a window crash', () => {
  const scopedSample = (at: number, contentsId: number) =>
    JSON.stringify({ ...JSON.parse(sample), at, contentsId })
  const rows = parseIncidents([
    [
      '{"kind":"incident","at":200,"reason":"oom","contentsId":1}',
      '{"kind":"incident","at":201,"reason":"oom","contentsId":3}',
      '{"kind":"incident","at":202,"reason":"gpu"}',
      crash,
      scopedSample(110, 1),
      scopedSample(120, 2),
      sample,
    ],
  ])
  expect(rows.map((row) => row.sample?.at)).toEqual([120, undefined, 110, 120])
})

it('hides the section when there are no incidents', () => {
  const view = mount(DesktopIncidents, { props: { incidents: parseIncidents([[sample]]) } })
  expect(view.find('section').exists()).toBe(false)
})

it('shows a matched sample and copies plain-text details', async () => {
  const copy = vi.fn().mockResolvedValue(undefined)
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } })
  const view = mount(DesktopIncidents, {
    props: { incidents: parseIncidents([[crash, recovered], [sample]]) },
  })
  try {
    expect(view.text()).toContain('Out of memory')
    expect(view.text()).toContain('100 MiB')
    expect(view.text()).toContain('Working chats 2')
    expect(view.text()).toContain('Recovered automatically')
    await view.get('button').trigger('click')
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('Working chats 2'))
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('Delegate branches 1'))
  } finally {
    view.unmount()
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('lists recent incidents and ignores future samples, torn lines and unknown values', () => {
  const incidents = parseIncidents([
    [gpu, crash, '{"kind":', '{"kind":"incident","at":300,"reason":"unexpected"}'],
    [sample],
  ])
  const view = mount(DesktopIncidents, { props: { incidents } })
  expect(view.findAll('.setting-item')).toHaveLength(2)
  expect(view.text()).toContain('Graphics process stopped')
  expect(view.text()).toContain('No earlier health sample')
  expect(view.text()).toContain('Automatic recovery not confirmed')
  expect(view.text()).not.toContain('unexpected')
})
