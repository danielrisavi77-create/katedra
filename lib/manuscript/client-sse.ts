/** Model je stao na granici izlaza: ono sto je stiglo nije dovrsen odgovor. */
export const TRUNCATED_ANSWER_MESSAGE = 'AI odgovor je odrezan jer je dosegnuo najveću duljinu, pa nije prihvaćen kao dovršen. Pokušaj ponovno ili zatraži kraći tekst.'

/**
 * Tekst iz SSE odgovora /api/chat. `onEvent` dobiva okvire koji nisu tekst ni kraj (npr. potpisane presude probira,
 * `katedra_source_verdicts`); provider ih nikad ne šalje, samo ruta.
 */
export function createTextDeltaParser(onEvent?: (event: unknown) => void) {
  let pending = ''
  let truncated = false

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
        } else if (event?.type === 'katedra_truncated') {
          truncated = true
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
    /** True kad je ruta javila da je odgovor odrezan; pozivatelj ga ne smije prihvatiti kao dovrsen. */
    truncated: () => truncated,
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
