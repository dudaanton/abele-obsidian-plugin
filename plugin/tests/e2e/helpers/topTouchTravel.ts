/** Keep a large touch away from the temporary top of a virtualized page. */
export function topTouchTravel(room: number, desired: number) {
  if (room > desired + 250) return desired
  return Math.min(desired, Math.max(80, room - 250))
}
