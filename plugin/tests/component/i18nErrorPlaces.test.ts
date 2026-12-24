import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import AiChatMessageDetails from '@/components/AiChatMessageDetails.vue'
import ConnectionEventChunk from '@/components/sync/ConnectionEventChunk.vue'
import { screens as german } from '@/i18n/locales/de/screens'
import type { ActivityChunk } from '@/sync/activityHistory'
import { initializeLocale } from '../helpers/i18n'

beforeEach(() => initializeLocale('de'))
afterEach(() => initializeLocale('en'))

const activity = (text: string): ActivityChunk =>
  ({ first: 0, events: [{ at: 1_700_000_000_000, text }] }) as unknown as ActivityChunk

it('translates a line of the activity log where it is shown and keeps the stored line', () => {
  const chunk = activity('The local folder is missing; sync remains stopped')
  const row = mount(ConnectionEventChunk, { props: { chunk } })
  expect(row.text()).toContain(german['screens.said.folderMissing'])
  expect(chunk.events[0].text).toBe('The local folder is missing; sync remains stopped')
  row.unmount()
})

it('shows a line of the activity log it does not know as it was written', () => {
  const row = mount(ConnectionEventChunk, { props: { chunk: activity('Sample line 42') } })
  expect(row.text()).toContain('Sample line 42')
  row.unmount()
})

const RESULT = 'OpenAI API error 401: sample key refused'
const picture = (toolName: string) =>
  mount(AiChatMessageDetails, {
    props: {
      message: { role: 'tool', content: '', timestamp: 1, toolName, toolResult: RESULT } as never,
      actions: false,
      captureSelection: vi.fn(),
      askHere: vi.fn(),
    },
  })

it('says why there is no picture above the result the agent read', () => {
  const details = picture('generate_image')
  expect(details.get('[data-find-part="result"]').text()).toContain('sample key refused')
  expect(details.get('[data-find-part="result"]').text()).not.toContain(
    german['screens.provider.key']
  )
  expect(details.text()).toContain(german['screens.provider.key'])
  details.unmount()
})

it('adds nothing to the result of another tool', () => {
  const details = picture('read_note')
  expect(details.text()).not.toContain(german['screens.provider.key'])
  details.unmount()
})
