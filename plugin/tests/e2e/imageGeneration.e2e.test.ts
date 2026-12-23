import { expect, it } from 'vitest'
import { imageServer, picture } from '../helpers/imageServer'
import { evalLong } from './helpers/obsidianCli'
import { targets } from './helpers/target'

targets('desktop')

it('generates large attachments through the default image model in a chat', async () => {
  const server = await imageServer()
  try {
    const raw = await evalLong(`(async () => {
      const api = window.__abeleTest
      const chats = api.ChatService.getInstance()
      const config = api.AbeleConfig.getInstance()
      const ai = config.ai
      const origin = ${JSON.stringify(server.origin)}
      const keyId = 'sample-image-key'
      const storage = 'abele-key-destinations-v1'
      const local = app.loadLocalStorage(storage)
      const store = api.secrets()
      const get = store.get
      const oldTab = chats.activeTabId.value
      const folder = app.vault.getConfig('attachmentFolderPath')
      const root = 'SampleImages-' + crypto.randomUUID()
      const sizes = []
      let session
      await app.vault.createFolder(root)
      try {
        app.vault.setConfig('attachmentFolderPath', root)
        store.get = function(id) { return id === keyId ? 'sample-value' : get.call(this,id) }
        app.saveLocalStorage(storage, { ...local, [keyId]: [origin] })
        const id = chats.createTab()
        if (id === oldTab) throw Error('Missing fixture tab')
        session = chats.getSession(id)
        session.permissionMode.value = 'allow-all'
        session.toolModes.value = { ...session.toolModes.value, generate_image: 'auto' }
        session.inheritToolSections(['images'])
        await session.addUserNote('Sample image conversation')
        for (const apiType of ['openai','openrouter']) {
          for (const size of [1.5, 5, 15]) {
            config.ai = { ...ai, defaultImageModel:'sample::image', imageProviders: [{
              id:'sample', name:'Sample', apiType, apiKeyId:keyId, endpoint:origin+'/'+apiType+'/'+size,
              models:[{id:'image', name:'Image', outputFormat:'png'}]
            }] }
            const args = { prompt:'Draw a blue checkerboard with pale squares.' }
            const tc = { id:'sample-'+sizes.length, name:'generate_image', arguments:args }
            session.pendingToolCalls.value = [tc]
            session.ensurePendingToolCallMessage(tc)
            await session.executeCurrentPendingTool(tc,args,undefined,true)
            const message = session.allMessages.value.find(m => m.toolCallId === tc.id && m.role === 'tool-call')
            if (!message?.toolImagePath?.startsWith(root+'/')) throw Error(apiType+' '+size+' '+message?.toolResult)
            const file = app.vault.getFileByPath(message.toolImagePath)
            sizes.push((await app.vault.readBinary(file)).byteLength)
          }
        }
        return JSON.stringify(sizes)
      } finally {
        config.ai = ai
        store.get = get
        app.saveLocalStorage(storage, local)
        app.vault.setConfig('attachmentFolderPath', folder)
        if (session) await chats.deleteChat(session.id)
        if (oldTab) chats.activeTabId.value = oldTab
        const dir = app.vault.getAbstractFileByPath(root)
        if (dir) await app.vault.delete(dir,true)
      }
    })()`)
    expect(JSON.parse(raw)).toEqual([1.5, 5, 15, 1.5, 5, 15].map((size) => picture(size).length))
  } finally {
    server.close()
  }
}, 180000)
