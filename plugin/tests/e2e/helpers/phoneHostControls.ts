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
  const found = JSON.parse(await driverAsync(['exists', ...target]))
  if (!found.exists) throw Error('Native view action is missing: ' + title)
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
  await driverAsync(['type', text, '--via', 'keys'])
  await run(`${search}
    await waitFor(()=>current()?.inputEl?.value===${JSON.stringify(text)})
    return true`)
  return true
}
