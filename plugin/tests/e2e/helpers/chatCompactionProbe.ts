import { traceCompaction } from './compactionTrace'
import { acquirePerformanceMetrics, releasePerformanceMetrics } from './performanceMetricsLease'

/** Real session persistence and compaction boundaries, with invented completed tool exchanges. */
export function chatCompactionProbe(progressPath?: string) {
  return traceCompaction(
    `(async () => {
    const api = window.__abeleTest, chats = api.ChatService.getInstance();
    const config = api.AbeleConfig.getInstance(), registry = api.AgentRegistry.getInstance();
    const before = JSON.parse(JSON.stringify(config.exportSettings()));
    const oldTab = chats.activeTabId.value, collapsed = app.workspace.rightSplit.collapsed;
    const root = 'SampleCompactionProbe-' + crypto.randomUUID();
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
      const agent = registry.create({ id: 'sample-compaction-agent', name: 'Sample assistant', description: 'Synthetic compaction probe.' });
      config.ai.defaultAgentId = agent.id; registry.notifyConfigReloaded();
      await app.vault.createFolder(root); await app.vault.createFolder(root + '/Chats');
      if (!chats.canCreateTab) throw Error('No fixture tab available');
      owned = chats.createTab(); session = chats.getSession(owned);
      trace(Object.getPrototypeOf(session), 'ChatSession', ['load', 'ensureCompleteHistory', 'prepareHistorySearch', 'loadOlderPage', 'writeNow']);
      trace(Object.getPrototypeOf(session.log), 'ChatLogWriter', ['planCooperatively', 'adoptCooperatively', 'commitCooperatively']);
      if (oldTab) chats.switchTab(oldTab);
      for (let compact = 1; compact <= 200; compact++) {
        if (compact % 10 === 0) mark('seed', {compact});
        ${compactionRound}
        if (compact !== 1 && compact !== 50 && compact !== 200) continue;
        session.attention.value = { ...session.attention.value, tools: { ...completedTools } };
        mark('save', {compact});
        await session.save(); file = session.currentChatFile.value;
        if (!file) throw Error('Synthetic conversation was not saved');
        mark('close', {compact});
        await chats.closeTab(owned); owned = undefined;
        const debuggerApi = require('@electron/remote').getCurrentWebContents().debugger;
        const attached = debuggerApi.isAttached();
        if (!attached) debuggerApi.attach('1.3');
        let metricsHeld = false, profiling = false;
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
          mark('open', {compact});
          let start = performance.now();
          owned = chats.createTab(); session = chats.getSession(owned);
          await session.load(file); await chats.revealSidebar({ focus: false }); await frame();
          const loadedAtOpen = session.messages.value.length, archivedAtOpen = session.archivedMessageCount.value;
          const toolFactsAtOpen = Object.keys(session.attention.value.tools || {}).length;
          phases.push({ name: 'open', start, end: performance.now() });
          mark('opened', {compact});
          start = performance.now(); await wait(2000);
          phases.push({ name: 'idle', start, end: performance.now() });
          const button = document.querySelector('.abele-chat-input__expand');
          if (!button) throw Error('Composer expand button missing');
          start = performance.now(); button.click(); await frame();
          if (!document.querySelector('.abele-chat-input--expanded')) throw Error('Composer button did not respond');
          phases.push({ name: 'button', start, end: performance.now() });
          button.click(); await frame(); await wait(100);
          tasks.push(...observer.takeRecords().map(e => ({ start: e.startTime, duration: e.duration })));
          observer.disconnect();
          const { profile } = await debuggerApi.sendCommand('Profiler.stop'); profiling = false;
          mark('screenshot', {compact});
          const screenshot = (await debuggerApi.sendCommand('Page.captureScreenshot', {
            format: 'png', fromSurface: true, captureBeyondViewport: false,
          })).data;
          mark('archive', {compact});
          const archivedBefore = session.archivedMessageCount.value;
          const marker = document.querySelector('.abele-ai-chat__older .clickable-icon');
          if (!marker) throw Error('Archived history marker missing');
          for (let attempt = 0; attempt < 100 && session.archivedMessageCount.value === archivedBefore; attempt++) {
            document.querySelector('.abele-ai-chat__older .clickable-icon')?.click();
            await wait(50);
          }
          const archivePageReachable = session.archivedMessageCount.value < archivedBefore;
          mark('find', {compact});
          chats.findRequest.value = true; await frame();
          const findInput = document.querySelector('.abele-chat-find input');
          if (!findInput) throw Error('Chat search did not open');
          findInput.value = 'Sample opening question.';
          findInput.dispatchEvent(new Event('input', { bubbles: true }));
          for (let attempt = 0; attempt < 100 && !document.querySelector('[data-message-id="sample-0"]'); attempt++) await wait(50);
          const historyReachable = !!document.querySelector('[data-message-id="sample-0"]');
          findInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          const count = session.messages.value.length;
          const storage = api.ChatStorage.getInstance();
          const head = JSON.parse(await storage.pageDisk?.read(storage.pageKey(file) + '/head') || 'null');
          const cache = { count: head?.count, revision: head?.revision, current: storage.pageRevision(file) };
          reports.push({ compact, cache, count, loadedAtOpen, archivedAtOpen, toolFactsAtOpen, completedToolCount: Object.keys(completedTools).length, screenshot, phases, tasks, profile, navigationStart, historyReachable, archivePageReachable });
          mark('checked', {compact});
        } finally {
          observer.disconnect();
          if (profiling) await debuggerApi.sendCommand('Profiler.stop');
          if (metricsHeld) await (${releasePerformanceMetrics.toString()})(debuggerApi);
          if (!attached) debuggerApi.detach();
        }
        if (oldTab) chats.switchTab(oldTab);
      }
      return reports;
    } finally {
      mark('cleanup');
      if (owned) await chats.deleteChat(owned);
      if (oldTab) chats.switchTab(oldTab);
      const folder = app.vault.getAbstractFileByPath(root);
      if (folder) await app.fileManager.trashFile(folder);
      config.applySettings(before); registry.notifyConfigReloaded(); await config.saveSettings();
      if (collapsed) app.workspace.rightSplit.collapse();
    }
  })()`,
    progressPath
  )
}

export const compactionRound = `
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
`
