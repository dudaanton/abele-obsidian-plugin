/**
 * What the button under a refused node call does: it leads to this chat's Node access with the
 * refused place chosen, for a refusal saved by an older version too.
 */
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref, shallowRef } from 'vue'
import type { ChatSession } from '@/ai/ChatSession'
import type { NodeScopeEntry } from '@/ai/nodeScope'
import type { NodeAccessRefusal } from '@/ai/tools/node/accessRefusal'
import { pendingNodeAccess } from '@/components/chat/nodeAccessPending'
import { useChatNodeAccess } from '@/composables/useChatNodeAccess'
import { useVault } from '../helpers/testEnv'

afterEach(() => (pendingNodeAccess.value = null))

it.each(['no-access', 'not-approved'] as const)(
  'opens Node access on the refused place and notices it was given (%s)',
  (kind) => {
    useVault([])
    const overrides = ref<{ nodeScope: NodeScopeEntry[] }>({ nodeScope: [] })
    const session = shallowRef({ overrides } as unknown as ChatSession)
    const openSetup = vi.fn()
    let access!: ReturnType<typeof useChatNodeAccess>
    const view = mount(
      defineComponent({
        setup() {
          access = useChatNodeAccess({ session, openSetup })
          return () => h('div')
        },
      })
    )
    const refusal: NodeAccessRefusal = {
      kind,
      node_id: 'sample-node',
      project_id: 'sample-project',
    }
    expect(access.refusalGiven(refusal)).toBe(false)
    access.onNodeAccess(refusal)
    expect(openSetup).toHaveBeenCalledExactlyOnceWith('scope')
    expect(pendingNodeAccess.value).toMatchObject({
      node_id: 'sample-node',
      project_id: 'sample-project',
    })
    overrides.value = {
      nodeScope: [
        {
          kind: 'project',
          node_id: 'sample-node',
          project_id: 'sample-project',
          access: 'read',
        },
      ],
    }
    expect(access.refusalGiven(refusal)).toBe(true)
    view.unmount()
  }
)
