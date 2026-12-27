import { modalDismiss } from './modalDismiss'
import { shotDir } from './shots'

const shots = shotDir('abele-approval-flow')

// Model responses and credential transport are controlled; the real chat, registered Fetch
// tool, protected synthetic slot and settings adapter still run. No credential-bearing traffic
// leaves the app. Permission metadata is read back from the actual plugin settings file.
export const approvalScript = (
  screen: string,
  localRedirect = false,
  phoneOrigin = ''
) => `(async () => {
  const api = window.__abeleTest
  const chats = api.ChatService.getInstance()
  const config = api.AbeleConfig.getInstance()
  const previous = JSON.parse(JSON.stringify(config.exportSettings()))
  const plugin = api.plugin
  const loadData = plugin.loadData, saveData = plugin.saveData
  const saveSettings = config.saveSettings
  // Own names each time: an attempt cut short leaves its folder and key slot behind.
  const run = Math.random().toString(36).slice(2, 10)
  const store = api.secrets(), keyId = 'sample-approval-key-' + run, value = 'fake-sample-approval-value'
  const expectedHeader = 'Basic ' + btoa('sample-user:' + value)
  let ownedKey = false, releaseSave
  const oldTab = chats.activeTabId.value
  const rightCollapsed = app.workspace.rightSplit.collapsed
  const local = app.loadLocalStorage('abele-key-destinations-v1')
  const realFetch = window.fetch
  const root = 'ApprovalSample-' + run
  if (app.vault.getAbstractFileByPath(root)) throw Error('sample folder already exists')
  let session, observer, frame = 0
  const downloads = []
  const downloadHops = []
  const servers = []
  const phoneOrigin = ${JSON.stringify(phoneOrigin)}
  let downloadOrigin = phoneOrigin || 'https://attachments.sample.example'
  let plan = [], requested = false, stage = '', checkpoint = ''
  const report = { root, listed: [], executed: [], cards: [], frames: [], persisted: [], shots: [], chatViews: 0, transportCalls: 0, correctHeader: false, redacted: false, readback: false, noPlaintext: false, mcpChangedPending: false, mcpSeparatelyAllowed: false, skippedWrite: false, unreadablePending: false, error: '', transitions: [] }
  const surfaces = window.__e2eHost?.surfaces
  const views = selector => surfaces?.all(selector) ?? [...document.querySelectorAll(selector)]
  const menuItems = () => (surfaces?.menus() ?? [...document.querySelectorAll('.menu')]).flatMap(menu => [...menu.querySelectorAll('.menu-item')])
  const state = () => ({ stage, checkpoint, session: session?.id, active: chats.activeTabId.value, streaming: session?.isStreaming.value, executing: session?.isExecutingTool.value, compacting: session?.isCompacting.value, pending: session?.pendingToolCalls.value.map(c=>c.id),
    file:session?.currentChatFile.value?.path,persistFailed:session?.persistFailed,committedAttention:session?.committedAttention,error:session?.error.value,
    actions: [...views('.abele-tool-approval button')].map(button => ({ text: button.textContent, disabled: button.disabled })) })
  const fake = 'https://sample-provider.invalid/v1'
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (fn, timeoutMs = 15000) => {
    const deadline = Date.now() + timeoutMs
    while (!fn()) { if (Date.now() > deadline) throw Error('sample transition timed out: ' + JSON.stringify(state())); await wait(20) }
  }
  const toolCall = (id, name, args) => ({ id, name, args })
  const keyArgs = { url: 'https://api.sample.example/data', basicAuth: { username: 'sample-user', password: '\${abele_key:sample}' } }
  const sse = calls => {
    const chunks = calls.length ? [
      { choices: [{ delta: { tool_calls: calls.map((c, index) => ({ index, id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ] : [{ choices: [{ delta: { content: 'Sample complete' }, finish_reason: 'stop' }] }]
    return chunks.map(c => 'data: ' + JSON.stringify(c) + '\\n\\n').join('') + 'data: [DONE]\\n\\n'
  }
  window.fetch = async (url, init) => {
    if (typeof url !== 'string' || !url.startsWith(fake)) return realFetch(url, init)
    const calls = requested ? [] : plan
    requested = true
    return new Response(sse(calls), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  }
  const shot = async name => {
    const path = ${JSON.stringify(shots)} + '/' + ${JSON.stringify(screen)} + '-' + name + '.png'
    if (window.__e2eHost) report.shots.push(await window.__e2eHost.shot(path))
    else if (typeof require === 'function') {
      const image = await require('@electron/remote').getCurrentWindow().webContents.capturePage()
      require('fs').writeFileSync(path, image.toPNG()); report.shots.push(path)
    }
  }
  const card = () => views('.abele-tool-approval')[0]
  const click = async text => {
    // The card can render while the preceding approval is still settling. A click
    // on its disabled action is discarded by the browser rather than queued.
    let button
    await until(() => {
      button = [...(card()?.querySelectorAll('button') ?? [])].find(b => b.textContent === text)
      return button && !button.disabled
    })
    report.transitions.push({ action: text, when: 'before', ...state() })
    button.click()
    report.transitions.push({ action: text, when: 'after', ...state() })
  }
  const chooseInMenu = async title => {
    card().querySelector('.abele-tool-approval__more').click()
    await until(() => menuItems().some(item => title.test(item.textContent.trim())))
    const item = menuItems().find(item => title.test(item.textContent.trim()))
    item.click()
  }
  const start = async (name, calls) => {
    // Tool completion precedes the model continuation and answer checks. Replacing
    // plan while that turn is busy can feed the next scenario to the previous one.
    await until(() => !session.isBusy && !session.pendingToolCalls.value.length && !card())
    stage = name; plan = calls; requested = false
    await session.sendMessage('Run the ' + name + ' sample')
    if (session.error.value) throw Error(session.error.value)
    await until(() => !session.isBusy && (session.pendingToolCalls.value.length ? !!card() : !card()))
  }
  try {
    if (store.get(keyId)) throw Error('sample key slot already exists')
    config.ai = { ...config.ai, secrets: [{ name: 'sample', keyId }], providers: [], imageProviders: [], mcpServers: [], chatFolder: root + '/Chats/{{name}}', braveSearchApiKey: '', voice: { ...config.ai.voice, apiKeyId: keyId, endpoint: 'https://api.sample.example/data' } }
    config.fireflyBaseUrl = ''; config.calendars = { ...config.calendars, feeds: [] }
    store.set(keyId, value); ownedKey = true; await store.flush()
    await config.saveSettings()
    app.saveLocalStorage('abele-key-destinations-v1', {})
    api.networkSecurity.setRequestTransport(async request => {
      const url = new URL(request.url)
      if (url.origin === 'https://attachments.sample.example') {
        downloadHops.push(request.headers.Authorization === expectedHeader ? 'authenticated' : 'missing key')
        return { status: 302, headers: { location: 'https://cdn.sample.example/image.png?signed=sample' }, arrayBuffer: new ArrayBuffer(0) }
      }
      if (url.origin === 'https://cdn.sample.example') {
        downloadHops.push(request.headers.Authorization ? 'leaked key' : 'signed redirect')
        const png = atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL4sAAAAASUVORK5CYII=')
        return { status: 200, headers: { 'content-type': 'image/png' }, arrayBuffer: Uint8Array.from(png, c => c.charCodeAt(0)).buffer }
      }
      if (new URL(request.url).origin !== 'https://api.sample.example') throw Error('unexpected synthetic recipient')
      report.transportCalls++; report.correctHeader = request.headers.Authorization === expectedHeader
      return { status: 200, headers: { 'content-type': 'text/plain' }, text: request.headers.Authorization, arrayBuffer: new ArrayBuffer(0) }
    })
    await app.vault.createFolder(root)
    await app.vault.createFolder(root + '/Nested')
    await app.vault.create(root + '/Nested/visible.md', 'Sample visible text')
    await app.vault.create(root + '/Nested/hidden.md', 'Sample hidden text')
    await app.vault.create(root + '/hidden.md', 'Sample hidden text')
    const id = chats.createTab()
    if (id === oldTab) throw Error('no new sample tab available')
    session = chats.getSession(id)
    session.resolveModel = () => ({ id: 'sample', name: 'Sample', baseUrl: fake, apiKey: '', contextWindow: 100000, maxTokens: 1000, supportsReasoning: false })
    for (const name of ['generateTitle', 'generateSummary', 'generateRecap', 'autoCompactIfNeeded']) session.summarizer[name] = async () => {}
    session.scopeResolver.clear()
    session.scopeResolver.addFile(root + '/Nested/visible.md')
    session.permissionMode.value = 'confirm-all'
    session.toolModes.value = { eval_js: 'ask', fetch: 'auto', download_image: 'ask', download_file: 'ask' }
    // A fresh tab, as if its agent had opened Web: fetch is a section tool by default.
    session.inheritToolSections(['web'])
    const registered = session.getTools()
    const ls = registered.find(t => t.name === 'ls'), fetch = registered.find(t => t.name === 'fetch')
    const download = registered.find(t => t.name === 'download_image')
    const downloadFile = registered.find(t => t.name === 'download_file')
    if (!ls || !fetch || !download) throw Error('registered scoped tools missing')
    const synthetic = name => ({ name, permissionKey: name === 'mcp_sample_read' ? 'mcp:' + JSON.stringify(['sample-mcp', 'read']) : undefined, destinationKey: name === 'mcp_sample_read' ? JSON.stringify(['http', 'https://mcp.sample.example/rpc']) : undefined, label: name, description: 'Synthetic sample; no transport or credential access', parameters: {}, execute: async (id) => {
      report.executed.push(id); await wait(100); return { content: [{ type: 'text', text: 'done' }] }
    } })
    session.getTools = () => [ls, synthetic('eval_js'), synthetic('mcp_sample_read'), { ...fetch, execute: async (...args) => { report.executed.push(args[0]); return fetch.execute(...args) } }, ...[download, downloadFile].filter(Boolean).map(tool => ({
      ...tool, execute: async (...args) => {
        const result = await tool.execute(...args)
        const text = result.content[0]?.text
        if (text?.startsWith('Saved: ')) downloads.push(text.slice(7))
        return result
      }
    }))]
    await chats.revealSidebar()
    await until(() => views('.abele-ai-chat').length > 0)
    await wait(200)
    // A workspace can show the same active chat in a tab and sidebar simultaneously.
    // Keep every mount in the trace and require exactly one card per view, not deduplication.
    report.chatViews = views('.abele-ai-chat').length
    observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType === 1 && (node.matches?.('.abele-tool-approval') || node.querySelector?.('.abele-tool-approval'))) report.cards.push(stage + ':' + (session.pendingToolCalls.value[0]?.id ?? 'none'))
      }
    })
    for (const doc of surfaces?.pages() ?? [document]) observer.observe(doc.body, { childList: true, subtree: true })
    const observeFrame = () => {
      if (card()) report.frames.push(stage + ':' + (session.pendingToolCalls.value[0]?.id ?? 'none'))
      frame = requestAnimationFrame(observeFrame)
    }
    frame = requestAnimationFrame(observeFrame)
    await start('listing', [toolCall('list-root', 'ls', { path: '/' }), toolCall('list-parent', 'ls', { path: root }), toolCall('list-nested', 'ls', { path: root + '/Nested' })])
    report.listed = session.messages.value.filter(m => m.toolName === 'ls').map(m => m.toolResult)
    if (session.pendingToolCalls.value.length || card()) throw Error('listing asked approval')
    await session.save()
    await until(()=>!!session.currentChatFile.value)
    await shot('listing')
    await start('key', [toolCall('key-first', 'fetch', keyArgs)])
    await until(() => !!card())
    await shot('key')
    const approveToolCall = session.approveToolCall
    let finishKeyApproval, failKeyApproval
    const keyApproval = new Promise((resolve, reject) => { finishKeyApproval = resolve; failKeyApproval = reject })
    session.approveToolCall = async (...args) => {
      try { const result = await approveToolCall.apply(session, args); finishKeyApproval(); return result }
      catch (error) { failKeyApproval(error); throw error }
    }
    try {
      await click('Allow this address for these keys')
      // Trust persists settings before continuing the tool and saving the chat.
      // Observe that action's completion before applying the UI transition budget.
      await keyApproval
    } finally { session.approveToolCall = approveToolCall }
    await until(() => !session.isBusy && !session.pendingToolCalls.value.length && !card())
    if (card()) throw Error('trusted key left a second card')
    const disk = await plugin.loadData()
    report.persisted = disk.ai.secrets.find(s => s.keyId === keyId)?.allowedOrigins ?? []
    report.noPlaintext = !JSON.stringify(disk).includes(value)
    report.redacted = !session.messages.value.find(m => m.toolCallId === 'key-first').toolResult.includes(expectedHeader.slice(6))
    await config.reloadSettings()
    report.readback = config.ai.secrets.find(s => s.keyId === keyId)?.allowedOrigins.includes('https://api.sample.example')
    await shot('key-settled')
    if (${localRedirect}) {
      api.networkSecurity.setRequestTransport(undefined)
      const listen = async handler => {
        const server = require('http').createServer(handler)
        servers.push(server)
        await new Promise((resolve, reject) => {
          server.once('error', reject)
          server.listen(0, '127.0.0.1', resolve)
        })
        return 'http://127.0.0.1:' + server.address().port
      }
      if (!phoneOrigin) {
      const target = await listen((request, response) => {
        downloadHops.push(request.headers.authorization ? 'leaked key' : 'signed redirect')
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL4sAAAAASUVORK5CYII=', 'base64'))
      })
      downloadOrigin = await listen((request, response) => {
        downloadHops.push(request.headers.authorization === expectedHeader ? 'authenticated' : 'missing key')
        response.writeHead(302, { Location: target + '/image.png?signed=sample' })
        response.end()
      })
      }
    }
    const imageCall = id => toolCall(id, 'download_image', {
      ...keyArgs, url: downloadOrigin + '/' + id, filename: 'sample-approval-' + id
    })
    if (${localRedirect}) {
      await start('image-once', [imageCall('image-once')])
      await shot('image-once')
      await click('Send once')
      await until(() => !session.isBusy && !session.pendingToolCalls.value.length && !card() && downloads.length === 1, 20000)
      if (config.ai.secrets[0].allowedOrigins.includes(downloadOrigin)) throw Error('Send once persisted consent')
      await shot('sent-once')
    }
    await start('image', [imageCall('image-first')])
    await shot('image')
    await click('Allow this address for these keys')
    await until(() => !session.isBusy && !session.pendingToolCalls.value.length && !card() && downloads.length === (${localRedirect} ? 2 : 1), 20000)
    await config.reloadSettings()
    await start('image-repeat', [imageCall('image-next')])
    if (card() || downloads.length !== (${localRedirect} ? 3 : 2)) throw Error('remembered image download did not finish')
    if (${localRedirect}) {
      await shot('image-allowed')
      if (phoneOrigin) {
        await start('json-file', [toolCall('json-file', 'download_file', {
          ...keyArgs, url: phoneOrigin + '/sample.json', filename: 'sample-approval-json', extension: 'json'
        })])
      }
      const bytes = []
      for (const path of downloads) {
        const file = app.vault.getAbstractFileByPath(path)
        bytes.push(btoa(String.fromCharCode(...new Uint8Array(await app.vault.readBinary(file)))))
      }
      observer.disconnect()
      for (const fixture of ['download-node-approval', 'download-node-mismatch']) {
        const closed = api.openDialog(fixture)
        await until(() => !!views('.modal .abele-tool-approval')[0])
        const modal = views('.modal .abele-tool-approval')[0].closest('.modal')
        const buttons = [...modal.querySelectorAll('button')]
        const grant = buttons.find(button => button.textContent === 'Allow this address for these keys')
        if (fixture.endsWith('mismatch')
          ? grant || !buttons.some(button => button.textContent === 'Allow' && button.disabled)
          : !grant || grant.disabled) throw Error('unexpected node key actions')
        await until(() => {
          const bounds = modal.querySelector('.abele-tool-approval').getBoundingClientRect()
          return bounds.height > 0 && bounds.top >= 0 && bounds.bottom <= innerHeight + 1
        })
        await shot(fixture)
        ;(${modalDismiss})(modal).click()
        await closed
        await until(() => !views('.modal .abele-tool-approval')[0])
      }
      return { shots: report.shots, downloadHops, cards: report.cards, bytes }
    }
    await start('batch', [toolCall('batch-first', 'eval_js', { code: 'sample-first' }), toolCall('batch-second', 'eval_js', { code: 'sample-second' }), toolCall('batch-third', 'eval_js', { code: 'sample-third' }), toolCall('uncovered', 'fetch', { ...keyArgs, url: 'https://other.example/data' })])
    await until(() => !!card())
    await shot('batch')
    await chooseInMenu(/^Always allow (?!writes in scope$)/)
    await until(() => session.pendingToolCalls.value[0]?.id === 'uncovered' && !session.isExecutingTool.value)
    await wait(100)
    await shot('uncovered')
    await session.rejectToolCall()
    await wait(100)

    config.ai.mcpServers = [{ id: 'sample-mcp', name: 'Sample', url: 'https://mcp.sample.example/rpc', enabled: true, keyId: '', headers: { Authorization: '\${abele_key:sample}' }, tools: [{ name: 'read', description: 'Synthetic MCP', inputSchema: {} }] }]
    session.toolModes.value = { ...session.toolModes.value, ['mcp:' + JSON.stringify(['sample-mcp', 'read'])]: 'auto' }
    await config.saveSettings()
    await start('mcp', [toolCall('mcp-first', 'mcp_sample_read', { query: 'sample' })])
    let entered = false, finishRollback, failRollback
    const rollback = new Promise((resolve, reject) => { finishRollback = resolve; failRollback = reject })
    void rollback.catch(() => {})
    const gate = new Promise(resolve => { releaseSave = resolve })
    // Hold the consent transaction, not a physical main-settings write: unchanged
    // main settings may skip saveData when section storage carries the key change.
    config.saveSettings = async () => {
      if (!entered && config.ai.secrets.find(key => key.keyId === keyId)?.allowedOrigins?.includes('https://mcp.sample.example')) {
        entered = true; await gate
        return saveSettings.call(config)
      }
      const rollingBack = entered && !config.ai.secrets.find(key => key.keyId === keyId)?.allowedOrigins?.includes('https://mcp.sample.example')
      try {
        await saveSettings.call(config)
        if (rollingBack) finishRollback()
      } catch (error) {
        if (rollingBack) failRollback(error)
        throw error
      }
    }
    await click('Allow this address for these keys')
    checkpoint = 'mcp-consent-entry'
    await until(() => entered)
    checkpoint = ''
    config.ai.mcpServers[0].url = 'https://api.sample.example/rpc'
    releaseSave()
    // The failed consent first persists its rollback. Observe that write, rather
    // than spending the UI transition budget while the settings queue drains.
    checkpoint = 'mcp-consent-rollback'
    await rollback
    checkpoint = ''
    await until(() => card()?.textContent.includes('Could not save key permission'))
    config.saveSettings = saveSettings
    report.mcpChangedPending = session.pendingToolCalls.value[0]?.id === 'mcp-first' && !report.executed.includes('mcp-first')
    report.mcpSeparatelyAllowed = !session.needsApproval('mcp_sample_read', { query: 'sample' })
    await shot('mcp-changed')
    await session.rejectToolCall()

    await start('unreadable', [toolCall('unreadable-first', 'fetch', { ...keyArgs, url: 'https://unreadable.sample.example/data' })])
    const currentAi = config.ai, beforeNoWrite = JSON.stringify(await loadData.call(plugin))
    plugin.loadData = async () => undefined
    await config.loadSettings(); config.ai = currentAi
    await config.saveSettings()
    report.skippedWrite = config.settingsUnreadable && beforeNoWrite === JSON.stringify(await loadData.call(plugin))
    await click('Allow this address for these keys')
    await until(() => card()?.textContent.includes('Could not save key permission'))
    report.unreadablePending = session.pendingToolCalls.value[0]?.id === 'unreadable-first' && !report.executed.includes('unreadable-first') && beforeNoWrite === JSON.stringify(await loadData.call(plugin))
    await shot('unreadable')
    plugin.loadData = loadData
    await config.reloadSettings()
    await session.rejectToolCall()
    await wait(100)
  } catch (error) { report.error = String(error.message ?? error) }
  finally {
    await Promise.all(servers.map(server => {
      server.closeAllConnections?.()
      return new Promise(resolve => server.close(resolve))
    }))
    releaseSave?.(); config.saveSettings = saveSettings; plugin.saveData = saveData; plugin.loadData = loadData
    observer?.disconnect(); cancelAnimationFrame(frame); window.fetch = realFetch
    api.networkSecurity.setRequestTransport(undefined)
    if (session) { session.abort(); await chats.deleteChat(session.id) }
    await config.loadSettings()
    if (ownedKey) { store.remove(keyId); await store.flush() }
    if (oldTab) chats.activeTabId.value = oldTab
    for (const path of downloads) {
      const file = app.vault.getAbstractFileByPath(path)
      if (file) await app.vault.delete(file, true)
    }
    const folder = app.vault.getAbstractFileByPath(root)
    if (folder) await app.vault.delete(folder, true)
    config.applySettings(previous); await config.saveSettings(); await config.reloadSettings()
    app.saveLocalStorage('abele-key-destinations-v1', local)
    if (rightCollapsed) app.workspace.rightSplit.collapse()
    // The unreadable-settings case raises the plugin's own warning; it is this file's to close.
    for (const notice of document.querySelectorAll('.notice')) if (notice.textContent.includes('could not read its settings file')) notice.click()
  }
  return { ...report, downloadHops }
})()`
