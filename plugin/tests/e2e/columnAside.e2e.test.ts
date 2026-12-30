import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { enablePhoneColumnFlight } from './helpers/columnFlightEvidence'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  evalJson,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  enterPhone,
  reloadApp,
  runCliAsync,
} from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { tap } from './helpers/phone'
import { columnShot } from './helpers/columnShots'
import { shotDir } from './helpers/shots'
import { WAIT_PRELUDE } from './helpers/wait'
import { closeFixtureLeaves } from './helpers/fixtureBoundary'
import { phoneTapTarget } from './helpers/phoneTapTarget'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const FOLDER = 'Sample aside columns'
const SHOTS = shotDir('columns-aside')
const POLICIES = ['stack', 'aside-first', 'aside-collapse', 'keep'] as const
const STATES = [
  { name: 'empty', title: '', content: '' },
  {
    name: 'long',
    title: 'Sample reference with a heading that spans several lines in a narrow column',
    content: 'A supporting sample paragraph.',
  },
  { name: 'missing', title: 'Missing attachment', content: '![[sample-missing.svg]]' },
  { name: 'error', title: 'Invalid chart', content: '```abele-chart\ninvalid: value\n```' },
]
const body = (
  policy: string,
  title = 'Sample reference',
  content = 'Aside sample paragraph.\n\n- [ ] Aside sample task'
) =>
  `Before the sample.\n\n> [!abele-columns|ratio=2:1 mobile=${policy}]\n> > [!abele-column] Body\n> > Main sample paragraph.\n> >\n> > | WideUnbrokenHeadingForSampleOne | WideUnbrokenHeadingForSampleTwo |\n> > | --- | --- |\n> > | Alpha | Beta |\n>\n> > [!abele-column|role=aside] ${title}\n${content
    .split('\n')
    .map((line) => '> >' + (line ? ' ' + line : ''))
    .join('\n')}\n\nAfter the sample.\n`
const probe = <T>(code: string): T =>
  JSON.parse(
    evalRaw(`(async()=>JSON.stringify(await(async()=>{
  ${WAIT_PRELUDE}
  const need=async(fn,what)=>{const value=await until(fn);if(!value)throw Error('Timed out: '+what);return value};
  // The same boxes three readings apart: a widget is laid out again after it is put in.
  const still=async(read,what)=>{let last='',same=0;return need(()=>{const now=JSON.stringify(read());same=now===last?same+1:0;last=now;return same>=3},what)};
  ${code}
})()))()`)
  ) as T
const ROOT = `const view=app.workspace.activeLeaf.view;const root=view.getMode()==='preview'?view.previewMode.containerEl:view.editor.cm.dom;
 const frame=root.querySelector('.abele-columns');const columns=[...frame.querySelectorAll(':scope > .callout-content > .abele-column')];const aside=columns[1];const title=aside.querySelector('.callout-title');const content=aside.querySelector('.callout-content');`
function show(policy: string, mode: string, expectedPolicy = policy) {
  return probe<boolean>(`
    const path=${JSON.stringify(FOLDER)}+'/'+${JSON.stringify(policy)}+'.md';const file=app.vault.getAbstractFileByPath(path);
    let leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===path);
    if(!leaf){leaf=(${createFixtureTab})(app.workspace);await leaf.openFile(file)}
    await leaf.setViewState({type:'markdown',state:{file:path,mode:${JSON.stringify(mode)},source:false}});app.workspace.setActiveLeaf(leaf,{focus:true});
    if(leaf.view.getMode()==='source'){leaf.view.editor.setCursor({line:leaf.view.editor.lineCount()-1,ch:0});leaf.view.editor.blur()}
    const shown=()=>{const root=leaf.view.getMode()==='preview'?leaf.view.previewMode.containerEl:leaf.view.editor.cm.dom;
      const frame=root.querySelector('.abele-columns');return frame?.dataset.abeleColumnsMobile===${JSON.stringify(expectedPolicy)}&&frame.clientWidth>0?frame:null};
    await still(()=>{const frame=shown();if(!frame)return Math.random();return [frame,...frame.querySelectorAll('.abele-column')].map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})},'columns drawn for '+path);
    return true;
  `)
}
/** The folder is this file's own: a run killed before its cleanup leaves it behind. */
const REMOVE = `await (${closeFixtureLeaves.toString()})(app.workspace.getLeavesOfType('markdown').filter(l=>l.view.file?.path?.startsWith(${JSON.stringify(FOLDER + '/')})));
  {const old=app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)});if(old)await app.vault.delete(old,true)}`
function capture(name: string) {
  columnShot(`${SHOTS}/${name}.png`)
}
async function click(x: number, y: number) {
  if (onPhone()) tap(x, y)
  else
    for (const type of ['mousePressed', 'mouseReleased'])
      await runCliAsync([
        'dev:cdp',
        'method=Input.dispatchMouseEvent',
        'params=' + JSON.stringify({ type, x, y, button: 'left', clickCount: 1 }),
      ])
}
describe.skipIf(!available)('aside column layouts', () => {
  let size: number[]
  beforeAll(() => {
    if (onPhone()) enablePhoneColumnFlight()
    if (!onPhone())
      size = evalJson(`require('@electron/remote').getCurrentWindow().getContentSize()`)
    probe(`${REMOVE}await app.vault.createFolder(${JSON.stringify(FOLDER)});
      for(const [policy,text] of ${JSON.stringify([...POLICIES.map((p) => [p, body(p)]), ...STATES.map((state) => [state.name, body('aside-collapse', state.title, state.content)])])})await app.vault.create(${JSON.stringify(FOLDER)}+'/'+policy+'.md',text);
      app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse();return true;`)
  })
  afterAll(async () => {
    // Close the fixture notes before the layout changes back: a desktop layout rebuilt around
    // a note of the emulated phone is what is left to the next file otherwise.
    probe(`document.querySelector('body > .print')?.remove();${REMOVE}return true;`)
    if (!onPhone()) {
      await reloadApp('app.emulateMobile(false)')
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]},${size[1]})`
      )
    }
  })
  // Print is a desktop case: it runs after the desktop pass, in the desktop layout, not after the
  // phone one, whose cases a batch with the real phone skips. A phone reports it skipped.
  const printCase = () =>
    it.skipIf(onPhone())(
      'print expands the aside, restores proportions and exports a PDF',
      async () => {
        expect(show('aside-collapse', 'preview')).toBe(true)
        probe(`${ROOT}
        const print=document.body.createDiv({cls:'print'});
        const preview=print.createDiv({cls:'markdown-preview-view'});
        const sizer=preview.createDiv({cls:'markdown-preview-sizer'});sizer.style.width='700px';sizer.append(frame.cloneNode(true));
        require('@electron/remote').getCurrentWindow().setContentSize(900,1000);return true;`)
        await runCliAsync([
          'dev:cdp',
          'method=Emulation.setEmulatedMedia',
          'params=' + JSON.stringify({ media: 'print' }),
        ])
        try {
          const layout = probe<{
            visible: boolean
            controls: boolean
            ratio: number
            ordered: boolean
          }>(
            `const frame=document.querySelector('.print .abele-columns');const columns=[...frame.querySelectorAll(':scope > .callout-content > .abele-column')];const aside=columns[1];const content=aside.querySelector('.callout-content');await wait(300);return {visible:getComputedStyle(content).display!=='none',controls:getComputedStyle(frame.querySelector('.abele-columns-controls')).display!=='none',ratio:columns[0].clientWidth/aside.clientWidth,ordered:columns[0].getBoundingClientRect().x<aside.getBoundingClientRect().x}`
          )
          expect(layout.visible).toBe(true)
          expect(layout.controls).toBe(false)
          expect(layout.ratio).toBeCloseTo(2, 1)
          expect(layout.ordered).toBe(true)
          capture('print-expanded-aside')
        } finally {
          await runCliAsync([
            'dev:cdp',
            'method=Emulation.setEmulatedMedia',
            'params=' + JSON.stringify({ media: '' }),
          ])
          probe(`document.querySelector('.print')?.remove();return true;`)
        }
        const bytes = probe<number>(`${ROOT}
        const fs=require('fs'),remote=require('@electron/remote'),dialog=remote.dialog;
        const path=${JSON.stringify(SHOTS + '/sample-columns.pdf')};if(fs.existsSync(path))fs.unlinkSync(path);
        const save=dialog.showSaveDialog,saveSync=dialog.showSaveDialogSync;
        dialog.showSaveDialog=async()=>({filePath:path,canceled:false});dialog.showSaveDialogSync=()=>path;
        try{
          view.printToPdf();
          const button=await need(()=>[...document.querySelectorAll('.modal button')].find(e=>e.textContent==='Export to PDF'),'the native PDF export modal');button.click();
          for(let i=0;i<100;i++){if(fs.existsSync(path))return fs.statSync(path).size;await wait(100)}
          throw Error('the native PDF exporter did not save');
        }finally{dialog.showSaveDialog=save;dialog.showSaveDialogSync=saveSync}
      `)
        expect(bytes).toBeGreaterThan(1000)
      }
    )
  for (const narrow of onPhone() ? [true] : [false, true]) {
    it(`sets the ${narrow ? 'phone' : 'desktop'} viewport`, async () => {
      if (!onPhone()) {
        // Resized after the reload, the phone was first laid out at the desktop's width and a
        // column measured before the resize arrived was still beside the other one.
        if (narrow) await enterPhone(390, 844)
        else {
          await reloadApp('app.emulateMobile(false)')
          probe(
            `const win=require('@electron/remote').getCurrentWindow();win.setContentSize(1400,1000);await still(()=>[...win.getContentSize(),innerWidth,innerHeight],'desktop window size');if(innerWidth<900)throw Error('desktop window stayed '+innerWidth+' wide');return true`
          )
        }
      }
    })
    for (const mode of ['preview', 'source'])
      for (const policy of POLICIES) {
        it(`${narrow ? 'phone' : 'desktop'} ${mode}: ${policy} keeps content and the native reference heading`, async () => {
          expect(show(policy, mode)).toBe(true)
          const layout = probe<{
            boxes: { x: number; y: number; w: number; h: number }[]
            title: string
            display: string
            expanded: string | null
            role: string
            foldVisible: boolean
            source: string
          }>(`
          ${ROOT}
          return {boxes:columns.map(c=>{const r=c.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}),
            title:getComputedStyle(title).display,display:getComputedStyle(content).display,expanded:title.getAttribute('aria-expanded'),role:aside.dataset.abeleColumnRole,foldVisible:!!title.querySelector('.abele-column-aside-fold') && getComputedStyle(title.querySelector('.abele-column-aside-fold')).display!=='none',source:await app.vault.read(view.file)};
        `)
          expect(layout.source).toBe(body(policy))
          expect(layout.role).toBe('aside')
          expect(layout.title).not.toBe('none')
          expect(layout.foldVisible).toBe(narrow && policy === 'aside-collapse')
          if (!narrow || policy === 'keep') {
            expect(layout.boxes[1].y).toBeCloseTo(layout.boxes[0].y, 0)
            if (!narrow) expect(layout.boxes[0].w / layout.boxes[1].w).toBeCloseTo(2, 1)
          } else if (policy === 'aside-first')
            expect(layout.boxes[1].y + layout.boxes[1].h).toBeLessThanOrEqual(layout.boxes[0].y)
          else
            expect(layout.boxes[1].y).toBeGreaterThanOrEqual(layout.boxes[0].y + layout.boxes[0].h)
          expect(layout.display === 'none').toBe(narrow && policy === 'aside-collapse')
          capture(`${narrow ? 'phone' : 'desktop'}-${mode}-${policy}`)
          if (narrow && policy === 'aside-collapse') {
            expect(layout.expanded).toBe('false')
            const point = probe<{ x: number; y: number }>(
              `${ROOT}return await (${phoneTapTarget.toString()})(()=>{
                const current=app.workspace.activeLeaf?.view;
                const container=current?.getMode()==='preview'?current.previewMode.containerEl:current?.editor.cm.dom;
                return container?.querySelector('.abele-columns > .callout-content > .abele-column[data-abele-column-role="aside"] > .callout-title') ?? null;
              },wait)`
            )
            await click(point.x, point.y)
            expect(
              probe<string>(
                `${ROOT}await until(()=>getComputedStyle(content).display!=='none');return getComputedStyle(content).display`
              )
            ).not.toBe('none')
            expect(probe<string>(`${ROOT}return title.getAttribute('aria-expanded')`)).toBe('true')
            capture(`phone-${mode}-aside-expanded`)
            expect(probe<string>(`${ROOT}return await app.vault.read(view.file)`)).toBe(
              body(policy)
            )
          }
        })
      }
    for (const mode of ['preview', 'source'])
      for (const state of STATES) {
        it(`${narrow ? 'phone' : 'desktop'} ${mode}: ${state.name} reference state fits the column`, () => {
          expect(show(state.name, mode, 'aside-collapse')).toBe(true)
          const result = probe<{ overflow: number; label: string; body: string }>(`${ROOT}
          if(title.getAttribute('aria-expanded')==='false'){title.click();await need(()=>title.getAttribute('aria-expanded')==='true','the aside unfolded')}
          ${state.name === 'error' ? `await need(()=>content.textContent.includes('No series defined'),'the chart error');` : ''}
          await still(()=>[aside.scrollWidth,aside.clientWidth,aside.clientHeight],'the aside laid out');
          return {overflow:aside.scrollWidth-aside.clientWidth,label:title.textContent,body:content.textContent};`)
          expect(result.overflow).toBeLessThanOrEqual(2)
          expect(result.label).toContain(state.title || 'Aside')
          if (state.name === 'error') expect(result.body).toContain('No series defined')
          capture(`${narrow ? 'phone' : 'desktop'}-${mode}-${state.name}`)
        })
      }
    if (!narrow) printCase()
  }
  if (onPhone()) printCase()
  it('the native menu changes a column role without changing its body', () => {
    expect(show('stack', 'source')).toBe(true)
    probe(
      `${ROOT}frame.querySelector('.abele-columns-controls button').click();await need(()=>(window.__e2eHost?.surfaces.menuItems() ?? [...document.querySelectorAll('.menu-item')]).length,'the column menu');return true;`
    )
    capture('column-role-menu')
    expect(
      probe<boolean>(
        `const item=(window.__e2eHost?.surfaces.menuItems() ?? [...document.querySelectorAll('.menu-item')]).find(e=>e.querySelector('.menu-item-title')?.textContent==='Use this column as an aside');if(!item)return false;item.click();await until(()=>app.workspace.activeLeaf.view.editor.getValue().includes('role=aside'));return true;`
      )
    ).toBe(true)
    expect(probe<string>(`return app.workspace.activeLeaf.view.editor.getValue()`)).toBe(
      body('stack').replace('[!abele-column] Body', '[!abele-column|role=aside] Body')
    )
    probe(
      `const view=app.workspace.activeLeaf.view;view.editor.setValue(${JSON.stringify(body('stack'))});await view.save();return true;`
    )
  })
})
