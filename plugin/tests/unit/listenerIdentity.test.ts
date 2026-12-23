import { expect, it, vi } from 'vitest'
import {
  claimDelegationIdentity,
  ownsDelegationIdentity,
  renameDelegationIdentity,
} from '@/ai/delegationIdentity'

vi.mock('@/stores/GlobalStore', () => {
  let owners: unknown
  const app = {
    loadLocalStorage: () => owners,
    saveLocalStorage: (_: string, value: unknown) => {
      owners = value
    },
  }
  return { GlobalStore: { getInstance: () => ({ app }) } }
})

it('moves listener ownership with a parent folder without granting it to copies or siblings', () => {
  claimDelegationIdentity('sample', 'Chats/Inbox/sample.abchat')
  claimDelegationIdentity('other', 'Chats/Inbox2/sample.abchat')
  renameDelegationIdentity('Chats/Inbox', 'Moved')
  expect(ownsDelegationIdentity('sample', 'Moved/sample.abchat')).toBe(true)
  expect(ownsDelegationIdentity('sample', 'Chats/Inbox/sample.abchat')).toBe(false)
  expect(ownsDelegationIdentity('other', 'Chats/Inbox2/sample.abchat')).toBe(true)
  expect(claimDelegationIdentity('sample', 'Copy/sample.abchat')).toBe(false)
})
