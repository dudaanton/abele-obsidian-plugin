interface PopoutWindowState {
  id: number
  visible: boolean
  destroyed: boolean
}

/** Track snapshots, without retaining native window or document references between openings. */
export function settingsPopoutLifecycle() {
  const order = new Map<number, number>()
  return {
    observe(windows: PopoutWindowState[], modalConnected: boolean) {
      for (const { id } of windows) if (!order.has(id)) order.set(id, order.size + 1)
      const byId = new Map(windows.map((window) => [window.id, window]))
      const history = [...order].map(([id, order]) => ({
        ...(byId.get(id) ?? { id, visible: false, destroyed: true }),
        order,
      }))
      const visible = windows.filter((window) => window.visible && !window.destroyed)
      return {
        windows: history,
        visible,
        modalConnected,
        closed: !modalConnected && !visible.length,
      }
    },
    fresh(
      state: { visible: PopoutWindowState[]; modalConnected: boolean },
      previous: number[],
      ownerId: number | undefined
    ) {
      const [window] = state.visible
      return state.modalConnected &&
        state.visible.length === 1 &&
        window.id === ownerId &&
        !previous.includes(window.id)
        ? window.id
        : null
    },
  }
}
