import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import HttpSendPreview from '@/components/debugger/http/HttpSendPreview.vue'
import RequestsPanel from '@/components/debugger/http/RequestsPanel.vue'
import ConnectionWindow from '@/components/sync/ConnectionWindow.vue'
import { screens as german } from '@/i18n/locales/de/screens'
import { initializeLocale } from '../helpers/i18n'
import { tokenUiFixture } from '@/testing/tokenUiFixture'

beforeEach(() => initializeLocale('de'))
afterEach(() => {
  initializeLocale('en')
  vi.restoreAllMocks()
})

it('says in the reader’s language what a request file leaves out', () => {
  const panel = mount(RequestsPanel, {
    props: {
      collections: [
        {
          name: 'Samples',
          requests: [],
          file: {
            path: 'samples.http',
            problem: { line: 4, text: 'Credential omitted: the value of sample-token' },
          },
        },
      ] as never,
    },
  })
  expect(panel.text()).toContain('sample-token')
  expect(panel.text()).not.toMatch(/Credential|the value/)
  panel.unmount()
})

it('says in the reader’s language why a request cannot be shown before it goes', async () => {
  const card = mount(HttpSendPreview, {
    props: {
      params: { id: 'Samples/a.http' },
      read: async () => {
        throw new Error('Too many network redirects')
      },
    },
  })
  await flushPromises()
  expect(card.text()).toContain(german['screens.said.redirects'])
  card.unmount()
})

it('shows a stopped connection translated and keeps its error as it was', () => {
  const ui = tokenUiFixture()
  const id = ui.rows.value[0].id
  const reason = 'The local folder is missing; sync remains stopped'
  ui.publish(id, { error: reason })
  const view = mount(ConnectionWindow, {
    props: { ui, connectionId: id },
    global: { stubs: { Modal: { template: '<div><slot /></div>' }, SelectiveSync: true } },
  })
  expect(view.get('.abele-sync-window__error').text()).toBe(german['screens.said.folderMissing'])
  expect(ui.activity.value[id]?.error).toBe(reason)
  view.unmount()
})
