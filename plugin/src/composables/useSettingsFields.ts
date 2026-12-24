import { ref, type Ref } from 'vue'
import { useSettingsSave } from './useSettingsSave'

/** One setting as a screen shows it. */
export interface SettingsField<T> {
  /** What the control shows: the setting, or what was typed and stands for it. */
  shown: Ref<T>
  /** The person's own change: shown, put into the settings at once, written a moment later. */
  set: (value: T) => void
}

/**
 * A settings screen's fields, each of which writes only its own setting.
 *
 * A screen that copies several settings when it opens and saves them together puts old values
 * back over whatever another device changed meanwhile. Here `write` touches one setting, and a
 * field follows its setting when that changes underneath it.
 *
 * `read` gives a copy of the setting as the control shows it, `write` puts the control's value
 * into the settings. What is typed may differ from what it is saved as — a folder's last slash,
 * a list's last comma — so a field is replaced only when the setting itself has moved on, never
 * because the screen's own save completed.
 */
export function useSettingsFields() {
  const follow: (() => void)[] = []
  let edit = (): void => undefined
  const { save } = useSettingsSave(
    () => edit(),
    () => follow.forEach((look) => look())
  )

  const field = <T>(read: () => T, write: (value: T) => void): SettingsField<T> => {
    const shown = ref(read()) as Ref<T>
    let known = JSON.stringify(read())
    follow.push(() => {
      const now = read()
      const text = JSON.stringify(now)
      if (text === known) return
      known = text
      shown.value = now
    })
    const set = (value: T) => {
      shown.value = value
      edit = () => write(value)
      save()
      known = JSON.stringify(read())
    }
    return { shown, set }
  }

  return { field }
}

/** A folder as typed, saved without the slash at its end. */
export const folderText = (value: string): string =>
  (value.endsWith('/') ? value.slice(0, -1) : value).trim()
