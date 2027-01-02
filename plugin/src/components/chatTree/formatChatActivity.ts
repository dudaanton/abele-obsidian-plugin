import { t } from '@/i18n'
import type { ChatActivity } from '@/chats/ChatActivity'

export function formatChatActivity(activity: ChatActivity): string {
  const queue = activity.queued ? t('chatTree.activityQueued', { count: activity.queued }) : ''
  const labels = {
    approval: () => t('chat.waitingApproval'),
    question: () => t('chatTree.activityQuestion'),
    offline: () => t('chatTree.activityOffline'),
    error: () => t('chatTree.failed'),
    interrupted: () => t('chatTree.activityInterrupted'),
    compacting: () => t('chat.compacting'),
    tool: () => activity.subject || t('chatTree.working'),
    thinking: () => t('chat.thinking'),
    writing: () => t('chatTree.activityWriting'),
    working: () => t('chatTree.working'),
    queued: () => queue,
    listening: () => t('chatTree.activityListening'),
    finished: () => (!activity.unread && activity.excerpt) || t('chatTree.activityFinished'),
    idle: () => activity.excerpt || (activity.empty ? t('chatTree.activityEmpty') : ''),
  }
  const detail = ['approval', 'question'].includes(activity.kind)
    ? activity.subject
    : activity.kind === 'finished' && activity.unread
      ? activity.excerpt
      : undefined
  const parallel =
    activity.kind === 'tool' && activity.parallelTools
      ? t('chatTree.activityMoreTools', { count: activity.parallelTools })
      : ''
  return [labels[activity.kind](), detail, parallel, activity.kind === 'queued' ? '' : queue]
    .filter(Boolean)
    .join(' · ')
}
