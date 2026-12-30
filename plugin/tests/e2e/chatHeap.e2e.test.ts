import { expect, it } from 'vitest'
import { evalLong } from './helpers/obsidianCli'
import { targets } from './helpers/target'
import { largeChatFixture } from './helpers/largeChatFixture'
import { compactionRound } from './helpers/chatCompactionProbe'

targets('desktop')

it.each(['screenshots', 'compactions'])(
  'bounds retained heap across 30 saves with %s',
  async (fixture) => {
    const result = JSON.parse(await evalLong(heapProbe(fixture), 900000))
    console.info('CHAT_HEAP', fixture, JSON.stringify(result))
    expect(result.sends).toBe(30)
    expect(Math.max(...result.peaks)).toBeLessThan(2 * result.bytes)
    if (fixture === 'compactions') {
      for (const send of [0, 1, 10, 30])
        expect(result.retained[send]).toBeLessThan(2.5 * result.bytes)
      expect(result.retained[30] - result.retained[10]).toBeLessThan(0.25 * result.bytes)
    }
    if (fixture === 'screenshots') {
      expect(result.bytes).toBe(63100000)
      expect(result.retained[30]).toBeLessThan(3 * result.bytes)
      expect(result.retained[30] - result.retained[10]).toBeLessThan(0.25 * result.bytes)
    }
  },
  930000
)

function heapProbe(fixture: string) {
  const seed =
    fixture === 'screenshots'
      ? `
    ${largeChatFixture}
    return file
  `
      : `
    const completedTools = {}
    owned = chats.createTab(); session = chats.getSession(owned)
    if (oldTab) chats.switchTab(oldTab)
    for (let compact = 1; compact <= 200; compact++) {
      ${compactionRound}
      if (![1,50,200].includes(compact)) continue
      session.attention.value = { ...session.attention.value, tools: { ...completedTools } }
      await session.saveForRelease()
      const file = session.currentChatFile.value
      closedSeeds.push({
        compact,
        session: new WeakRef(session),
        transcript: new WeakRef(session.allChatMessages),
      })
      await chats.closeTab(owned); owned = undefined; session = undefined
      if (compact === 200) return file
      owned = chats.createTab(); session = chats.getSession(owned)
      await session.load(file); await session.ensureCompleteHistory()
    }
  `
  return `(async () => {
    const api = window.__abeleTest, chats = api.ChatService.getInstance()
    const config = api.AbeleConfig.getInstance(), registry = api.AgentRegistry.getInstance()
    const before = JSON.parse(JSON.stringify(config.exportSettings()))
    const oldTab = chats.activeTabId.value, collapsed = app.workspace.rightSplit.collapsed
    const root = 'SampleHeap-' + crypto.randomUUID()
    const debug = require('@electron/remote').getCurrentWebContents().debugger
    const attached = debug.isAttached()
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const closedSeeds = []
    let owned, session, serial = 0, sampling = false
    const append = (role, content, extra = {}) => {
      const message = { id: 'heap-' + serial++, role, content, timestamp: serial, ...extra }
      session.appendChatMessage(message)
      return message
    }
    const heap = async () => {
      await wait(100)
      await debug.sendCommand('HeapProfiler.collectGarbage')
      return (await debug.sendCommand('Runtime.getHeapUsage')).usedSize
    }
    try {
      if (!attached) debug.attach('1.3')
      config.ai.chatFolder = root + '/Chats'
      const agent = registry.create({ id: 'sample-heap-agent', name: 'Sample assistant', description: 'Synthetic probe.' })
      config.ai.defaultAgentId = agent.id; registry.notifyConfigReloaded()
      await app.vault.createFolder(root); await app.vault.createFolder(root + '/Chats')
      const baseline = await heap()
      const file = await (async () => { ${seed} })()
      const bytes = file.stat.size
      await heap()
      await debug.sendCommand('HeapProfiler.startSampling', {samplingInterval: 262144, includeObjectsCollectedByMajorGC:true, includeObjectsCollectedByMinorGC:true})
      sampling = true
      owned = chats.createTab(); session = chats.getSession(owned)
      await session.load(file); await chats.revealSidebar({focus:false})
      const retained = {0: await heap() - baseline}, peaks = []
      const closedAtOpen = closedSeeds.map(seed => ({
        compact: seed.compact,
        session: seed.session.deref() !== undefined,
        transcript: seed.transcript.deref() !== undefined,
      }))
      for (let send = 1; send <= 30; send++) {
        await session.ensureCompleteHistory()
        const question = append('user','Sample question')
        session.rememberInternal({role:'user', content:question.content, timestamp:serial, chatMessageId:question.id})
        for (let tool = 0; tool < 2; tool++) {
          const call = append('tool-call','',{toolName:'node_read', toolStatus:'approved',toolCallId:'heap-call-'+serial,toolParams:{path:'Sample.ts'},toolResult:'Sample result'})
          session.rememberInternal({role:'assistant',content:[{type:'toolCall',id:call.toolCallId,name:call.toolName,arguments:call.toolParams}],timestamp:serial,chatMessageId:call.id},
            {role:'toolResult',toolCallId:call.toolCallId,toolName:call.toolName,content:[{type:'text',text:call.toolResult}],timestamp:serial,chatMessageId:call.id})
        }
        const answer = append('assistant','Sample reply')
        session.rememberInternal({role:'assistant',content:[{type:'text',text:answer.content}],timestamp:serial,chatMessageId:answer.id})
        session.updateVisibleMessages()
        const start = await heap()
        let peak = start
        const timer = setInterval(() => { peak = Math.max(peak, require('v8').getHeapStatistics().used_heap_size) }, 10)
        try { await session.saveForRelease() } finally { clearInterval(timer) }
        peaks.push(Math.max(peak, require('v8').getHeapStatistics().used_heap_size) - start)
        if ([1,10,30].includes(send)) retained[send] = await heap() - baseline
      }
      const {profile} = await debug.sendCommand('HeapProfiler.stopSampling')
      sampling = false
      const sites = []
      function visit(node, parent) {
        const f = node.callFrame
        if (node.selfSize) sites.push([node.selfSize, f.functionName, f.lineNumber, parent])
        for (const child of node.children || []) visit(child, f.functionName)
      }
      visit(profile.head, '')
      return {baseline,bytes,retained,closedAtOpen,peaks,sends:peaks.length,sites:sites.sort((a,b)=>b[0]-a[0]).slice(0,12)}
    } finally {
      if (sampling) await debug.sendCommand('HeapProfiler.stopSampling')
      if (!attached) debug.detach()
      if (owned) await chats.closeTab(owned)
      if (oldTab) chats.switchTab(oldTab)
      const folder = app.vault.getAbstractFileByPath(root)
      if (folder) await app.fileManager.trashFile(folder)
      config.applySettings(before); registry.notifyConfigReloaded(); await config.saveSettings()
      if (collapsed) app.workspace.rightSplit.collapse()
    }
  })()`
}
