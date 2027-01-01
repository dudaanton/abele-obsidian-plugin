export function pictureCallMessages(state: string, source: string[], index: number) {
  const id = 'picture-' + state
  return [
    {
      id: id + '-intro',
      role: 'assistant',
      timestamp: 39 + index * 3,
      content: 'Sample picture sources.',
    },
    {
      id,
      role: 'tool-call',
      timestamp: 40 + index * 3,
      content: '',
      toolName: 'edit_image',
      toolParams: { source, prompt: 'Adjust the contrast' },
      toolStatus: state === 'failed' ? 'rejected' : 'approved',
      toolResult:
        state === 'running'
          ? undefined
          : state === 'failed'
            ? 'Image unavailable'
            : 'Sample picture saved',
    },
    {
      id: id + '-answer',
      role: 'assistant',
      timestamp: 41 + index * 3,
      content: 'Sample picture operation.',
    },
  ] as const
}
