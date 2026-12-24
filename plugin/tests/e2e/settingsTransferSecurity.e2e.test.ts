import { modalDismiss } from './helpers/modalDismiss'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { toText } from '@/transfer/frames'
import { encodePayload } from '@/transfer/payload'
import type { TransferPayload } from '@/transfer/types'
import {
  enterPhone,
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { settledGeometry } from '../helpers/settledGeometry'

targets('desktop')
const available = isObsidianRunning() && hasTestApi()
const shots = shotDir('abele-transfer-security')
const config = 'window.__abeleTest.AbeleConfig.getInstance()'

/**
 * Opens the plugin's settings on their list of pages. A phone keeps the page the settings were
 * closed on, and opening the same tab again draws nothing anew: the list was then missing, only
 * the page it had led to standing there. So the old drawing goes first and a new one is asked for.
 */
const OPEN_SETTINGS = `
        const openSettings = async () => {
          const before = app.setting.activeTab;
          before?.hide?.(); app.setting.close();
          for (let i = 0; i < 100 && before?.containerEl.querySelector('.abele-settings'); i++) await wait(50);
          if (before?.containerEl.querySelector('.abele-settings')) throw new Error('The settings closed before were never taken down');
          app.setting.open(); app.setting.openTabById('abele');
          const came = async test => { for (let i = 0; i < 100 && !test(); i++) await wait(50); return test() };
          if (!await came(() => app.setting.activeTab?.id === 'abele')) throw new Error('The Abele settings tab did not open: ' + app.setting.activeTab?.id);
          app.setting.activeTab.display();
          if (!await came(() => app.setting.activeTab?.containerEl.querySelector('.abele-settings__nav'))) throw new Error('The settings drew no list of pages');
          return app.setting.activeTab.containerEl;
        };`

const incoming: TransferPayload = {
  v: 1,
  at: '',
  entries: [
    {
      section: 'maps',
      id: 'maps',
      label: 'Sample maps',
      data: {
        mapStyleUrl: 'https://maps.example/sample.json',
        ai: { permissionMode: 'allow-all' },
        secretStore: { sample: true },
      },
      secretIds: ['abele-sample-unrelated-key'],
    },
    {
      section: 'ai-providers',
      id: 'sample-transfer-provider',
      label: 'Sample provider',
      data: {
        id: 'sample-transfer-provider',
        name: 'Sample provider',
        baseUrl: 'https://api.example/v1',
        apiKeyId: 'abele-sample-transfer-key',
        models: [],
      },
      secretIds: ['abele-sample-unrelated-key'],
    },
    {
      section: 'github',
      id: 'github',
      label: 'Sample GitHub preferences',
      data: {
        github: {
          openLinks: false,
          keyId: 'abele-sample-unrelated-key',
          server: 'https://unused.example',
        },
      },
    },
    {
      section: 'github-connections',
      id: 'sample-transfer-connection',
      label: 'Sample connection',
      data: {
        id: 'sample-transfer-connection',
        name: 'Sample connection',
        server: '',
        keyId: 'abele-sample-transfer-key',
        owners: [],
        isDefault: true,
      },
    },
    {
      section: 'automations',
      id: 'sample-transfer-rule',
      label: 'Sample automation',
      data: {
        id: 'sample-transfer-rule',
        name: 'Sample automation',
        enabled: true,
        event: 'note.created',
        scriptName: 'Sample missing script',
        noteTypes: [],
        folders: [],
        params: {},
      },
    },
    {
      section: 'header-buttons',
      id: 'sample-transfer-button',
      label: 'Sample button',
      data: {
        id: 'sample-transfer-button',
        name: 'Sample button',
        enabled: true,
        icon: 'star',
        scriptName: 'Sample missing script',
        noteTypes: [],
        params: {},
      },
    },
  ],
  secrets: {
    'abele-sample-transfer-key': 'invented-arriving-value',
    'abele-sample-unrelated-key': 'invented-unrelated-replacement',
  },
}

describe.skipIf(!available)('settings transfer security in the running app', () => {
  let original: unknown
  beforeAll(() => {
    original = evalJson(`${config}.exportSettings()`)
    evalRaw(
      `window.__sampleTransferKeys = Object.fromEntries(['abele-sample-transfer-key', 'abele-sample-unrelated-key'].map(id => [id, window.__abeleTest.secrets().get(id)]))`
    )
  })
  afterAll(async () => {
    // Each on its own: a dialog that will not close must not leave the sample keys and rules behind.
    const undone: unknown[] = []
    const step = async (fn: () => unknown) => {
      try {
        await fn()
      } catch (error) {
        undone.push(error)
      }
    }
    await step(() =>
      evalRaw(
        `(${modalDismiss})(app.setting.activeTab?.containerEl.ownerDocument.querySelector('.abele-transfer-scan')?.closest('.modal'))?.click(); app.setting.close()`
      )
    )
    await step(() => evalRaw(`${config}.applySettings(${JSON.stringify(original)})`))
    await step(() =>
      evalLong(
        `${config}.saveSettings().then(() => { for (const [id,value] of Object.entries(window.__sampleTransferKeys ?? {})) window.__abeleTest.secrets().set(id, value); delete window.__sampleTransferKeys; return 'restored' })`
      )
    )
    await step(() => reloadApp('app.emulateMobile(false)'))
    if (undone.length)
      throw new AggregateError(undone, 'transfer fixture cleanup: ' + undone.join('; '))
  })

  for (const mobile of [false, true]) {
    it(`applies only owned fields and referenced keys, with executable controls off (${mobile ? 'phone layout' : 'desktop'})`, async () => {
      if (mobile) {
        // Persist the test-key backup across emulation's reload without moving any secrets into settings.
        evalRaw(
          `sessionStorage.setItem('sample-transfer-key-backup', JSON.stringify(window.__sampleTransferKeys))`
        )
        await enterPhone(390, 844)
        evalRaw(
          `window.__sampleTransferKeys = JSON.parse(sessionStorage.getItem('sample-transfer-key-backup')); sessionStorage.removeItem('sample-transfer-key-backup')`
        )
      }
      evalRaw(`${config}.applySettings(${JSON.stringify(original)})`)
      evalRaw(
        `window.__abeleTest.secrets().set('abele-sample-unrelated-key', 'invented-existing-value')`
      )
      const text = toText(await encodePayload(incoming), 'TEST')
      const result = JSON.parse(
        await evalLong(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const ready = async (test, step) => { for (let i=0; i<100; i++) { if(test()) return; await wait(50) } throw new Error('Transfer dialog did not become ready: ' + step) };
        // Exercise the real settings entry point. Desktop settings may own a separate document;
        // Obsidian correctly opens its dialog there, not in the main vault document.
        ${OPEN_SETTINGS}
        const root = await openSettings(), doc = root.ownerDocument, view = doc.defaultView;
        const transferTab = () => [...root.querySelectorAll('.abele-settings__nav .abele-tabs__tab')].find(t => t.textContent.trim() === 'Transfer');
        await ready(transferTab, 'Transfer tab'); transferTab().click();
        const scan = () => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === 'Scan');
        await ready(scan, 'Scan action'); scan().click();
        const dialog = () => doc.querySelector('.abele-transfer-scan');
        // The window's answer stands at its foot, outside the list: buttons are looked for in the whole window.
        const button = text => [...(dialog()?.closest('.modal')?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === text);
        await ready(() => button('Paste the text'), 'paste action'); button('Paste the text').click();
        await ready(() => dialog()?.querySelector('textarea'), 'paste field');
        const input = dialog().querySelector('textarea'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new view.Event('input', { bubbles: true }));
        await ready(() => button('Apply'), 'review');
        const modal = dialog().closest('.modal');
        // Review content mounts before the phone sheet finishes opening.
        await (${settledGeometry.toString()})(() => modal.getBoundingClientRect().toJSON(), () => wait(50), () => performance.now());
        const rect = modal.getBoundingClientRect();
        const fs = require('fs'); fs.mkdirSync(${JSON.stringify(shots)}, { recursive: true });
        const image = await view.require('@electron/remote').getCurrentWindow().webContents.capturePage();
        fs.writeFileSync(${JSON.stringify(`${shots}/${mobile ? 'phone' : 'desktop'}-review.png`)}, image.toPNG());
        const footApply = button('Apply'), applyAtFoot = !!footApply.closest('.abele-modal__footer'), applyInSight = footApply.getBoundingClientRect().bottom <= view.innerHeight + 1;
        button('Apply').click();
        // Applying imports and stores keys asynchronously; animation time is not completion.
        await ready(() => ${config}.github.connections.some(x => x.id === 'sample-transfer-connection') &&
          window.__abeleTest.secrets().get('abele-sample-transfer-key') === 'invented-arriving-value', 'applied settings and key');
        const c = ${config}, store = window.__abeleTest.secrets();
        const out = { permission: c.ai.permissionMode, store: c.secretStore,
          rule: c.automations.find(x => x.id === 'sample-transfer-rule')?.enabled,
          button: c.headerButtons.find(x => x.id === 'sample-transfer-button')?.enabled,
          selectedKey: store.get('abele-sample-transfer-key') === 'invented-arriving-value',
          unrelatedKey: store.get('abele-sample-unrelated-key') === 'invented-existing-value',
          connectionKey: c.github.connections.find(x => x.id === 'sample-transfer-connection')?.keyId,
          overflow: rect.right > view.innerWidth + 1 || rect.left < -1,
          applyAtFoot, applyInSight };
        ;(${modalDismiss})(modal)?.click(); app.setting.close(); return JSON.stringify(out);
      })()`)
      )
      expect(result.rule).toBe(false)
      expect(result.button).toBe(false)
      expect(result.selectedKey).toBe(true)
      expect(result.unrelatedKey).toBe(true)
      expect(result.connectionKey).toBe('abele-sample-transfer-key')
      expect(result.store).toEqual((original as any).secretStore)
      expect(result.permission).toBe((original as any).ai.permissionMode)
      expect(result.overflow).toBe(false)
      expect(result.applyAtFoot).toBe(true)
      expect(result.applyInSight).toBe(true)
    })

    it(`shows what will be sent as rows and the code above the ways it can go (${mobile ? 'phone layout' : 'desktop'})`, async () => {
      evalRaw(`${config}.applySettings(${JSON.stringify(original)})`)
      const result = JSON.parse(
        await evalLong(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const ready = async (test, step) => { for (let i=0; i<100; i++) { const got=test(); if(got) return got; await wait(50) } throw new Error('Transfer window did not become ready: ' + step) };
        ${OPEN_SETTINGS}
        const root = await openSettings(), doc = root.ownerDocument, view = doc.defaultView;
        const transferTab = () => [...root.querySelectorAll('.abele-settings__nav .abele-tabs__tab')].find(t => t.textContent.trim() === 'Transfer');
        await ready(transferTab, 'Transfer tab'); transferTab().click();
        const tree = await ready(() => root.querySelector('.abele-transfer__tree'), 'tree');
        for (let shut; (shut = tree.querySelector('.tree-item.is-collapsed > .tree-item-self')); ) { shut.click(); await wait(20) }
        (await ready(() => tree.querySelector('.abele-transfer__entry > .tree-item-self'), 'a row to send')).click();
        const pageButton = text => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === text && !b.disabled);
        const picture = async name => {
          await new Promise(r => view.requestAnimationFrame(() => view.requestAnimationFrame(r))); await wait(300);
          const fs = require('fs'); fs.mkdirSync(${JSON.stringify(shots)}, { recursive: true });
          const image = await view.require('@electron/remote').getCurrentWindow().webContents.capturePage();
          fs.writeFileSync(${JSON.stringify(shots)} + '/' + ${JSON.stringify(mobile ? 'phone' : 'desktop')} + '-' + name + '.png', image.toPNG());
        };
        const inside = el => { const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= view.innerWidth + 1 && r.bottom <= view.innerHeight + 1 };
        const shut = async (modal, step) => {
          const x = (${modalDismiss})(modal);
          if (x) x.click(); else modal.ownerDocument.activeElement?.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await ready(() => !modal.isConnected, step + ' closed (header: ' + (modal.querySelector('.modal-header')?.outerHTML ?? 'none').slice(0, 300) + ')');
        };
        const out = {};
        (await ready(() => pageButton('Preview'), 'Preview')).click();
        const preview = await ready(() => doc.querySelector('.abele-transfer-preview'), 'preview window');
        out.previewRows = preview.querySelectorAll('.abele-entry-row').length;
        out.previewHeadings = preview.querySelectorAll('.abele-group-heading').length;
        const settled = el => (${settledGeometry.toString()})(() => el.getBoundingClientRect().toJSON(), () => wait(50), () => performance.now());
        await settled(preview.closest('.modal'));
        await picture('preview');
        // Measured once settled: a phone's sheet slides up from below as it opens.
        out.previewInside = inside(preview.closest('.modal'));
        await shut(preview.closest('.modal'), 'preview');
        await ready(() => !doc.querySelector('.abele-transfer-preview'), 'preview closed');
        (await ready(() => pageButton('Send'), 'Send')).click();
        const send = await ready(() => { const el = doc.querySelector('.abele-transfer-send'); return el && el.querySelector('.abele-transfer-send__code-value, svg, canvas, img') ? el : null }, 'codes');
        const modal = send.closest('.modal'), foot = modal.querySelector('.abele-modal__footer');
        const qr = send.querySelector('svg, canvas, img'), hint = send.querySelector('.abele-transfer-send__hint');
        out.ways = [...foot.querySelectorAll('button')].map(b => b.textContent.trim());
                // What the camera is pointed at — the typed code when there is one, else the QR — comes before the hints.
        const first = send.querySelector('.abele-transfer-send__code-value') ?? qr;
        out.codeFirst = !!first && first.getBoundingClientRect().bottom <= hint.getBoundingClientRect().top + 1;
        await settled(foot);
        await picture('send');
        out.footInSight = inside(foot);
        await shut(modal, 'send'); app.setting.close();
        return JSON.stringify(out);
      })()`)
      )
      expect(result.previewRows).toBeGreaterThan(0)
      expect(result.previewHeadings).toBeGreaterThan(0)
      expect(result.previewInside).toBe(true)
      expect(result.ways.at(-1)).toBe('Copy the text')
      expect(result.ways).toContain('Save a file')
      expect(result.footInSight).toBe(true)
      expect(result.codeFirst).toBe(true)
    })
  }
})
