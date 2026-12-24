/** Checklist semantics, independent of the editor, storage and task-note model. */
export const CHECKBOX_STATES = [
  { marker: ' ', labelKey: 'screens.checkbox.open', icon: 'square', done: false, open: true },
  { marker: '/', labelKey: 'screens.checkbox.progress', icon: 'slash', done: false, open: true },
  { marker: 'x', labelKey: 'screens.checkbox.done', icon: 'check', done: true, open: false },
  { marker: '-', labelKey: 'screens.checkbox.cancelled', icon: 'minus', done: false, open: false },
  {
    marker: '>',
    labelKey: 'screens.checkbox.forwarded',
    icon: 'arrow-right',
    done: false,
    open: true,
  },
  {
    marker: '<',
    labelKey: 'screens.checkbox.scheduled',
    icon: 'calendar',
    done: false,
    open: true,
  },
  {
    marker: '?',
    labelKey: 'screens.checkbox.question',
    icon: 'help-circle',
    done: false,
    open: true,
  },
  {
    marker: '!',
    labelKey: 'screens.checkbox.important',
    icon: 'circle-alert',
    done: false,
    open: true,
  },
] as const

export type CheckboxMarker = (typeof CHECKBOX_STATES)[number]['marker']

export function checkboxState(marker: string) {
  return CHECKBOX_STATES.find((state) => state.marker === marker.toLowerCase())
}

export function nextCheckboxState(marker: string): CheckboxMarker {
  const index = CHECKBOX_STATES.findIndex((state) => state === checkboxState(marker))
  return CHECKBOX_STATES[(index + 1) % CHECKBOX_STATES.length].marker
}
