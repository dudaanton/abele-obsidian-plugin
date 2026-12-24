import { describe, expect, it } from 'vitest'
import { catalogs } from '@/i18n/catalogs'

const spanish = catalogs.es as Record<string, string | Record<string, string>>
const english = catalogs.en as Record<string, string | Record<string, string>>

const forms = (value: string | Record<string, string>) =>
  typeof value === 'string' ? [value] : Object.values(value)
const text = (key: string) => {
  const value = spanish[key]
  if (typeof value !== 'string') throw new Error(`No single Spanish text for ${key}`)
  return value
}
const matching = (pattern: RegExp) =>
  Object.entries(spanish)
    .filter(([, value]) => forms(value).some((form) => pattern.test(form)))
    .map(([key, value]) => `${key}: ${forms(value)[0]}`)

describe('what the Spanish interface promises', () => {
  it('says files are restored, never saved, when a chat goes back', () => {
    const labels = Object.keys(spanish).filter((key) =>
      /^streamB\.(putFilesBack|putTheFilesBack|cannotBePutBack|nothingHereCanBePutBack)/.test(key)
    )
    expect(labels.length).toBeGreaterThanOrEqual(6)
    for (const key of labels) {
      expect(text(key), key).toMatch(/restaurar|como estaban/i)
      expect(text(key), key).not.toMatch(/guardar/i)
    }
  })

  it('warns that discarding loses the changes and that a forced push replaces the remote copy', () => {
    expect(text('streamB.whatChangedInSinceTheLastCommit.235fe2')).toMatch(
      /^Se perderán los cambios/
    )
    expect(text('streamB.replaceTheBranchOnTheRemote.a153c5')).toMatch(
      /Reemplazar.*repositorio remoto/
    )
    expect(text('streamB.wasRebasedAfterItWasPushedSo.8f5682')).toMatch(
      /repositorio remoto aún tiene lo que aquí ya no está/
    )
  })

  it('keeps giving up the local copy of a file apart from downloading it', () => {
    const offloading = Object.keys(english).filter((key) =>
      forms(english[key]!).some((form) => /offload/i.test(form))
    )
    expect(offloading.length).toBeGreaterThanOrEqual(5)
    for (const key of offloading)
      for (const form of forms(spanish[key]!)) {
        expect(form, key).toMatch(/solo en el servidor/)
        expect(form, key).not.toMatch(/descarg/i)
      }
  })

  it('says a removed node connection keeps its key working on the node', () => {
    expect(text('node.disconnectTokenNotice')).toContain('no revoca su clave en el nodo')
  })

  it('names money, sides, commands and time as they are', () => {
    expect(text('settings.FinanceSettings.transactions.3e5136fd')).toBe('Transacciones')
    expect(text('settings.QuickButtonSettings.right.883361d5')).toBe('Derecha')
    expect(text('settings.LinksSettings.command.71316697')).toBe('Comando')
    expect(text('settings.sync.presentation.c42b56810e72964d')).toBe(' · quedan unos {minutes} min')
  })

  it('has none of the words that turned a name or an action into something else', () => {
    expect(
      matching(
        /control remoto|sucursal|obsidiana|luci[ée]rnaga|escenificad|\bactas\b|\bficha de |c[óo]digo postal|\bgui[óo]n\b|\bcharlas?\b|b[úu]squeda valiente|misterios/i
      )
    ).toEqual([])
  })

  it('speaks to the reader as tú', () => {
    expect(
      matching(
        /\busted(es)?\b|(^|[.;:¿¡] ?)(Seleccione|Introduzca|Ingrese|Elija|Utilice|Haga|Pegue|Vuelva|Compruebe|Escriba|Espere|Actualice|Revise|Marque|Pida) /
      )
    ).toEqual([])
  })
})
