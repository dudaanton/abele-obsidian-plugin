import { expect } from 'vitest'
import { join } from 'node:path'
import { columnShot } from './columnShots'
import { evalLong, hasTestApi, isObsidianRunning } from './obsidianCli'
import { shotDir } from './shots'
import { onPhone } from './target'

const helpers = `
  let page = window.__sampleShrink?.dialog?.modal?.ownerDocument ?? document;
  const allSurfaces = selector => window.__e2eHost?.surfaces.querySelectorAll(selector)
    ?? [...document.querySelectorAll(selector)];
  const until = async (probe, label) => {
    const end = Date.now() + 60000;
    while (Date.now() < end) {
      const result = await probe();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Timed out waiting for ' + label);
  };
  const button = (text, root = page) =>
    [...root.querySelectorAll('button, [role="button"]')].find(el => !el.disabled && el.textContent.trim() === text);
  const click = async (text, root) => (await until(() => button(text, root), text)).click();
  const input = (label, value) => {
    const field = page.querySelector('input[aria-label="' + label + '"]');
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const openDialog = async (command, selector) => {
    const hosts = new Set(allSurfaces('[data-abele-dialog-host]'));
    const pages = () => window.__e2eHost?.surfaces.pages() ?? [document];
    const failed = doc => [...doc.querySelectorAll('.notice')].some(el => el.textContent.startsWith('Could not open dialog:'));
    const inspect = () => ({
      indexedFiles: app.vault.getFiles().length,
      leaf: app.workspace.activeLeaf?.view?.getViewType(),
      activeDocument: pages().indexOf(window.activeDocument ?? document),
      pages: pages().map(doc => ({
        main: doc === document, focused: doc.hasFocus(), visible: doc.visibilityState,
        content: !!doc.querySelector(selector), modals: doc.querySelectorAll('.modal').length,
        hosts: doc.querySelectorAll('[data-abele-dialog-host]').length,
        dialogFailedNotice: failed(doc)
      }))
    });
    const before = inspect();
    if (!app.commands.executeCommandById(command)) throw new Error('Command unavailable: ' + command);
    let content, dialogFailureSeen = false;
    try {
      content = await until(() => {
        dialogFailureSeen ||= pages().some(failed);
        return allSurfaces(selector)[0];
      }, command + ' content');
    } catch (error) {
      throw new Error(String(error) + ' with dialog evidence: ' + JSON.stringify({ before, after: inspect(), dialogFailureSeen }));
    }
    page = content.ownerDocument;
    const host = [...page.querySelectorAll('[data-abele-dialog-host]')].find(el => !hosts.has(el));
    window.__sampleShrink.dialog = { modal: content.closest('.modal'), host };
  };
  const close = async () => {
    const state = window.__sampleShrink;
    const dialog = state?.dialog;
    const modal = dialog?.modal ?? page.querySelector('.abele-shrink-pictures, .abele-unused-media')?.closest('.modal');
    const control = modal?.querySelector('.modal-close-button, .modal-header-button');
    control?.click();
    // The animation can remove the close control before the Vue host releases the dialog key.
    await until(() => !modal?.isConnected && !dialog?.host?.isConnected, 'dialog release');
    if (state) state.dialog = undefined;
    page = document;
  };
  const layout = (ok, message) => {
    if (!ok) window.__sampleShrink.layoutIssues.push(message);
  };
  const measureFilters = () => {
    const filters = page.querySelector('.abele-shrink-filters');
    const fields = [...(filters?.querySelectorAll('.abele-shrink-filters__field') ?? [])];
    const visible = el => {
      if (!el || el.getBoundingClientRect().width <= 0) return false;
      const style = window.getComputedStyle(el);
      return style.visibility === 'visible' && style.display !== 'none' && style.opacity !== '0';
    };
    layout(fields.length === 3, 'Expected three visible filter fields');
    const rows = [];
    for (const field of fields) {
      const label = field.querySelector('.abele-shrink-filters__label');
      const name = label?.textContent.trim();
      layout(visible(label) && name, 'Missing visible filter label');
      const fieldBox = field.getBoundingClientRect();
      let row = rows.find(row => fieldBox.top < row.bottom && fieldBox.bottom > row.top);
      if (!row) {
        row = { top: fieldBox.top, bottom: fieldBox.bottom, labels: [], centres: [], count: 0 };
        rows.push(row);
      }
      row.count++;
      if (visible(label)) row.labels.push({ name, y: label.getBoundingClientRect().bottom });

      // Obsidian also inserts an aria-hidden select to measure its options.
      const controls = field.querySelectorAll('input, select.abele-obsidian-dropdown__base');
      layout(controls.length > 0, 'Missing filter control: ' + name);
      for (const control of controls) {
        const associatedLabel = [...(control.labels ?? [])].find(el => visible(el) && el.textContent.trim());
        const controlVisible = visible(control);
        layout(controlVisible && associatedLabel, 'Filter control has no visible associated label: ' + name);
        if (!controlVisible) continue;
        const box = control.getBoundingClientRect();
        row.centres.push({ name: associatedLabel?.textContent.trim() || name, y: box.top + box.height / 2 });
      }
    }
    const aligned = points => {
      const positions = points.map(point => point.y);
      return positions.length < 2 || Math.max(...positions) - Math.min(...positions) <= 2;
    };
    const numbers = points => points.map(({ name, y }) => name + '=' + y.toFixed(2)).join(', ');
    for (const { labels, centres } of rows) {
      layout(aligned(labels) && aligned(centres),
        'Filter labels or controls are misaligned by more than 2 px. Label bottoms: ' +
        numbers(labels) + ' px. Control centres: ' + numbers(centres) + ' px.');
    }
    layout(document.body.classList.contains('is-mobile') || rows.some(row => row.count > 1),
      'Expected the desktop filters to share a row');
    const summary = page.querySelector('.abele-shrink-pictures .abele-found-list__summary');
    const gap = summary && filters && summary.getBoundingClientRect().top - filters.getBoundingClientRect().bottom;
    layout(gap !== null && gap >= 0 && gap < 32, 'Filter-to-list gap must be under 32 px: ' + gap);
  };
  // A run that stopped halfway leaves its originals in the vault trash, where the next one counts them.
  const clearSampleOriginals = async () => {
    const disk = app.vault.adapter;
    if (!(await disk.exists('.trash'))) return;
    for (const folder of (await disk.list('.trash')).folders) {
      if (!folder.startsWith('.trash/shrink-pictures-v2-')) continue;
      const kept = await disk.list(folder);
      const names = kept.folders.map(path => path.split('/').pop()).filter(name => name !== '.records');
      const strangers = kept.files.filter(path => path !== folder + '/.summary.json');
      if (names.length && !strangers.length && names.every(name => name.startsWith('sample-shrink-')))
        await disk.rmdir(folder, true);
    }
  };
  const folderSelect = () => page.querySelector('.abele-shrink-filters select.abele-obsidian-dropdown__base');
  const readyPicture = (path, size) => until(async () => {
    const file = app.vault.getFileByPath(path);
    const stat = await app.vault.adapter.stat(path);
    if (!file || stat?.type !== 'file' || stat.size !== size || file.stat.size !== size) return false;
    const mtime = Number.isInteger(file.stat.mtime) ? Math.round(stat.mtime) : stat.mtime;
    return mtime === file.stat.mtime && file;
  }, 'picture indexed with its disk size and time: ' + path);

`

const setup = `
  await clearSampleOriginals();
  const root = 'sample-shrink-' + crypto.randomUUID();
  const state = window.__sampleShrink = { root, files: [], layoutIssues: [] };
  await app.vault.createFolder(root);
  const canvas = page.createElement('canvas');
  canvas.width = 1000;
  canvas.height = 800;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(canvas.width, canvas.height);
  let seed = 53179;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    pixels.data[i] = seed & 255;
    pixels.data[i+1] = (seed >>> 8) & 255;
    pixels.data[i+2] = (seed >>> 16) & 255;
    pixels.data[i+3] = i % (canvas.width * 4) < 400 ? 0 : 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const longName = 'sample-' + 'long-picture-name-'.repeat(7) + 'transparent.jpg';
  state.picture = await app.vault.createBinary(root + '/' + longName, await blob.arrayBuffer());
  state.files.push(state.picture);
  state.before = blob.size;
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
  const plain = new Uint8Array(await jpeg.arrayBuffer());
  const extra = new Uint8Array(await jpeg.arrayBuffer());
  const mpfSize = 78;
  const mainSize = plain.length + 96 + mpfSize;
  const tagged = new Uint8Array(mainSize + extra.length);
  tagged.set(plain.subarray(0, 2));
  tagged.set([255, 225, 0, 94, 69, 120, 105, 102, 0, 0], 2);
  const tiff = new DataView(tagged.buffer, 12, 86);
  tiff.setUint16(0, 0x4d4d);
  tiff.setUint16(2, 42);
  tiff.setUint32(4, 8);
  const field = (offset, tag, type, count, value) => {
    tiff.setUint16(offset, tag);
    tiff.setUint16(offset + 2, type);
    tiff.setUint32(offset + 4, count);
    tiff.setUint32(offset + 8, value);
  };
  tiff.setUint16(8, 2);
  field(10, 0x0112, 3, 1, 6 << 16);
  field(22, 0x8769, 4, 1, 38);
  tiff.setUint16(38, 1);
  field(40, 0x9003, 2, 20, 66);
  tagged.set(new TextEncoder().encode('2020:01:02 03:04:05'), 78);
  tagged.set([255, 226, 0, mpfSize - 2, 77, 80, 70, 0], 98);
  const mpf = new DataView(tagged.buffer, 106, mpfSize - 8);
  mpf.setUint16(0, 0x4d4d);
  mpf.setUint16(2, 42);
  mpf.setUint32(4, 8);
  mpf.setUint16(8, 2);
  mpf.setUint16(10, 0xb001);
  mpf.setUint16(12, 4);
  mpf.setUint32(14, 1);
  mpf.setUint32(18, 2);
  mpf.setUint16(22, 0xb002);
  mpf.setUint16(24, 7);
  mpf.setUint32(26, 32);
  mpf.setUint32(30, 38);
  mpf.setUint32(38, 0x20030000);
  mpf.setUint32(42, mainSize);
  mpf.setUint32(58, extra.length);
  mpf.setUint32(62, mainSize - 106);
  tagged.set(plain.subarray(2), 98 + mpfSize);
  tagged.set(extra, mainSize);
  state.jpegSource = tagged.buffer;
  state.jpeg = await app.vault.createBinary(root + '/sample-rotated.jpg', tagged.buffer);
  state.files.push(state.jpeg);
  state.note = await app.vault.create(
    root + '/sample-malformed.md',
    '---\\ndescription: sample: invalid\\ncover: ' + longName + '\\n---\\n'
  );
  state.files.push(state.note);
  await readyPicture(state.picture.path, state.before);
  await readyPicture(state.jpeg.path, state.jpegSource.byteLength);
  await openDialog('abele:shrink-pictures', '.abele-shrink-pictures');
  await until(() => page.querySelector('.abele-shrink-pictures .abele-found-list__summary'), 'indexed picture list');
`

async function step(body: string) {
  const result = await evalLong(`(async () => { ${helpers} ${body}; return true })()`, 70_000)
  if (result !== 'true') throw new Error(result)
}

export async function verifyShrinkPictures() {
  expect(isObsidianRunning()).toBe(true)
  expect(hasTestApi()).toBe(true)
  const directory = shotDir('abele-shrink-pictures')
  const shot = (name: string) => columnShot(join(directory, name + '.png'))
  let failure: { error: unknown } | undefined
  try {
    await step(setup)
    shot('01-list')
    await step(`
      const heading = page.querySelector('.abele-shrink-filters [aria-expanded]');
      if (heading.getAttribute('aria-expanded') === 'false') {
        layout(heading.textContent.includes('From 1 MB') && heading.textContent.includes('All types'),
          'Collapsed filters do not show their settings');
        heading.click();
      }
      const folder = await until(folderSelect, 'folder filter input');
      folder.value = window.__sampleShrink.root;
      folder.dispatchEvent(new Event('change', { bubbles: true }));
      // The fixture uses the host JPEG encoder, whose quality setting need not produce
      // the same byte count on the desktop and the phone.
      if (window.__sampleShrink.jpegSource.byteLength < 1024 * 1024)
        input('Minimum size (MB)', '0');
      await until(() => {
        const names = [...page.querySelectorAll('.abele-shrink-pictures__name')];
        return names.length === 2 && names.every(name => name.title.startsWith(window.__sampleShrink.root + '/'));
      }, 'two fixture pictures after filtering');
      await until(() => {
        const name = [...page.querySelectorAll('.abele-shrink-pictures__name')]
          .find(item => item.title === window.__sampleShrink.picture.path);
        const preview = name?.closest('.abele-shrink-pictures__row')?.querySelector('.abele-file-thumb img');
        return preview?.complete && preview.naturalWidth > 0;
      }, 'PNG preview');
      try {
        measureFilters();
      } catch (error) {
        layout(false, 'Could not measure filters: ' + String(error));
      }
    `)
    shot('02-filters')
    await step("page.querySelector('.abele-shrink-filters [aria-expanded=true]').click()")
    shot('03-long-name')
    await step(`
      page.querySelector('.abele-shrink-filters [aria-expanded=false]').click();
      await until(() => page.querySelector('input[aria-label="Minimum size (MB)"]'), 'filter fields');
      input('Minimum size (MB)', '500');
      await until(() => page.querySelector('.abele-shrink-pictures').textContent.includes('minimum size hides'), 'size-filter empty state');
    `)
    shot('04-empty')
    await step(`
      input('Minimum size (MB)', '0');
      await click('Select all');
      const review = await until(() => button('Review selection (2)'), 'selected review action');
      layout(review.classList.contains('mod-cta'), 'Review is not the main action');
    `)
    shot('04-selection')
    await step(`
      const state = window.__sampleShrink;
      const row = [...page.querySelectorAll('.abele-shrink-pictures__row')].find(item =>
        item.querySelector('.abele-shrink-pictures__name')?.title === state.picture.path);
      state.selectedRow = row;
      await until(() => row?.querySelector('.abele-media-thumb-button button'), 'open picture button');
      row.querySelector('.abele-media-thumb-button button').click();
      await until(() => {
        const image = allSurfaces('.abele-gallery-viewer__image')[0];
        return image?.complete && image.naturalWidth > 320;
      }, 'full picture over the shrinking dialog');
    `)
    shot('04-viewer')
    await step(`
      const frame = allSurfaces('.abele-gallery-viewer')[0];
      frame.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await until(() => !allSurfaces('.abele-gallery-viewer').length, 'closed picture viewer');
      const row = window.__sampleShrink.selectedRow;
      if (!row.isConnected || !row.querySelector('input[type="checkbox"]').checked ||
          folderSelect()?.value !== window.__sampleShrink.root || !button('Review selection (2)'))
        throw new Error('Closing the picture changed the underlying selection');
    `)
    await step(`
      await click('Review selection (2)');
      await until(() => page.querySelector('[aria-label="Keep originals"][aria-checked="true"]'), 'confirmation');
      input('Shrink to longest side (px)', '320');
      const start = await until(() => button('Shrink pictures'), 'start action enabled');
      layout(start.matches('.mod-cta:not(.mod-warning)'), 'Keeping originals should use the accent action');
    `)
    shot('05-confirm')
    await step(`
      const state = window.__sampleShrink;
      const modify = app.vault.modifyBinary;
      const held = new Promise(resolve => { state.release = resolve });
      state.restore = () => { state.release(); app.vault.modifyBinary = modify };
      app.vault.modifyBinary = async function(file, ...args) {
        if (file.path === state.picture.path) {
          state.waiting = true;
          await held;
        }
        return modify.call(this, file, ...args);
      };
      await click('Shrink pictures');
      state.started = true;
      await until(() => {
        const dialog = page.querySelector('.abele-shrink-pictures');
        if (dialog?.querySelector(':scope > [role="status"], :scope > [role="alert"]'))
          throw new Error('Batch finished before the first write: ' + dialog.textContent.trim());
        return state.waiting;
      }, 'picture ready to replace');
    `)
    shot('06-progress')
    await step(`
      const state = window.__sampleShrink;
      await close();
      if (!document.body.classList.contains('is-mobile')) {
        await until(() => [...page.querySelectorAll('.abele-picture-run-status')]
          .find(item => item.offsetWidth && item.textContent.startsWith('Pictures ')), 'running status item');
      }
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(state.note, { active: true, state: { mode: 'source' } });
      const editor = await until(() => leaf.view.editor, 'editable note while shrinking');
      editor.setValue(editor.getValue() + '\\nSample edit during shrinking.\\n');
      await until(async () => (await app.vault.read(state.note)).includes('Sample edit during shrinking.'), 'note saved while shrinking');
    `)
    if (!onPhone()) shot('06-status-bar')
    await step(`
      const state = window.__sampleShrink;
      await openDialog('abele:shrink-pictures', '.abele-shrink-pictures');
      await until(() => button('Stop') && page.querySelector('.abele-shrink-pictures')
        ?.textContent.includes('Shrinking will continue in the background.'), 'reopened progress');
      await close();
      state.restore();
      const notices = () => allSurfaces('.notice')
        .filter(notice => notice.textContent.includes('Pictures shrunk: 2'));
      await until(() => notices().length, 'background completion notice');
      if (notices().length !== 1) throw new Error('Expected one background completion notice');
      await openDialog('abele:shrink-pictures', '.abele-shrink-pictures');
      await until(() => page.querySelector('.abele-shrink-pictures > [role="status"]'), 'result');
    `)
    shot('07-result')
    await step(`
      const state = window.__sampleShrink;
      const text = page.querySelector('.abele-shrink-pictures > [role="status"]').textContent;
      const bytes = await app.vault.readBinary(state.picture);
      state.writtenPicture = bytes;
      if (!text.includes('Pictures shrunk: 2') || bytes.byteLength > state.before * 0.9 ||
          new DataView(bytes).getUint32(0) !== 0x89504e47) throw new Error('Picture was not shrunk in place: ' + text);
      const url = URL.createObjectURL(new Blob([bytes], {type:'image/png'}));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = page.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        if (image.naturalWidth !== 320 || ctx.getImageData(5, 5, 1, 1).data[3] !== 0)
          throw new Error('Resized PNG lost its dimensions or transparency');
      } finally {
        URL.revokeObjectURL(url);
      }
      const jpeg = await app.vault.readBinary(state.jpeg);
      const jpegText = new TextDecoder().decode(jpeg);
      if (!jpegText.includes('2020:01:02 03:04:05'))
        throw new Error('JPEG capture date was lost');
      if (jpegText.includes('MPF\\0')) throw new Error('JPEG kept its MPF extra picture');
      const jpegUrl = URL.createObjectURL(new Blob([jpeg], {type:'image/jpeg'}));
      try {
        const image = new Image();
        image.src = jpegUrl;
        await image.decode();
        if (image.naturalWidth !== 256 || image.naturalHeight !== 320)
          throw new Error('JPEG orientation was not applied exactly once');
      } finally {
        URL.revokeObjectURL(jpegUrl);
      }
    `)
    await step(`
      await until(() => page.querySelector('.abele-shrink-originals')?.textContent.includes('Originals: 2 ·'),
        'two kept originals');
    `)
    shot('07-kept-originals')
    await step(`
      const state = window.__sampleShrink;
      const originals = page.querySelector('.abele-shrink-originals');
      await app.vault.modifyBinary(state.picture, Uint8Array.of(12, 34, 56).buffer);
      await click('Put back', originals);
      await until(() => originals.querySelector('.abele-shrink-originals__confirm'), 'restore confirmation');
    `)
    shot('08-put-back-confirm')
    await step(`
      const state = window.__sampleShrink;
      const originals = page.querySelector('.abele-shrink-originals');
      await click('Put back', await until(() => originals.querySelector('.abele-shrink-originals__confirm'), 'restore confirmation'));
      await until(() => originals.textContent.includes('Originals restored: 1') &&
        originals.textContent.includes('Originals: 1 ·'), 'restore result');
      if ((await app.vault.readBinary(state.picture)).byteLength !== 3 ||
          (await app.vault.readBinary(state.jpeg)).byteLength !== state.jpegSource.byteLength)
        throw new Error('Restore changed an edited picture or missed the original JPEG');
      (await until(() => originals.querySelector('[aria-expanded=false]'), 'left originals')).click();
    `)
    shot('09-put-back-result')
    await step(`
      const originals = page.querySelector('.abele-shrink-originals');
      await click('Delete originals', originals);
      await until(() => originals.querySelector('.abele-shrink-originals__confirm'), 'delete confirmation');
    `)
    shot('10-delete-originals-confirm')
    await step(`
      const originals = page.querySelector('.abele-shrink-originals');
      await click('Delete originals', await until(() => originals.querySelector('.abele-shrink-originals__confirm'), 'delete confirmation'));
      await until(() => originals.textContent.includes('1 original stays because its picture has changed or is missing.'), 'edited picture kept');
    `)
    shot('11-delete-protected')
    await step(`
      const state = window.__sampleShrink;
      const originals = page.querySelector('.abele-shrink-originals');
      await app.vault.modifyBinary(state.picture, state.writtenPicture);
      await click('Delete originals', originals);
      await click('Delete originals', await until(() => originals.querySelector('.abele-shrink-originals__confirm'), 'delete confirmation'));
      await until(() => !page.querySelector('.abele-shrink-originals > .abele-entry-row'), 'deleted originals');
    `)
    shot('11-delete-originals-result')
    await step(`
      const state = window.__sampleShrink;
      await close();
      await readyPicture(state.jpeg.path, state.jpegSource.byteLength);
      await openDialog('abele:shrink-pictures', '.abele-shrink-pictures');
      await click("Back to pictures");
      const heading = await until(() => page.querySelector('.abele-shrink-filters [aria-expanded]'), 'filters');
      if (heading.getAttribute('aria-expanded') === 'false') heading.click();
      const folder = await until(folderSelect, 'folder filter');
      folder.value = state.root;
      folder.dispatchEvent(new Event('change', { bubbles: true }));
      input('Minimum size (MB)', '0');
      const box = await until(() => [...page.querySelectorAll('.abele-shrink-pictures__row input')].find(
        el => el.getAttribute('aria-label').includes('sample-rotated.jpg')), 'JPEG checkbox');
      box.click();
      await click('Review selection (1)');
      await until(() => page.querySelector('[aria-label="Keep originals"]'), 'retention switch');
      page.querySelector('[aria-label="Keep originals"]').click();
      input('Shrink to longest side (px)', '320');
      const start = await until(() => button('Shrink pictures'), 'start action enabled without retention');
      layout(start.matches('.mod-warning:not(.mod-cta)'), 'Discarding originals should use the warning action');
      const modify = app.vault.modifyBinary;
      state.restore = () => { app.vault.modifyBinary = modify };
      app.vault.modifyBinary = async function(file, bytes) {
        return modify.call(this, file, file.path === state.jpeg.path ? Uint8Array.of(1, 2).buffer : bytes);
      };
      await click('Shrink pictures');
      await until(() => page.querySelector('.abele-shrink-pictures > [role="alert"]')?.textContent.includes('Original copy:'), 'write mismatch result');
      state.restore();
    `)
    shot('12-write-verification-failure')
    await step(`
      const state = window.__sampleShrink;
      const originals = await until(() => page.querySelector('.abele-shrink-originals'), 'failure copy');
      await until(() => originals.textContent.includes('Originals: 1 ·'), 'retained failure copy');
      await click('Delete originals', originals);
      await click('Delete originals', await until(() => originals.querySelector('.abele-shrink-originals__confirm'), 'delete confirmation'));
      await until(() => originals.textContent.includes('1 original stays: its picture was not saved completely. Put it back first.'),
        'original kept after incomplete save');
      const path = state.jpeg.path;
      await app.vault.delete(state.jpeg);
      await until(async () => !app.vault.getAbstractFileByPath(path) && !(await app.vault.adapter.stat(path)),
        'deleted JPEG absent from vault index and disk');
      await click('Put back', originals);
      await click('Put back', await until(() => originals.querySelector('.abele-shrink-originals__confirm'), 'restore confirmation'));
      await until(() => originals.textContent.includes('Originals restored: 1'), 'missing JPEG restored');
      const restored = app.vault.getFileByPath(path);
      if (!restored || (await app.vault.readBinary(restored)).byteLength !== state.jpegSource.byteLength)
        throw new Error('Missing JPEG was not recreated from the failure copy');
      state.files[state.files.indexOf(state.jpeg)] = restored;
    `)
    shot('13-missing-picture-restored')
    await step(`
      await click('Back to pictures');
      await until(() => page.querySelector('.abele-shrink-pictures .abele-found-list__summary')
        ?.textContent.includes('Selected 0 of 2'), 'unselected picture list after returning from the result');
    `)
    shot('13a-back-to-pictures')

    await step(`
      await close();
      await openDialog('abele:unused-media', '.abele-unused-media');
      const notice = await until(() => page.querySelector('.abele-unused-media__partial'), 'partial scan');
      (await until(() => notice.querySelector('[aria-expanded="false"]'), 'closed scan details')).click();
      const file = await until(() => button('sample-malformed.md', notice), 'opened scan details');
      if (!file) throw new Error('Malformed note was missing from details');
      await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
      await Promise.allSettled(notice.querySelector('.abele-disclosure__control')
        .getAnimations({ subtree: true }).map(animation => animation.finished));
    `)
    shot('14-unused-media-details')
    await step(`
      const notice = page.querySelector('.abele-unused-media__partial');
      await click('sample-malformed.md', notice);
      await until(() => app.workspace.getActiveFile()?.path === window.__sampleShrink.note.path, 'opened source note');
      const { layoutIssues } = window.__sampleShrink;
      if (layoutIssues.length) throw new Error('Picture layout checks failed: ' + layoutIssues.join('; '));
    `)
  } catch (error) {
    failure = { error }
  }
  try {
    await step(`
        const state = window.__sampleShrink;
        if (state) {
          allSurfaces('.abele-gallery-viewer')[0]?.closest('.modal')
            ?.querySelector('.modal-close-button, .modal-header-button')?.click();
          state.restore?.();
          if (state.started && !page.querySelector('.abele-shrink-pictures')) {
            await close();
            await openDialog('abele:shrink-pictures', '.abele-shrink-pictures');
          }
          const stop = button('Stop', page.querySelector('.abele-shrink-pictures')?.closest('.modal') ?? page);
          stop?.click();
          await until(() => !page.querySelector('.abele-shrink-pictures [aria-busy="true"]'), 'batch to settle');
          await close();
          for (const file of state.files) {
            const present = app.vault.getFileByPath(file.path);
            if (present) await app.vault.delete(present);
            else if ((await app.vault.adapter.stat(file.path))?.type === 'file')
              await app.vault.adapter.remove(file.path);
          }
          // The host refuses a nonrecursive rmdir on the computer; this folder is the test's own.
          const folder = app.vault.getFolderByPath(state.root);
          if (folder) await app.vault.delete(folder, true);
          await clearSampleOriginals();
          delete window.__sampleShrink;
        }
      `)
  } catch (cleanupError) {
    if (!failure) throw cleanupError
    console.warn('Picture scenario cleanup also failed', cleanupError)
  }
  if (failure) throw failure.error
}
