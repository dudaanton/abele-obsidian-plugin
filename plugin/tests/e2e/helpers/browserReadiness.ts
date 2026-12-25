import { modalDismiss } from './modalDismiss'

/** Serialized into browser probes. The diagnostic is evaluated only on timeout. */
export async function waitForBrowser<T>(
  read: () => T,
  label: string,
  evidence: () => string,
  timeout = 5000
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = read()
    if (value) return value
    if (Date.now() >= deadline) throw Error(label + ': ' + evidence())
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

export async function browserCompletion<T>(
  pending: Promise<T>,
  label: string,
  evidence: () => string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(label + ': ' + evidence())), 5000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function dialogEvidence() {
  return JSON.stringify(
    [...document.querySelectorAll('.modal, .prompt')].map(
      (dialog) =>
        dialog.querySelector('.modal-title')?.textContent?.trim() ||
        dialog.getAttribute('data-abele-fixture') ||
        dialog.className
    )
  )
}

export function menuTitles(
  surfaces?: { menuItems(selector: string): Element[] },
  page: ParentNode = document
) {
  return (
    surfaces?.menuItems('.menu-item-title') ?? [...page.querySelectorAll('.menu-item-title')]
  ).map((item) => item.textContent?.trim() ?? '')
}

export const dialogReadiness = `
  const dialogState = ${dialogEvidence}
  const waitForUi = ${waitForBrowser}
  const settleDialog = ${browserCompletion}
  const dismissDialog = ${modalDismiss}
  const closeDialogControl = async modal => {
    if (!modal?.isConnected) return
    const control = dismissDialog(modal)
    if (!control) throw Error('Dialog close control missing: ' + dialogState())
    control.click()
    await waitForUi(() => !modal.isConnected, 'Dialog did not close', dialogState)
  }
`
