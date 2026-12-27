import { pressViewAction } from './phoneHostControls'
import { frontNativeMenu, nativeActionRows, tapNativeMenuItem } from './nativeMenu'

/**
 * Pressing the canvas's controls the way a person does, by real input on what is on screen: the
 * tools' row across the tab's top, the zoom and history column, the bar over what is picked and
 * the menus they open. Each action is named by the editor's own label for it, so a test reads as
 * what it does; the driver finds the control that does it now and presses it.
 *
 * The test supplies `run` (an async body evaluated in the app, with `view()` in scope), `press`
 * (real input at an element given as an expression) and `until`.
 */
export interface CanvasChromeDriver {
  run<T>(body: string): T
  press(expression: string): Promise<void>
  /** Real input at a point on the screen. */
  at(point: number[]): Promise<void>
  until(expression: string): Promise<void>
  phone: boolean
}

const q = (selector: string) => `view().contentEl.querySelector(${JSON.stringify(selector)})`
const startsWith = (scope: string, prefix: string) =>
  `[...view().contentEl.querySelectorAll(${JSON.stringify(`${scope} [aria-label]`)})].find(e=>e.getAttribute('aria-label').startsWith(${JSON.stringify(prefix)}))`
const nativeMenus = `[...(window.app?.nativeChrome?.menus?.menus?.values() ?? [])].filter(entry=>entry.menu.nativeHandle)`
export const canvasMenus = `[...${nativeMenus}.map(entry=>entry.menu.dom), ...(window.__e2eHost?.surfaces ?? document).querySelectorAll('.menu')]`
const items = `${canvasMenus}.flatMap(menu=>[...menu.querySelectorAll('.menu-item')])`
export const menuItem = (title: string) =>
  `${items}.find(i=>i.querySelector('.menu-item-title')?.textContent.trim()===${JSON.stringify(title)})`

/** Keep physical input on both surfaces. A native action has no DOM hit rectangle. */
export async function pressMenuItem(
  d: Pick<CanvasChromeDriver, 'until' | 'run' | 'press' | 'phone'>,
  title: string
) {
  const item = menuItem(title)
  if (d.phone) {
    await d.until(`${canvasMenus}.length`)
    const labels = d.run<string[] | null>(`
      const item=${item}, menus=${nativeMenus}
      const menu=item ? menus.find(entry=>entry.menu.dom.contains(item)) : menus.at(-1)
      return menu ? [...menu.menu.dom.querySelectorAll('.menu-item-title')].map(el=>el.textContent.trim()) : null
    `)
    if (labels) {
      const { driverAsync } = await import('./phone')
      return tapNativeMenuItem(driverAsync, title, labels)
    }
  }
  await d.until(item)
  await d.press(item)
}
/** Open the action and resolve the requested entry on the surface that owns it. */
export async function openViewActionMenu(
  d: Pick<CanvasChromeDriver, 'until' | 'run' | 'press' | 'phone'>,
  action: string,
  control: string,
  title: string
): Promise<() => Promise<void>> {
  const native = await pressViewAction(d.run, () => d.press(control), action)
  if (!native) {
    await d.until(menuItem(title))
    return () => pressMenuItem(d, title)
  }
  const { driverAsync } = await import('./phone')
  const deadline = Date.now() + 20_000
  let seen: ReturnType<typeof nativeActionRows> = []
  do {
    seen = nativeActionRows(await driverAsync(['source'], 5000))
    const matches = seen.filter((row) => row.label === title)
    const menu = frontNativeMenu(seen)
    const candidates = menu.length ? menu.filter((row) => row.label === title) : matches
    if (candidates.length === 1) {
      const [{ label, index }] = candidates
      return async () => {
        await driverAsync(['call', '/tap', JSON.stringify({ label, index })], 5000)
      }
    }
    if (d.run<boolean>(`return !!(${menuItem(title)})`)) {
      return () => pressMenuItem(d, title)
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  } while (Date.now() < deadline)
  const pageLabels =
    d.run<string[]>(`
    return ${canvasMenus}.flatMap(menu =>
      [...menu.querySelectorAll('.menu-item-title')].map(entry => entry.textContent.trim()))
  `) || []
  throw new Error(
    `View action "${action}" did not open a menu containing "${title}"; visible native actions: ${[...new Set([...seen.map((row) => row.label), ...pageLabels])].join(', ') || '(none)'}`
  )
}

const tools = (label: string) => q(`.abele-canvas-chrome__tools [aria-label="${label}"]`)
const picked = (label: string) => q(`.abele-canvas-chrome__picked [aria-label="${label}"]`)
const column = (label: string) => q(`.abele-canvas-chrome__view [aria-label="${label}"]`)

/** Each tool: the labels its slot in the row may wear, and its title in a family's menu. */
const TOOLS: Record<string, { tool: string; slot: string[]; title: string }> = {
  'Select canvas objects': { tool: 'select', slot: ['Select (V)'], title: 'Select' },
  'Navigate canvas': {
    tool: 'pan',
    slot: ['Hand: move the canvas (H, or hold Space)'],
    title: 'Hand: move the canvas',
  },
  'Draw with pen': { tool: 'pen', slot: ['Pen (P)', 'Marker (P again)'], title: 'Pen' },
  'Draw with marker': { tool: 'marker', slot: ['Pen (P)', 'Marker (P again)'], title: 'Marker' },
  'Erase whole strokes': {
    tool: 'eraser',
    slot: ['Eraser: whole strokes (E)', 'Eraser: part of a stroke (E again)'],
    title: 'Eraser: whole strokes',
  },
  'Erase part of strokes': {
    tool: 'partial-eraser',
    slot: ['Eraser: whole strokes (E)', 'Eraser: part of a stroke (E again)'],
    title: 'Eraser: part of a stroke',
  },
  'Lasso canvas objects': {
    tool: 'lasso',
    slot: ['Lasso: circle cards and ink (L)'],
    title: 'Lasso: circle cards and ink',
  },
  'Draw frame': {
    tool: 'frame',
    slot: ['Frame: draw around cards (F)'],
    title: 'Frame: draw around cards',
  },
  'Draw connection': {
    tool: 'connect',
    slot: ['Connect two cards (A)', 'Line', 'Arrow'],
    title: 'Connect two cards',
  },
  'Draw free line': {
    tool: 'line',
    slot: ['Connect two cards (A)', 'Line', 'Arrow'],
    title: 'Line',
  },
  'Draw free arrow': {
    tool: 'arrow',
    slot: ['Connect two cards (A)', 'Line', 'Arrow'],
    title: 'Arrow',
  },
}
/** What adds something: its slot's label, and its title in the phone's More tools. */
const ADDS: Record<string, { slot: string; title: string }> = {
  'Add text card': { slot: 'Card (T)', title: 'Card' },
  'Add note or attachment': {
    slot: 'Note or file from the vault (N)',
    title: 'Note or file from the vault',
  },
  'Add link': { slot: 'Web page (W)', title: 'Web page' },
  'Add a picture': {
    slot: 'Picture from this device; or paste one, or drop it on the canvas',
    title: 'Picture from this device; or paste one, or drop it on the canvas',
  },
}
/** Glyphs on the bar over what is picked, by the editor's label for what they do. */
const PICKED: Record<string, string> = {
  'Edit card text': 'Edit text',
  'Open selected card': 'Open',
  'Reverse connection arrows': 'Reverse the arrows',
  'Group selected cards': 'Frame these',
  'Group canvas selection': 'Frame these',
  'Ungroup selected group': 'Remove the frame, keep what is inside',
  'Ungroup canvas selection': 'Remove the frame, keep what is inside',
  'Detach selected ink': 'Detach from its card',
  'Attach selected ink': 'Attach to the card under it',
  'Toggle multiple selection': 'Pick several',
  'Toggle lasso multiple selection': 'Pick several',
}
/** Glyphs in the zoom and history column. */
const COLUMN: Record<string, string> = {
  'Undo canvas change': 'Undo',
  'Redo canvas change': 'Redo',
  'Fit diagram': 'Zoom to fit',
  'Show whole diagram': 'Leave the steps and show all',
}
/** What the not-saved dot's menu offers. */
const SAVE: Record<string, string> = {
  'Retry save': 'Retry',
  'Discard local draft': 'Discard the draft…',
}
/** The editor's old toggles of a panel of tools, which put Select back in hand. */
const GONE = new Set(['Canvas drawing tools', 'Shapes and connections'])

export function canvasChrome(d: CanvasChromeDriver) {
  const shown = (expression: string) =>
    d.run<boolean>(
      `const el=${expression};if(!el)return false;const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.disabled&&el.getAttribute('aria-disabled')!=='true'`
    )
  const menuOpen = () => d.run<boolean>(`return !!${canvasMenus}.length`)
  const closeMenu = () =>
    d.run(
      `if(window.__e2eHost) await window.__e2eHost.surfaces.hideMenus(); else {for (const entry of ${nativeMenus}) entry.menu.hide();document.querySelector('.menu')&&document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))}return true`
    )
  async function menu(opener: string, title: string) {
    if (menuOpen()) closeMenu()
    await d.press(opener)
    await pressMenuItem(d, title)
  }
  /** The tool in hand becomes `label`'s, by its slot, its family's menu or More tools. */
  async function tool(label: string) {
    const t = TOOLS[label]
    for (let i = 0; i < 5; i++) {
      if (d.run<string>(`return view().editor.controls.tool()`) === t.tool) return
      if (menuOpen() && d.run<boolean>(`return !!${menuItem(t.title)}`)) {
        await pressMenuItem(d, t.title)
        continue
      }
      if (menuOpen()) closeMenu()
      const slot = t.slot.find((s) => shown(tools(s)))
      if (slot) await d.press(tools(slot))
      else await menu(tools('More tools'), t.title)
    }
    await d.until(`view().editor.controls.tool()===${JSON.stringify(t.tool)}`)
  }
  /** A place on the canvas with nothing on it and no control over it, on the screen. */
  function emptySpot(): number[] {
    return d.run<number[]>(`
      const v=view().viewer,s=v.stage.getBoundingClientRect(),c=v.camera,g=v.graph
      for(let fy=0.9;fy>0.2;fy-=0.1)for(let fx=0.1;fx<0.95;fx+=0.1){
        const x=Math.round(s.left+s.width*fx),y=Math.round(s.top+s.height*fy),wx=c.x+(x-s.left)/c.zoom,wy=c.y+(y-s.top)/c.zoom
        const hit=document.elementFromPoint(x,y)
        if(!hit||!v.stage.contains(hit)||hit.closest('.abele-canvas-chrome,[data-frame-id]'))continue
        if(g.nodes.some(n=>wx>=n.x-20&&wx<=n.x+n.width+20&&wy>=n.y-20&&wy<=n.y+n.height+20))continue
        return [x,y]}
      return null`)
  }
  /** A card or shape in hand is put down where the canvas is next pressed: an empty place. */
  async function putDown() {
    const placing = d.run<string>(`return view().editor.controls.tool()`)
    if (placing === 'card' || placing === 'shape')
      await d.at(await verifiedRoom(placing === 'card' ? 260 : 200, 120))
  }
  /** Waits in the app, up to `ms`, for `expression`; says whether it came. Never throws. */
  const waitFor = (expression: string, ms = 3000) =>
    d.run<boolean>(
      `const end=Date.now()+${ms};while(Date.now()<end){if(${expression})return true;await new Promise(r=>setTimeout(r,100))}return !!(${expression})`
    )
  /**
   * The tool in hand becomes `label`'s, each press let settle before the next is decided. On a
   * phone a menu slides away before its choice runs, so a choice read too early was pressed twice
   * and the second press put the tool down again.
   */
  async function take(label: string) {
    const t = TOOLS[label]
    const holding = `view().editor.controls.tool()===${JSON.stringify(t.tool)}`
    const gone = `!${canvasMenus}.length`
    for (let i = 0; i < 5; i++) {
      if (d.run<boolean>(`return ${holding}`)) break
      if (menuOpen()) {
        if (d.run<boolean>(`return !!${menuItem(t.title)}`)) {
          await pressMenuItem(d, t.title)
          await waitFor(`${gone}&&${holding}`)
        } else {
          closeMenu()
          await waitFor(gone)
        }
        continue
      }
      const slot = t.slot.find((s) => shown(tools(s)))
      await d.press(slot ? tools(slot) : tools('More tools'))
      await waitFor(`(${holding})||!!${menuItem(t.title)}`)
    }
    await d.until(holding)
  }
  /**
   * Where a person puts down something `width` by `height` (in the canvas's units, at its middle):
   * a free place nearest the stage's middle with room for it whole on the screen, clear of the
   * controls and of anything standing over the canvas (a phone's floating navigation bar).
   */
  function roomFor(width: number, height: number): number[] | null {
    return d.run<number[] | null>(`
      const v=view().viewer,s=v.stage.getBoundingClientRect(),c=v.camera,g=v.graph
      const w=${width / 2}*c.zoom+12,h=${height / 2}*c.zoom+12
      const vv=window.visualViewport,kb=parseFloat(getComputedStyle(document.body).getPropertyValue('--keyboard-height'))||0
      const left=Math.max(s.left,vv?.offsetLeft??0),right=Math.min(s.right,innerWidth),top=Math.max(s.top,vv?.offsetTop??0),bottom=Math.min(s.bottom,innerHeight-kb,vv?vv.offsetTop+vv.height:innerHeight)
      const clear=(x,y)=>{const hit=document.elementFromPoint(x,y);return !!hit&&v.stage.contains(hit)&&!hit.closest('.abele-canvas-chrome,[data-frame-id],[data-card-id]')}
      const spots=[];for(let fy=0.1;fy<0.95;fy+=0.05)for(let fx=0.1;fx<0.95;fx+=0.05)spots.push([Math.round(s.left+s.width*fx),Math.round(s.top+s.height*fy)])
      const mid=[(left+right)/2,(top+bottom)/2];spots.sort((a,b)=>Math.hypot(a[0]-mid[0],a[1]-mid[1])-Math.hypot(b[0]-mid[0],b[1]-mid[1]))
      for(const [x,y] of spots){
        if(x-w<left||x+w>right||y-h<top||y+h>bottom)continue
        const x0=c.x+(x-w-s.left)/c.zoom,x1=c.x+(x+w-s.left)/c.zoom,y0=c.y+(y-h-s.top)/c.zoom,y1=c.y+(y+h-s.top)/c.zoom
        if(g.nodes.some(n=>n.x-20<x1&&n.x+n.width+20>x0&&n.y-20<y1&&n.y+n.height+20>y0))continue
        if(![[x,y],[x-w,y-h],[x+w,y-h],[x-w,y+h],[x+w,y+h]].every(([px,py])=>clear(px,py)))continue
        return [x,y]}
      return null`)
  }
  /** Navigation only: move beyond the graph when the current viewport has no room. */
  async function verifiedRoom(width: number, height: number): Promise<number[]> {
    let spot = roomFor(width, height)
    if (spot) return spot
    d.run(`
      const v=view().viewer,s=v.stage.getBoundingClientRect(),vv=window.visualViewport
      const zoom=Math.min(0.8,s.width/(${width}+100),Math.min(s.height,vv?.height??innerHeight)/(${height}+160))
      const right=Math.max(0,...v.graph.nodes.map(n=>n.x+n.width))
      v.setCamera({x:right+100,y:0,zoom});return true`)
    // Camera drawing and the DOM overlays settle on the next frame, including on a phone.
    await d.until(
      `(await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),true)`
    )
    spot = roomFor(width, height)
    if (!spot)
      throw new Error(
        `No verified free area for a ${width} by ${height} canvas object after panning and zooming`
      )
    return spot
  }
  /** Default sizes of what the placing tools put down, as the editor puts them. */
  const PLACED: Record<string, { tool: string; width: number; height: number }> = {
    'Add canvas shape': { tool: 'shape', width: 200, height: 120 },
    'Add text card': { tool: 'card', width: 260, height: 120 },
  }
  /**
   * A card or shape taken in hand and put down where it fits whole on the screen, so its field can
   * be pressed and written in, moving the camera when the current viewport is full.
   */
  async function put(label: string) {
    const p = PLACED[label]
    const placing = `view().editor.controls.tool()===${JSON.stringify(p.tool)}`
    if (!d.run<boolean>(`return ${placing}`)) {
      if (label === 'Add canvas shape')
        await d.press(startsWith('.abele-canvas-chrome__tools', 'Shape: '))
      else if (shown(tools(ADDS[label].slot))) await d.press(tools(ADDS[label].slot))
      else await menu(tools('More tools'), ADDS[label].title)
      await d.until(placing)
    }
    await d.at(await verifiedRoom(p.width, p.height))
  }
  /**
   * As `emptySpot`, but only where a person can see it: above a phone's keyboard. The page does not
   * know the keyboard covers its lower part, so a place found there is a press on a key, which
   * never leaves the field being written in. With no keyboard up it is the same place. It is
   * given as the point a finger presses on the screen: with the keyboard up a phone shows the
   * page moved by the visual viewport's offset.
   */
  function emptySpotInSight(): number[] | null {
    return d.run<number[] | null>(`
      const v=view().viewer,s=v.stage.getBoundingClientRect(),c=v.camera,g=v.graph
      const kb=parseFloat(getComputedStyle(document.body).getPropertyValue('--keyboard-height'))||0
      const vv=window.visualViewport,seen=Math.min(innerHeight-kb,vv?vv.offsetTop+vv.height:innerHeight)
      for(let fy=0.9;fy>0.05;fy-=0.1)for(let fx=0.1;fx<0.95;fx+=0.1){
        const x=Math.round(s.left+s.width*fx),y=Math.round(s.top+s.height*fy),wx=c.x+(x-s.left)/c.zoom,wy=c.y+(y-s.top)/c.zoom
        if(y>seen-12||(vv&&y<vv.offsetTop+12))continue
        const hit=document.elementFromPoint(x,y)
        if(!hit||!v.stage.contains(hit)||hit.closest('.abele-canvas-chrome,[data-frame-id]'))continue
        if(g.nodes.some(n=>wx>=n.x-20&&wx<=n.x+n.width+20&&wy>=n.y-20&&wy<=n.y+n.height+20))continue
        return [x-(vv?.offsetLeft??0),y-(vv?.offsetTop??0)]}
      return null`)
  }
  /** Finish a frame name at a point the person can actually reach. */
  async function verifiedEmptySpotInSight(): Promise<number[]> {
    let spot = emptySpotInSight()
    if (spot) return spot
    // A frame label is removed when its frame leaves the visible-node list. A focused
    // contenteditable removed from the DOM does not blur, so finish its name first.
    if (d.run<string | null>(`return view().editor.controls.naming()`)) {
      await d.until(
        `!!view().contentEl.querySelector('.abele-canvas-frame__label[contenteditable="true"]')`
      )
      d.run(`
        const label=view().contentEl.querySelector('.abele-canvas-frame__label[contenteditable="true"]')
        if(!label)throw Error('The frame name field disappeared before it could be finished')
        if(document.activeElement!==label)label.focus()
        label.blur();return true`)
      await d.until(`!view().editor.controls.naming()`)
    }
    d.run(`
      const v=view().viewer,s=v.stage.getBoundingClientRect(),vv=window.visualViewport
      const right=Math.max(0,...v.graph.nodes.map(n=>n.x+n.width))
      const zoom=Math.min(0.8,s.width/400,Math.min(s.height,vv?.height??innerHeight)/300)
      v.setCamera({x:right+100,y:0,zoom});return true`)
    await d.until(
      `(await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),true)`
    )
    spot = emptySpotInSight()
    if (!spot)
      throw new Error(
        'No reachable canvas point to finish the frame name after panning and zooming'
      )
    return spot
  }
  return {
    pressMenu: (title: string) => pressMenuItem(d, title),
    emptySpot,
    emptySpotInSight,
    verifiedEmptySpotInSight,
    roomFor,
    verifiedRoom,
    take,
    put,
    /** As `click`, but a tool is taken and a card or shape put down by `take` and `put`. */
    act(label: string, allowDisabled = false): Promise<void> {
      if (TOOLS[label]) return take(label)
      if (PLACED[label]) return put(label)
      return this.click(label, allowDisabled)
    },
    at: d.at,
    tool,
    /** Presses whatever does `label` now; `allowDisabled` presses it even while it may not run. */
    async click(label: string, allowDisabled = false) {
      // Closing the old panels put Select back in hand; the row shows every tool now.
      if (GONE.has(label)) return tool('Select canvas objects')
      if (TOOLS[label]) return tool(label)
      if (ADDS[label]) {
        const a = ADDS[label]
        if (shown(tools(a.slot))) await d.press(tools(a.slot))
        else await menu(tools('More tools'), a.title)
        return putDown()
      }
      if (label === 'Add canvas shape') {
        await d.press(startsWith('.abele-canvas-chrome__tools', 'Shape: '))
        return putDown()
      }
      if (PICKED[label]) {
        await d.until(
          allowDisabled
            ? picked(PICKED[label])
            : `${picked(PICKED[label])}&&!${picked(PICKED[label])}.disabled`
        )
        if (label === 'Ungroup selected group') {
          const hit = d.run<{ target: string | null; hit: string | null; same: boolean }>(`
            const button=${picked(PICKED[label])},r=button.getBoundingClientRect()
            const under=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
            return {target:button.getAttribute('aria-label'),hit:under?.getAttribute('aria-label')??under?.className??null,same:button===under||button.contains(under)}`)
          if (!hit.same) throw Error('Ungroup control is covered: ' + JSON.stringify(hit))
        }
        return d.press(picked(PICKED[label]))
      }
      if (label === 'Fit diagram' && d.phone) {
        // A phone's column keeps only undo and redo: two fingers zoom there.
        d.run(`view().viewer.fit(false);return true`)
        return
      }
      if (COLUMN[label]) {
        await d.until(
          `${column(COLUMN[label])}&&!${column(COLUMN[label])}.classList.contains('is-disabled')`
        )
        return d.press(column(COLUMN[label]))
      }
      if (label === 'Play walkthrough')
        return d.press(
          startsWith('.abele-canvas-chrome__view', 'Go through the canvas step by step')
        )
      if (SAVE[label]) return menu(q('.abele-canvas-chrome__save'), SAVE[label])
      if (label === 'Recolor canvas selection') {
        // The colour the pen draws with is the one the picked things take.
        const colour = d.run<string>(`return view().editor.controls.value('ink-color')`)
        const names = ['No colour', 'Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Purple']
        return menu(picked('Colour'), names[Number(colour || 0)])
      }
      if (label === 'Delete selected card' || label === 'Delete canvas selection') {
        if (menuOpen()) closeMenu()
        await d.press(picked('More'))
        await d.until(`${canvasMenus}.length`)
        const item = d.run<string>(
          `return ['Delete','Remove from canvas'].find(t=>${items}.some(i=>i.querySelector('.menu-item-title')?.textContent.trim()===t))`
        )
        return pressMenuItem(d, item ?? 'Remove from canvas')
      }
      if (label === 'Save text') {
        const point = await verifiedEmptySpotInSight()
        console.info('Canvas finish text tap:', {
          point,
          state:
            d.run(`const vv=window.visualViewport,x=${point[0]}+(vv?.offsetLeft??0),y=${point[1]}+(vv?.offsetTop??0)
            return {keyboard:getComputedStyle(document.body).getPropertyValue('--keyboard-height'),
              viewport:vv?{top:vv.offsetTop,height:vv.height}:null,
              hit:document.elementFromPoint(x,y)?.outerHTML?.slice(0,200),
              focused:document.activeElement?.outerHTML?.slice(0,200)}`),
        })
        await d.at(point)
        await d.until(`!document.activeElement?.matches('.abele-canvas-chrome__label')`)
        return
      }
      throw new Error(`No control on the canvas does "${label}"`)
    },
  }
}
