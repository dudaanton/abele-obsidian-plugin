import { expect, it, vi } from 'vitest'
import { restoreGithubPhoneWorkspace } from '../e2e/helpers/githubPhoneCleanup'

it('closes every GitHub leaf after restoring the phone layout and before saving it', async () => {
  const events: string[] = []
  const leaves = [1, 2].map((id) => ({ detach: vi.fn(() => events.push(`detach ${id}`)) }))
  const workspace = {
    changeLayout: vi.fn(async () => {
      events.push('restore')
    }),
    getLeavesOfType: vi.fn(() => leaves),
    requestSaveLayout: {
      run: vi.fn(async () => {
        events.push('save')
      }),
    },
  }

  await restoreGithubPhoneWorkspace(workspace, { main: 'original' })

  expect(events).toEqual(['restore', 'detach 1', 'detach 2', 'save'])
  expect(workspace.getLeavesOfType).toHaveBeenCalledWith('abele-github')
})

it('still closes and saves GitHub leaves if restoring the layout fails', async () => {
  const events: string[] = []
  const workspace = {
    changeLayout: vi.fn(async () => {
      throw new Error('restore failed')
    }),
    getLeavesOfType: vi.fn(() => [
      {
        detach: () => {
          events.push('detach')
        },
      },
    ]),
    requestSaveLayout: {
      run: vi.fn(async () => {
        events.push('save')
      }),
    },
  }

  await expect(restoreGithubPhoneWorkspace(workspace, {})).rejects.toThrow('restore failed')
  expect(events).toEqual(['detach', 'save'])
})
