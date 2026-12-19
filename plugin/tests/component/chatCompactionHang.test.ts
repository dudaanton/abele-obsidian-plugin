import { performance } from 'node:perf_hooks'
import { mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import AiChat from '@/components/AiChat.vue'
import AiChatMessage from '@/components/AiChatMessage.vue'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { fakeChatSession } from '../helpers/fakeChatSession'
import { useFakeClock } from '../helpers/fakeClock'
import { IDBFactory } from 'fake-indexeddb'
import { NodeService } from '@/node/NodeService'

const advance = useFakeClock()

it.each([
  { turns: 10, tools: 10 },
  { turns: 1, tools: 500 },
])(
  'keeps a repeatedly compacted tool conversation responsive on reopen (%j)',
  async ({ turns, tools }) => {
    useVault([])
    vi.stubGlobal('indexedDB', new IDBFactory())
    AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
    const service = ChatService.getInstance()
    vi.spyOn(service, 'ensureInitialized').mockImplementation(() => {})
    const messages = ref<ChatMessage[]>([])
    vi.spyOn(service, 'activeSession', 'get').mockReturnValue({
      value: fakeChatSession({
        messages,
        kind: 'chat',
        overrides: { delegationParentId: 'sample-parent' },
      }),
    } as never)
    const rows: ChatMessage[] = []
    const add = (message: Partial<ChatMessage>) =>
      rows.push({
        id: `sample-${rows.length}`,
        parentId: rows.at(-1)?.id,
        role: 'assistant',
        content: 'Sample response.',
        timestamp: rows.length + 1,
        ...message,
      })
    try {
      for (let compact = 1; compact <= 50; compact++) {
        for (let turn = 0; turn < turns; turn++) {
          add({ role: 'user', content: 'Inspect the sample project.' })
          for (let tool = 0; tool < tools; tool++)
            add({
              role: 'tool-call',
              content: '',
              toolName: 'node_read',
              toolStatus: 'approved',
              toolCallId: `call-${rows.length}`,
              toolParams: { path: 'Sample/file.ts' },
              toolResult: 'Sample result. '.repeat(100),
            })
          add({})
        }
        add({ role: 'system', content: 'Sample compaction summary. '.repeat(100) })
        if (compact !== 1 && compact !== 50) continue
        messages.value = [...rows]
        const start = performance.now()
        const wrapper = mount(AiChat, { global: { stubs: { Markdown: true } } })
        try {
          await nextTick()
          const opened = performance.now() - start
          const input = wrapper.get('textarea')
          const pressed = performance.now()
          await input.setValue('Sample follow-up')
          const inputMs = performance.now() - pressed
          const idle = performance.now()
          await advance(1000)
          const idleMs = performance.now() - idle
          const button = performance.now()
          await wrapper.get('.abele-chat-input__expand').trigger('click')
          const buttonMs = performance.now() - button
          expect(wrapper.find('.abele-chat-input--expanded').exists()).toBe(true)
          console.info('COMPACTION_OPEN', {
            compact,
            count: rows.length,
            opened,
            input: inputMs,
            idle: idleMs,
            button: buttonMs,
            mounted: wrapper.findAllComponents(AiChatMessage).length,
          })
          expect(wrapper.findAllComponents(AiChatMessage).length).toBeLessThanOrEqual(90)
          expect(opened).toBeLessThan(1000)
          expect(idleMs).toBeLessThan(1000)
          expect(buttonMs).toBeLessThan(1000)
        } finally {
          wrapper.unmount()
        }
      }
    } finally {
      NodeService.destroyCurrent()
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  },
  30000
)
