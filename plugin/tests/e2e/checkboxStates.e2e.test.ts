import { modalMotion } from './helpers/modalMotion'
import { waitForBrowser } from './helpers/browserReadiness'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { enterPhone, evalJson, evalRaw, reloadApp } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { WAIT_PRELUDE } from './helpers/wait'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')
const STATE_TITLES = [
  'Open',
  'In progress',
  'Done',
  'Cancelled',
  'Forwarded',
  'Scheduled',
  'Question',
  'Important',
]
const NOTE = 'sample-checkbox-states.md'
const BODY =
  'Sample checklist\n\n- [ ] Open\n- [/] In progress\n- [x] Done\n- [-] Cancelled\n- [>] Forwarded\n- [<] Scheduled\n- [?] Question\n- [!] Important\n\n```md\n- [ ] Code example\n```\n'
const asyncEval = <T>(body: string): T => {
  const raw = evalRaw(
    `(async () => { ${WAIT_PRELUDE} ${body} })().then(value => JSON.stringify(value))`
  )
  try {
    return JSON.parse(raw) as T
  } catch {
    throw new Error(`Checkbox eval failed: ${raw}`)
  }
}
let layout: unknown

beforeAll(() => {
  layout = evalJson('app.workspace.getLayout()')
  asyncEval(
    `const f = await app.vault.create(${JSON.stringify(NOTE)}, ${JSON.stringify(BODY)}); await app.workspace.getLeaf(false).openFile(f); return true;`
  )
})
afterAll(() => {
  asyncEval(
    `if (window.__e2eHost) await window.__e2eHost.surfaces.hideMenus(); else document.querySelectorAll('.menu').forEach(el => el.remove()); const f = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)}); if (f) await app.vault.delete(f); await app.workspace.changeLayout(${JSON.stringify(layout)}); return true;`
  )
})

function mode(value: 'source' | 'preview') {
  asyncEval(`
    const path = ${JSON.stringify(NOTE)};
    const leaf = app.workspace.getLeavesOfType('markdown').find(leaf => leaf.view.file?.path === path);
    if (!leaf) throw new Error('Checkbox fixture has no markdown leaf');
    const editorBeforeSwitch = leaf.view.getMode() === 'source' ? leaf.view.editor.getValue() : null;
    await leaf.setViewState({type:'markdown', state:{file:path, mode:${JSON.stringify(value)}, source:false}, active:true});
    const selector = ${JSON.stringify(value === 'source' ? '.cm-content input[data-task="/"]' : '.markdown-preview-view li[data-task="/"] input')};
    if (!await until(() => app.workspace.getMostRecentLeaf() === leaf && leaf.view.contentEl.querySelector(selector)?.isConnected)) {
      const view = leaf.view;
      const fileMatches = view.file?.path === path;
      const file = app.vault.getFileByPath(path);
      const groups = fileMatches ? [...view.contentEl.querySelectorAll('.cm-content, .markdown-preview-view')].map(root => {
        const inputs = [...root.querySelectorAll('.task-list-item-checkbox')];
        return {
          root: root.className,
          markers: inputs.map(input => ({
            input: input.getAttribute('data-task'),
            parent: input.parentElement?.getAttribute('data-task')
          })),
          previewText: root.matches('.markdown-preview-view') ? root.textContent : undefined,
          previewSource: root.matches('.markdown-preview-view') && inputs[0]
            ? view.previewMode?.renderer?.getSectionInfo(inputs[0])?.text : undefined
        };
      }) : [];
      const observedSurface = () => ({
        mode: view.getMode(), fileMatches, connected: view.contentEl.isConnected,
        active: app.workspace.getMostRecentLeaf() === leaf,
        diskText: disk, editorBeforeSwitch, editorText: fileMatches ? view.editor?.getValue() : undefined,
        groups, menus: (window.__e2eHost?.surfaces.menus() ?? document.querySelectorAll('.menu')).length
      });
      const disk = file ? await app.vault.read(file) : null;
      throw new Error('Checkbox surface did not render: ${value}; ' + JSON.stringify(observedSurface()));
    }
    return true;
  `)
}

const PREVIEW_CHECKBOXES = `
  const previewInput = label => {
    const root = view.contentEl.querySelector('.markdown-preview-view');
    const row = [...(root?.querySelectorAll('li.task-list-item') ?? [])]
      .find(el => el.textContent.trim() === label);
    return row?.querySelector(':scope > input.task-list-item-checkbox');
  };
  const rendered = (label, marker) => {
    const input = previewInput(label);
    const renderedMarker = input?.parentElement?.getAttribute('data-task');
    return input?.isConnected && (renderedMarker === '' ? ' ' : renderedMarker) === marker &&
      view.previewMode.renderer.getSectionInfo(input)?.text.includes('[' + marker + '] ' + label);
  };
  const waitRendered = async (label, marker) => {
    if (!await until(() => rendered(label, marker)))
      throw new Error('Reading view did not render [' + marker + '] ' + label);
  };
`

for (const surface of ['source', 'preview'] as const) {
  describe(`inline checkboxes in ${surface}`, () => {
    it('draws six distinct alternate icons, not six completed checkmarks', () => {
      mode(surface)
      const masks = evalJson<string[]>(
        `(() => { const root = app.workspace.getMostRecentLeaf().view.contentEl.querySelector(${JSON.stringify(surface === 'source' ? '.cm-content' : '.markdown-preview-view')}); return Array.from(root.querySelectorAll('input.task-list-item-checkbox')).map(el => getComputedStyle(el, '::after').maskImage); })()`
      )
      expect(masks).toHaveLength(8)
      const alternate = [1, 3, 4, 5, 6, 7].map((i) => masks[i])
      expect(alternate.every((mask) => mask.includes('data:image/svg+xml'))).toBe(true)
      expect(new Set(alternate).size).toBe(6)
    })
    it('offers all states on the checkbox context menu and writes only the selected marker', () => {
      mode(surface)
      const labels = asyncEval<string[]>(
        `const root = app.workspace.getMostRecentLeaf().view.contentEl.querySelector(${JSON.stringify(surface === 'source' ? '.cm-content' : '.markdown-preview-view')}); const input = root.querySelectorAll('input.task-list-item-checkbox')[1]; const before = window.__e2eHost?.surfaces.menus(); input.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, clientX:80, clientY:180})); const menu = await until(() => window.__e2eHost?.surfaces.openedMenu(before) ?? document.querySelector('.menu')); return Array.from(menu.querySelectorAll('.menu-item-title')).map(el => el.textContent);`
      )
      expect(labels).toEqual(STATE_TITLES)
      const written = asyncEval<string>(
        `const view = app.workspace.getMostRecentLeaf().view;
        ${PREVIEW_CHECKBOXES}
        const items = () => window.__e2eHost?.surfaces.menuItems() ?? Array.from(document.querySelectorAll('.menu-item'));
        const important = await (${waitForBrowser})(() => items().find(el => el.textContent.includes('Important')), 'Important action did not appear', () => JSON.stringify(items().map(el => el.textContent)));
        important.click();
        const f = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)});
        const text = await until(async () => { const text = await app.vault.read(f); return text.includes('- [!] In progress') ? text : null });
        if (${surface === 'preview'}) await waitRendered('In progress', '!');
        await app.vault.modify(f, ${JSON.stringify(BODY)});
        if (${surface === 'preview'}) await waitRendered('In progress', '/');
        else if (!await until(() => view.editor.getValue() === ${JSON.stringify(BODY)}))
          throw new Error('Source checkbox fixture did not restore');
        return text;`
      )
      expect(written).toBe(BODY.replace('- [/] In progress', '- [!] In progress'))
    })
  })
}

it('edits nested and quoted reading-view items at their actual source lines', () => {
  mode('source')
  const body = BODY + '\n- [/] Parent\n  - [?] Nested item\n\n> - [>] Quoted item\n'
  asyncEval(
    `const view = app.workspace.getMostRecentLeaf().view; view.editor.setValue(${JSON.stringify(body)}); await view.save(); return true;`
  )
  mode('preview')
  const result = asyncEval<string>(`
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)});
    const view = app.workspace.getMostRecentLeaf().view;
    ${PREVIEW_CHECKBOXES}
    const names = ['Nested item', 'Quoted item'];
    if (!await until(() => names.every(text => previewInput(text)))) throw new Error('New nested and quoted rows did not render');
    for (const text of names) {
      const input = await until(() => previewInput(text));
      if (!input) throw new Error('Connected checkbox missing for ' + text);
      const section = app.workspace.getMostRecentLeaf().view.previewMode.renderer.getSectionInfo(input);
      const mapping = JSON.stringify({row:text, dataLine:input.dataset.line, lineStart:section?.lineStart, lineEnd:section?.lineEnd});
      const previous = window.__e2eHost?.surfaces.menus() ?? Array.from(document.querySelectorAll('.menu'));
      input.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, clientX:80, clientY:180}));
      const menu = await until(() => window.__e2eHost?.surfaces.openedMenu(previous) ?? Array.from(document.querySelectorAll('.menu')).find(el => !previous.includes(el)));
      if (!menu) throw new Error('Fresh state menu did not open: ' + mapping);
      const item = Array.from(menu.querySelectorAll('.menu-item')).find(el => el.textContent.includes('Scheduled'));
      if (!item) throw new Error('Scheduled choice missing for ' + text);
      item.click();
      if (!await until(async () => (await app.vault.read(f)).includes('[<] ' + text))) throw new Error('wrong source line: ' + mapping + '; file=' + await app.vault.read(f));
      await waitRendered(text, '<');
    }
    const text = await app.vault.read(f);
    await app.vault.modify(f, ${JSON.stringify(BODY)});
    await waitRendered('In progress', '/');
    if (!await until(() => names.every(name => !previewInput(name))))
      throw new Error('Nested and quoted fixture rows did not clear');
    return text;
  `)
  expect(result).toBe(
    body.replace('[?] Nested item', '[<] Nested item').replace('[>] Quoted item', '[<] Quoted item')
  )
})

it('cycles the current line with undo and refuses fenced code', () => {
  mode('source')
  const result = asyncEval<{ cycled: string; undone: string; code: boolean }>(`
    const view = app.workspace.getMostRecentLeaf().view;
    const editor = view.editor;
    editor.setValue(${JSON.stringify(BODY)});
    editor.setCursor({line:3, ch:8});
    app.commands.executeCommandById('abele:cycle-checkbox-state');
    const cycled = editor.getValue();
    editor.undo();
    const undone = editor.getValue();
    editor.setCursor({line:12, ch:8});
    const code = app.commands.commands['abele:cycle-checkbox-state'].editorCheckCallback(true, editor, view);
    editor.setCursor({line:0, ch:0});
    await view.save();
    return {cycled, undone, code};
  `)
  expect(result.cycled).toBe(BODY.replace('- [/] In progress', '- [x] In progress'))
  expect(result.undone).toBe(BODY)
  expect(result.code).toBe(false)
})

it('keeps a normal reading-view click native', () => {
  mode('preview')
  const text = asyncEval<string>(`
    const view = app.workspace.getMostRecentLeaf().view;
    ${PREVIEW_CHECKBOXES}
    previewInput('In progress').click();
    const f = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)});
    const text = await until(async () => { const value = await app.vault.read(f); return value !== ${JSON.stringify(BODY)} && value; });
    if (text && !await until(() => rendered('In progress', ' '), 3000)) {
      // The native click can update the row in place without replacing its cached section.
      // Change that same list section before restoring the original source.
      const witness = 'Sample render witness';
      await app.vault.modify(f, text.replace('- [ ] In progress', '- [ ] In progress\\n- [ ] ' + witness));
      if (!await until(() => rendered('In progress', ' ') && previewInput(witness)?.isConnected))
        throw new Error('Native checkbox change did not render in the updated list section');
    }
    await app.vault.modify(f, ${JSON.stringify(BODY)});
    await waitRendered('In progress', '/');
    return text;
  `)
  expect(text).toBe(BODY.replace('- [/] In progress', '- [ ] In progress'))
})

it('fits the state menu and all icons at phone width after a hold', async () => {
  const shots = shotDir('checkboxes')
  try {
    if (!onPhone()) {
      await enterPhone(390, 844)
      asyncEval(`
        await new Promise(resolve => app.workspace.onLayoutReady(resolve));
        const path = ${JSON.stringify(NOTE)};
        const file = app.vault.getFileByPath(path);
        if (!file) throw new Error('Checkbox fixture missing after phone emulation reload');
        const leaf = app.workspace.getLeavesOfType('markdown')
          .find(leaf => leaf.getViewState().state?.file === path) ?? app.workspace.getLeaf(false);
        await leaf.loadIfDeferred?.();
        if (leaf.view.file?.path !== path) await leaf.openFile(file, {active:true});
        return true;
      `)
    }
    for (const surface of ['source', 'preview'] as const) {
      mode(surface)
      const result = asyncEval<{ labels: string[]; fits: boolean; masks: number }>(`
        const view = app.workspace.getMostRecentLeaf().view;
        const root = view.contentEl.querySelector(${JSON.stringify(surface === 'source' ? '.cm-content' : '.markdown-preview-view')});
        const inputs = Array.from(root.querySelectorAll('input.task-list-item-checkbox'));
        const input = inputs[1];
        const r = input.getBoundingClientRect();
        const surfaces = window.__e2eHost?.surfaces, before = surfaces?.menus();
        input.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true, pointerType:'touch', pointerId:1, clientX:r.x+r.width/2, clientY:r.y+r.height/2}));
        await wait(650);
        input.dispatchEvent(new PointerEvent('pointerup', {bubbles:true, pointerType:'touch', pointerId:1}));
        if (surfaces) {
          const opened = await until(() => surfaces.openedMenu(before));
          surfaces.showMenuForMeasurement(opened, ${JSON.stringify(STATE_TITLES)});
        }
        const menu = await until(() => document.querySelector('.menu'));
        if (!menu) throw new Error('hold did not open the state menu');
        ${modalMotion}
        const bounds = await modalBounds(menu);
        const labels = Array.from(menu.querySelectorAll('.menu-item-title')).map(el => el.textContent);
        const fits = bounds.width > 0 && bounds.height > 0 && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
        const masks = new Set([1,3,4,5,6,7].map(i => getComputedStyle(inputs[i], '::after').maskImage)).size;
        ${onPhone() ? '' : `require('fs').writeFileSync(${JSON.stringify(shots + '/' + surface + '.png')}, (await require('@electron/remote').getCurrentWebContents().capturePage()).toPNG());`}
        Array.from(menu.querySelectorAll('.menu-item')).find(el => el.textContent.includes('In progress')).click();
        if (!await until(() => !menu.isConnected && !surfaces?.menus().includes(menu)))
          throw new Error('Measured checkbox menu did not close');
        return {labels, fits, masks};
      `)
      expect(result.labels).toEqual(STATE_TITLES)
      expect(result.fits).toBe(true)
      expect(result.masks).toBe(6)
    }
  } finally {
    if (!onPhone()) await reloadApp('app.emulateMobile(false)')
  }
}, 120_000)
