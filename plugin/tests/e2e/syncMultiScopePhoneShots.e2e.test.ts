import { expect, it } from 'vitest'
import { decodeAccessToken } from '@abele/sync-sdk/protocol'
import { V2Client } from '../../src/sync/v2/client'
import { targets } from './helpers/target'
import { liveSuite } from './helpers/syncLiveCases'
import { fixtureFetch } from './helpers/syncServer'
import { closeSyncScreens } from './helpers/syncScreens'
import { typeText, screenshot } from './helpers/phone'
import { focusPhoneInput } from './helpers/phoneInput'
import { shotDir } from './helpers/shots'
import { createServerFolder } from './helpers/syncServerFolder'
import { phoneTapTarget } from './helpers/phoneTapTarget'

targets('phone')
const fixture = liveSuite(false)

it('captures four multi-scope screens on the phone without confirming destructive actions', async () => {
  const s = fixture(),
    phone = s.primary
  phone.traceMemory = true
  const folder = await createServerFolder(s, s.root + '/Field notes', fixtureFetch)
  const workshop = s.root + '/Workshop.md',
    reading = s.root + '/Reading list.md'
  const single = s.root + '/Checklist.md',
    common = s.root + '/Workshop agenda.md'
  const clean = folder.path + '/Itinerary.md',
    edited = folder.path + '/Packing.md'
  const groups = `---\ngroups: ["[[${workshop.replace(/\.md$/, '')}]]", "[[${reading.replace(/\.md$/, '')}]]"]\n---\n`
  await s.put(clean, 'Meet at the visitor centre at nine.')
  await s.put(edited, 'Bring a notebook and a water bottle.')
  await s.put(workshop, 'Plans for the next workshop.')
  await s.put(reading, 'Articles to discuss together.')
  await s.put(single, 'Check the route and confirm the meeting time.')
  await s.put(common, groups + 'Review the draft agenda before the workshop.')
  const ownerId = await s.connect()
  const owner = new V2Client(decodeAccessToken(s.server.rootToken), fixtureFetch)
  const shots = shotDir('abele-sync-multi-scope-phone-shots')
  const capture = (name: string) => {
    // Native screenshots run outside the page. Keep their boundaries in the
    // memory timeline too, so a reload between a screen and the next eval is visible.
    phone.phaseMemory('screenshot ' + name, 'before')
    try {
      screenshot(shots + '/' + name)
    } finally {
      phone.phaseMemory('screenshot ' + name, 'after')
    }
  }
  let restore: (() => Promise<void>) | undefined
  try {
    await phone.long(
      'wait for item-set sharing',
      `await poll(()=>svc.itemSets.several(${JSON.stringify(ownerId)}));return true`
    )
    const issued = await phone.shareSet(
      ownerId,
      ['Folder: ' + folder.path, 'Group: Workshop', 'Group: Reading list', 'File: ' + single],
      'Sample field team'
    )
    await phone.shareSet(ownerId, ['Group: Workshop'], 'Sample workshop access')

    await phone.long(
      'open Share picker',
      `
      const root=await openSyncTab();icon(connectionRow(root,${JSON.stringify(ownerId)}),'share-2');await poll(()=>modal('Share access'));
      const box=modal('Share access');
      if(!window.__e2eHost)throw new Error('Native phone host unavailable');
      const point=await (${phoneTapTarget.toString()})(()=>box.querySelector('[data-scope-kind="group"]'),sleep);
      // Completed touch activation need not produce a compatibility click; assert the selected kind below.
      await window.__e2eHost.tap(point.x,point.y);
      await poll(()=>box.querySelector('[data-scope-kind="group"]').getAttribute('aria-pressed')==='true',undefined,'Share picker group kind selected after native tap');
      let input;await poll(()=>input=box.querySelector('.abele-share-picker input'),undefined,'Share picker live search input');
      await (${focusPhoneInput.toString()})(input,(x,y)=>window.__e2eHost.tap(x,y),sleep);
      await poll(()=>modal('Share access')===box&&box.isConnected&&box.ownerDocument.activeElement===input,undefined,'Share sheet and focused input after native tap');return true
    `
    )
    typeText('Workshop')
    const picker = await phone.long<{ inline: boolean; titles: string[] }>(
      'inline results above the native keyboard',
      `
      const box=modal('Share access');const input=box.querySelector('.abele-share-picker input');let rows;
      await poll(()=>{
        const win=box.ownerDocument.defaultView,doc=box.ownerDocument;
        const keyboard=Math.max(...[doc.documentElement,doc.body].map(el=>parseFloat(win.getComputedStyle(el).getPropertyValue('--keyboard-height'))||0),win.visualViewport?win.innerHeight-win.visualViewport.height:0);
        rows=[...box.querySelectorAll('.abele-share-picker__results .suggestion-item')].filter(one=>one.dataset.shareKind==='group'&&one.dataset.sharePath===${JSON.stringify(workshop)});
        const bottom=Math.min(win.innerHeight-keyboard,win.visualViewport?win.visualViewport.offsetTop+win.visualViewport.height:win.innerHeight);
        const sheet=box.getBoundingClientRect();
        const fillsRoom=Math.abs(sheet.bottom-bottom)<=12;
        return fillsRoom&&keyboard>1&&doc.activeElement===input&&input.value==='Workshop'&&rows.length===1&&rows.every(one=>{const r=one.getBoundingClientRect();return r.height>0&&r.top>=0&&r.bottom<=bottom});
      },undefined,'Share sheet reaches keyboard with inline Workshop result fully above it');
      return {inline:!!box.querySelector('.abele-share-picker__results'),titles:rows.map(one=>textOf(one))}
    `
    )
    expect(picker.inline).toBe(true)
    expect(picker.titles).toHaveLength(1)
    expect(picker.titles[0]).toContain('Workshop')
    capture('2-share-inline-keyboard.png')
    await phone.long(
      'cancel Share picker',
      `const box=modal('Share access');box.querySelector('input')?.blur();await press(box,'Close');return true`
    )
    closeSyncScreens(phone)

    const preview = await phone.long<{
      files: number
      access: string
      scope: string
      warnings: string[]
    }>(
      'open group server-delete preview',
      `
      const root=await openSyncTab();icon(connectionRow(root,${JSON.stringify(ownerId)}),'share-2');await poll(()=>modal('Share access'));
      const box=modal('Share access');let row;await poll(()=>row=[...box.querySelectorAll('.setting-item')].find(one=>textOf(one.querySelector('.setting-item-name'))==='Sample field team'));row.click();await poll(()=>modal('Sample field team'));
      const detail=modal('Sample field team');let item;await poll(()=>item=[...detail.querySelectorAll('.abele-share-detail__item')].find(one=>textOf(one.querySelector('.abele-list-row__title'))==='Workshop')||[...detail.querySelectorAll('.abele-share-detail__item')].find(one=>textOf(one).startsWith('Workshop')));
      icon(item,'more-horizontal');let action;await poll(()=>action=[...settingsDoc().querySelectorAll('.menu-item'),...document.querySelectorAll('.menu-item')].find(one=>textOf(one)==='Delete from the server…'));action.click();let confirm;
      await poll(()=>{confirm=inWindows('.abele-server-delete__facts')?.closest('.modal');return confirm&&textOf(confirm.querySelector('.abele-server-delete__access')).includes('Sample workshop access')&&[...confirm.querySelectorAll('.abele-modal__footer button')].some(one=>one.classList.contains('mod-warning')&&!one.disabled)},undefined,'loaded group preview with named closed access');
      let stablePreview=0;
      await poll(()=>{
        // A persistent recovery notice can cover the title indefinitely. Close
        // that notice as a person would; keep all topmost/visibility checks.
        for(const doc of new Set([document,settingsDoc()]))for(const notice of doc.querySelectorAll('.notice'))if(textOf(notice).startsWith('Sync kept recoverable copies in '))notice.click();
        const title=textOf(confirm.querySelector('.modal-title'));
        const cancel=[...confirm.querySelectorAll('.abele-modal__footer button')].find(one=>textOf(one)==='Cancel'&&!one.disabled);
        const loss=[...confirm.querySelectorAll('.abele-server-delete__access li')].find(one=>textOf(one.querySelector('span'))==='Sample workshop access'&&textOf(one.querySelector('.abele-server-delete__scope'))==='Loses Group: Workshop');
        const remove=[...confirm.querySelectorAll('.abele-modal__footer button')].find(one=>one.classList.contains('mod-warning')&&!one.disabled);
        const points=[confirm.querySelector('.modal-title'),loss,cancel,remove];
        const onTop=points.every(one=>{if(!one)return false;const r=one.getBoundingClientRect(),doc=one.ownerDocument,x=r.left+r.width/2,y=r.top+r.height/2;return r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=doc.defaultView.innerWidth&&r.bottom<=Math.min(doc.defaultView.innerHeight,doc.defaultView.visualViewport?doc.defaultView.visualViewport.offsetTop+doc.defaultView.visualViewport.height:doc.defaultView.innerHeight)&&confirm.contains(doc.elementFromPoint(x,y))});
        stablePreview=title==='Delete “Workshop” from the server?'&&onTop?stablePreview+1:0;
        return stablePreview>=3;
      },undefined,'visible topmost Workshop server-delete title, named Access closed and Cancel');
      const facts=confirm.querySelector('.abele-server-delete__facts');const count=[...facts.querySelectorAll('dt')].find(one=>textOf(one)==='Files');
      if(![...facts.querySelectorAll('dt')].some(one=>textOf(one)==='Access closed'))throw new Error('Access closed label missing');
      return {files:Number(textOf(count.nextElementSibling).replace(/[^0-9]/g,'')),access:textOf(confirm.querySelector('.abele-server-delete__access')),scope:textOf(confirm.querySelector('.abele-server-delete__scope')),warnings:[...confirm.querySelectorAll('.abele-server-delete__also')].map(one=>textOf(one))}
    `
    )
    expect(preview.files).toBe(2)
    expect(preview.access).toContain('Sample workshop access')
    expect(preview.access).toContain('Loses Group: Workshop')
    expect(preview.scope).not.toBe('/')
    expect(preview.warnings.some((warning) => warning.includes('in group Reading list'))).toBe(true)
    expect(preview.warnings.some((warning) => warning.includes('in group Workshop'))).toBe(false)
    capture('3-server-delete-group.png')
    await phone.long(
      'cancel server deletion',
      `await press(inWindows('.abele-server-delete__facts').closest('.modal'),'Cancel');return true`
    )
    closeSyncScreens(phone)
    expect((await s.items()).some((one) => one.path === workshop)).toBe(true)

    await phone.disconnect(ownerId)
    phone.remove([clean, edited, workshop, reading, single, common])
    const receiverId = await s.connect(phone, issued.token, issued.image)
    const api = new V2Client(decodeAccessToken(issued.token), fixtureFetch)
    const tokenId = (await api.connection()).token_id
    const items = (await api.itemClient().items()).items
    expect(items).toHaveLength(4)
    const folderItem = items.find(
      (one) => one.scope.kind === 'folder' && one.scope.path === folder.path
    )
    expect(folderItem).toBeDefined()
    const rows = await phone.long<string[]>(
      'show all four connection items',
      `
      const root=await openSyncTab();connectionRow(root,${JSON.stringify(receiverId)}).click();let rows;
      await poll(()=>{rows=[...inWindows('.abele-connection-items')?.querySelectorAll('.abele-connection-items__item')||[]];return rows.length===4});
      for(const doc of new Set([document,settingsDoc()]))for(const notice of doc.querySelectorAll('.notice'))if(textOf(notice).startsWith('Sync kept recoverable copies in '))notice.click();
      await poll(()=>![...document.querySelectorAll('.notice'),...settingsDoc().querySelectorAll('.notice')].some(one=>{const r=one.getBoundingClientRect();return r.width>0&&r.height>0&&one.ownerDocument.defaultView.getComputedStyle(one).opacity!=='0'}),undefined,'connection saved notice to clear before screenshot');
      // Frame the whole section in its own scroll body. WebKit's nested
      // scrollIntoView on the last row can place that row at the top and hide
      // its siblings; the all-four-visible requirement below stays strict.
      const section=rows[0].closest('.abele-connection-items'),body=section.closest('.abele-modal__body');
      if(!body)throw new Error('Connection items have no dialog scroll body');
      body.scrollTop+=section.getBoundingClientRect().top-body.getBoundingClientRect().top;
      await poll(()=>rows.every(one=>{const r=one.getBoundingClientRect(),win=one.ownerDocument.defaultView;const footer=one.closest('.modal').querySelector('.abele-modal__footer')?.getBoundingClientRect();return r.height>0&&r.top>=0&&r.bottom<=Math.min(win.innerHeight,footer?.top??win.innerHeight)}),undefined,'all four item rows visible together');return rows.map(one=>textOf(one))
    `
    )
    for (const title of ['Field notes', 'Workshop', 'Reading list', 'Checklist'])
      expect(rows.some((row) => row.includes(title))).toBe(true)
    capture('1-connection-four-items.png')
    closeSyncScreens(phone)

    // Detach only this fixture's folder; put it back even if a preview assertion fails.
    restore = async () => {
      phone.create(edited, 'Bring a notebook and a water bottle.')
      const current = (await api.itemClient().items()).items
      if (!current.some((item) => item.removed_at === null && item.scope.id === folder.file_id))
        await owner.itemClient().addItem(tokenId, { kind: 'folder', id: folder.file_id })
    }
    await owner.itemClient().removeItem(tokenId, folderItem!.id)
    await phone.syncNow(receiverId)
    phone.create(edited, 'Bring a notebook, a water bottle and a map.')
    const copy = await phone.long<{ files: string; changed: string; note: string }>(
      'open remove-copy preview',
      `
      const root=await openSyncTab();connectionRow(root,${JSON.stringify(receiverId)}).click();let row;
      await poll(()=>row=[...inWindows('.abele-connection-items')?.querySelectorAll('.abele-connection-items__item_detached')||[]].find(one=>textOf(one).includes('Field notes')));
      icon(row,'more-horizontal');let action;await poll(()=>action=[...settingsDoc().querySelectorAll('.menu-item'),...document.querySelectorAll('.menu-item')].find(one=>textOf(one)==='Remove your copy…'));action.click();let box;
      await poll(()=>{box=modal('Remove your copy of Field notes?');return box&&[...box.querySelectorAll('.abele-modal__footer button')].some(one=>textOf(one)==='Remove 1 file'&&!one.disabled)},undefined,'remove-copy counts including the edited file');
      await poll(()=>{const buttons=[...box.querySelectorAll('.abele-modal__footer button')];return buttons.length===2&&buttons.every(one=>{const r=one.getBoundingClientRect(),doc=one.ownerDocument,win=doc.defaultView;return !one.disabled&&r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=win.innerWidth&&r.bottom<=Math.min(win.innerHeight,win.visualViewport?win.visualViewport.offsetTop+win.visualViewport.height:win.innerHeight)&&one.contains(doc.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})},undefined,'remove-copy Cancel and Remove fully visible and reachable');
      const fact=label=>{const dt=[...box.querySelectorAll('dt')].find(one=>textOf(one)===label);return textOf(dt?.nextElementSibling)};return {files:fact('Files here'),changed:fact('Changed here'),note:textOf(box.querySelector('.abele-server-delete__note'))}
    `
    )
    expect(copy.files).toBe('2')
    expect(copy.changed).toBe('1, it stays')
    expect(copy.note).toContain('Nothing changes on the server')
    capture('4-remove-copy.png')
    await phone.long(
      'cancel local-copy removal',
      `await press(modal('Remove your copy of Field notes?'),'Cancel');return true`
    )
    expect(phone.read(clean)).toBe('Meet at the visitor centre at nine.')
    expect(phone.read(edited)).toBe('Bring a notebook, a water bottle and a map.')
    expect((await s.items()).find((one) => one.path === edited)).toBeDefined()
  } finally {
    try {
      closeSyncScreens(phone)
    } finally {
      await restore?.()
    }
  }
}, 360000)
