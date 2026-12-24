export const IMMEDIATE_CHAT_LENGTH = 16_384

export function finishChatWork<T>(work: Generator<void, T>): T {
  for (;;) {
    const step = work.next()
    if (step.done) return step.value
  }
}

export async function finishChatWorkCooperatively<T>(work: Generator<void, T>): Promise<T> {
  const channel = new MessageChannel()
  const yieldControl = () =>
    new Promise<void>((resolve) => {
      channel.port1.onmessage = () => resolve()
      channel.port2.postMessage(null)
    })
  try {
    // The caller may already have spent its task's allowance restoring other state.
    await yieldControl()
    let started = performance.now()
    for (;;) {
      const step = work.next()
      if (step.done) {
        // Restoring the caller's state starts a fresh task too, not the tail of this chunk.
        await yieldControl()
        return step.value
      }
      if (performance.now() - started >= 8) {
        await yieldControl()
        started = performance.now()
      }
    }
  } finally {
    channel.port1.close()
    channel.port2.close()
  }
}
