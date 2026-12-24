import { excludedRegions } from '@/editor/commentMarkers'

/** Says of an offset in the text whether it is in its properties, a code block or inline code. */
export function codeAt(text: string): (offset: number) => boolean {
  const regions = excludedRegions(text)
  return (offset) => regions.some((region) => offset >= region.from && offset < region.to)
}
