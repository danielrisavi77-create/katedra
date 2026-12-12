/**
 * Tekst iz SSE odgovora /api/chat. `onEvent` dobiva okvire koji nisu tekst ni kraj (npr. potpisane presude probira,
 * `katedra_source_verdicts`); provider ih nikad ne šalje, samo ruta.
 */
export function createTextDeltaParser(onEvent?: (event: unknown) => void) {
  let pending = ''

  const parseCompleteLines = (flush = false): string => {
    const normalized = pending.replace(/\r\n/g, '\n')
    const lines = normalized.split('\n')
    pending = flush ? '' : lines.pop() || ''
    let text = ''
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const value = line.slice(5).trim()
      if (!value || value === '[DONE]') continue
      try {
        const event = JSON.parse(value)
        if (event?.type === 'content_block_delta' && typeof event?.delta?.text === 'string') {
          text += event.delta.text
        } else if (onEvent && typeof event?.type === 'string' && event.type.startsWith('katedra_')) {
          onEvent(event)
        }
      } catch {
        // Invalid provider events are ignored; a valid text response or the
        // route status remains the user-visible success/error authority.
      }
    }
    return text
  }

  return {
    push(chunk: string): string {
      pending += chunk
      return parseCompleteLines(false)
    },
    flush(): string {
      pending += '\n'
      return parseCompleteLines(true)
    },
  }
}
