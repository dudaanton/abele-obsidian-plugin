import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { enablePhoneColumnFlight } from './helpers/columnFlightEvidence'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  COLUMN_CONTENT,
  COLUMN_IMAGES,
  COLUMN_MAP_STYLE,
  columnContentNote,
} from '../fixtures/columns/content'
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
import { closeFixtureLeaves } from './helpers/fixtureBoundary'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const FOLDER = 'Sample column content'
const SHOTS = shotDir('columns-content')
const probe = <T>(code: string): T =>
  JSON.parse(
    evalRaw(`(async () => JSON.stringify(await (async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const paint = () => new Promise(r => { const t = setTimeout(r, 250); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r() })) });
  // The first non-null value of \`read\` that comes back the same three times, a poll apart.
  const steady = async (read, ms = 5000) => {
    let last = null, still = 0
    for (const deadline = Date.now() + ms; Date.now() < deadline; ) {
      await paint(); const now = read()
      still = now !== null && now === last ? still + 1 : 0; last = now
      if (still >= 2) return now
      await wait(100)
    } return null
  }; ${code}
})()))()`)
  ) as T
function show(name: string, mode: string, selector: string) {
  return probe<boolean>(`
    if(${JSON.stringify(name)}==='maps')window.__abeleTest.AbeleConfig.getInstance().mapStyleUrl=${JSON.stringify('data:application/json,' + encodeURIComponent(JSON.stringify(COLUMN_MAP_STYLE)))};
    const file=app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER + '/' + name + '.md')});
    let leaf=app.workspace.getLeavesOfType('markdown').find(l=>l.view.file?.path===file.path);
    if(!leaf){leaf=(${createFixtureTab})(app.workspace);await leaf.openFile(file)}
    await leaf.setViewState({type:'markdown',state:{file:file.path,mode:${JSON.stringify(mode)},source:false}});
    app.workspace.setActiveLeaf(leaf,{focus:true}); const view=leaf.view;
    if(view.getMode()==='source') view.editor.setCursor({line:view.editor.lineCount()-1,ch:0});
    for(let i=0;i<100;i++){
      const root=view.getMode()==='preview'?view.previewMode.containerEl:view.editor.cm.dom;
      const column=root.querySelector('.abele-column');column?.scrollIntoView({block:'center'});
      if(column?.querySelector(${JSON.stringify(selector)})){
        const images=[...column.querySelectorAll('img')];
        const expected=${JSON.stringify(name)}==='gallery'?2:${JSON.stringify(name)}==='attachments'?1:0;
        if(images.length!==expected || images.some(image=>!image.complete || !image.naturalWidth)){await wait(100);continue}
        if(${JSON.stringify(name)}==='maps'){
          const pin=column.querySelector('.abele-map__pin');if(!pin){await wait(100);continue}
          if(!column.querySelector('.abele-map__label'))pin.click();
          await wait(1000);
        }
        // The column stops moving before it is measured or pressed.
        if(await steady(()=>{const now=root.querySelector('.abele-column');if(now!==column)return null;
          const r=column.getBoundingClientRect();return JSON.stringify([r.x,r.y,r.width,r.height])})===null)continue;
        return true;
      } await wait(100);
    } return false;
  `)
}
const ROOT = `const view=app.workspace.activeLeaf.view;
  const root=view.getMode()==='preview'?view.previewMode.containerEl:view.editor.cm.dom;
  const frame=root.querySelector('.abele-columns');const column=frame.querySelector('.abele-column');`
/** The folder is this file's own: a run killed before its cleanup leaves it behind. */
const REMOVE = `await (${closeFixtureLeaves.toString()})(app.workspace.getLeavesOfType('markdown').filter(l=>l.view.file?.path?.startsWith(${JSON.stringify(FOLDER + '/')})));
  {const old=app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)});if(old)await app.vault.delete(old,true)}`
function capture(name: string) {
  columnShot(`${SHOTS}/${name}.png`)
}

describe.skipIf(!available)('column content compatibility', () => {
  let size: number[]
  let mapStyle: string
  beforeAll(() => {
    if (onPhone()) enablePhoneColumnFlight()
    if (!onPhone())
      size = evalJson<number[]>(`require('@electron/remote').getCurrentWindow().getContentSize()`)
    mapStyle = evalJson<{ style: string }>(
      `({style:window.__abeleTest.AbeleConfig.getInstance().mapStyleUrl??''})`
    ).style
    probe(`
      ${REMOVE}
      await app.vault.createFolder(${JSON.stringify(FOLDER)});
      for(const image of ${JSON.stringify(COLUMN_IMAGES)})await app.vault.create(${JSON.stringify(FOLDER)}+'/'+image.name,image.svg);
      await app.vault.create(${JSON.stringify(FOLDER + '/sample-embed.md')},'Sample embedded paragraph.');
      for(const sample of ${JSON.stringify(COLUMN_CONTENT)}) await app.vault.create(${JSON.stringify(FOLDER)}+'/'+sample.name+'.md',
        ${JSON.stringify(COLUMN_CONTENT.map((sample) => columnContentNote(sample.body)))}[${JSON.stringify(COLUMN_CONTENT.map((s) => s.name))}.indexOf(sample.name)]);
      app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse();return true;
    `)
  })
  afterAll(async () => {
    // Close the fixture notes before the layout changes back: a desktop layout rebuilt around
    // a note of the emulated phone is what is left to the next file otherwise.
    probe(`
      window.__abeleTest.AbeleConfig.getInstance().mapStyleUrl=${JSON.stringify(mapStyle)};
      ${REMOVE}return true;`)
    if (!onPhone()) {
      await reloadApp('app.emulateMobile(false)')
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]},${size[1]})`
      )
    }
  })
  for (const narrow of onPhone() ? [true] : [false, true]) {
    it(narrow ? 'switches to the 390 by 844 phone layout' : 'uses a desktop pane', async () => {
      if (!onPhone()) {
        // The desktop pane starts from a window that is not a phone already: no reload for it.
        if (narrow) await enterPhone(390, 844)
        else {
          if (evalJson<boolean>('app.isMobile')) await reloadApp('app.emulateMobile(false)')
          probe(
            `const win=require('@electron/remote').getCurrentWindow();win.setContentSize(1400,1000);if(await steady(()=>innerWidth<900?null:JSON.stringify([...win.getContentSize(),innerWidth,innerHeight]))===null)throw Error('desktop window stayed '+innerWidth+' wide');return true`
          )
        }
      }
    })
    for (const mode of ['preview', 'source'])
      for (const sample of COLUMN_CONTENT) {
        it(`${narrow ? 'phone' : 'desktop'} ${mode}: ${sample.name} fits, resizes and retains its source`, () => {
          expect(show(sample.name, mode, sample.selector)).toBe(true)
          const result = probe<{
            overflow: number
            width: number
            canvasWidth: number | null
            source: string
            scroll: number | null
            visible: boolean
            text: string
            mapLabel: string | null
            images: {
              loaded: boolean
              width: number
              height: number
              solid: number
              palette: number
            }[]
          }>(`
          ${ROOT} const content=column.querySelector(${JSON.stringify(sample.selector)});
          const scroll=column.querySelector(${JSON.stringify(sample.name === 'code' ? 'pre' : '.abele-column-table')});
          if(scroll)scroll.scrollLeft=80;
          const canvas=column.querySelector('canvas');
          const images=[...column.querySelectorAll('img')].map((image,index)=>{
            const surface=document.createElement('canvas');surface.width=32;surface.height=32;
            const context=surface.getContext('2d');context.drawImage(image,0,0,32,32);
            const pixels=context.getImageData(0,0,32,32).data;
            const expected=${JSON.stringify(COLUMN_IMAGES.map((image) => image.rgb))}[index];
            let solid=0,palette=0;for(let i=0;i<pixels.length;i+=4){
              if(pixels[i+3]>200 && pixels[i]+pixels[i+1]+pixels[i+2]<650)solid++;
              if(expected && pixels[i+3]===255 && expected.every((channel,n)=>Math.abs(channel-pixels[i+n])<8))palette++;
            }
            const rect=image.getBoundingClientRect();
            return {loaded:image.complete && image.naturalWidth>0,width:rect.width,height:rect.height,solid:solid/1024,palette:palette/1024};
          });
          const rect=content.getBoundingClientRect();
          const visible=rect.width>0 && rect.height>0 && rect.bottom>0 && rect.top<innerHeight && getComputedStyle(content).visibility!=='hidden';
          const moved=scroll?.scrollLeft??null;if(scroll)scroll.scrollLeft=0;
          return {overflow:column.scrollWidth-column.clientWidth,width:(canvas?.closest('.abele-map')??column).clientWidth,
            canvasWidth:canvas?.getBoundingClientRect().width??null,visible,images,
            text:content.textContent,mapLabel:column.querySelector('.abele-map__label')?.textContent??null,
            scroll:moved,source:await app.vault.read(view.file)};
        `)
          console.log(narrow, mode, sample.name, result)
          capture(`${narrow ? 'phone' : 'desktop'}-${mode}-${sample.name}`)
          expect(result.source).toBe(columnContentNote(sample.body))
          expect(result.visible).toBe(true)
          if (sample.name === 'maps') expect(result.mapLabel).toBe('Sample center')
          if (sample.name === 'diagrams') expect(result.text).toContain('Sample start')
          if (sample.name === 'code') expect(result.text).toContain('const sample')
          if (sample.name === 'lists') expect(result.text).toContain('Nested sample')
          if (sample.name === 'tables') expect(result.text).toContain('One')
          if (sample.name === 'attachments')
            expect(result.text).toContain('Sample embedded paragraph.')
          if (['gallery', 'attachments'].includes(sample.name)) {
            expect(result.images).toHaveLength(sample.name === 'gallery' ? 2 : 1)
            for (const image of result.images) {
              expect(image.loaded).toBe(true)
              expect(image.width).toBeGreaterThan(40)
              expect(image.height).toBeGreaterThan(40)
              expect(image.solid).toBeGreaterThan(0.8)
              expect(image.palette).toBeGreaterThan(0.8)
            }
          }
          expect(result.overflow).toBeLessThanOrEqual(2)
          if (['tables', 'code'].includes(sample.name)) expect(result.scroll).toBeGreaterThan(0)
          if (result.canvasWidth !== null) expect(result.canvasWidth).toBeCloseTo(result.width, 0)
          if (['maps', 'charts', 'diagrams', 'gallery'].includes(sample.name)) {
            const resized = probe<{ width: number; contentWidth: number }>(`
            ${ROOT} const before=column.clientWidth;frame.style.width='280px';
            // The column narrowed, and what it holds followed it and stopped there.
            await steady(()=>{if(column.clientWidth===before)return null;const t=column.querySelector('canvas')??column.querySelector('.abele-mermaid__frame')??column.querySelector('.abele-gallery-widget-container');return t?t.getBoundingClientRect().width:null});
            const target=column.querySelector('canvas')??column.querySelector('.abele-mermaid__frame')??column.querySelector('.abele-gallery-widget-container');
            const result={width:column.clientWidth,contentWidth:target.getBoundingClientRect().width+(target.closest('.abele-map')?2:0)};frame.style.removeProperty('width');return result;
          `)
            expect(resized.contentWidth).toBeCloseTo(resized.width, 0)
          }
        })
      }
  }
  for (const name of ['gallery', 'diagrams', 'maps', 'charts']) {
    it(`${name}: repeated Live Preview replacement releases its render resources`, () => {
      const sample = COLUMN_CONTENT.find((s) => s.name === name)!
      expect(show(name, 'source', sample.selector)).toBe(true)
      const lifetime = probe<{ remaining: number; galleries: number }>(`
        ${ROOT}
        if(!root.querySelector('.abele-columns-editor-widget'))throw Error('the plugin column widget was not rendered');
        const Native=window.ResizeObserver, active=new Map();
        const store=window.__abeleTest.GlobalStore.getInstance();
        const baseline=store.galleriesContainers.value.filter(g=>g.filePath!==view.file.path).length;
        window.ResizeObserver=class extends Native {
          observe(el,options){if(el.closest('.abele-column'))active.set(this,el.className);return super.observe(el,options)}
          unobserve(el){active.delete(this);return super.unobserve(el)}
          disconnect(){active.delete(this);return super.disconnect()}
        };
        try{
          const text=view.editor.getValue();let first;
          for(let i=0;i<3;i++){
            view.editor.setValue(text+'\\nSample revision '+i);
            view.editor.setCursor({line:view.editor.lineCount()-1,ch:0});
            // The widget drawn again from the new text, and the galleries it registers settled.
            await steady(()=>root.querySelector('.abele-column')?.querySelector(${JSON.stringify(sample.selector)})?store.galleriesContainers.value.length:null);
            const count=store.galleriesContainers.value.length;
            if(i===0)first=count;else if(count!==first)throw Error('gallery count grew on replacement');
          }
          view.editor.focus();view.editor.setCursor({line:4,ch:6});
          const expectedCaret=view.editor.cm.state.doc.line(5).from+6;
          if(view.editor.cm.state.selection.main.head!==expectedCaret)throw Error('the caret did not enter column source');
          const renderedWidget=()=>view.editor.cm.dom.querySelector('.abele-columns-editor-widget');
          for(const deadline=Date.now()+5000;Date.now()<deadline&&renderedWidget();)await wait(50);
          if(renderedWidget()){
            const selection=view.editor.cm.state.selection.main;
            const widget=renderedWidget();
            throw Error('the source area did not open: '+JSON.stringify({
              selection:{from:selection.from,to:selection.to,head:selection.head},
              sourceAtCaret:view.editor.cm.state.doc.sliceString(Math.max(0,selection.head-12),selection.head+12),
              widgetParent:widget.parentElement?.className,
              widgetCount:view.editor.cm.dom.querySelectorAll('.abele-columns-editor-widget').length,
              editorFocused:view.editor.cm.dom.contains(document.activeElement)
            }));
          }
          // MarkdownView keeps the inactive Reading render until its leaf closes.
          for(const leaf of app.workspace.getLeavesOfType('markdown'))if(leaf.view===view)leaf.detach();
          for(const deadline=Date.now()+5000;Date.now()<deadline&&(active.size||store.galleriesContainers.value.length!==baseline);)await wait(50);
          return {remaining:active.size,targets:[...active.values()],galleries:store.galleriesContainers.value.length-baseline};
        }finally{window.ResizeObserver=Native}
      `)
      console.log(name, 'lifetime', lifetime)
      expect(lifetime.remaining).toBe(0)
      expect(lifetime.galleries).toBe(0)
    })
  }
  it('tasks in a rendered Live Preview widget keep their exact source binding', async () => {
    expect(show('tasks', 'source', 'input.task-list-item-checkbox')).toBe(true)
    const point = probe<{ x: number; y: number }>(
      `${ROOT} const task=column.querySelectorAll('input')[1];task.scrollIntoView({block:'center'});if(await steady(()=>{const r=task.getBoundingClientRect();return task.isConnected&&r.width?JSON.stringify([r.x,r.y]):null})===null)throw Error('the task checkbox did not settle');const r=task.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}`
    )
    if (onPhone()) tap(point.x, point.y)
    else
      for (const type of ['mousePressed', 'mouseReleased'])
        await runCliAsync([
          'dev:cdp',
          'method=Input.dispatchMouseEvent',
          `params=${JSON.stringify({ type, ...point, button: 'left', clickCount: 1 })}`,
        ])
    expect(
      probe<string>(
        `${ROOT} for(let i=0;i<60;i++){const text=await app.vault.read(view.file);if(text.includes('- [x] Second'))return text;await wait(100)}return await app.vault.read(view.file)`
      )
    ).toBe(
      columnContentNote(COLUMN_CONTENT.find((s) => s.name === 'tasks')!.body).replace(
        '- [ ] Second',
        '- [x] Second'
      )
    )
  })
})
