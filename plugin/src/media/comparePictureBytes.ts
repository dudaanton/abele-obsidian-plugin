import { SyncTaskBudget } from '@/sync/syncTaskBudget'

/** Compare in bounded slices so large buffered files leave room for input and painting. */
export async function comparePictureBytes(left: ArrayBuffer, right: ArrayBuffer): Promise<boolean> {
  if (left.byteLength !== right.byteLength) return false
  const words = Math.floor(left.byteLength / 4)
  const a = new Uint32Array(left, 0, words)
  const b = new Uint32Array(right, 0, words)
  const budget = new SyncTaskBudget()
  for (let start = 0; start < words; start += 16384) {
    const end = Math.min(start + 16384, words)
    for (let index = start; index < end; index++) if (a[index] !== b[index]) return false
    const pause = budget.account((end - start) * 4)
    if (pause) await pause
  }
  const aTail = new Uint8Array(left, words * 4)
  const bTail = new Uint8Array(right, words * 4)
  return aTail.every((byte, index) => byte === bTail[index])
}
