/** Persist call boundaries even when the renderer cannot finish an eval or stop its profiler. */
export function traceCompaction(program: string, progressPath?: string) {
  return `(async () => {
    const path = ${JSON.stringify(progressPath ?? null)};
    const restore = [];
    let serial = 0;
    const mark = (phase, details = {}) => {
      if (!path) return;
      require('node:fs').appendFileSync(path, JSON.stringify({
        phase, at: performance.now(), time: Date.now(),
        heap: performance.memory?.usedJSHeapSize, ...details
      }) + '\\n');
    };
    const trace = (object, name, methods) => {
      if (!path || !object) return;
      for (const key of methods) {
        const original = object[key];
        if (typeof original !== 'function') continue;
        const own = Object.hasOwn(object, key);
        const phase = name + '.' + key;
        const wrapped = function(...args) {
          if (object === app.vault.adapter && !String(args[0]).endsWith('.abchat'))
            return original.apply(this, args);
          if (object === app.vault && args[0]?.extension !== 'abchat')
            return original.apply(this, args);
          const id = ++serial;
          mark(phase, {id, size: args[0]?.stat?.size, chars: typeof args[1] === "string" ? args[1].length : undefined});
          const result = original.apply(this, args);
          const end = () => mark(phase + ' returned', {id});
          if (result?.then) result.then(end, () => mark(phase + ' rejected', {id}));
          else end();
          return result;
        };
        object[key] = wrapped;
        restore.push(() => {
          if (object[key] !== wrapped) return;
          if (own) object[key] = original;
          else delete object[key];
        });
      }
    };
    try {
      const api = window.__abeleTest;
      if (path) {
        const storage = api.ChatStorage.getInstance();
        trace(storage, 'ChatStorage', ['recentPages', 'openDisplayPages', 'loadChat', 'saveChat',
          'savePreparedChat', 'cachePages', 'refreshHistory', 'deleteRunsOf']);
        trace(storage.discussions, 'ChatStorage', ['prepareDiscussionLocked']);
        trace(storage.pages, 'ChatPages', ['open', 'write', 'append']);
        trace(api.AgentsService?.getInstance(), 'AgentsService', ['inspect', 'acceptDisk']);
        trace(app.vault.adapter, 'adapter', ['exists', 'write', 'read', 'append']);
        trace(app.vault, 'vault', ['read', 'cachedRead', 'process', 'append']);
      }
      return await ${program};
    } finally {
      for (const undo of restore.reverse()) undo();
    }
  })()`
}
