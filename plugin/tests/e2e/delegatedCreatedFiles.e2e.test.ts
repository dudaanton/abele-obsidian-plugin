import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { evalLong } from './helpers/obsidianCli'
import { targets } from './helpers/target'

targets('desktop')

export const delegatedImageProbe = (url: string, id: string) => `(async () => {
  const t = window.__abeleTest
  const config = t.AbeleConfig.getInstance(), chats = t.ChatService.getInstance()
  const registry = t.AgentRegistry.getInstance()
  const saved = JSON.parse(JSON.stringify(config.ai)), previousTab = chats.activeTabId.value
  const fetchBefore = window.fetch
  const endpoint = 'https://sample-delegated-image.invalid/v1'
  const name = ${JSON.stringify(id)}, workerName = name + ' worker'
  let tab, path, readResult
  const sse = (delta, finish) => new Response(
    'data: ' + JSON.stringify({choices: [{delta, finish_reason: null}]}) + '\\n\\n' +
    'data: ' + JSON.stringify({choices: [{delta: {}, finish_reason: finish}]}) + '\\n\\n' +
    'data: [DONE]\\n\\n', {headers: {'Content-Type': 'text/event-stream'}})
  try {
    await app.vault.createFolder(name)
    config.ai.enabled = true
    config.ai.chatFolder = name + '/Chats/{{name}}'
    config.ai.providers = [{id: name, name, baseUrl: endpoint, apiKeyId: '', models:
      ['parent', 'worker'].map(id => ({id, name: id, contextWindow: 32000, maxTokens: 200, supportsReasoning: false}))}]
    const shared = {providerId: name, permissionMode: 'allow-all', toolDiscovery: 'all-at-once',
      toolModes: {delegate: 'auto', download_image: 'auto'}}
    const caller = registry.create({...shared, name, modelId: 'parent', maxDelegateDepth: 1,
      scope: [{type: 'file', path: name + '/sample-input.md'}]})
    registry.create({...shared, name: workerName, modelId: 'worker', scope: []})
    window.fetch = (input, options) => {
      if (!String(input).startsWith(endpoint)) return fetchBefore(input, options)
      const {model, messages, tools} = JSON.parse(options.body)
      const call = (id, name, args) => sse({tool_calls: [{index: 0, id, type: 'function',
        function: {name, arguments: JSON.stringify(args)}}]}, 'tool_calls')
      if (!tools?.length) return Promise.resolve(sse({content: 'Sample conversation'}, 'stop'))
      const results = messages.filter(message => message.role === 'tool')
      if (model === 'parent') return Promise.resolve(results.length
        ? sse({content: 'Sample delegation finished'}, 'stop')
        : call('sample-delegate', 'delegate', {agent: workerName, task: 'Download and read the sample picture'}))
      if (!results.length) return Promise.resolve(call('sample-download', 'download_image',
        {url: ${JSON.stringify(url)}, filename: name}))
      if (results.length === 1 && results[0].content.startsWith('Saved: ')) {
        path = results[0].content.slice('Saved: '.length).trim()
        return Promise.resolve(call('sample-read', 'read_image', {path}))
      }
      readResult = results.at(-1).content
      return Promise.resolve(sse({content: readResult}, 'stop'))
    }
    const tabs = new Set(chats.tabOrder.value)
    const next = chats.createTab()
    if (tabs.has(next)) throw new Error('No free sample chat tab')
    tab = next
    const session = chats.activeSession.value
    session.bindAgent(caller.id)
    await session.sendMessage('Delegate the sample picture task')
    return JSON.stringify({path, readResult, callerAccess: !!path && session.scopeResolver.isInScope(path)})
  } finally {
    window.fetch = fetchBefore
    if (tab) await chats.closeTab(tab)
    if (previousTab) await chats.switchTab(previousTab)
    config.ai = saved
    const output = path && app.vault.getAbstractFileByPath(path)
    if (output && output.name === name + '.png') await app.fileManager.trashFile(output)
    const folder = app.vault.getAbstractFileByPath(name)
    if (folder) await app.fileManager.trashFile(folder)
  }
})()`

it('lets a delegated chat read the picture it downloaded from a local server', async () => {
  const picture = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRuoAAAAASUVORK5CYII=',
    'base64'
  )
  const server = createServer((_request, reply) =>
    reply.writeHead(200, { 'Content-Type': 'image/png' }).end(picture)
  )
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const port = (server.address() as { port: number }).port
    const report = JSON.parse(
      await evalLong(
        delegatedImageProbe(`http://127.0.0.1:${port}/sample.png`, `sample-${randomUUID()}`)
      )
    )
    expect(report.path).toMatch(/sample-.*\.png$/)
    expect(report.readResult).toBe(`Image loaded: ${report.path}`)
    expect(report.callerAccess).toBe(false)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
