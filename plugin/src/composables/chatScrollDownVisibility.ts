/** Keep the control visible through small changes to the measured distance. */
export function chatScrollDownVisibility(visible: boolean, gap: number, viewport: number): boolean {
  return viewport > 0 && gap > viewport * (visible ? 0.25 : 1)
}
