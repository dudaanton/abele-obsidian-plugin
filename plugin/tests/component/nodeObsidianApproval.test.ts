import { expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { Prompt } from '@abele/node-client'
import NodePermissionCard from '@/components/NodePermissionCard.vue'
import AiToolApproval from '@/components/AiToolApproval.vue'
import { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { ChatService } from '@/ai/ChatService'
import { useVault } from '../helpers/testEnv'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { needsSecretApproval } from '@/ai/tools/secretUtils'
const prompt: Prompt = {
  kind: 'permission',
  prompt_id: 'sample-prompt',
  session_id: 'sample-session',
  run_id: 'obsidian:sample-invocation',
  revision: 1,
  action_digest: 'a'.repeat(64),
  expires_at: Number.MAX_SAFE_INTEGER,
  state: 'pending',
  choice: null,
  installation_id: null,
  delivered: false,
  tool_name: 'create',
  input: {
    invocation_id: 'sample-invocation',
    tool_name: 'create',
    arguments: { path: 'sample.md', content: 'The exact proposed text.' },
    preview: { path: 'sample.md', content: 'The exact proposed text.' },
    vault_id: 'sample-vault',
    revision: 'sample-revision',
  },
}
it.each([false, true])('handles node download bindings (mismatch=%s)', async (mismatch) => {
  const app = useVault([])
  const config = AbeleConfig.getInstance()
  config.ai = { ...DEFAULT_AI_SETTINGS, secrets: [{ name: 'sample', keyId: 'sample-key' }] }
  app.secretStorage.setSecret('sample-key', 'fake-sample-key-value')
  vi.spyOn(config, 'settingsUnreadable', 'get').mockReturnValue(false)
  vi.spyOn(config, 'saveSettings').mockResolvedValue()
  const name = 'download_image'
  const args = {
    url: 'https://attachments.sample.example/image.png',
    headers: { Authorization: 'Bearer ${abele_key:sample}' },
  }
  const view = mount(NodePermissionCard, {
    props: {
      disabled: false,
      prompt: {
        ...prompt,
        tool_name: name,
        input: {
          ...prompt.input,
          tool_name: name,
          arguments: args,
          preview: {
            downloadKeyRecipient: {
              origin: 'https://attachments.sample.example',
              bindings: [{ name: 'sample', keyId: mismatch ? 'other-key' : 'sample-key' }],
            },
          },
        },
      },
    },
  })
  try {
    const buttons = view.findAll('button')
    expect(
      buttons.find((button) => button.text() === 'Allow')?.attributes('disabled')
    ).toBeDefined()
    if (mismatch) {
      expect(view.text()).toContain('The saved key or address differs')
      expect(buttons.some((button) => button.text() === 'Allow this address for these keys')).toBe(
        false
      )
      expect(view.emitted('answer')).toBeUndefined()
      return
    }
    await buttons
      .find((button) => button.text() === 'Allow this address for these keys')!
      .trigger('click')
    await flushPromises()
    expect(view.emitted('answer')).toEqual([['allow', undefined]])
    expect(needsSecretApproval(name, args)).toBe(false)
  } finally {
    view.unmount()
    vi.restoreAllMocks()
  }
})
it('uses the ordinary approval card and routes answers without accessing an active vault chat', async () => {
  useVault([{ path: 'sample.md', content: 'Unrelated local text' }])
  const activeChat = vi.spyOn(ChatService, 'getInstance').mockImplementation(() => {
    throw new Error('Must not use the active vault chat')
  })
  const view = mount(NodePermissionCard, { props: { prompt, disabled: false } })
  try {
    expect(view.findComponent(AiToolApproval).exists()).toBe(true)
    expect(view.text()).toContain('The exact proposed text.')
    expect(view.text()).not.toContain('Unrelated local text')
    await view
      .findAll('button')
      .find((button) => button.text() === 'Allow')!
      .trigger('click')
    expect(view.emitted('answer')).toEqual([['allow', undefined]])
    expect(activeChat).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    vi.restoreAllMocks()
  }
})
it('cancels the exact invocation on Stop without interrupting a fabricated native run ID', async () => {
  const request = vi.fn(async () => ({})),
    refresh = vi.fn(async () => {}),
    report = vi.fn(),
    interrupt = vi.fn()
  const stale = { ...prompt, input: { ...prompt.input, invocation_id: 'another-invocation' } }
  await NodeChatPresenter.prototype.stopFromApproval.call(
    {
      reference: { sessionId: prompt.session_id },
      projection: { value: { prompts: [prompt] } },
      connection: { client: { connected: true, request } },
      refresh,
      report,
      interrupt,
    } as never,
    stale
  )
  expect(request).toHaveBeenCalledWith('obsidian.tools.v1.cancel', {
    invocation_id: 'sample-invocation',
  })
  expect(interrupt).not.toHaveBeenCalled()
  expect(report).not.toHaveBeenCalled()
})
