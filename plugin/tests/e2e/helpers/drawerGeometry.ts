/** Desktop sidebars have no active phone drawer tab. */
export function drawerGeometryReady(
  state: { stable: number; active: boolean },
  phone: boolean
): boolean {
  return state.stable >= 3 && (!phone || state.active)
}
