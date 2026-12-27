type Run = <T>(body: string) => T | Promise<T>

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
  const target = ['--label', title]
  // A dismissed native picker can still own the header after its result was delivered.
  const start = Date.now()
  const find = async (label: string) =>
    JSON.parse(await driverAsync(['exists', '--label', label])) as {
      exists: boolean
      frame?: number[]
    }
  let overflow = false
  let at = ''
  for (;;) {
    // A menu still opening moves its rows: a tap on the way lands on the neighbour.
    const found = await find(title)
    const frame = JSON.stringify(found.frame)
    if (found.exists && frame === at) break
    at = found.exists ? frame : ''
    if (Date.now() >= start + (overflow ? 10_000 : 5000))
      throw Error(
        found.exists
          ? 'Native view action does not stand still: ' + title
          : 'Native view action is missing: ' + title
      )
    // Actions that do not fit the bar are folded by the system behind its own button.
    if (!found.exists && !overflow && Date.now() >= start + 1500 && (await find('More')).exists) {
      await driverAsync(['tap', '--label', 'More'])
      overflow = true
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  await driverAsync(['tap', ...target])
  return true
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
