interface GithubPhoneWorkspace {
  changeLayout(layout: unknown): Promise<unknown> | unknown
  getLeavesOfType(type: string): Array<{ detach(): void }>
  requestSaveLayout: { run(): Promise<unknown> | unknown }
}

/** Restore the original phone layout, then remove tabs opened by this test before saving it. */
export async function restoreGithubPhoneWorkspace(
  workspace: GithubPhoneWorkspace,
  layout: unknown
): Promise<void> {
  try {
    if (layout) await workspace.changeLayout(layout)
  } finally {
    for (const leaf of workspace.getLeavesOfType('abele-github')) leaf.detach()
    await workspace.requestSaveLayout.run()
  }
}
