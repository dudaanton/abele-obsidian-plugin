/**
 * The Firefly import dialog, opened with the address and the token already in the settings:
 * starting a run is not a decision about an address no person chose.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import MigrateFromFireflyModal from '@/components/MigrateFromFireflyModal.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { setRequestGuard, setRequestTransport } from '@/helpers/http'
import { checkRequestDestinations } from '@/secrets/destinations'
import { FIREFLY_TOKEN_KEY_ID, fireflyToken } from '@/secrets/legacy'
import { setSecrets } from '@/secrets/SecretStore'
import { useVault } from '../helpers/testEnv'

const ADDRESS = 'https://firefly.example'
const config = () => AbeleConfig.getInstance()
let sent: { url: string; authorization?: string }[]

beforeEach(() => {
  setSecrets(null)
  const app = useVault([])
  app.secretStorage.setSecret(FIREFLY_TOKEN_KEY_ID, 'value-firefly')
  // A device that has settled its own list and never sent this key itself.
  app.saveLocalStorage('abele-key-destinations-v1', {})
  config().applySettings(undefined)
  config().fireflyBaseUrl = ADDRESS
  vi.spyOn(config(), 'saveSettings').mockResolvedValue(undefined)
  sent = []
  setRequestGuard((r, consent) => checkRequestDestinations(r, config(), consent))
  setRequestTransport(async (r) => {
    sent.push({ url: r.url, authorization: r.headers?.Authorization })
    const json = { data: [], meta: { pagination: { total_pages: 1 } } }
    return { status: 200, headers: {}, text: '', json, arrayBuffer: new ArrayBuffer(0) }
  })
})
afterEach(() => {
  setRequestGuard(undefined)
  setRequestTransport(undefined)
  setSecrets(null)
  vi.restoreAllMocks()
})

const hold = () =>
  (config().fireflyUnconfirmedAddresses = [{ keyId: FIREFLY_TOKEN_KEY_ID, origin: ADDRESS }])
const open = () =>
  mount(MigrateFromFireflyModal, {
    global: {
      stubs: { ObsidianModal: { template: '<div><slot /><slot name="footer" /></div>' } },
    },
  })
const press = async (view: ReturnType<typeof open>, text: string) => {
  await view
    .findAll('button')
    .find((b) => b.text() === text)!
    .trigger('click')
  await flushPromises()
}

it('sends no key to a waiting address because a run was started', async () => {
  hold()
  const view = open()
  await press(view, 'Import')
  expect(sent).toEqual([])
  expect(config().fireflyUnconfirmedAddresses).toHaveLength(1)
  view.unmount()
})

it('allows the waiting address with its own button, then runs', async () => {
  hold()
  const view = open()
  expect(view.get('.abele-key-address-notice').text()).toContain(ADDRESS)
  await press(view, 'Allow this address')
  expect(view.find('.abele-key-address-notice').exists()).toBe(false)
  await press(view, 'Import')
  expect(sent[0].authorization).toBe('Bearer value-firefly')
  view.unmount()
})

it('takes a token typed here as the answer', async () => {
  hold()
  const view = open()
  await view.get('input[type="password"]').setValue('typed-value')
  await press(view, 'Import')
  expect(sent[0].authorization).toBe('Bearer typed-value')
  expect(fireflyToken()).toBe('typed-value')
  expect(config().fireflyUnconfirmedAddresses ?? []).toEqual([])
  view.unmount()
})

it('asks nothing about an address a person set, and checks the balances with it too', async () => {
  const view = open()
  expect(view.find('.abele-key-address-notice').exists()).toBe(false)
  await press(view, 'Import')
  expect(sent.map((one) => one.url)).toContain(`${ADDRESS}/api/v1/accounts?type=asset`)
  view.unmount()
})
