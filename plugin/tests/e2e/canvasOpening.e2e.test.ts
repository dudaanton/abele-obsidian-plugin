import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evalAsync } from './helpers/githubLive'
import { evalJson, evalRaw, hasTestApi, isObsidianRunning, reloadApp } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { driver, screenshot, tap, typeText } from './helpers/phone'
import { shotDir } from './helpers/shots'
import { dismissOwnNotices } from './helpers/ownNotices'
import { ownAlwaysUpdateLinks } from './helpers/alwaysUpdateLinks'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const mobile = process.env.CANVAS_OPENING_MOBILE === '1'
const DIR = 'Sample canvas opening ' + randomUUID()
const SHOTS = shotDir('canvas-opening')

describe.skipIf(!available).each(mobile ? [true] : onPhone() ? [false] : [false, true])(
  'new native Canvas opening (mobile=%s)',
  openingCases
)
function openingCases(mobile: boolean): void {
  let restoreLinks: (() => void) | undefined
  const dir = `${DIR}-${mobile ? 'mobile' : 'desktop'}`
  let files: string[] = []
  let folderOwned = false
  const leaves = new Set<string>()
  let saved: { layout: unknown; preference: boolean } | undefined
  const run = <T>(body: string): T => {
    const result = evalAsync<{
      value: T
      error?: string
      files: string[]
      leaves: string[]
      folderOwned: boolean
    }>(
      `(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        const dir = ${JSON.stringify(dir)}, files = ${JSON.stringify(files)}
        let folderOwned = ${JSON.stringify(folderOwned)}
        const before = new Set(); app.workspace.iterateAllLeaves(leaf => { before.add(leaf.id) })
        let value, error
        try { value = await (async () => { ${body} })() }
        catch (failure) { error = String(failure?.message || failure) + '\\n' + String(failure?.stack || '') }
        const leaves = []; app.workspace.iterateAllLeaves(leaf => { if (!before.has(leaf.id)) leaves.push(leaf.id) })
        return { value, error, files, leaves, folderOwned }
      })()`,
      120_000
    )
    // Retain ownership even when a probe throws or its page globals disappear.
    files = result.files
    folderOwned = result.folderOwned
    result.leaves.forEach((id) => leaves.add(id))
    if (result.error) throw new Error(result.error)
    return result.value
  }
  const shoot = (name: string) => {
    const path = `${SHOTS}/${mobile ? 'mobile' : 'desktop'}-${name}.png`
    if (onPhone()) screenshot(path)
    else
      run(
        `const img = await require('@electron/remote').getCurrentWebContents().capturePage(); require('fs').writeFileSync(${JSON.stringify(path)}, img.toPNG()); return true`
      )
  }
  const cleanup = () => {
    if (!saved) return
    run(`
      const config = window.__abeleTest.AbeleConfig.getInstance()
      const saved = ${JSON.stringify(saved)}, ids = new Set(${JSON.stringify([...leaves])})
      const owned = []; app.workspace.iterateAllLeaves(leaf => {
        if (ids.has(leaf.id) || files.includes(leaf.view.file?.path) || (folderOwned && leaf.view.file?.path.startsWith(dir + '/'))) owned.push(leaf)
      })
      config.canvasViewer = false
      try {
        for (const leaf of owned) leaf.detach()
        for (const path of files) { const file = app.vault.getAbstractFileByPath(path); if (file) await app.vault.delete(file, true) }
        if (folderOwned) { const folder = app.vault.getAbstractFileByPath(dir); if (folder) await app.vault.delete(folder, true) }
      } finally {
        try { await app.workspace.changeLayout(saved.layout) }
        finally {
          config.canvasViewer = saved.preference
          delete window.__canvasNavigation; delete window.__canvasEmbedLeaf; delete window.__canvasPhoneRename
        }
      }
      return true
    `)
    saved = undefined
    files = []
    folderOwned = false
    leaves.clear()
  }
  let size: number[] | null = null
  beforeAll(async () => {
    if (mobile && !onPhone()) {
      size = evalJson<number[]>(`require('@electron/remote').getCurrentWindow().getContentSize()`)
      evalRaw(`require('@electron/remote').getCurrentWindow().setContentSize(390, 844)`)
      await reloadApp('app.emulateMobile(true)')
    }
    restoreLinks = ownAlwaysUpdateLinks()
    saved = run(
      `return { layout: app.workspace.getLayout(), preference: window.__abeleTest.AbeleConfig.getInstance().canvasViewer }`
    )
    try {
      run(`
        if (app.vault.getAbstractFileByPath(dir)) throw new Error('Synthetic folder already exists')
        await app.vault.createFolder(dir)
        folderOwned = true
        window.__abeleTest.AbeleConfig.getInstance().canvasViewer = true
        return true
      `)
    } catch (error) {
      try {
        cleanup()
      } finally {
        restoreLinks?.()
        restoreLinks = undefined
      }
      throw error
    }
  }, 120_000)
  afterAll(async () => {
    try {
      cleanup()
    } finally {
      try {
        if (size) {
          evalRaw(
            `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]}, ${size[1]})`
          )
          await reloadApp('app.emulateMobile(false)')
        }
      } finally {
        try {
          dismissOwnNotices('Could not open diagram')
        } finally {
          restoreLinks?.()
        }
      }
    }
  }, 120_000)

  it('opens links, quick switcher results and restored tabs with core Canvas disabled', () => {
    expect(
      run<boolean>(`
      const core = app.internalPlugins.getPluginById('canvas')
      const wasEnabled = !!app.internalPlugins.getEnabledPluginById('canvas')
      const config = window.__abeleTest.AbeleConfig.getInstance()
      const preference = config.canvasViewer
      const switcherOptions = app.internalPlugins.getEnabledPluginById('switcher').options
      const showAllFileTypes = switcherOptions.showAllFileTypes
      const path = dir + '/sample-fallback.canvas'
      const file = await app.vault.create(path, '{"nodes":[{"id":"sample","type":"text","text":"Sample card","x":0,"y":0,"width":240,"height":120}],"edges":[]}')
      files.push(path)
      const leaf = (${createFixtureTab})(app.workspace)
      const opened = async (type) => {
        for (let i = 0; i < 80; i++) {
          const active = app.workspace.getMostRecentLeaf()
          if (!active?.working && active?.view.getViewType() === type && active.getViewState().state?.file === path)
            return
          await wait(100)
        }
        throw Error('Expected ' + type + ' for the sample Canvas file')
      }
      try {
        if (wasEnabled) await core.disable()
        if (app.internalPlugins.getEnabledPluginById('canvas')) throw Error('Core Canvas is still enabled')
        const explorer = app.workspace.getLeavesOfType('file-explorer')[0]
        if (!explorer) throw Error('File explorer is unavailable')
        await explorer.loadIfDeferred?.()
        await app.workspace.revealLeaf(explorer)
        const explorerPlugin = app.internalPlugins.getEnabledPluginById('file-explorer')
        const rowOf = () => explorer.view.containerEl.querySelector('.nav-file-title[data-path="' + path + '"]')
        for (let i = 0; i < 10 && !rowOf(); i++) {
          await explorerPlugin.revealInFolder(file)
          await wait(100)
        }
        const isSupported = () => {
          const row = rowOf()
          return row && !row.closest('.is-unsupported')
        }
        for (let i = 0; i < 10 && !isSupported(); i++) await wait(100)
        if (!rowOf()) throw Error('Canvas was missing from the file explorer')
        if (!isSupported())
          throw Error('File explorer treated the Canvas as unsupported')
        await app.workspace.revealLeaf(leaf)
        await app.workspace.openLinkText(path, '', false)
        await opened('abele-canvas')
        await leaf.setViewState({ type: 'empty' })
        await leaf.setViewState({ type: 'canvas', state: { file: path }, active: true })
        await opened('abele-canvas')
        await leaf.setViewState({ type: 'empty' })
        config.canvasViewer = false
        switcherOptions.showAllFileTypes = false
        app.commands.executeCommandById('switcher:open')
        const input = document.querySelector('.prompt .prompt-input')
        if (!input) throw Error('Quick switcher did not open')
        input.value = 'sample-fallback'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        const selected = () => document.querySelector('.prompt .suggestion-item.is-selected')
        for (let i = 0; i < 50 && !selected()?.textContent.includes('sample-fallback'); i++) await wait(100)
        if (!selected()?.textContent.includes('sample-fallback')) throw Error('Canvas result was not selected')
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }))
        await opened('abele-canvas')
        const note = await app.vault.create(dir + '/sample-fallback-embed.md', '![[' + path + ']]')
        files.push(note.path)
        await leaf.openFile(note, { state: { mode: 'preview' } })
        const picture = () => leaf.view.containerEl.querySelector('.abele-canvas-embed-picture[src]')
        for (let i = 0; i < 80 && !picture(); i++) await wait(100)
        const image = picture()
        if (!image) throw Error('Canvas embed did not render with core Canvas disabled: ' + (leaf.view.containerEl.querySelector('.internal-embed')?.outerHTML ?? 'no embed').slice(0, 600))
        if (${onPhone()}) {
          for (const type of ['pointerdown', 'pointerup'])
            image.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'touch', clientX: 30, clientY: 20, bubbles: true, cancelable: true }))
        } else image.click()
        await opened('abele-canvas-image')
        await core.enable()
        await leaf.setViewState({ type: 'empty' })
        await app.workspace.openLinkText(path, '', false)
        await opened('canvas')
        return true
      } finally {
        const input = document.querySelector('.prompt .prompt-input')
        input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }))
        config.canvasViewer = preference
        switcherOptions.showAllFileTypes = showAllFileTypes
        const enabled = !!app.internalPlugins.getEnabledPluginById('canvas')
        if (wasEnabled && !enabled) await core.enable()
        if (!wasEnabled && enabled) await core.disable()
        leaf.detach()
      }
      `)
    ).toBe(true)
  }, 120_000)

  it('navigates host-opened canvases with Back and Forward without renderer entries', () => {
    expect(
      run<boolean>(`
      const bytes = JSON.stringify({ nodes: [{ id: 'sample', type: 'text', text: 'Navigation sample', x: 0, y: 0, width: 240, height: 120 }], edges: [] })
      const canvas = await app.vault.create(dir + '/sample-navigation.canvas', bytes)
      const note = await app.vault.create(dir + '/sample-navigation.md', 'Navigation origin')
      files.push(canvas.path, note.path)
      const leaf = (${createFixtureTab})(app.workspace)
      window.__canvasNavigation = { leaf, canvas, note, bytes }
      await leaf.openFile(note); await app.workspace.revealLeaf(leaf)
      await leaf.openFile(canvas)
      for (let i=0;i<100 && (leaf.working || leaf.view.getViewType() !== 'abele-canvas');i++) await wait(100)
      return leaf.view.getViewType() === 'abele-canvas'
    `)
    ).toBe(true)
    shoot('navigation-host-canvas')
    expect(
      run<boolean>(`
      const { leaf, canvas, note, bytes } = window.__canvasNavigation
      const until = async (file, type) => {
        for(let i=0;i<100;i++) { if(!leaf.working && leaf.view.file === file && leaf.view.getViewType() === type) return; await wait(100) }
        throw Error('Navigation stuck at ' + leaf.view.getViewType() + ': ' + leaf.view.file?.path)
      }
      for(let i=0;i<3;i++) {
        await leaf.history.back(); await until(note, 'markdown')
        await leaf.history.forward(); await until(canvas, 'abele-canvas')
      }
      await leaf.openFile(note); await until(note, 'markdown')
      await leaf.history.back(); await until(canvas, 'abele-canvas')
      await leaf.history.back(); await until(note, 'markdown')
      return await app.vault.read(canvas) === bytes
    `)
    ).toBe(true)
    shoot('navigation-back-note')
    expect(
      run<boolean>(`
      const { leaf, note } = window.__canvasNavigation
      // Native unload uses the host serializer; start its round trip in that format.
      // The viewer round trip above independently asserts compact source byte equality.
      const bytes = ${JSON.stringify(['{', '\t"nodes":[],', '\t"edges":[]', '}'].join('\n'))}
      const canvas = await app.vault.create(dir + '/sample-native-navigation.canvas', bytes)
      files.push(canvas.path)
      await leaf.openFile(canvas); await wait(400)
      const action = leaf.view.containerEl.querySelector('[aria-label="Open in Obsidian Canvas"]')
      if (!action) throw Error('Missing native opt-out action')
      action.closest('.clickable-icon').click(); await wait(400)
      if (leaf.view.getViewType() !== 'canvas') throw Error('Native opt-out was adopted')
      await leaf.openFile(note); await wait(200)
      await leaf.history.back(); await wait(400)
      if (leaf.view.getViewType() !== 'canvas' || leaf.view.file !== canvas) throw Error('Native history lost opt-out')
      const unchanged = await app.vault.read(canvas) === bytes
      delete window.__canvasNavigation
      return unchanged
    `)
    ).toBe(true)
    shoot('navigation-native-opt-out')
  }, 120_000)

  // BUG: the host native editor reformats compact JSON on unload without an edit.
  // Retain the byte guarantee; adoption must not suppress native editor saves globally.
  it.fails(
    'preserves compact source bytes after explicitly opening and leaving the native editor',
    () => {
      expect(
        run<boolean>(`
      const bytes = '{"nodes":[],"edges":[]}'
      const canvas = await app.vault.create(dir + '/sample-native-compact.canvas', bytes)
      const note = await app.vault.create(dir + '/sample-native-compact.md', 'Native return')
      files.push(canvas.path, note.path)
      const leaf = (${createFixtureTab})(app.workspace)
      await leaf.openFile(canvas); await app.workspace.revealLeaf(leaf); await wait(400)
      const action = leaf.view.containerEl.querySelector('[aria-label="Open in Obsidian Canvas"]')
      if (!action) throw Error('Missing native opt-out action')
      action.closest('.clickable-icon').click(); await wait(400)
      if (leaf.view.getViewType() !== 'canvas') throw Error('Native opt-out was adopted')
      await leaf.openFile(note); await wait(200)
      return await app.vault.read(canvas) === bytes
    `)
      ).toBe(true)
    },
    120_000
  )

  it('opens embedded snapshots with Edit and returns through image and canvas history to the note', () => {
    expect(
      run<boolean>(`
      const canvas = await app.vault.create(dir + '/sample-picture.canvas', JSON.stringify({ nodes: [
        { id: 'alpha', type: 'text', text: 'Sample picture', x: 0, y: 0, width: 240, height: 120 }
      ], edges: [] }))
      const note = await app.vault.create(dir + '/sample-embed.md', '![[' + canvas.path + ']]')
      files.push(canvas.path, note.path)
      const leaf = (${createFixtureTab})(app.workspace)
      window.__canvasEmbedLeaf = leaf
      await leaf.openFile(note, { state: { mode: 'preview' } })
      await app.workspace.revealLeaf(leaf)
      const until = async test => { for(let i=0;i<100;i++){if(test())return;await wait(100)}throw Error('Embed navigation timed out: '+leaf.view.getViewType()) }
      await until(() => leaf.view.containerEl.querySelector('.abele-canvas-embed-picture[src]'))
      if(leaf.view.containerEl.querySelector('.abele-canvas-embed-actions')) throw Error('Embed actions still rendered')
      const image = leaf.view.containerEl.querySelector('.abele-canvas-embed-picture')
      if (${onPhone()}) {
        for(const type of ['pointerdown','pointerup']) image.dispatchEvent(new PointerEvent(type,{pointerId:1,pointerType:'touch',clientX:30,clientY:20,bubbles:true,cancelable:true}))
      } else image.click()
      await until(() => !leaf.working && leaf.view.getViewType() === 'abele-canvas-image' && leaf.view.contentEl.querySelector('.abele-gallery-viewer__image'))
      const action = leaf.view.containerEl.querySelector('.view-header [data-icon="pencil"], .view-action[aria-label="Edit"]')
      if(!action) throw Error('Missing Edit header action')
      return true
    `)
    ).toBe(true)
    shoot('embedded-image-edit')
    expect(
      run<boolean>(`
      const leaf = window.__canvasEmbedLeaf
      // The view type can change before Obsidian finishes recording leaf history.
      let phase = 'edit'
      const until = async test => { for(let i=0;i<100;i++){if(test())return;await wait(100)}throw Error('Back navigation timed out at '+phase+': '+leaf.view.getViewType()+' (working='+leaf.working+')') }
      const action = leaf.view.containerEl.querySelector('.view-header [data-icon="pencil"], .view-action[aria-label="Edit"]')
      action.closest('.clickable-icon').click()
      await until(() => !leaf.working && leaf.view.getViewType() === 'abele-canvas')
      phase = 'canvas to image'
      await leaf.history.back()
      await until(() => !leaf.working && leaf.view.getViewType() === 'abele-canvas-image' && leaf.view.contentEl.querySelector('.abele-gallery-viewer__image'))
      phase = 'image to note'
      await leaf.history.back()
      await until(() => !leaf.working && leaf.view.getViewType() === 'markdown')
      await until(() => leaf.view.containerEl.querySelector('.abele-canvas-embed-picture[src]'))
      const image = leaf.view.containerEl.querySelector('.abele-canvas-embed-picture')
      if (${onPhone()}) {
        for(let i=0;i<2;i++) for(const type of ['pointerdown','pointerup']) image.dispatchEvent(new PointerEvent(type,{pointerId:1,pointerType:'touch',clientX:30,clientY:20,bubbles:true,cancelable:true}))
      } else { image.click(); image.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true})) }
      await until(() => !leaf.working && leaf.view.getViewType() === 'abele-canvas')
      await leaf.history.back()
      await until(() => !leaf.working && leaf.view.getViewType() === 'markdown')
      delete window.__canvasEmbedLeaf
      return leaf.view.file.path.endsWith('/sample-embed.md')
    `)
    ).toBe(true)
  }, 120_000)

  it('opens the native new-file command in the default viewer without initializing or overwriting bytes', () => {
    const result = run<{ type: string; bytes: string; nodes: number; error: boolean }>(`
      const leaf = (${createFixtureTab})(app.workspace); await app.workspace.revealLeaf(leaf)
      const before = new Set(app.vault.getFiles().map(f => f.path))
      if (!app.commands.executeCommandById('canvas:new-file')) throw new Error('Native Canvas command unavailable')
      await wait(600)
      const file = app.vault.getFiles().find(f => f.extension === 'canvas' && !before.has(f.path))
      if (!file) throw new Error('Native command did not create a Canvas')
      files.push(file.path)
      const v = app.workspace.activeLeaf.view
      return { type: v.getViewType(), bytes: await app.vault.read(file), nodes: v.viewer?.graph.nodes.length ?? -1,
        error: [...document.querySelectorAll('.notice')].some(n => /Could not open diagram/.test(n.textContent)) }
    `)
    expect(result).toEqual({ type: 'abele-canvas', bytes: '', nodes: 0, error: false })
    shoot('native-new-file')
  }, 120_000)

  it('uses the default new-note folder for the native canvas command despite an active daily note', () => {
    expect(
      run<boolean>(`
      const location=app.vault.getConfig('newFileLocation'),folder=app.vault.getConfig('newFileFolderPath')
      const native=app.internalPlugins.getEnabledPluginById('canvas'),options={...native.options}
      try {
        const inbox=dir+'/sample-inbox',journal=dir+'/sample-journal'
        await app.vault.createFolder(inbox);await app.vault.createFolder(journal)
        const daily=await app.vault.create(journal+'/sample-day.md','Sample daily note')
        const leaf=(${createFixtureTab})(app.workspace);await leaf.openFile(daily);await app.workspace.revealLeaf(leaf)
        app.vault.setConfig('newFileLocation','folder');app.vault.setConfig('newFileFolderPath',inbox)
        native.options={...native.options,newFileLocation:'folder',newFileFolderPath:journal}
        const before=new Set(app.vault.getFiles().map(f=>f.path))
        if(!app.commands.executeCommandById('canvas:new-file'))throw Error('Native canvas command unavailable')
        await wait(600)
        const file=app.vault.getFiles().find(f=>f.extension==='canvas'&&!before.has(f.path))
        if(file)files.push(file.path)
        return file?.parent?.path===inbox
      } finally {
        app.vault.setConfig('newFileLocation',location);app.vault.setConfig('newFileFolderPath',folder)
        native.options=options
      }
    `)
    ).toBe(true)
    shoot('canvas-default-folder')
  }, 120_000)

  const nativeRename = async (kind: string, commit: 'return' | 'blur') => {
    const name = `sample-${kind}-${commit}`
    const probe = `window.__canvasPhoneRename[${JSON.stringify(kind)}]`
    const state = () =>
      run<{
        keyboard: number
        focused: boolean
        editable: boolean
        persisted: boolean
        display: string
        tab: string
        header: string
      }>(`return ${probe}.state(${JSON.stringify(name)})`)
    const press = (selector: string) => {
      const { x, y } = run<{ x: number; y: number }>(`
        const target = ${probe}.leaf.view.containerEl.querySelector(${JSON.stringify(selector)})
        const rect = target?.getBoundingClientRect()
        if (!rect?.width || !rect.height) throw new Error('Missing rename tap target')
        const x = Math.round(rect.left + rect.width / 2)
        const y = Math.round(rect.top + Math.min(rect.height / 2, 20))
        if (!target.contains(document.elementFromPoint(x,y))) throw new Error('Rename tap target is covered')
        return {x,y}
      `)
      tap(x, y)
    }
    try {
      run(`const p = ${probe}; await app.workspace.revealLeaf(p.leaf); p.start(); return true`)
      press('.view-header-title')
      await expect
        .poll(
          () => {
            const { focused, editable, keyboard } = state()
            return focused && editable && keyboard > 0
          },
          { timeout: 15_000 }
        )
        .toBe(true)
      run(`
        const title = ${probe}.leaf.view.containerEl.querySelector('.view-header-title')
        title.ownerDocument.getSelection().selectAllChildren(title)
        return true
      `)
      typeText(name, 'keys')
      await expect.poll(() => state().header, { timeout: 15_000 }).toBe(name)
      if (commit === 'return') driver(['type', '\n', '--via', 'keys'])
      else press('.view-content')
      await expect
        .poll(
          () => {
            const { persisted, display, tab, header } = state()
            return { persisted, display, tab, header }
          },
          { timeout: 15_000 }
        )
        .toEqual({ persisted: true, display: name, tab: name, header: name })
    } catch (error) {
      const trace = run<unknown>(`
        const p = ${probe}
        return { ...p.state(${JSON.stringify(name)}), events:p.events }
      `)
      throw new Error(`${kind} rename via ${commit} failed: ${JSON.stringify(trace)}`, {
        cause: error,
      })
    }
  }

  it('renames through the native header and command and attaches the file to the current chat', async () => {
    const phone = onPhone()
    if (phone) {
      run(`
        window.__canvasPhoneRename = {}
        for (const [kind, extension, bytes] of [
          ['markdown','md','Sample note'], ['canvas','canvas',JSON.stringify({nodes:[],edges:[]})]
        ]) {
          const path = dir + '/sample-actions.' + extension
          const file = await app.vault.create(path,bytes); files.push(path)
          const leaf = (${createFixtureTab})(app.workspace)
          await leaf.openFile(file, kind==='markdown' ? {state:{mode:'preview'}} : undefined)
          const view = leaf.view
          const currentHeader = () => leaf.view.containerEl.querySelector('.view-header-title')
          let header
          const events = []
          const state = name => {
            const title = currentHeader()
            const owner = title?.ownerDocument ?? document
            return {
              path:file.path, display:leaf.view.getDisplayText(), tab:leaf.tabHeaderInnerTitleEl?.textContent,
              header:title?.textContent, hasFocus:owner.hasFocus(), focused:owner.activeElement===title,
              editable:!!title?.isContentEditable, keyboard:Math.max(
                parseFloat(owner.defaultView.getComputedStyle(owner.documentElement).getPropertyValue('--keyboard-height'))||0,
                parseFloat(owner.defaultView.getComputedStyle(owner.body).getPropertyValue('--keyboard-height'))||0
              ),
              sameView:leaf.view===view, sameFile:leaf.view.file===file, sameHeader:title===header,
              headerConnected:!!header?.isConnected, renameOwnsFile:leaf.view.fileBeingRenamed===file,
              persisted:file.path===dir+'/'+name+'.'+extension && app.vault.getAbstractFileByPath(file.path)===file
            }
          }
          let capture
          window.__canvasPhoneRename[kind] = { leaf,file,state,events, stop:()=>capture?.abort(), start:()=>{
            capture?.abort()
            capture = new AbortController()
            events.length = 0
            header = currentHeader()
            if (!header) throw new Error('Missing native file header')
            for (const type of ['focus','blur','keydown','input']) {
              header.ownerDocument.addEventListener(type,event=>{
                if (event.target!==header && event.target!==currentHeader()) return
                events.push({type:event.type,isTrusted:event.isTrusted,key:event.key,...state('')})
                if(events.length>40) events.shift()
              },{capture:true,signal:capture.signal})
            }
          }}
        }
        return true
      `)
      try {
        const failures: unknown[] = []
        for (const kind of ['markdown', 'canvas']) {
          for (const commit of ['return', 'blur'] as const) {
            try {
              await nativeRename(kind, commit)
            } catch (error) {
              failures.push(error)
            }
          }
        }
        if (failures.length) throw new AggregateError(failures, failures.map(String).join('\n'))
      } finally {
        run(`for (const p of Object.values(window.__canvasPhoneRename)) p.stop(); return true`)
      }
    }
    const result = run<{ header: boolean; command: boolean; moved: boolean; attached: boolean }>(`
      const path = dir + '/sample-actions.canvas'
      const bytes = JSON.stringify({ nodes: [], edges: [] })
      const existing = ${phone} ? window.__canvasPhoneRename.canvas : null
      const file = existing?.file ?? await app.vault.create(path, bytes)
      if (!existing) files.push(path)
      const leaf = existing?.leaf ?? (${createFixtureTab})(app.workspace)
      if (!existing) await leaf.openFile(file)
      await app.workspace.revealLeaf(leaf); await wait(400)
      const view = leaf.view
      const title = view.containerEl.querySelector('.view-header-title')
      if (!title) throw new Error('Canvas header missing')
      const owner = title.ownerDocument
      const renameState = () => ({
        focused:owner.activeElement===title, editable:title.isContentEditable,
        sameView:leaf.view===view, sameFile:view.file===file, titleConnected:title.isConnected,
        sameHeader:view.containerEl.querySelector('.view-header-title')===title,
        renameOwnsFile:view.fileBeingRenamed===file, fileDeleted:!!file.deleted,
        extensionView:app.viewRegistry.getTypeByExtension?.(file.extension),
        keyboard:parseFloat(owner.defaultView.getComputedStyle(owner.documentElement).getPropertyValue('--keyboard-height'))||0,
        visualHeight:owner.defaultView.visualViewport?.height
      })
      const renameEvents = []
      const capture = new AbortController()
      for (const kind of ['touchstart','focus','beforeinput','input','keydown','blur']) {
        title.addEventListener(kind,event=>{
          renameEvents.push({kind,trusted:event.isTrusted,enter:event.key==='Enter',...renameState()})
          if(renameEvents.length>24)renameEvents.shift()
        },{signal:capture.signal,capture:true})
      }
      try {
      if (!existing) {
        // The native phone header becomes editable on touchstart, before focus.
        // Merely assigning text can leave no active rename for Enter to commit.
        title.dispatchEvent(new Event('touchstart', { bubbles: true }))
        title.click()
        title.focus()
        if (title.ownerDocument.activeElement !== title) throw new Error('Canvas header did not receive focus')
        title.textContent = 'sample-header-renamed'
        title.dispatchEvent(new Event('input', { bubbles: true }))
        title.blur()
      }
      const renamed = async (name) => {
        const deadline = Date.now() + 15000
        while (Date.now() < deadline) {
          if (file.basename === name && view.getDisplayText() === name && title.textContent === name) return true
          await wait(100)
        }
        throw new Error('Canvas rename did not settle: ' + JSON.stringify({expected:name,basename:file.basename,display:view.getDisplayText(),title:title.textContent,...renameState(),events:renameEvents}))
      }
      if (!existing) await renamed('sample-header-renamed')
      const header = !!existing || file.basename === 'sample-header-renamed' && view.getDisplayText() === file.basename
      const commandAvailable = app.commands.executeCommandById('workspace:edit-file-title')
      for (let i=0;i<100 && title.ownerDocument.activeElement !== title;i++) await wait(30)
      const command = commandAvailable && title.ownerDocument.activeElement === title
      if (!command) throw new Error('Canvas rename command did not focus the header')
      if (!existing) {
        title.textContent = 'sample-command-renamed'
        title.dispatchEvent(new Event('input', { bubbles: true }))
        title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        await renamed('sample-command-renamed')
        if (file.basename !== 'sample-command-renamed') throw new Error('Rename command did not save the new title')
      } else title.blur()
      await app.fileManager.renameFile(file, dir + '/sample-explorer-renamed.canvas')
      await renamed('sample-explorer-renamed')
      files.push(file.path)
      const moved = view.file === file && title.textContent === file.basename && view.getDisplayText() === file.basename
        && await app.vault.read(file) === bytes
      const service = window.__abeleTest.ChatService.getInstance()
      const previous = service.activeSession.value?.id
      const enabled = window.__abeleTest.AbeleConfig.getInstance().ai.enabled
      const session = await service.openBlankChat()
      if (!session) throw new Error('Could not create synthetic chat')
      try {
        window.__abeleTest.AbeleConfig.getInstance().ai.enabled = true
        const action = view.containerEl.querySelector('[aria-label="Attach to a chat"]')
        if (!action) throw new Error('Canvas attachment action missing')
        action.click(); await wait(400)
        const text = service.pendingInput.value?.text ?? session.draft.value.text
        const attached = service.activeSession.value === session && session.scopeResolver.isInScope(file.path)
          && text.includes('sample-explorer-renamed.canvas')
        return { header, command, moved, attached }
      } finally {
        session.draft.value = { text: '', attachments: [] }
        if (service.pendingInput.value?.tabId === session.id) service.pendingInput.value = null
        await service.closeTab(session.id)
        if (previous) service.switchTab(previous)
        window.__abeleTest.AbeleConfig.getInstance().ai.enabled = enabled
      }
      } finally {
        capture.abort()
      }
    `)
    expect(result).toEqual({ header: true, command: true, moved: true, attached: true })
    shoot('canvas-file-actions')
  }, 120_000)

  it.each(['{}', '{"nodes":[],"edges":[]}'])(
    'opens a valid empty native file %s and preserves its bytes',
    (bytes) => {
      const result = run<{ type: string; bytes: string; nodes: number; status: string }>(`
      const path = dir + '/sample-empty-' + files.length + '.canvas'
      const file = await app.vault.create(path, ${JSON.stringify(bytes)}); files.push(path)
      const leaf = (${createFixtureTab})(app.workspace); await leaf.openFile(file); await app.workspace.revealLeaf(leaf); await wait(600)
      return { type: leaf.view.getViewType(), bytes: await app.vault.read(file), nodes: leaf.view.viewer?.graph.nodes.length ?? -1, status: leaf.view.viewer?.status.textContent ?? 'No viewer' }
    `)
      expect(result.type).toBe('abele-canvas')
      expect(result.bytes).toBe(bytes)
      expect(result.nodes).toBe(0)
      expect(result.status).not.toMatch(/could not be read/i)
      shoot('valid-empty-' + (bytes === '{}' ? 'object' : 'arrays'))
    },
    120_000
  )

  it('waits for pending native content and retries after the delayed native save', () => {
    const result = run<{ pending: string; saved: string; same: boolean; text: string }>(`
      window.__abeleTest.AbeleConfig.getInstance().canvasViewer = false
      const file = await app.vault.create(dir + '/sample-pending.canvas', '')
      files.push(file.path)
      const leaf = (${createFixtureTab})(app.workspace); await leaf.openFile(file); await app.workspace.revealLeaf(leaf)
      const native = leaf.view
      native.canvas.setData({ nodes: [{ id: 'sample', type: 'text', text: 'Delayed sample content', x: 0, y: 0, width: 200, height: 100 }], edges: [] })
      window.__abeleTest.AbeleConfig.getInstance().canvasViewer = true
      app.workspace.trigger('layout-change'); await wait(200)
      const pending = leaf.view.getViewType()
      if (pending !== 'canvas') throw new Error('Pending native content was discarded')
      let saved = null
      const event = app.vault.on('modify', changed => {
        if (changed === file && saved === null) void app.vault.read(file).then(bytes => { saved = bytes })
      })
      try {
        native.canvas.requestSave()
        for (let i = 0; i < 60 && saved === null; i++) await wait(100)
        if (saved === null) throw new Error('Native initial save did not finish')
        await wait(600)
        return { pending, saved: leaf.view.getViewType(), same: saved === await app.vault.read(file), text: leaf.view.viewer?.graph.nodes[0]?.text ?? '' }
      } finally { app.vault.offref(event) }
    `)
    expect(result).toEqual({
      pending: 'canvas',
      saved: 'abele-canvas',
      same: true,
      text: 'Delayed sample content',
    })
    shoot('delayed-native-save')
  }, 120_000)

  it.each([
    { nodes: [], edges: [] },
    {
      nodes: [
        {
          id: 'sample',
          type: 'text',
          text: 'Sample content',
          x: 0,
          y: 0,
          width: 200,
          height: 100,
        },
      ],
      edges: [],
    },
  ])(
    'rejects a JSON-string-wrapped graph %# in both native adoption and the viewer',
    (graph) => {
      const result = run<{
        native: string
        viewer: string
        status: string
        unchanged: boolean
        other: string
      }>(`
      const graph = ${JSON.stringify(graph)}, serialized = JSON.stringify(graph), encoded = JSON.stringify(serialized)
      const path = dir + '/sample-encoded-' + files.length + '.canvas'
      window.__abeleTest.AbeleConfig.getInstance().canvasViewer = false
      const file = await app.vault.create(path, serialized); files.push(path)
      const nativeLeaf = (${createFixtureTab})(app.workspace)
      await nativeLeaf.setViewState({ type: 'canvas', state: { file: path }, active: true })
      await app.vault.modify(file, encoded)
      window.__abeleTest.AbeleConfig.getInstance().canvasViewer = true
      app.workspace.trigger('layout-change'); await wait(300)
      const native = nativeLeaf.view.getViewType()
      const viewerLeaf = (${createFixtureTab})(app.workspace)
      await viewerLeaf.setViewState({ type: 'abele-canvas', state: { file: path }, active: true })
      const otherPath = dir + '/sample-valid-' + files.length + '.canvas'
      const otherFile = await app.vault.create(otherPath, '{"nodes":[],"edges":[]}'); files.push(otherPath)
      const otherLeaf = (${createFixtureTab})(app.workspace)
      await otherLeaf.setViewState({ type: 'canvas', state: { file: otherPath }, active: true }); await wait(600)
      await app.workspace.revealLeaf(viewerLeaf); await wait(100)
      return { native, viewer: viewerLeaf.view.getViewType(), status: viewerLeaf.view.viewer?.status.textContent ?? '',
        unchanged: encoded === await app.vault.read(file), other: otherLeaf.view.getViewType() }
    `)
      expect(result.native).toBe('canvas')
      expect(result.viewer).toBe('abele-canvas')
      expect(result.status).toMatch(/could not be read/i)
      expect(result.unchanged).toBe(true)
      expect(result.other).toBe('abele-canvas')
      shoot('encoded-' + (graph.nodes.length ? 'populated' : 'empty'))
    },
    120_000
  )

  it('keeps unsaved native edits and malformed nonempty bytes while adopting another leaf', () => {
    const result = run<{
      pending: string
      edit: string
      unchanged: boolean
      malformed: string
      broken: string
      other: string
    }>(`
      window.__abeleTest.AbeleConfig.getInstance().canvasViewer = false
      const graph = { nodes: [{ id: 'sample', type: 'text', text: 'Stored sample content', x: 0, y: 0, width: 200, height: 100 }], edges: [] }
      const bytes = JSON.stringify(graph)
      const file = await app.vault.create(dir + '/sample-edit.canvas', bytes)
      const broken = await app.vault.create(dir + '/sample-broken.canvas', bytes)
      files.push(file.path, broken.path)
      const editedLeaf = (${createFixtureTab})(app.workspace); await editedLeaf.setViewState({ type: 'canvas', state: { file: file.path }, active: true })
      const brokenLeaf = (${createFixtureTab})(app.workspace); await brokenLeaf.setViewState({ type: 'canvas', state: { file: broken.path }, active: true })
      await app.vault.modify(broken, '{"nodes":[]')
      graph.nodes[0].text = 'Unsaved sample content'
      editedLeaf.view.canvas.setData(graph)
      const other = await app.vault.create(dir + '/sample-other.canvas', '{"nodes":[],"edges":[]}')
      files.push(other.path)
      const otherLeaf = (${createFixtureTab})(app.workspace); await otherLeaf.setViewState({ type: 'canvas', state: { file: other.path }, active: true })
      window.__abeleTest.AbeleConfig.getInstance().canvasViewer = true
      app.workspace.trigger('layout-change'); await wait(600)
      await app.workspace.revealLeaf(editedLeaf)
      return { pending: editedLeaf.view.getViewType(), edit: editedLeaf.view.canvas.getData().nodes[0].text,
        unchanged: bytes === await app.vault.read(file), malformed: await app.vault.read(broken), broken: brokenLeaf.view.getViewType(), other: otherLeaf.view.getViewType() }
    `)
    expect(result).toEqual({
      pending: 'canvas',
      edit: 'Unsaved sample content',
      unchanged: true,
      malformed: '{"nodes":[]',
      broken: 'canvas',
      other: 'abele-canvas',
    })
    shoot('unsaved-native-edit')
  }, 120_000)
}
