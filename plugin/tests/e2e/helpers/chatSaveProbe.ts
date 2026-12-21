import { acquirePerformanceMetrics, releasePerformanceMetrics } from './performanceMetricsLease'

/** Real session persistence and compaction boundaries, with invented completed tool exchanges. */
export function chatSaveProbe() {
  return `(async () => {
    const api = window.__abeleTest, chats = api.ChatService.getInstance();
    const config = api.AbeleConfig.getInstance(), registry = api.AgentRegistry.getInstance();
    const before = JSON.parse(JSON.stringify(config.exportSettings()));
    const oldTab = chats.activeTabId.value, collapsed = app.workspace.rightSplit.collapsed;
    const root = 'SampleSaveProbe-' + crypto.randomUUID();
    const reports = [];
    const completedTools = {};
    let owned, file, session, serial = 0;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const append = (role, content, extra = {}) => {
      const message = { id: 'sample-' + serial++, role, content, timestamp: serial, ...extra };
      session.appendChatMessage(message);
      return message;
    };
    try {
      config.ai.chatFolder = root + '/Chats';
      const agent = registry.create({ id: 'sample-save-agent', name: 'Sample assistant', description: 'Synthetic save probe.' });
      config.ai.defaultAgentId = agent.id; registry.notifyConfigReloaded();
      await app.vault.createFolder(root); await app.vault.createFolder(root + '/Chats');
      if (!chats.canCreateTab) throw Error('No fixture tab available');
      owned = chats.createTab(); session = chats.getSession(owned);
      if (oldTab) chats.switchTab(oldTab);
      for (let compact = 1; compact <= 12; compact++) {
        const question = append('user', compact === 1 ? 'Sample opening question.' : 'Inspect the sample project.');
        session.rememberInternal({ role: 'user', content: question.content, timestamp: serial, chatMessageId: question.id });
        for (let tool = 0; tool < 500; tool++) {
          const call = append('tool-call', '', { toolName: 'node_read', toolStatus: 'approved',
            toolCallId: 'call-' + serial, toolParams: { path: 'Sample/file.ts' }, toolResult: 'Sample result. '.repeat(100) });
          completedTools[call.toolCallId] = 'done';
          session.rememberInternal({ role: 'assistant', content: [{ type: 'toolCall', id: call.toolCallId,
            name: 'node_read', arguments: call.toolParams }], timestamp: serial, chatMessageId: call.id },
            { role: 'toolResult', toolCallId: call.toolCallId, toolName: 'node_read', content: [{ type: 'text', text: call.toolResult }],
              timestamp: serial, chatMessageId: call.id });
        }
        const answer = append('assistant', 'Sample response.');
        session.rememberInternal({ role: 'assistant', content: [{ type: 'text', text: answer.content }], timestamp: serial, chatMessageId: answer.id });
        session.applyCompactSummary('Sample compaction summary. '.repeat(100));
        await wait(0);
        if (compact !== 12) continue;
        session.attention.value = { ...session.attention.value, tools: { ...completedTools } };
        await session.save(); file = session.currentChatFile.value;
        if (!file) throw Error('Synthetic conversation was not saved');
        await chats.closeTab(owned); owned = undefined;
        const debuggerApi = require('@electron/remote').getCurrentWebContents().debugger;
        const attached = debuggerApi.isAttached();
        if (!attached) debuggerApi.attach('1.3');
        let metricsHeld = false, profiling = false, reads = 0;
        const read = app.vault.read, vaultAppend = app.vault.append, evidence = [];
        const tasks = [], phases = [];
        const observer = new PerformanceObserver(list => tasks.push(...list.getEntries().map(e => ({ start: e.startTime, duration: e.duration }))));
        try {
          await (${acquirePerformanceMetrics.toString()})(debuggerApi); metricsHeld = true;
          const { metrics } = await debuggerApi.sendCommand('Performance.getMetrics');
          const navigationStart = metrics.find(m => m.name === 'NavigationStart').value;
          await debuggerApi.sendCommand('Profiler.enable');
          await debuggerApi.sendCommand('Profiler.setSamplingInterval', { interval: 500 });
          await debuggerApi.sendCommand('Profiler.start'); profiling = true;
          observer.observe({ type: 'longtask' });
          owned = chats.createTab(); session = chats.getSession(owned);
          await session.load(file); await chats.revealSidebar({ focus: false }); await frame();
          app.vault.read = function (target) {
            if (target.path === file.path) {
              reads++;
              evidence.push({ read: new Error().stack, stat: { ...target.stat } });
            }
            return read.call(this, target);
          };
          app.vault.append = async function (target, data) {
            const before = { ...target.stat };
            const result = await vaultAppend.call(this, target, data);
            if (target.path === file.path)
              evidence.push({ before, after: { ...target.stat }, bytes: new TextEncoder().encode(data).length });
            return result;
          };
          const persist = async (name, mutate) => {
            const start = performance.now();
            const before = reads;
            mutate();
            await session.save();
            await frame();
            phases.push({ name, start, end: performance.now(), reads: reads - before });
          };
          let reply;
          await persist('send', () => {
            append('user', 'Inspect another sample.');
            session.updateVisibleMessages();
          });
          await persist('stream', () => {
            reply = append('assistant', 'A partial response');
            session.updateVisibleMessages();
          });
          await persist('finish', () => session.updateChatMessage(
            message => message.id === reply.id, message => ({ ...message, content: 'A complete response.' })
          ));
          const call = append('tool-call', '', { toolName: 'node_read', toolStatus: 'approved',
            toolCallId: 'sample-result' });
          await session.save(); await frame();
          const result = 'Sample tool output.';
          await persist('tool result', () => session.updateChatMessage(
            message => message.id === call.id, message => ({ ...message, toolResult: result })
          ));
          await wait(100);
          tasks.push(...observer.takeRecords().map(e => ({ start: e.startTime, duration: e.duration })));
          observer.disconnect();
          const { profile } = await debuggerApi.sendCommand('Profiler.stop'); profiling = false;
          const persisted = await app.vault.read(file);
          reports.push({ phases, tasks, profile, evidence, navigationStart, bytes: file.stat.size,
            savedResponse: persisted.includes('A complete response.'),
            savedResult: persisted.includes(result) });
        } finally {
          app.vault.read = read;
          app.vault.append = vaultAppend;
          observer.disconnect();
          if (profiling) await debuggerApi.sendCommand('Profiler.stop');
          if (metricsHeld) await (${releasePerformanceMetrics.toString()})(debuggerApi);
          if (!attached) debuggerApi.detach();
        }
        if (oldTab) chats.switchTab(oldTab);
      }
      return reports;
    } finally {
      if (owned) await chats.deleteChat(owned);
      if (oldTab) chats.switchTab(oldTab);
      const folder = app.vault.getAbstractFileByPath(root);
      if (folder) await app.fileManager.trashFile(folder);
      config.applySettings(before); registry.notifyConfigReloaded(); await config.saveSettings();
      if (collapsed) app.workspace.rightSplit.collapse();
    }
  })()`
}
