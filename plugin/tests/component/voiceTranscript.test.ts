import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import VoiceTranscript from '@/components/VoiceTranscript.vue'

it('follows live words, then starts the final transcript at the beginning', async () => {
  const wrapper = mount(VoiceTranscript, { props: { settled: 'Sample live words' } })
  const view = wrapper.element as HTMLElement
  Object.defineProperties(view, {
    scrollHeight: { value: 1000 },
    clientHeight: { value: 150 },
  })
  await wrapper.setProps({ settled: 'More live words' })
  expect(view.scrollTop).toBe(1000)
  await wrapper.setProps({ settled: 'First final words', final: true })
  expect(view.scrollTop).toBe(0)
  expect(wrapper.classes()).toContain('abele-voice-transcript--final')
  view.scrollTop = 90
  await wrapper.setProps({ settled: 'First final words' })
  expect(view.scrollTop).toBe(90)
  wrapper.unmount()
})
