type Action = 'startup' | 'open-chat' | 'send' | 'delegate'
let action: Action = 'startup'
let actionAt = Date.now()
let branches = 0

export function markHealthAction(kind: Action) {
  action = kind
  actionAt = Date.now()
}

export function countDelegateBranch(delta: 1 | -1) {
  branches += delta
  if (delta === 1) markHealthAction('delegate')
}

export function healthActivity(now: number) {
  return { action, ageMs: Math.max(0, now - actionAt), branches }
}
