import { acquirePerformanceMetrics, releasePerformanceMetrics } from './performanceMetricsLease'

/** Seed committed log records without invoking a session save or creating display pages. */
export function coldCompactionFixture(path: string, compactions = 50, stream = false) {
  return `(async () => {
    const records = [];
    const header = JSON.stringify({v:2, k:'meta', type:'abele-chat',
      activeLeafId:'sample-' + ${compactions * 503}});
    const file = ${stream ? `await app.vault.create(${JSON.stringify(path)}, header + '\\n')` : 'null'};
    let parentId, timestamp = 0;
    const append = (role, data) => {
      const id = 'sample-' + ++timestamp;
      records.push(JSON.stringify({k:'msg', id, parentId, role, timestamp, ...data}));
      parentId = id;
      return id;
    };
    const result = 'Sample tool result. '.repeat(100);
    for (let compact = 0; compact < ${compactions}; compact++) {
      append('user', {content:'Inspect the sample project.'});
      for (let tool = 0; tool < 500; tool++) {
        const toolCallId = 'sample-call-' + timestamp;
        const id = append('tool-call', {content:'', toolCallId, toolName:'node_read',
          toolStatus:'approved', toolParams:{path:'Sample/file.ts'}, toolResult:result});
        records.push(JSON.stringify({k:'int', role:'assistant', timestamp, chatMessageId:id,
          content:[{type:'toolCall', id:toolCallId, name:'node_read', arguments:{path:'Sample/file.ts'}}]}));
        records.push(JSON.stringify({k:'int', role:'toolResult', timestamp, chatMessageId:id,
          toolCallId, toolName:'node_read', content:[{type:'text', text:result}]}));
      }
      append('assistant', {content:'Sample response.'});
      const summary = 'Sample compaction summary.';
      const id = append('system', {content:summary});
      records.push(JSON.stringify({k:'int', role:'system', timestamp, chatMessageId:id,
        content:'[Conversation compacted]\\n\\n' + summary}));
      if (file && (compact + 1) % 10 === 0)
        await app.vault.append(file, records.splice(0).join('\\n') + '\\n');
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (!file) await app.vault.create(${JSON.stringify(path)}, header + '\\n' + records.join('\\n') + '\\n');
    else if (records.length) await app.vault.append(file, records.join('\\n') + '\\n');
  })()`
}

/** Measure opening separately from file creation and any later save. */
export function coldCompactionOpen(path: string, progressPath?: string) {
  return `(async () => {
    const api = window.__abeleTest, chats = api.ChatService.getInstance();
    const progressPath = ${JSON.stringify(progressPath ?? null)};
    const mark = phase => require('node:fs').promises.appendFile(progressPath, phase + '\\n');
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
    if (!file) throw Error('Cold transcript missing after reload');
    if (progressPath) await mark('checking display pages');
    if (await api.ChatStorage.getInstance().recentPages(file)) throw Error('Cold transcript already indexed');
    const prior = chats.activeTabId.value;
    const collapsed = app.workspace.rightSplit.collapsed;
    const debuggerApi = require('@electron/remote').getCurrentWebContents().debugger;
    const attached = debuggerApi.isAttached();
    if (!attached) debuggerApi.attach('1.3');
    const tasks = [];
    const collect = entries => tasks.push(...entries.map(entry => ({start:entry.startTime, duration:entry.duration})));
    const observer = new PerformanceObserver(list => collect(list.getEntries()));
    let tab, metricsHeld = false, profiling = false;
    try {
      await (${acquirePerformanceMetrics.toString()})(debuggerApi);
      metricsHeld = true;
      const {metrics} = await debuggerApi.sendCommand('Performance.getMetrics');
      const navigationStart = metrics.find(metric => metric.name === 'NavigationStart').value;
      await debuggerApi.sendCommand('Profiler.enable');
      await debuggerApi.sendCommand('Profiler.setSamplingInterval', {interval:500});
      await debuggerApi.sendCommand('Profiler.start');
      profiling = true;
      observer.observe({type:'longtask'});
      if (progressPath) await mark('opening uncached transcript');
      const start = performance.now();
      tab = chats.createTab();
      await chats.openChatInTab(tab, file);
      if (progressPath) await mark('tab opened');
      const session = chats.getSession(tab);
      if (session.currentChatFile.value?.path !== file.path)
        throw Error('Cold transcript did not open in the requested tab');
      await chats.revealSidebar({focus:false});
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (progressPath) await mark('sidebar painted');
      const end = performance.now();
      collect(observer.takeRecords());
      observer.disconnect();
      const {profile} = await debuggerApi.sendCommand('Profiler.stop');
      profiling = false;
      return {profile, navigationStart, tasks:tasks.filter(task => task.start < end && task.start + task.duration > start),
        elapsed:end-start, latestId:session.messages.value.at(-1)?.id, loaded:session.messages.value.length, archived:session.archivedMessageCount.value};
    } finally {
      observer.disconnect();
      if (profiling) await debuggerApi.sendCommand('Profiler.stop');
      if (metricsHeld) await (${releasePerformanceMetrics.toString()})(debuggerApi);
      if (!attached) debuggerApi.detach();
      if (tab) await chats.closeTab(tab);
      if (prior) chats.switchTab(prior);
      if (collapsed) app.workspace.rightSplit.collapse();
    }
  })()`
}
