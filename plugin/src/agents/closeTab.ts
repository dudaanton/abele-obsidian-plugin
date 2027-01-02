import dayjs from 'dayjs'
import { Notice, SuggestModal, setTooltip, type App } from 'obsidian'
import { SuggestionRows } from '@/components/obsidian/suggestionRows'
import { t } from '@/i18n'
import { streamBDate } from '@/i18n/streamBDate'

/** A chat tab, as the choice of which to close offers it. */
export interface ClosableTab {
  id: string
  label: string
  /** The agent waits for an answer or a permission there. */
  waiting?: boolean
  /** The agent is at work there. */
  working?: boolean
  background?: boolean
  /** When its last message was written. */
  at?: number
}

/**
 * Every tab is taken: which one to close, picked the way Obsidian's quick switcher picks a
 * note. Quiet chats first and the ones that wait for you or work last, since a quiet one is
 * what you usually let go; a dot says which is which, the time when each last moved. The
 * full-tab choice is explicit: Esc, or a press outside, never closes a conversation.
 */
export function chooseAttentionTab(
  app: App,
  tabs: ClosableTab[],
  close: (id: string) => Promise<void>
): Promise<boolean> {
  const busy = (tab: ClosableTab) => (tab.waiting ? 2 : tab.working ? 1 : 0)
  const order = [...tabs].sort(
    (a, b) =>
      Number(!!a.background) - Number(!!b.background) ||
      busy(a) - busy(b) ||
      (a.at ?? 0) - (b.at ?? 0)
  )
  return new Promise((resolve) => {
    let picked = false
    const modal = new (class extends SuggestModal<ClosableTab> {
      rows = new SuggestionRows()
      getSuggestions(query: string): ClosableTab[] {
        const q = query.trim().toLowerCase()
        return q ? order.filter((tab) => tab.label.toLowerCase().includes(q)) : order
      }
      renderSuggestion(tab: ClosableTab, el: HTMLElement): void {
        el.classList.add('abele-close-tab__item')
        this.rows.draw(el, {
          title: tab.label,
          aux: [
            ...(tab.at
              ? [
                  {
                    flair: dayjs(tab.at).isSame(dayjs(), 'day')
                      ? streamBDate(dayjs(tab.at), 'HH:mm')
                      : streamBDate(dayjs(tab.at), 'D MMM'),
                    cls: 'abele-close-tab__time',
                  },
                ]
              : []),
            ...(tab.waiting || tab.working
              ? [
                  {
                    dot: tab.waiting
                      ? t('streamB.waitingForYou.9f760a')
                      : t('streamB.theAgentIsWorking.c2556c'),
                    cls: `abele-close-tab__dot ${tab.waiting ? 'abele-close-tab__dot_waiting' : ''}`,
                  },
                ]
              : []),
          ],
        })
      }
      onChooseSuggestion(tab: ClosableTab): void {
        picked = true
        void close(tab.id).then(
          () => resolve(true),
          (error) => {
            new Notice(
              error instanceof Error ? error.message : t('streamB.couldNotCloseTheTab.f9ace0')
            )
            resolve(false)
          }
        )
      }
      onClose(): void {
        super.onClose()
        this.rows.clear()
        // Obsidian closes the list before it hands over the choice: wait that moment out, so
        // only a dismissal resolves here; a choice resolves once its tab is closed.
        window.setTimeout(() => {
          if (!picked) resolve(false)
        }, 0)
      }
    })(app)
    modal.setPlaceholder(t('streamB.closeWhichChat.ab65c6'))
    modal.setInstructions([
      { command: '↑↓', purpose: t('streamB.toChoose.89c0a2') },
      { command: '↵', purpose: t('streamB.toCloseIt.5c8e37') },
      { command: 'esc', purpose: t('streamB.toKeepThemAll.fe39d4') },
    ])
    modal.modalEl.classList.add('abele-close-tab')
    // How full the tabs are, as a code in the field's corner: every one taken.
    const count = modal.inputEl.parentElement?.createSpan({
      cls: 'abele-close-tab__count',
      text: `${tabs.length}/${tabs.length}`,
    })
    if (count)
      setTooltip(count, t('streamB.allChatTabsAreOpen.153ec9', { v0: String(tabs.length) }))
    modal.open()
  })
}
