import { expect, it } from 'vitest'
import {
  isOwnedRecurrenceFixture,
  isOwnedTextCommentsSource,
  textCommentsFixtureSource,
} from '../e2e/helpers/ownedPhoneFixtures'

it('recognizes a crashed text comment fixture from its source, including comment anchors', () => {
  expect(textCommentsFixtureSource).toBe('A **sample passage** and another sentence.')
  expect(isOwnedTextCommentsSource('A **sample passage** and another sentence.')).toBe(true)
  expect(isOwnedTextCommentsSource('A **sample %%c:abc123%%passage** and another sentence.')).toBe(
    true
  )
  expect(
    isOwnedTextCommentsSource(
      'A **sample passage** and another sentence.\n%%abele-e2e:text-comments%%'
    )
  ).toBe(true)
  expect(isOwnedTextCommentsSource('A different note')).toBe(false)
})

it('recognizes a marked partial recurrence fixture without a completed setup', () => {
  expect(
    isOwnedRecurrenceFixture(
      'Sample recurrence probe',
      ['Sample recurrence probe'],
      [
        {
          path: 'Sample recurrence probe/.abele-e2e-task-recurrence',
          content: 'abele-e2e-task-recurrence:v1',
        },
      ]
    )
  ).toBe(true)
})

it('recognizes only the exact legacy recurrence fixture shape', () => {
  const root = 'Sample recurrence probe'
  const files = [
    {
      path: root + '/Sample header weekly 2028-01-03.md',
      content:
        '---\ntype: task\nrecurrence: every 2 weeks on Monday\nlabels: [sample]\n---\nSample header weekly',
    },
    {
      path: root + '/Card weekly.md',
      content:
        'Sample card host\n\n- [ ] [[Sample recurrence probe/Sample card weekly 2028-01-03]]\n\nEnd of sample.\n',
    },
  ]
  expect(isOwnedRecurrenceFixture(root, [root, root + '/Next'], files)).toBe(true)
  expect(
    isOwnedRecurrenceFixture(
      root,
      [root, root + '/Next'],
      files.map((file) => ({ ...file, content: file.content.replace('- [ ] [[', '- [x] [[') }))
    )
  ).toBe(true)
  expect(
    isOwnedRecurrenceFixture(
      root,
      [root, root + '/Next'],
      [...files, { path: root + '/personal.md', content: 'keep' }]
    )
  ).toBe(false)
  expect(isOwnedRecurrenceFixture(root, [root], files)).toBe(false)
})
