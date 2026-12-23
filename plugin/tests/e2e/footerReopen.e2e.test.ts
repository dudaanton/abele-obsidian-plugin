import { expect, it } from 'vitest'
import { evalLong } from './helpers/obsidianCli'
import { targets } from './helpers/target'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'

targets('desktop')

it('draws the live preview footer again after visiting a task in the same tab', async () => {
  const result = JSON.parse(
    await evalLong(String.raw`(async()=>{
    const api=window.__abeleTest, store=api.GlobalStore.getInstance()
    const sample='sample-group-'+crypto.randomUUID()
    const created=[]
    const leaf=(${createFixtureTab})(app.workspace)
    const wait=ms=>new Promise(r=>setTimeout(r,ms))
    const snapshot=()=>{
      const v=leaf.view, cm=v.editor?.cm, root=v.containerEl
      return {group:v.file===created[0],task:v.file===created[1],mode:v.getMode(),source:v.getState().source,
        live:cm?.state.field(api.editorLivePreviewField,false),length:cm?.state.doc.length,
        widgets:root.querySelectorAll('.abele-footer-widget-container').length,
        footers:store.footersContainers.value.filter(f=>f.filePath===created[0].path).map(f=>[f.loaded,f.noteRelations.tasks.size]),
        timeline:!!root.querySelector('.abele-timeline')}
    }
    try{
      created.push(await app.vault.create(sample+'.md','Sample group\n'))
      created.push(await app.vault.create(sample+'-task.md','---\ntype: task\ndate: '+window.moment().format('YYYY-MM-DD')+'\ngroups:\n  - "[['+sample+']]"\n---\nSample task\n'))
      await leaf.openFile(created[0],{active:true,state:{mode:'source',source:false}})
      for(let i=0;i<100&&!snapshot().timeline;i++)await wait(100)
      const before=snapshot()
      await leaf.openFile(created[1])
      await wait(500)
      const away=snapshot()
      await leaf.openFile(created[0])
      for(let i=0;i<60&&!snapshot().timeline;i++)await wait(100)
      return JSON.stringify({before,away,after:snapshot()})
    } finally {
      leaf.detach()
      for(const file of created.reverse())if(app.vault.getAbstractFileByPath(file.path)===file)await app.vault.delete(file)
    }
  })()`)
  )
  expect(result.before.timeline, JSON.stringify(result)).toBe(true)
  expect(result.away.task, JSON.stringify(result)).toBe(true)
  expect(result.away.group, JSON.stringify(result)).toBe(false)
  expect(result.after.group, JSON.stringify(result)).toBe(true)
  expect(result.after.timeline, JSON.stringify(result)).toBe(true)
}, 60000)
