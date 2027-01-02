import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { evalLong } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')

const scenario = `(async () => {
  const api = window.__abeleTest, chats = api.ChatService.getInstance()
  const config = api.AbeleConfig.getInstance(), registry = api.AgentRegistry.getInstance()
  const previous = chats.activeTabId.value, defaultAgent = config.ai.defaultAgentId
  const originalStream = api.OpenAIClient.prototype.stream
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (label, condition) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (condition()) return
      await wait(50)
    }
    throw Error('Missing fixture state: ' + label)
  }
  const shots = {}
  const capture = async name => {
    await wait(200)
    const image = await require('@electron/remote').getCurrentWebContents().capturePage()
    shots[name] = image.toPNG().toString('base64')
  }
  const prefix = 'Sample-' + crypto.randomUUID()
  const checkpoint = prefix + '-checkpoint'
  let session, note, chatFile, tab, agent, editor, round = 0, summaries = 0, writes = 0
  let noticed = false, consumed = false
  const text = text => ({type:'text', text})
  const call = (id, name, args = {}) => ({type:'toolCall', id, name, arguments:args})
  const reply = (content, totalTokens = 100) => ({
    type:'done',
    message:{role:'assistant', content, model:'sample', timestamp:Date.now(),
      usage:{input:totalTokens,output:0,cacheRead:0,cacheWrite:0,totalTokens},
      stopReason:content.some(part => part.type === 'toolCall') ? 'toolUse' : 'stop'}
  })
  const setup = () => {
    session.resolveModel = () => ({id:'sample', name:'Sample', baseUrl:'https://sample.invalid/v1',
      apiKey:'', contextWindow:100000, maxTokens:1000})
    for (const key of ['generateTitle','generateSummary','generateRecap'])
      session.summarizer[key] = async () => {}
    const compact = session.getTools().find(tool => tool.name === 'compact_context')
    if (!compact) throw Error('The local compaction tool was not offered')
    const tool = (name, execute) => ({name, label:name, description:name,
      parameters:{type:'object', properties:{}}, execute})
    session.getTools = () => [
      compact,
      tool('sample_checkpoint', async () => {
        await app.vault.modify(note, checkpoint)
        writes++
        return {content:[text('Checkpoint saved')]}
      }),
      tool('sample_verify', async () => ({content:[text(await app.vault.read(note))]})),
    ]
    session.needsApproval = name => name === 'sample_verify' && round === 2
  }
  try {
    agent = registry.create({name:'Sample compaction agent', compactAtTokens:20000})
    config.ai.defaultAgentId = agent.id
    registry.notifyConfigReloaded()
    note = await app.vault.create(prefix + '.md', 'Sample fixture')
    tab = chats.createTab(); session = chats.getSession(tab)
    setup()
    await chats.revealSidebar({focus:false})
    api.OpenAIClient.prototype.stream = async function* (_model, _prompt, input) {
      if (String(input.at(-1)?.content).includes('Do not call tools')) {
        summaries++
        if (!String(input.at(-1)?.content).includes('Preserve the sample checkpoint'))
          throw Error('Missing keep directive')
        await capture('compacting')
        yield {type:'text_delta',delta:'Sample checkpoint saved.'}
        yield reply([text('Sample checkpoint saved.')])
        return
      }
      round++
      if (round === 1) yield reply([call('checkpoint','sample_checkpoint')], 25000)
      else if (round === 2) {
        noticed = input.some(message => message.compactionNotice >= 20000)
        yield reply([call('compact','compact_context',{keep:'Preserve the sample checkpoint'}),
          call('approval','sample_verify')], 26000)
      } else if (round === 3) {
        consumed = input.some(message => message.compactionOutcome?.callId === 'compact')
        await capture('counted-divider')
        yield reply([call('followup','sample_verify')])
      } else {
        const verified = input.find(message => message.role === 'toolResult' &&
          message.toolCallId === 'followup')?.content[0]?.text
        if (verified !== checkpoint) throw Error('Follow-up tool did not read the checkpoint')
        const answer = round === 4 ? 'Sample checkpoint confirmed.' : 'Verified: ' + verified
        yield {type:'text_delta',delta:answer}
        yield reply([text(answer)])
      }
    }
    void session.sendMessage('Save and verify a sample checkpoint')
    await until('approval', () => session.pendingToolCalls.value.some(call => call.id === 'approval') && !session.isBusy)
    await session.save()
    chatFile = session.currentChatFile.value
    if (!chatFile || summaries) throw Error('Compaction started before approval settled')
    await until('collapsed compaction tool', () =>
      [...document.querySelectorAll('.abele-chat-msg_tool-call')].some(row =>
        row.querySelector('.abele-chat-msg__tool-summary')?.textContent.includes('Preserve the sample checkpoint')))
    await capture('collapsed-tool')
    await chats.closeTab(tab)
    tab = chats.createTab(); session = chats.getSession(tab)
    await session.load(chatFile)
    setup()
    await session.approveToolCall(undefined, false, 'approval')
    await until('continued reply', () => round >= 4 && !session.isBusy)
    if (!session.messages.value.some(message =>
      message.compactionCounts?.before >= 20000 &&
      message.compactionCounts.after < message.compactionCounts.before &&
      message.content === 'Sample checkpoint saved.'))
      throw Error('Counted short summary missing')
    const divider = [...document.querySelectorAll('.abele-chat-msg_system')]
      .find(row => row.querySelector('.abele-chat-msg__compact-label')?.textContent.includes('→'))
    if (!divider) throw Error('Counted divider was not rendered')
    divider.scrollIntoView({block:'center'})
    divider.querySelector('.abele-chat-msg__icon').click()
    await until('short summary', () => divider.querySelector('.abele-chat-msg__compact-summary'))
    await capture('short-summary')
    const owner = session.messages.value.filter(message => message.role === 'user').map(message => message.content)
    const history = session.messages.value.some(message => message.toolCallId === 'checkpoint')
    await session.sendMessage('What checkpoint did you verify?')
    const laterAnswer = session.messages.value.at(-1)?.content === 'Verified: ' + checkpoint
    await api.openDialog('agent-editor', {agentEditorId:agent.id})
    await until('agent editor', () => (editor = document.querySelector('.modal .abele-agent-editor')?.closest('.modal')))
    const threshold = editor.querySelector('input[aria-label="Context compaction threshold (tokens)"]')
    if (threshold?.value !== '20000') throw Error('Agent threshold value missing')
    threshold.scrollIntoView({block:'center'})
    await capture('agent-threshold')
    return JSON.stringify({shots, summaries, writes, noticed, consumed, owner, history, laterAnswer, round})
  } finally {
    editor?.querySelector('.modal-close-button')?.click()
    api.OpenAIClient.prototype.stream = originalStream
    if (session) session.abort()
    if (tab) await chats.deleteChat(tab)
    if (note) await app.fileManager.trashFile(note)
    config.ai.defaultAgentId = defaultAgent
    if (agent) registry.remove(agent.id)
    registry.notifyConfigReloaded()
    if (previous) chats.switchTab(previous)
  }
})()`

it.each(['desktop', 'phone layout'])(
  'continues a compacted chat on %s',
  async (layout) => {
    const run = async () => JSON.parse(await evalLong(scenario, 60_000))
    const { shots, ...report } = layout === 'desktop' ? await run() : await withEmulatedPhone(run)
    expect(report).toEqual({
      summaries: 1,
      writes: 1,
      noticed: true,
      consumed: true,
      owner: ['Save and verify a sample checkpoint'],
      history: true,
      laterAnswer: true,
      round: 5,
    })
    expect(Object.keys(shots).sort()).toEqual([
      'agent-threshold',
      'collapsed-tool',
      'compacting',
      'counted-divider',
      'short-summary',
    ])
    for (const [name, data] of Object.entries(shots))
      writeFileSync(
        join(shotDir('chat-agent-compaction'), `${layout}-${name}.png`),
        Buffer.from(String(data), 'base64')
      )
  },
  90_000
)
