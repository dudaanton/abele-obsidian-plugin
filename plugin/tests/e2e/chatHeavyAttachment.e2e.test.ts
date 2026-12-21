import { describe, expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { withNativeInput } from './helpers/nativeInput'
import { targets } from './helpers/target'
import {
  acquirePerformanceMetrics,
  releasePerformanceMetrics,
} from './helpers/performanceMetricsLease'
import { ownScrollTaskCpu } from './helpers/scrollBlocking'
import { shotDir } from './helpers/shots'

targets('desktop')
const shots = shotDir('chat-heavy-attachment')
const available = isObsidianRunning() && hasTestApi()

describe.skipIf(!available)('typing beside a large photo', () => {
  it.each(['desktop', 'emulated phone'])(
    'keeps keystrokes independent of image bytes on %s',
    async (layout) => {
      const run = async () =>
        withNativeInput(async () =>
          JSON.parse(
            await evalLong(
              `(async () => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
        const until = async fn => { for (let i=0;i<600;i++) { const value=fn(); if(value)return value; await wait(50) } throw Error('Composer fixture did not become ready') }
        const chats=window.__abeleTest.ChatService.getInstance()
        const prior=chats.activeTabId.value, previousLeaf=app.workspace.activeLeaf
        const tab=chats.createTab(), root='SampleHeavyAttachment-'+Date.now()
        let leaf, observer, ownedRoot=false
        let debuggerApi, attached, metricsHeld, profiling
        const originalRead=app.vault.readBinary
        const originalDiskRead=app.vault.adapter.readBinary
        try {
          await app.vault.createFolder(root); ownedRoot=true
          const canvas=document.createElement('canvas');canvas.width=4096;canvas.height=4096
          const context=canvas.getContext('2d');let seed=12345
          for(let y=0;y<4096;y+=64) {
            const pixels=context.createImageData(4096,64)
            for(let p=0;p<pixels.data.length;p+=4) {
              seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5
              pixels.data[p]=seed&255;pixels.data[p+1]=(seed>>>8)&255;pixels.data[p+2]=(seed>>>16)&255;pixels.data[p+3]=255
            }
            context.putImageData(pixels,0,y);await wait(0)
          }
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
          const image=await app.vault.createBinary(root+'/sample-heavy.png',await blob.arrayBuffer())
          canvas.width=canvas.height=1
          leaf=(${createFixtureTab})(app.workspace,'split')
          await leaf.setViewState({type:'abele-ai-sidebar-view',active:true})
          const host=await until(()=>leaf.view.containerEl.querySelector('.abele-chat-input'))
          const input=await until(()=>window.__abeleTest.component(host)?.api)
          const contents=require('@electron/remote').getCurrentWebContents()
          const keyTimes=[], tasks=[];let reads=0
          app.vault.readBinary=function(file,...args){if(file.path===image.path)reads++;return originalRead.call(this,file,...args)}
          app.vault.adapter.readBinary=function(path,...args){if(path===image.path)reads++;return originalDiskRead.call(this,path,...args)}
          const type=async text=>{
            input.focus();await wait(50)
            for(const char of text) {
              const start=performance.now()
              contents.sendInputEvent({type:'char',keyCode:char})
              await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
              keyTimes.push(performance.now()-start)
              await wait(20)
            }
          }
          debuggerApi=contents.debugger
          attached=debuggerApi.isAttached()
          if(!attached)debuggerApi.attach('1.3')
          await (${acquirePerformanceMetrics.toString()})(debuggerApi)
          metricsHeld=true
          const {metrics}=await debuggerApi.sendCommand('Performance.getMetrics')
          const navigationStart=metrics.find(metric=>metric.name==='NavigationStart').value
          await debuggerApi.sendCommand('Profiler.enable')
          await debuggerApi.sendCommand('Profiler.setSamplingInterval',{interval:500})
          // Finish mounting the empty pane before measuring attachment and input work.
          await wait(500)
          await debuggerApi.sendCommand('Profiler.start')
          profiling=true
          observer=new PerformanceObserver(list=>{for(const entry of list.getEntries())tasks.push({start:entry.startTime,duration:entry.duration})})
          observer.observe({entryTypes:['longtask']})
          const start=performance.now()
          input.addAttachment(image)
          await type('Typing while the preview loads. ')
          const thumb=await until(()=>host.querySelector('.abele-chat-input__attachments img'))
          await thumb.decode()
          const loadingReads=reads;reads=0
          await type('Typing with the photo attached. ')
          await wait(150)
          tasks.push(...observer.takeRecords().map(entry=>({start:entry.startTime,duration:entry.duration})))
          observer.disconnect()
          const {profile}=await debuggerApi.sendCommand('Profiler.stop')
          profiling=false
          const measuredTasks=tasks.filter(task=>task.start+task.duration>=start)
          const ownTaskMs=(${ownScrollTaskCpu.toString()})(profile,measuredTasks,navigationStart)
          const pictureWidth=thumb.naturalWidth,pictureHeight=thumb.naturalHeight
          const draft=input.takeDraft()
          if(!draft.text.includes('Typing with the photo attached.'))throw Error('Native keystrokes missed the composer: '+draft.text)
          const shot=${JSON.stringify(shots + '/')}+${JSON.stringify(layout)}+'.png'
          const pixels=await contents.capturePage();require('fs').writeFileSync(shot,pixels.toPNG())
          return {bytes:image.stat.size,pictureWidth,pictureHeight,reads,loadingReads,
            maxKeyMs:Math.max(...keyTimes),meanKeyMs:keyTimes.reduce((a,b)=>a+b,0)/keyTimes.length,
            ownTaskMs,profileSamples:profile.samples?.length ?? 0,tasks:measuredTasks,
            attached:draft.attachments.map(file=>file.path),characters:draft.text.length}
        } finally {
          observer?.disconnect()
          app.vault.readBinary=originalRead;app.vault.adapter.readBinary=originalDiskRead
          try {
            if(profiling)await debuggerApi.sendCommand('Profiler.stop')
            if(metricsHeld)await (${releasePerformanceMetrics.toString()})(debuggerApi)
          } finally {
            if(debuggerApi&&!attached&&debuggerApi.isAttached())debuggerApi.detach()
            await chats.closeTab(tab)
            if(prior)chats.switchTab(prior)
            if(leaf?.view.containerEl.isConnected)leaf.detach()
            if(previousLeaf?.view.containerEl.isConnected)app.workspace.setActiveLeaf(previousLeaf,{focus:false})
            if(ownedRoot){const folder=app.vault.getAbstractFileByPath(root);if(folder)await app.vault.delete(folder,true)}
          }
        }
      })()`,
              180_000
            )
          )
        )
      const result = layout === 'emulated phone' ? await withEmulatedPhone(run) : await run()
      console.log('Heavy attachment keystrokes', layout, JSON.stringify(result))
      expect(result.profileSamples).toBeGreaterThan(0)
      expect(result.bytes).toBeGreaterThanOrEqual(50 * 1024 * 1024)
      expect(Math.max(result.pictureWidth, result.pictureHeight)).toBeLessThanOrEqual(768)
      expect(result.reads).toBe(0)
      // Native input, host work and machine contention also contribute to wall-clock latency.
      expect(result.ownTaskMs).toBeLessThanOrEqual(50)
      expect(result.attached).toHaveLength(1)
    },
    240_000
  )
})
