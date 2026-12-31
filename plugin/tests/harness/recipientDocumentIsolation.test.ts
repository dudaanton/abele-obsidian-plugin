import { recipientLayoutProbe } from '../helpers/keyDestinationLayoutProbe'
import { vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync('tests/e2e/' + file + '.ts', 'utf8')

it('uses recipient owner documents and fixture close handles', () => {
  const probe = readFileSync('tests/helpers/keyDestinationLayoutProbe.ts', 'utf8')
  expect(probe).toContain('const doc = modal.ownerDocument')
  expect(probe).toContain('closeFixture')
  expect(source('keyDestinationLayout.e2e.test')).toContain('recipientModal(')
})

it('discovers the secondary document and closes an owned fixture even if discovery times out', async () => {
  const drawer = document.implementation.createHTMLDocument()
  const modal = drawer.body.appendChild(drawer.createElement('div'))
  modal.className = 'modal'
  modal.dataset.abeleFixture = 'key-destinations'
  const close = vi.fn(() => modal.remove())
  const host = { __e2eHost: { surfaces: drawer } }
  const { openRecipientFixture, recipientModal } = new Function(
    'window',
    'document',
    recipientLayoutProbe + '; return {openRecipientFixture, recipientModal}'
  )(host, document)
  const fixture = openRecipientFixture('key-destinations', {
    openDialog: (_name: string, options: { onFixtureOpened: (close: () => void) => void }) =>
      options.onFixtureOpened(close),
  })
  expect(recipientModal('key-destinations')).toBe(modal)
  await fixture.closeFixture(undefined)
  expect(close).toHaveBeenCalledOnce()
  expect(recipientModal('key-destinations')).toBeUndefined()
})
