type Run = <T>(body: string) => T | Promise<T>

const bounds = /\{\{(-?[\d.]+),\s*(-?[\d.]+)\},\s*\{([\d.]+),\s*([\d.]+)\}\}/

export function nativeActionRows(source: string) {
  const ancestry: { depth: number; kind: string }[] = []
  const counts = new Map<string, number>()
  let window: number[] | undefined
  return source
    .split(/\nPath to element:/)[0]
    .split('\n')
    .flatMap((line) => {
      const row = /^(\s*)(\w+)[, (]/.exec(line)
      if (!row) return []
      const [, indent, kind] = row
      const depth = indent.length
      while (ancestry.length && ancestry.at(-1)!.depth >= depth) ancestry.pop()
      const inPage = ancestry.some((parent) => parent.kind === 'WebView')
      const inMenu = ancestry.some((parent) => /Menu|Popover/.test(parent.kind))
      ancestry.push({ depth, kind })
      const frame = line.match(bounds)?.slice(1).map(Number)
      if (kind === 'Window' && frame && !window) window = frame
      const label = line.match(/\blabel: '(.*?)'(?=, (?:\w+:|[A-Z])|$)/)?.[1]
      if (!label || kind === 'Application' || kind === 'Window') return []
      const index = counts.get(label) ?? 0
      counts.set(label, index + 1)
      if (inPage || !frame || !window || !/^(Button|MenuItem)$/.test(kind)) return []
      const [x, y, w, h] = frame
      const [left, top, width, height] = window
      if (
        !w ||
        !h ||
        x + w / 2 <= left ||
        y + h / 2 <= top ||
        x + w / 2 >= left + width ||
        y + h / 2 >= top + height
      )
        return []
      return [{ label, index, inMenu: inMenu || kind === 'MenuItem', frame }]
    })
}

const isMoreOptions = (rows: ReturnType<typeof nativeActionRows>) =>
  rows.some((row) => row.label === 'Rename...') &&
  rows.some((row) => row.label === 'Move file to...')

const pause = () => new Promise((resolve) => setTimeout(resolve, 150))
const sameFrame = (a: number[], b: number[]) => a.every((value, i) => value === b[i])

/** The host keeps a copy of the action outside the viewport when it owns the header. */
export async function pressViewAction(run: Run, page: () => Promise<void>, title: string) {
  if (
    !(await run<boolean>(
      "return !!window.__e2eHost && document.body.classList.contains('has-native-chrome')"
    ))
  ) {
    await page()
    return false
  }
  const { driverAsync } = await import('./phone')
  const rows = async () => nativeActionRows(await driverAsync(['source'], 5000))
  const tap = async ({ label, index }: { label: string; index: number }) => {
    await driverAsync(['call', '/tap', JSON.stringify({ label, index })], 5000)
  }
  const started = Date.now()
  let previous: Awaited<ReturnType<typeof rows>> = []
  let beforeOverflow: typeof previous | undefined
  let recovery = false
  let reopened = false
  while (Date.now() - started < (beforeOverflow ? 10_000 : 5000)) {
    const current = await rows()
    const submenuStillOpen = isMoreOptions(current)
    const matching = current.filter((row) => row.label === title)
    const scoped = matching.filter((row) => row.inMenu)
    const candidates = beforeOverflow
      ? scoped.length
        ? scoped
        : matching.filter(
            (row) =>
              !beforeOverflow?.some((old) => old.label === title && sameFrame(old.frame, row.frame))
          )
      : matching.filter((row) => !row.inMenu)
    const [candidate] = candidates
    if (
      !(recovery && submenuStillOpen) &&
      candidates.length === 1 &&
      previous.some(
        (row) =>
          row.label === title &&
          row.index === candidate.index &&
          sameFrame(row.frame, candidate.frame)
      )
    ) {
      await tap(candidate)
      if (!beforeOverflow || title === 'More options') return true
      // Only a positively identified wrong submenu permits another activation.
      // An absent destination after a normal tap is the caller's failure to diagnose.
      let after = await rows()
      if (!isMoreOptions(after) && after.some((row) => row.label === title && row.inMenu)) {
        await pause()
        after = await rows()
      }
      if (!isMoreOptions(after)) return true
      const collapse = after.filter((row) => row.label === 'More options').at(-1)
      if (recovery || !collapse)
        throw Error('Native view action opened More options instead of ' + title)
      console.info('Native view action hit More options; collapsing and retrying', { title })
      await tap(collapse)
      recovery = true
      previous = []
      continue
    }
    const more = current.find((row) => row.label === 'More' && !row.inMenu)
    if (
      !candidate &&
      more &&
      ((!beforeOverflow && Date.now() >= started + 1500) ||
        (recovery && !reopened && !submenuStillOpen && !current.some((row) => row.inMenu)))
    ) {
      if (recovery) reopened = true
      beforeOverflow = current
      await tap(more)
      previous = []
    } else {
      previous = current
    }
    await pause()
  }
  throw Error(
    'Native view action did not resolve: ' +
      title +
      '; visible native actions: ' +
      previous.map((row) => row.label).join(', ')
  )
}

/** A native search field mirrors input to the prompt, but never focuses its HTML input. */
export async function typeNativeSearch(run: Run, text: string) {
  if (!(await run<boolean>('return !!window.__e2eHost && !!app.nativeChrome?.searchField')))
    return false
  const search = `const field=app.nativeChrome.searchField, current=()=>field.searches?.at(-1)
    const waitFor=async read=>{
      for(let i=0;i<100;i++){
        if(read())return
        await new Promise(resolve=>setTimeout(resolve,80))
      }
      throw Error('Phone prompt did not settle')
    }`
  const native = await run<boolean>(`${search}
    await waitFor(()=>current()?.inputEl?.matches('.prompt-input') ||
      [...document.querySelectorAll('.prompt-input')].some(el=>el.getClientRects().length))
    const prompt=current()
    if(!prompt?.inputEl?.matches('.prompt-input'))return false
    field.focus(prompt.inputEl,{select:true})
    await waitFor(()=>prompt.hasFocus)
    return true`)
  if (!native) return false
  const { driverAsync } = await import('./phone')
  // Key-by-key typing can exceed one driver request for mixed letters and digits.
  // Never send another part until the original prompt has echoed the full prefix.
  const keys = Array.from(text)
  let prefix = ''
  for (let offset = 0; offset < keys.length; offset += 12) {
    const part = keys.slice(offset, offset + 12).join('')
    prefix += part
    await driverAsync(['type', part, '--via', 'keys'])
    await run(`${search}
      await waitFor(()=>current()?.hasFocus && current().inputEl?.value===${JSON.stringify(prefix)})
      return true`)
  }
  return true
}

/** In a native alert, the host copies the field back to the textarea only on Save. */
export async function submitNativeRename(run: Run, name: string) {
  const title = await run<string | null>(`
    const dialog=document.querySelector('.mod-native-alert .mod-file-rename')
    if (!window.__e2eHost || !dialog) return null
    const input=dialog.querySelector('.rename-textarea')
    const save=dialog.querySelector('button.mod-cta')?.textContent?.trim()
    if (!input || !save) throw Error('Missing rename alert controls')
    window.__renameEcho=input
    return save`)
  if (!title) return false
  try {
    const { driverAsync } = await import('./phone')
    // The alert owns a native field. Key labels depend on shift and the active keyboard.
    await driverAsync(['type', name, '--via', 'focus'])
    await driverAsync(['tap', '--label', title])
    const value = await run<string>(`
      const field=window.__renameEcho
      for(let i=0;i<100 && field.isConnected;i++)await new Promise(resolve=>setTimeout(resolve,50))
      if(field.isConnected)throw Error('Rename alert did not close')
      return field.value`)
    if (value !== name) throw Error('Unexpected submitted rename value: ' + value)
    return true
  } finally {
    await run('delete window.__renameEcho; return true')
  }
}
