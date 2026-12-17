async function readGallery(url: string, warm: boolean, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', priority: warm ? 'low' : 'auto',
  })
  if (signal.aborted || !response.ok) throw Error('catalog')
  return response.json()
}

export function createGalleryRequest<T>(accept: (id: string, body: unknown) => T) {
  const pending = new Map<string, Promise<T>>()
  return (id: string, url: string, warm = false): Promise<T> => {
    const waiting = pending.get(id)
    if (waiting) return waiting

    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(Error('catalog timeout'))
        controller.abort()
      }, 20_000)
    })
    // Bound both the response and its body. Only the winner may populate the
    // cache, even if a transport ignores abort and finishes after a retry.
    const work = Promise.race([readGallery(url, warm, controller.signal), timeout])
      .then(body => accept(id, body))
      .finally(() => { clearTimeout(timer); pending.delete(id) })
    pending.set(id, work)
    return work
  }
}
