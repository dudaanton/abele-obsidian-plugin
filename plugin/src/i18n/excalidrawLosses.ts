import type { MessageKey } from './types'
import { t } from './index'

type LossKey = Exclude<
  Extract<MessageKey, `screens.excalidraw.loss.${string}`>,
  'screens.excalidraw.loss.unsupported'
>

/** The converter's report names each loss by its English words; screens show it translated. */
const keys = new Map<string, LossKey>([
  ['Rotation', 'screens.excalidraw.loss.rotation'],
  ['Transparency', 'screens.excalidraw.loss.transparency'],
  ['Locked items (they can be moved now)', 'screens.excalidraw.loss.locked'],
  ['Grouping (items stay apart)', 'screens.excalidraw.loss.grouping'],
  ['Hand-drawn look', 'screens.excalidraw.loss.handDrawn'],
  ['Handwritten font', 'screens.excalidraw.loss.handFont'],
  ['Text size', 'screens.excalidraw.loss.textSize'],
  ['Fill colour', 'screens.excalidraw.loss.fill'],
  ['Rounded corners', 'screens.excalidraw.loss.corners'],
  ['Line width', 'screens.excalidraw.loss.lineWidth'],
  ['Text colour', 'screens.excalidraw.loss.textColour'],
  ['Picture crop', 'screens.excalidraw.loss.crop'],
  ['Embedded note or page that could not be found', 'screens.excalidraw.loss.missingEmbed'],
  ['Web elements (iframe)', 'screens.excalidraw.loss.iframe'],
  ['LaTeX formula (now a formula in a card)', 'screens.excalidraw.loss.latex'],
  ['Picture from the web (now a card showing it)', 'screens.excalidraw.loss.webPicture'],
  ['Picture whose file is missing', 'screens.excalidraw.loss.missingPicture'],
  ['Drawing inside the drawing (now a file card)', 'screens.excalidraw.loss.nested'],
  ['Arrowhead style (now a plain arrowhead)', 'screens.excalidraw.loss.arrowhead'],
  ['Link on a line or a stroke', 'screens.excalidraw.loss.lineLink'],
  ['Arrow route (the canvas draws its own)', 'screens.excalidraw.loss.route'],
  ['Curves (now straight lines)', 'screens.excalidraw.loss.curves'],
  ['Dashed lines', 'screens.excalidraw.loss.dashed'],
])

/** Why a drawing was skipped or failed; anything but the known words is a diagnostic. */
export const reasonLabel = (reason: string | undefined): string | undefined =>
  reason === 'A canvas was already made from it' ? t('screens.excalidraw.already') : reason

export function lossLabel(what: string): string {
  const key = keys.get(what)
  if (key) return t(key)
  const type = /^Unsupported element “(.*)”$/.exec(what)?.[1]
  return type === undefined ? what : t('screens.excalidraw.loss.unsupported', { type })
}
