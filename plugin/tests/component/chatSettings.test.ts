/**
 * The chat's own settings dialog, and the one thing in it that destroys something.
 *
 * A chat could be thrown away from the history list, which is a place people go to *open* one —
 * so the way to get rid of the conversation in front of you was to go looking for it in a list
 * of every conversation you have ever had. It belongs here, behind a confirmation, because
 * nothing about it can be undone: the file, its delegated runs and its place in the index all
 * go at once.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick, ref, shallowRef } from 'vue'
import AiChatSettings from '@/components/AiChatSettings.vue'
import Button from '@/components/obsidian/Button.vue'
import ConfirmModal from '@/components/obsidian/ConfirmModal.vue'
import { ChatService } from '@/ai/ChatService'
import { newEntry } from '@/ai/interceptor/entries'
import { ChatInterceptor } from '@/ai/ChatInterceptor'
import { ScriptService } from '@/scripting/ScriptService'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { fakeChatSession } from '../helpers/fakeChatSession'
import { useVault } from '../helpers/testEnv'
import { GlobalStore } from '@/stores/GlobalStore'
import { NodeScopeLedger, type NodeScopeEntry } from '@/ai/nodeScope'

const deleteChat = vi.fn()

/** A real interceptor over a stand-in chat whose agent asks for `defaultId`. */
function interceptorFor(defaultId: string) {
  return new ChatInterceptor({
    conversationVersion: ref(0),
    messages: ref([]),
    findMessage: () => undefined,
    updateVisibleMessages: () => {},
    save: async () => {},
    defaultInterceptors: () => (defaultId ? [newEntry({ id: 'agent-entry', agentId: defaultId })] : []),
  })
}

/** A session with a file behind it, which is what makes the chat something to delete. */
function seed(overrides: Record<string, unknown> = {}) {
  const prompts = { customSystemPrompt: ref(''), customSystemPromptNotePath: ref('') }
  const session = fakeChatSession({
    overrides: {
      currentChatFile: ref({ path: 'AI/Chats/Talk.abchat' }),
      // What this dialog reads and the margin's card never does.
      interceptor: interceptorFor(''),
      ...prompts,
      setPromptField: (field: keyof typeof prompts, value: string) => {
        prompts[field].value = value
      },
      activeProviderId: ref(''),
      activeModelId: ref(''),
      isOverridden: () => false,
      ...overrides,
    },
  })
  // `shallowRef`, not `ref`: a `ref` around an object makes it reactive, and a reactive object
  // unwraps the refs inside it — the dialog reads `session.currentChatFile.value` and would
  // find the file itself there, which is not the shape the real computed hands it.
  vi.spyOn(ChatService, 'getInstance').mockReturnValue({
    activeSession: shallowRef(session),
    deleteChat,
  } as never)
  return session
}

const mountSettings = () =>
  mount(AiChatSettings, {
    global: {
      stubs: {
        ObsidianModal: { template: '<div><slot /><slot name="footer" /></div>' },
        Dropdown: {
          props: ['modelValue', 'options'],
          emits: ['update:model-value'],
          template: `<select :value="modelValue" @change="$emit('update:model-value', $event.target.value)"><option v-for="o in options" :value="o.value">{{ o.display }}</option></select>`,
        },
      },
    },
  })

const deleteButton = (view: ReturnType<typeof mountSettings>) =>
  view.findAllComponents(Button).find((one) => one.props('text') === 'Delete')

beforeEach(() => {
  useVault([])
  AgentRegistry.destroy()
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, agents: [] }
  deleteChat.mockReset().mockResolvedValue(true)
})

it.each(['cleared', 'inherited'])(
  'can revoke a ledger approval when the node scope override is %s',
  async (mode) => {
    const entry: NodeScopeEntry = { kind: 'node', node_id: 'sample-node', access: 'read' }
    const session = seed({
      nodeScopeIdentity: 'sample-settings-chat',
      overrides: ref({ nodeScope: [entry] }),
    })
    const { app } = GlobalStore.getInstance()
    const storage = {
      read: () => app.loadLocalStorage('abele-chat-node-scope-approvals'),
      write: (value: unknown) => app.saveLocalStorage('abele-chat-node-scope-approvals', value),
    }
    new NodeScopeLedger(storage).approve(session, { 'sample-node': 'sample-principal' })
    expect(storage.read()).toHaveProperty('sample-settings-chat')
    session.overrides.value = mode === 'cleared' ? { nodeScope: [] } : {}
    const view = mountSettings()
    try {
      const revoke = view
        .findAllComponents(Button)
        .find((button) => button.props('text') === 'Revoke repository access')
      expect(revoke).toBeDefined()
      await revoke!.vm.$emit('click')
      await flushPromises()
      expect(storage.read()).toEqual({})
    } finally {
      view.unmount()
    }
  }
)

describe('system prompt choices', () => {
  it('uses a labelled kit selector and saves each prompt source without changing the others', async () => {
    const session = seed({ save: vi.fn(async () => {}) })
    const view = mountSettings()
    expect(view.find('input[type="radio"]').exists()).toBe(false)
    const mode = view.findAll('select').find((one) => one.text().includes('Use global default'))!
    expect(mode.exists()).toBe(true)
    await mode.setValue('custom')
    await view.get('textarea').setValue('A fabricated prompt')
    expect(session.customSystemPrompt.value).toBe('A fabricated prompt')
    await mode.setValue('note')
    expect(session.customSystemPrompt.value).toBe('')
    expect(view.find('textarea').exists()).toBe(false)
    await view.get('input[placeholder="Path to note..."]').setValue('Samples/Prompt.md')
    expect(session.customSystemPromptNotePath.value).toBe('Samples/Prompt.md')
    await mode.setValue('default')
    expect(session.customSystemPromptNotePath.value).toBe('')
    expect(session.save).toHaveBeenCalled()
    view.unmount()
  })
})

/** Deleting is done to a chat, not a setting of it: it is in the header's ⋯ (chatArtifactsHeader). */
describe('throwing a chat away', () => {
  it('is not among the settings', () => {
    seed()

    expect(deleteButton(mountSettings())).toBeUndefined()
  })
})

/**
 * The chat's reviewer: its agent's unless this chat picked another, or Off. The first option
 * names the agent's reviewer so following it is not a choice made blind.
 */
describe('the interceptor picker', () => {
  const picker = (view: ReturnType<typeof mountSettings>) =>
    view.findAll('select').find((one) => one.text().includes('Agent default'))!
  /** The reader picker of the entry that is open in the chat's own list. */
  const entryPicker = (view: ReturnType<typeof mountSettings>) =>
    view.find('.abele-interceptors__settings').find('select')

  function withReviewer() {
    const registry = AgentRegistry.getInstance()
    const reviewer = registry.create({ name: 'Reviewer', utility: true })
    const other = registry.create({ name: 'Other', utility: true })
    const interceptor = interceptorFor(reviewer.id)
    const session = seed({ interceptor, save: vi.fn(async () => {}) })
    return { reviewer, other, interceptor, session }
  }

  it("names the agent's reviewer as the default, and starts on it", () => {
    withReviewer()
    const select = picker(mountSettings())

    expect(select.findAll('option')[0].text()).toBe('Agent default (Reviewer)')
    expect((select.element as HTMLSelectElement).selectedIndex).toBe(0)
  })

  it('says off when the agent has no reviewer', () => {
    seed({ interceptor: interceptorFor(''), save: vi.fn(async () => {}) })
    AgentRegistry.getInstance().create({ name: 'Reviewer' })

    expect(picker(mountSettings()).findAll('option')[0].text()).toBe('Agent default (off)')
  })

  it('turns review off for this chat only', async () => {
    const { interceptor } = withReviewer()

    await picker(mountSettings()).setValue('')

    expect(interceptor.isActive).toBe(false)
    expect(interceptor.followsAgent).toBe(false)
  })

  it('starts a list of its own from the agent’s, picks another reviewer there, and goes back', async () => {
    const { interceptor, other, reviewer } = withReviewer()
    const view = mountSettings()

    await picker(view).setValue(':own')
    expect(interceptor.followsAgent).toBe(false)
    expect(interceptor.entries.value.map((e) => e.agentId)).toEqual([reviewer.id])
    await view.find('.abele-interceptors__name').trigger('click')
    await entryPicker(view).setValue(other.id)
    expect(interceptor.agentId.value).toBe(other.id)

    await picker(view).setValue(':agent')
    expect(interceptor.followsAgent).toBe(true)
    expect(interceptor.agentId.value).toBe(reviewer.id)
  })

  it('offers interceptor scripts, and narrows this chat to messages matching a pattern', async () => {
    const { interceptor } = withReviewer()
    ScriptService.getInstance().scriptList.value = [
      {
        path: 'Scripts/guard.js',
        meta: { name: 'Guard', description: '', params: [], interceptor: 30 },
        code: '',
        commandId: 'abele:script-guard',
      },
    ]
    const view = mountSettings()
    await picker(view).setValue(':own')
    await view.find('.abele-interceptors__name').trigger('click')

    await entryPicker(view).setValue('script:Guard')
    expect(interceptor.script.value).toBe('Guard')
    expect(entryPicker(view).text()).not.toContain('missing')
    expect(interceptor.agentId.value).toBe('')

    const field = view.find('input[placeholder="Everything"]')
    await field.setValue('^/todo')
    expect(interceptor.pattern.value).toBe('^/todo')
    await field.setValue('([a-')
    expect(interceptor.pattern.value).toBe('^/todo')
    expect(view.find('.mod-warning').text()).toMatch(/Not saved/)
    ScriptService.getInstance().scriptList.value = []
  })

  it('names a chosen script that is no longer there as missing', async () => {
    const { interceptor } = withReviewer()
    interceptor.script.value = 'Gone'
    const view = mountSettings()
    expect(view.find('.abele-interceptors__name').text()).toBe('Script: Gone · missing')
    await view.find('.abele-interceptors__name').trigger('click')
    expect(entryPicker(view).text()).toContain('Script: Gone · missing')
  })

  it('names how many the agent runs when it runs several', () => {
    const registry = AgentRegistry.getInstance()
    const a = registry.create({ name: 'First reader', utility: true })
    const b = registry.create({ name: 'Second reader', utility: true })
    const interceptor = new ChatInterceptor({
      conversationVersion: ref(0),
      messages: ref([]),
      findMessage: () => undefined,
      updateVisibleMessages: () => {},
      save: async () => {},
      defaultInterceptors: () => [
        newEntry({ id: 'ic-a', agentId: a.id }),
        newEntry({ id: 'ic-b', agentId: b.id }),
      ],
    })
    seed({ interceptor, save: vi.fn(async () => {}) })
    expect(picker(mountSettings()).findAll('option')[0].text()).toBe('Agent default (2 in a row)')
  })
})
