import { expect } from 'vitest'
import { join } from 'node:path'
import { columnShot } from './columnShots'
import { evalLong, hasTestApi, isObsidianRunning } from './obsidianCli'
import { shotDir } from './shots'

const helpers = `
  const until = async (probe, label) => {
    const end = Date.now() + 60000;
    while (Date.now() < end) {
      const result = probe();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Timed out waiting for ' + label);
  };
  const button = (text, root = document) =>
    [...root.querySelectorAll('button, [role="button"]')].find(el => el.textContent.trim() === text);
  const click = async (text, root) => (await until(() => button(text, root), text)).click();
  const input = (label, value) => {
    const field = document.querySelector('input[aria-label="' + label + '"]');
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const close = async () => {
    const control = document.querySelector('.modal-close-button');
    if (control) {
      control.click();
      await until(() => !document.querySelector('.modal-close-button'), 'modal to close');
    }
  };
`

const setup = `
  const root = 'sample-shrink-' + crypto.randomUUID();
  const state = window.__sampleShrink = { root, files: [], folder: null };
  state.folder = await app.vault.createFolder(root);
  const canvas = document.createElement('canvas');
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
  const longName = 'sample-' + 'long-picture-name-'.repeat(7) + 'transparent.png';
  state.picture = await app.vault.createBinary(root + '/' + longName, await blob.arrayBuffer());
  state.files.push(state.picture);
  state.before = state.picture.stat.size;
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
  const plain = new Uint8Array(await jpeg.arrayBuffer());
  const tagged = new Uint8Array(plain.length + 96);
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
  tagged.set(plain.subarray(2), 98);
  state.jpeg = await app.vault.createBinary(root + '/sample-rotated.jpg', tagged.buffer);
  state.files.push(state.jpeg);
  state.note = await app.vault.create(
    root + '/sample-malformed.md',
    '---\\ndescription: sample: invalid\\ncover: ' + longName + '\\n---\\n'
  );
  state.files.push(state.note);
  app.commands.executeCommandById('abele:shrink-pictures');
  await until(() => document.querySelector('.abele-shrink-pictures'));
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
  try {
    await step(setup)
    shot('01-list')
    await step(`
      await click('Filters');
      const folder = document.querySelector('select[aria-label="Folder"]');
      folder.value = window.__sampleShrink.root;
      folder.dispatchEvent(new Event('change', { bubbles: true }));
      input('Longest side (px)', '320');
      await until(() => {
        const names = [...document.querySelectorAll('.abele-shrink-pictures__name')];
        return names.length && names.every(name => name.title.startsWith(window.__sampleShrink.root + '/'));
      }, 'folder filter');
    `)
    shot('02-filters')
    await step("await click('Filters')")
    shot('03-long-name')
    await step(`
      await click('Filters');
      await until(() => document.querySelector('input[aria-label="Minimum size (MB)"]'), 'filter fields');
      input('Minimum size (MB)', '500');
      await until(() => document.querySelector('.abele-shrink-pictures').textContent.includes('No pictures match'), 'empty state');
    `)
    shot('04-empty')
    await step(`
      input('Minimum size (MB)', '0');
      await click('Select all');
      await click('Review selection');
      await until(() => document.querySelector('[aria-label="Keep originals"][aria-checked="true"]'), 'confirmation');
    `)
    shot('05-confirm')
    await step(`
      const state = window.__sampleShrink;
      const modify = app.vault.modifyBinary;
      const held = new Promise(resolve => { state.release = resolve });
      state.restore = () => { state.release(); app.vault.modifyBinary = modify };
      app.vault.modifyBinary = async function(file, ...args) {
        if (file === state.picture) {
          state.waiting = true;
          await held;
        }
        return modify.call(this, file, ...args);
      };
      document.querySelector('[aria-label="Keep originals"]').click();
      await click('Shrink pictures');
      await until(() => state.waiting, 'picture ready to replace');
    `)
    shot('06-progress')
    await step(`
      const state = window.__sampleShrink;
      state.restore();
      await until(() => document.querySelector('.abele-shrink-pictures > [role="status"]'), 'result');
      const text = document.querySelector('.abele-shrink-pictures > [role="status"]').textContent;
      const bytes = await app.vault.readBinary(state.picture);
      if (!text.includes('Pictures shrunk: 2') || bytes.byteLength > state.before * 0.9 ||
          new DataView(bytes).getUint32(0) !== 0x89504e47) throw new Error('Picture was not shrunk in place: ' + text);
      const url = URL.createObjectURL(new Blob([bytes], {type:'image/png'}));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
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
      if (!new TextDecoder().decode(jpeg).includes('2020:01:02 03:04:05'))
        throw new Error('JPEG capture date was lost');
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
    shot('07-result')
    await step(`
      await close();
      app.commands.executeCommandById('abele:unused-media');
      const notice = await until(() => document.querySelector('.abele-unused-media__partial'), 'partial scan');
      (await until(() => notice.querySelector('[aria-expanded="false"]'), 'closed scan details')).click();
      const file = await until(() => button('sample-malformed.md', notice), 'opened scan details');
      if (!file) throw new Error('Malformed note was missing from details');
    `)
    shot('08-unused-media-details')
    await step(`
      const notice = document.querySelector('.abele-unused-media__partial');
      await click('sample-malformed.md', notice);
      await until(() => app.workspace.getActiveFile() === window.__sampleShrink.note, 'opened source note');
    `)
  } finally {
    await step(`
      const state = window.__sampleShrink;
      if (state) {
        state.restore?.();
        await until(() => !document.querySelector('.abele-shrink-pictures [aria-busy="true"]'), 'batch to settle');
        await close();
        for (const file of state.files) await app.vault.delete(file);
        if (state.folder && !state.folder.children.length) await app.vault.delete(state.folder);
        delete window.__sampleShrink;
      }
    `)
  }
}
