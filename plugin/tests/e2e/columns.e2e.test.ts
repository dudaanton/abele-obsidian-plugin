import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import {
  COLUMNS_FIXTURE_PREFIX,
  columnsFixtureCleanup,
  columnTableScroller,
} from './helpers/columnsFixture'
import { randomUUID } from 'node:crypto'
/** Native callouts as columns: renderer, source bindings and editor transitions. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  enterPhone,
  evalJson,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  runCliAsync,
} from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { screenshot, swipe, tap } from './helpers/phone'
import { shotDir } from './helpers/shots'
import { enablePhoneColumnFlight } from './helpers/columnFlightEvidence'
import { until } from './helpers/wait'
import { phoneTapTarget } from './helpers/phoneTapTarget'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const RUN = randomUUID()
const FOLDER = COLUMNS_FIXTURE_PREFIX + RUN
const NOTE = `${FOLDER}/Columns ${RUN}.md`
const EMBED = `Sample embed ${RUN}`
const PICTURE = `Sample picture ${RUN}.svg`
const BODY = [
  'Before the columns.',
  '',
  '> [!abele-columns|ratio=2:1 mobile=stack]',
  '> > [!abele-column] First',
  '> > First column paragraph.',
  '> >',
  '> > - List item',
  '> > - [ ] First task',
  '> >',
  '> > ```js',
  '> > const sample = 42',
  '> > ```',
  '> >',
  '> > $$',
  '> > x^2 + y^2 = 1',
  '> > $$',
  '> >',
  `> > ![[${PICTURE}]]`,
  '>',
  '> > [!abele-column] Second',
  '> > Second column paragraph.',
  '> >',
  '> > - [ ] Second task',
  '> >',
  '> > | WideHeadingWithNoBreaksForHorizontalScrollingOne | WideHeadingWithNoBreaksForHorizontalScrollingTwo | WideHeadingWithNoBreaksForHorizontalScrollingThree |',
  '> > | --- | --- | --- |',
  '> > | Alpha | Beta | Gamma |',
  '> >',
  `> > ![[${EMBED}]]`,
  '',
  'After the columns.',
  '',
].join('\n')
const PRELUDE = `
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = ${until.toString()};
  let leaf = app.workspace.getLeavesOfType('markdown').find(l => l.view.file?.path === ${JSON.stringify(NOTE)});
  let view = leaf?.view;
  const root = () => view.getMode() === 'preview' ? view.previewMode.containerEl : view.editor.cm.dom;
`
const asyncEval = <T>(code: string): T =>
  JSON.parse(
    evalRaw(`(async () => JSON.stringify(await (async () => { ${PRELUDE} ${code} })()))()`)
  ) as T
const SHOTS = shotDir('columns')
async function shot(name: string) {
  const path = `${SHOTS}/${name}.png`
  if (onPhone()) screenshot(path)
  else
    asyncEval(
      `require('fs').writeFileSync(${JSON.stringify(path)}, (await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG()); return true`
    )
}
async function click(x: number, y: number) {
  if (onPhone()) tap(x, y)
  else
    for (const type of ['mousePressed', 'mouseReleased'])
      await runCliAsync([
        'dev:cdp',
        'method=Input.dispatchMouseEvent',
        `params=${JSON.stringify({ type, x, y, button: 'left', clickCount: 1 })}`,
      ])
}
function show(mode: 'preview' | 'source') {
  return asyncEval<boolean>(`
    if(!leaf){leaf=(${createFixtureTab})(app.workspace);await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)}))}
    await leaf.setViewState({type:'markdown', state:{file:${JSON.stringify(NOTE)},mode:${JSON.stringify(mode)},source:false}});
    view=leaf.view;
    app.workspace.setActiveLeaf(leaf,{focus:true});
    if (${JSON.stringify(mode)} === 'source') view.editor.setCursor({line:view.editor.lineCount()-1,ch:0});
    // Drawn, and at rest: the picture and the embedded note arrive after the frame does.
    const shape=()=>{const frame=root().querySelector('.abele-columns');if(!frame||!frame.clientWidth)return null;
      return JSON.stringify([frame,...frame.querySelectorAll('.abele-column')].map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}))};
    let last=null,same=0;
    await until(()=>{const now=shape();same=now!==null&&now===last?same+1:0;last=now;return same>=3},10000);
    return !!root().querySelector('.abele-columns');
  `)
}
interface Layout {
  width: number
  boxes: { x: number; y: number; w: number; h: number }[]
  tableWidth: number
  tableScroll: number
  list: boolean
  code: boolean
  math: boolean
  picture: boolean
  embed: boolean
}
function layout(): Layout {
  return asyncEval<Layout>(`
    // Each block has its own loader. What is still missing after this is reported below.
    await until(()=>{const frame=root().querySelector('.abele-columns'),image=frame?.querySelector('img');
      return frame?.querySelector('table')&&frame.querySelector('.math')&&frame.querySelector('.markdown-embed-content')&&image?.complete});
    const parent=root().querySelector('.abele-columns');
    const columns=[...parent.querySelectorAll(':scope > .callout-content > .abele-column')];
    const table=columns[1].querySelector('table');
    const scroller=(${columnTableScroller.toString()})(table,columns[1]);
    scroller.scrollLeft=50;
    const tableScroll=scroller.scrollLeft;
    scroller.scrollLeft=0;
    return { width:parent.clientWidth, boxes:columns.map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}),
      tableWidth:table?.getBoundingClientRect().width,tableScroll,
      list:!!parent.querySelector('ul'),code:!!parent.querySelector('pre code'),math:!!parent.querySelector('.math'),
      picture:!!parent.querySelector('img'),embed:!!columns[1].querySelector('.markdown-embed-content') };
  `)
}

describe.skipIf(!available)('note columns foundation', () => {
  let size: number[] | undefined
  const cleanup = (stale = false) => asyncEval(columnsFixtureCleanup(FOLDER, stale))
  beforeAll(() => {
    if (onPhone()) enablePhoneColumnFlight()
    if (!onPhone())
      size = evalJson<number[]>(`require('@electron/remote').getCurrentWindow().getContentSize()`)
    cleanup(true)
    asyncEval(`
      app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse();
      if(app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})) throw Error('fixture already exists');
      await app.vault.createFolder(${JSON.stringify(FOLDER)});
      await app.vault.create(${JSON.stringify(FOLDER + '/' + EMBED + '.md')},'Embedded paragraph.');
      await app.vault.create(${JSON.stringify(FOLDER + '/' + PICTURE)},'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect x="5" y="5" width="110" height="30" fill="none" stroke="currentColor"/></svg>');
      const file=await app.vault.create(${JSON.stringify(NOTE)},${JSON.stringify(BODY)});
      await (${createFixtureTab})(app.workspace).openFile(file);
      return true;
    `)
  }, 60_000)

  afterAll(async () => {
    try {
      cleanup()
    } finally {
      try {
        asyncEval(`await app.plugins.enablePlugin('abele');return true`)
      } finally {
        if (!onPhone()) {
          await reloadApp('app.emulateMobile(false)')
          if (size)
            evalRaw(
              `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]},${size[1]})`
            )
        }
      }
    }
  }, 90_000)

  for (const mode of ['preview', 'source'] as const) {
    it(`${mode}: native content and the requested layout`, async () => {
      expect(show(mode)).toBe(true)
      const l = layout()
      await shot(mode)
      console.log(mode, JSON.stringify(l))
      expect(l.boxes).toHaveLength(2)
      if (onPhone()) {
        expect(l.boxes[1].y).toBeGreaterThanOrEqual(l.boxes[0].y + l.boxes[0].h)
        expect(l.boxes[1].x).toBeCloseTo(l.boxes[0].x, 0)
      } else {
        expect(l.boxes[1].y).toBeCloseTo(l.boxes[0].y, 0)
        expect(l.boxes[0].w / l.boxes[1].w).toBeCloseTo(2, 1)
      }
      expect(l.list && l.code && l.math && l.picture && l.embed).toBe(true)
      expect(l.tableScroll).toBeGreaterThan(0)
      await shot(mode)
      asyncEval(
        `root().querySelectorAll('.abele-column')[1].scrollIntoView({block:'center'});await wait(150);return true`
      )
      await shot(mode + '-second')
    })

    it(`${mode}: the second checkbox changes only its own source line`, async () => {
      show(mode)
      const point = asyncEval<{ x: number; y: number }>(`
        return await (${phoneTapTarget.toString()})(()=>root().querySelectorAll('.abele-columns input[type=checkbox]')[1],wait);
      `)
      await click(point.x, point.y)
      const text = asyncEval<string>(`
        let text='';for(let i=0;i<60;i++){text=await app.vault.read(view.file);if(text.includes('> > - [x] Second task')) break;await wait(100)}
        return text;
      `)
      expect(text).toBe(BODY.replace('> > - [ ] Second task', '> > - [x] Second task'))
      asyncEval(
        `if(view.getMode()==='source'){view.editor.setValue(${JSON.stringify(BODY)});await view.save()}else await app.vault.modify(view.file,${JSON.stringify(BODY)}); await wait(400);return true`
      )
    })
  }

  it('a horizontal gesture scrolls only the table without entering source', async () => {
    show('source')
    const point = asyncEval<{ x: number; y: number }>(`
      const scroller=root().querySelector('.abele-column-table');scroller.scrollLeft=0;
      scroller.scrollIntoView({block:'center'});await wait(150);
      const r=scroller.getBoundingClientRect();return {x:r.right-24,y:r.y+16};
    `)
    if (onPhone()) swipe(point.x, point.y, point.x - 180, point.y)
    else
      await runCliAsync([
        'dev:cdp',
        'method=Input.dispatchMouseEvent',
        'params=' +
          JSON.stringify({ type: 'mouseWheel', x: point.x, y: point.y, deltaX: 180, deltaY: 0 }),
      ])
    const result = asyncEval<{
      scroll: number
      paragraphX: number
      columnX: number
      rendered: boolean
    }>(`
      let last=-1,same=0;
      await until(()=>{const now=root().querySelectorAll('.abele-column')[1]?.querySelector('.abele-column-table')?.scrollLeft??0;
        same=now>0&&now===last?same+1:0;last=now;return same>=3},5000);
      const column=root().querySelectorAll('.abele-column')[1];
      return {scroll:column.querySelector('.abele-column-table').scrollLeft,
        paragraphX:column.querySelector('p').getBoundingClientRect().x,columnX:column.getBoundingClientRect().x,
        rendered:!!root().querySelector('.abele-columns')};
    `)
    console.log('horizontal table gesture', JSON.stringify(result))
    expect(result.scroll).toBeGreaterThan(30)
    expect(result.paragraphX).toBeCloseTo(result.columnX, 0)
    expect(result.rendered).toBe(true)
    await shot('table-gesture')
  })

  it('Live Preview expands the whole area, preserves the click line, edits and undoes', async () => {
    show('source')
    const point = asyncEval<{ x: number; y: number }>(`
      const p=[...root().querySelectorAll('.abele-column p')].find(e=>e.textContent.includes('Second column paragraph.'));
      p.scrollIntoView({block:'center'}); await wait(100);const r=p.getBoundingClientRect();return {x:r.x+40,y:r.y+r.height/2};
    `)
    await click(point.x, point.y)
    const edit = asyncEval<{ line: string; rendered: boolean; raw: boolean; selected: number }>(`
      await until(()=>!root().querySelector('.abele-columns'),5000);await wait(300);const pos=view.editor.getCursor();return {line:view.editor.getLine(pos.line),rendered:!!root().querySelector('.abele-columns'),raw:root().textContent.includes('[!abele-columns|ratio=2:1 mobile=stack]'),selected:view.editor.getSelection().length};
    `)
    console.log('edit transition', JSON.stringify(edit))
    await shot('editing')
    expect(edit.line).toBe('> > Second column paragraph.')
    expect(edit.selected).toBe(0)
    expect(edit.rendered).toBe(false)
    expect(edit.raw).toBe(true)
    await shot('editing')
    asyncEval(
      `view.editor.replaceSelection('sample edit');view.editor.undo();await wait(300);return true`
    )
    expect(asyncEval<string>(`return view.editor.getValue()`)).toBe(BODY)
    expect(show('source')).toBe(true)
  })

  it('an already focused editor also expands at the tapped passage without selecting the frame', async () => {
    show('source')
    const point = asyncEval<{ x: number; y: number }>(`
      view.editor.focus();await wait(300);
      const p=[...root().querySelectorAll('.abele-column p')].find(e=>e.textContent.includes('Second column paragraph.'));
      p.scrollIntoView({block:'center'});await wait(100);
      const keyboard=parseFloat(getComputedStyle(document.body).getPropertyValue('--keyboard-height'))||0;
      const bottom=Math.min(innerHeight-keyboard,window.visualViewport?.height??innerHeight);
      const desired=Math.max(140,Math.min(240,bottom-100));
      const before=p.getBoundingClientRect();view.editor.cm.scrollDOM.scrollTop+=before.y+before.height/2-desired;
      await wait(200);const r=p.getBoundingClientRect();return {x:r.x+40,y:r.y+r.height/2};
    `)
    await click(point.x, point.y)
    const result = asyncEval<{
      line: string
      selected: number
      rendered: boolean
      focused: boolean
    }>(`
      await until(()=>!root().querySelector('.abele-columns'),5000);await wait(300);return {line:view.editor.getLine(view.editor.getCursor().line),selected:view.editor.getSelection().length,rendered:!!root().querySelector('.abele-columns'),focused:view.editor.cm.hasFocus};
    `)
    console.log('focused entry', JSON.stringify(result))
    expect(result.line).toBe('> > Second column paragraph.')
    expect(result.selected).toBe(0)
    expect(result.rendered).toBe(false)
    expect(result.focused).toBe(true)
  })

  it('identical formatted passages map to the clicked source character with no selection', async () => {
    const duplicate = [
      '> [!abele-columns]',
      '> > [!abele-column]',
      '> > Same **bold** passage.',
      '>',
      '> > [!abele-column]',
      '> > Same **bold** passage.',
      '',
      'After.',
      '',
    ].join('\n')
    show('source')
    asyncEval(
      `view.editor.setValue(${JSON.stringify(duplicate)});view.editor.setCursor({line:8,ch:0});if(!await until(()=>root().querySelectorAll('.abele-column strong').length===2))throw Error('the repeated passages were not drawn');await wait(300);return true`
    )
    const point = asyncEval<{ x: number; y: number }>(`
      const strong=root().querySelectorAll('.abele-column strong')[1];strong.scrollIntoView({block:'center'});await wait(100);
      const range=document.createRange();range.setStart(strong.firstChild,2);range.setEnd(strong.firstChild,3);
      const r=range.getBoundingClientRect();return {x:r.x+0.1,y:r.y+r.height/2};
    `)
    await click(point.x, point.y)
    const result = asyncEval<{
      cursor: { line: number; ch: number }
      selected: number
      text: string
    }>(`
      await until(()=>!root().querySelector('.abele-columns'),5000);await wait(300);return {cursor:view.editor.getCursor(),selected:view.editor.getSelection().length,text:view.editor.getValue()};
    `)
    expect(result).toEqual({ cursor: { line: 5, ch: 13 }, selected: 0, text: duplicate })
    await shot('duplicate-entry')
    asyncEval(
      `view.editor.setValue(${JSON.stringify(BODY)});view.editor.setCursor({line:view.editor.lineCount()-1,ch:0});view.editor.focus();await view.save();return true`
    )
  })

  it('expanded source keeps edits, cursor positions and undo before restoring columns', async () => {
    show('source')
    const result = asyncEval<{
      edited: boolean
      undone: boolean
      cursor: number
      expanded: boolean
    }>(`
      view.editor.setCursor({line:20,ch:10});await until(()=>!root().querySelector('.abele-columns'),5000);
      const expanded=!root().querySelector('.abele-columns');
      view.editor.replaceSelection('sample edit');await wait(200);
      const edited=view.editor.getValue()===${JSON.stringify(BODY)}.replace('> > Second column paragraph.','> > Secondsample edit column paragraph.');
      view.editor.undo();await wait(200);
      return {expanded,edited,undone:view.editor.getValue()===${JSON.stringify(BODY)},cursor:view.editor.getCursor().line};
    `)
    expect(result).toEqual({ expanded: true, edited: true, undone: true, cursor: 20 })
    await shot('expanded-source')
    expect(show('source')).toBe(true)
  })

  it.runIf(!onPhone())('a narrow pane stacks in source order', async () => {
    show('preview')
    asyncEval(`view.containerEl.style.width='420px';await wait(200);return true`)
    try {
      const l = layout()
      console.log('narrow', JSON.stringify(l))
      expect(l.boxes[1].y).toBeGreaterThanOrEqual(l.boxes[0].y + l.boxes[0].h)
      expect(l.boxes[1].x).toBeCloseTo(l.boxes[0].x, 0)
      expect(l.tableScroll).toBeGreaterThan(0)
      await shot('narrow')
    } finally {
      asyncEval(`view.containerEl.style.removeProperty('width');return true`)
    }
  })

  it.runIf(!onPhone())(
    'phone emulation stacks at 390 by 844',
    async () => {
      await enterPhone(390, 844)
      for (const mode of ['preview', 'source'] as const) {
        expect(show(mode)).toBe(true)
        const l = layout()
        console.log('emulated', mode, JSON.stringify(l))
        expect(l.boxes[1].y).toBeGreaterThanOrEqual(l.boxes[0].y + l.boxes[0].h)
        expect(l.boxes[1].x).toBeCloseTo(l.boxes[0].x, 0)
        expect(l.tableScroll).toBeGreaterThan(0)
        await shot('mobile-' + mode)
        asyncEval(
          `root().querySelectorAll('.abele-column')[1].scrollIntoView({block:'center'});await wait(150);return true`
        )
        await shot('mobile-' + mode + '-second')
      }
      await reloadApp('app.emulateMobile(false)')
    },
    90_000
  )

  it('alternative markers lack the native shared callout boundary', async () => {
    const alternate = [
      '::columns::',
      '',
      '::left::',
      '',
      'Marker left prose.',
      '',
      '::right::',
      '',
      'Marker right prose.',
      '',
      '::end::',
      '',
      '<!-- abele-columns -->',
      '',
      '<!-- abele-column -->',
      '',
      'Comment left prose.',
      '',
      '<!-- abele-column -->',
      '',
      'Comment right prose.',
      '',
      '<!-- /abele-columns -->',
      '',
    ].join('\n')
    show('preview')
    asyncEval(
      `await app.vault.modify(view.file,${JSON.stringify(alternate)});if(!await until(()=>root().textContent.includes('Comment right prose.')&&!root().querySelector('.callout')))throw Error('the alternative markers were not drawn');return true`
    )
    const rendered = asyncEval<{ text: string; callouts: number }>(
      `return {text:root().textContent,callouts:root().querySelectorAll('.callout').length}`
    )
    expect(rendered.text).toContain('::left::')
    expect(rendered.text).toContain('Marker right prose.')
    expect(rendered.text).toContain('Comment left prose.')
    expect(rendered.text).toContain('Comment right prose.')
    expect(rendered.text).not.toContain('<!-- abele-column -->')
    expect(rendered.callouts).toBe(0)
    await shot('alternatives')
    asyncEval(
      `await app.vault.modify(view.file,${JSON.stringify(BODY)});if(!await until(()=>root().querySelector('.abele-columns')))throw Error('the columns were not drawn again');return true`
    )
  })

  it('native commands and menus insert, resize, reorder and remove a frame without losing the selection', async () => {
    show('source')
    const seeded = 'Selected passage.\n\nAfter.'
    for (const kind of ['two', 'three', 'aside']) {
      const inserted = asyncEval<string>(`
        view.editor.setValue(${JSON.stringify(seeded)});view.editor.setSelection({line:0,ch:0},{line:0,ch:17});
        app.workspace.activeEditor=view;
        app.commands.executeCommandById('abele:insert-columns-'+${JSON.stringify(kind)});
        await wait(300);return view.editor.getValue();
      `)
      expect(inserted).toContain('> > Selected passage.')
      expect(inserted.match(/\[!abele-column(?:\||\])/g)).toHaveLength(kind === 'three' ? 3 : 2)
      if (kind === 'aside') expect(inserted).toContain('role=aside')
    }
    // The menu works with rendered content, not only with a raw header selected in the editor.
    show('source')
    asyncEval(`root().querySelector('.abele-columns-controls button').click();return true`)
    const choose = (title: string) =>
      asyncEval<boolean>(`
      const before=view.editor.getValue();
      const item=await until(()=>(window.__e2eHost?.surfaces.menuItems() ?? [...document.querySelectorAll('.menu-item')]).find(e=>e.querySelector('.menu-item-title')?.textContent===${JSON.stringify(title)}),5000);
      if(!item)return false;item.click();
      if(!await until(()=>view.editor.getValue()!==before,5000))throw Error('the menu item changed nothing: '+${JSON.stringify(title)});
      return true;
    `)
    expect(choose('Proportions 1:2')).toBe(true)
    expect(asyncEval<string>(`return view.editor.getValue()`)).toContain('ratio=1:2')
    show('source')
    asyncEval(`root().querySelector('.abele-columns-controls button').click();return true`)
    expect(choose('Add column')).toBe(true)
    expect(
      asyncEval<string>(`return view.editor.getValue()`).match(/\[!abele-column(?:\||\])/g)
    ).toHaveLength(3)
    // A source-position command targets the current column, while the header button targets the first.
    asyncEval(
      `const lines=view.editor.getValue().split('\\n');view.editor.setCursor({line:lines.findIndex(l=>l.includes('Selected passage.')),ch:4});app.workspace.activeEditor=view;app.commands.executeCommandById('abele:column-options');return true`
    )
    expect(choose('Move column right')).toBe(true)
    const moved = asyncEval<string>(`return view.editor.getValue()`)
    expect(moved.indexOf('Selected passage.')).toBeGreaterThan(moved.indexOf('role=aside'))
    asyncEval(
      `const lines=view.editor.getValue().split('\\n');view.editor.setCursor({line:lines.findIndex(l=>l.includes('Selected passage.')),ch:4});app.workspace.activeEditor=view;app.commands.executeCommandById('abele:remove-columns');await wait(300);return true`
    )
    const plain = asyncEval<string>(`return view.editor.getValue()`)
    expect(plain).not.toContain('[!abele-column')
    expect(plain).toContain('Selected passage.')
    expect(plain).toContain('After.')
    await shot('commands')
    asyncEval(
      `view.editor.setValue(${JSON.stringify(BODY)});await view.save();view.editor.setCursor({line:view.editor.lineCount()-1,ch:0});return true`
    )
  })

  it('custom proportions use a native dialog and reject invalid weights', async () => {
    show('source')
    asyncEval(
      `root().querySelector('.abele-columns-controls button').click();
      const item=await until(()=>(window.__e2eHost?.surfaces.menuItems() ?? [...document.querySelectorAll('.menu-item')]).find(e=>e.querySelector('.menu-item-title')?.textContent==='Custom proportions…'));
      if(!item)throw Error('Custom proportions menu item did not appear');
      item.click();return true`
    )
    // This wait frames the screenshot; the action below resolves the input again.
    asyncEval(
      `if(!await until(()=>[...document.querySelectorAll('.modal')].some(e=>e.querySelector('.modal-title')?.textContent==='Column proportions'&&e.querySelector('input'))))throw Error('Column proportions dialog did not appear');return true`
    )
    await shot('ratio-dialog')
    const saved = asyncEval<string>(`
      const input=await until(()=>[...document.querySelectorAll('.modal')].find(e=>e.querySelector('.modal-title')?.textContent==='Column proportions')?.querySelector('input'));
      if(!input)throw Error('Column proportions input did not appear');
      const box=input.closest('.modal');
      input.value='0:1';input.dispatchEvent(new Event('input',{bubbles:true}));
      const apply=[...box.querySelectorAll('button')].find(b=>b.textContent==='Apply');if(!apply)throw Error('Apply button did not appear');apply.click();
      if(!await until(()=>[...document.querySelectorAll('.notice')].some(e=>e.textContent.includes('Use one positive weight per column.'))))throw Error('Invalid weights notice did not appear');
      if(!box.isConnected||view.editor.getValue()!==${JSON.stringify(BODY)})throw Error('Invalid weights were accepted');
      if(!input.isConnected||!apply.isConnected)throw Error('Column proportions dialog disappeared');
      input.value='3:1';input.dispatchEvent(new Event('input',{bubbles:true}));apply.click();
      if(!await until(()=>view.editor.getValue().includes('ratio=3:1')))throw Error('Valid weights were not applied');
      return view.editor.getValue();
    `)
    expect(saved).toContain('ratio=3:1')
    asyncEval(`view.editor.setValue(${JSON.stringify(BODY)});await view.save();return true`)
  })

  it('without the plugin the nested callouts retain every content block', async () => {
    show('preview')
    asyncEval(
      `if(document.activeElement?.isContentEditable)document.activeElement.blur();await wait(400);await app.plugins.disablePlugin('abele');await leaf.setViewState({type:'markdown',state:{file:${JSON.stringify(NOTE)},mode:'source',source:false}});await leaf.setViewState({type:'markdown',state:{file:${JSON.stringify(NOTE)},mode:'preview'}});if(!await until(()=>root().querySelectorAll('.callout[data-callout="abele-column"]').length===2&&root().textContent.includes('Embedded paragraph.')&&root().textContent.includes('Gamma')))throw Error('the note without the plugin was not drawn whole');return true`
    )
    const fallback = asyncEval<{ text: string; count: number }>(
      `return {text:root().textContent,count:root().querySelectorAll('.callout[data-callout="abele-column"]').length}`
    )
    expect(fallback.count).toBe(2)
    for (const text of [
      'First column paragraph.',
      'Second column paragraph.',
      'First task',
      'Second task',
      'const sample = 42',
      'Gamma',
      'Embedded paragraph.',
    ])
      expect(fallback.text).toContain(text)
    await shot('fallback')
    asyncEval(`await app.plugins.enablePlugin('abele');return true`)
  })
})
