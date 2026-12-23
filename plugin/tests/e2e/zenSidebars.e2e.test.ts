import { describe, expect, it } from 'vitest'
import {
  enterPhone,
  evalLong,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { WAIT_PRELUDE } from './helpers/wait'

targets('desktop', 'phone')
describe.runIf(isObsidianRunning() && hasTestApi())('zen sidebar round trip', () => {
  for (const mode of onPhone() ? ['phone'] : ['desktop', 'emulated']) {
    it(mode, async () => {
      if (mode === 'emulated') await enterPhone(390, 844)
      try {
        const result = await evalLong(`(async()=>{
          ${WAIT_PRELUDE}
          const w=app.workspace, saved=w.getLayout(), chat='abele-ai-sidebar-view'
          const toggle=()=>app.commands.executeCommandById(Object.keys(app.commands.commands).find(id=>id.endsWith(':toggle-zen-mode')))
          const zen=()=>document.body.classList.contains('abele-zen')
          const roots=()=>[chat,'file-explorer','search'].map(type=>w.getLeavesOfType(type).map(l=>l.getRoot()===w.leftSplit?'left':l.getRoot()===w.rightSplit?'right':'main'))
          const chats=window.__abeleTest.ChatService.getInstance()
          let created
          try{
            if(!chats.activeSession.value)created=await chats.newTab()
            const session=chats.activeSession.value
            if(!session)throw Error('Missing chat session')
            if(created)session.draft.value.text='Sample unsent draft'
            const draft=session.draft.value.text
            const panel=w.getRightLeaf(false)
            await panel.setViewState({type:chat,active:true})
            await w.revealLeaf(panel)
            w.setActiveLeaf(panel,{focus:true})
            const before=roots()
            toggle()
            if(!await until(zen))throw Error('Missing zen overlay')
            if(document.body.matches('.is-phone.has-native-chrome')){
              const header=()=>document.querySelector('.mod-root .abele-zen-active .abele-ai-chat__header')
              if(!await until(()=>header()?.getBoundingClientRect().height))throw Error('Missing chat header')
              const edge=document.createElement('div')
              edge.style.cssText='position:absolute;visibility:hidden;height:var(--native-header-bottom, calc(var(--view-top-inset) + var(--view-header-height)))'
              document.body.append(edge)
              try{
                const bottom=edge.getBoundingClientRect().height
                const top=header().getBoundingClientRect().top
                if(!bottom||top<bottom)throw Error('Chat header at '+top+', native controls end at '+bottom)
                const composer=()=>document.querySelector('.mod-root .abele-zen-active .abele-chat-input')
                if(!await until(()=>composer()?.getBoundingClientRect().height))throw Error('Missing composer')
                const editor=await until(()=>window.__abeleTest.composer(header().closest('.workspace-leaf')))
                if(!editor)throw Error('Missing composer editor')
                editor.keyTarget.blur()
                edge.style.height='var(--keyboard-height, 0px)'
                if(!await until(()=>!editor.hasFocus()&&edge.getBoundingClientRect().height===0))throw Error('Keyboard still open')
                await wait(500)
                if(editor.hasFocus()||edge.getBoundingClientRect().height)throw Error('Keyboard reopened')
                edge.style.height='max(var(--view-bottom-spacing, 0px), var(--native-toolbar-clearance, 76px) + var(--size-4-2))'
                const limit=innerHeight-edge.getBoundingClientRect().height
                const end=composer().getBoundingClientRect().bottom
                if(limit===innerHeight||end>limit)throw Error('Composer ends at '+end+', expected at most '+limit)
              }finally{edge.remove()}
            }
            if(chats.activeSession.value!==session)throw Error('Chat session changed')
            for(const type of ['file-explorer','search']){
              const leaf=w.getLeavesOfType(type).find(l=>l.getRoot()===w.leftSplit)??w.getLeftLeaf(false)
              if(leaf.getViewState().type!==type)await leaf.setViewState({type})
              await w.revealLeaf(leaf)
              w.setActiveLeaf(leaf,{focus:true})
              await wait(100)
            }
            const during=roots()
            const tab=w.getLeavesOfType(chat).find(l=>l.getRoot()===w.rootSplit)
            w.setActiveLeaf(tab,{focus:true})
            await w.changeLayout(w.getLayout())
            if(!await until(()=>document.querySelector('.abele-zen-active .abele-zen')))throw Error('Zen lost on layout restart')
            const restored=roots()
            toggle()
            await until(()=>!zen()&&roots()[0].length===before[0].length&&roots()[0].every(side=>side==='right'))
            return JSON.stringify({before,during,restored,after:roots(),zen:zen(),same:chats.activeSession.value===session&&session.draft.value.text===draft})
          }finally{
            if(zen())toggle()
            await w.changeLayout(saved)
            if(created)await chats.closeTab(created)
          }
        })()`)
        const { before, during, restored, after, zen, same } = JSON.parse(result)
        expect(during.slice(1)).toEqual([['left'], ['left']])
        expect(during[0].slice().sort()).toEqual([...before[0].slice(1), 'main'].sort())
        expect(during[0].filter((s: string) => s === 'main')).toHaveLength(1)
        expect(restored).toEqual(during)
        expect(after).toEqual([before[0], ['left'], ['left']])
        expect(zen).toBe(false)
        expect(same).toBe(true)
      } finally {
        if (mode === 'emulated') await reloadApp('app.emulateMobile(false)')
      }
    })
  }
})
