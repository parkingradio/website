// What the server's background tasks wait with: pauses between their runs, their work for a while, and a few things at
// a time.

// Waits `ms`, or until `signal` aborts, without keeping the process alive, e.g. between the reads of a background task.
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    timer.unref?.()
    signal.addEventListener('abort', done, { once: true })
    if (signal.aborted) done()
  })
}

// Waits for `promise`, which never fails, for up to `ms`: it goes on once the time is up, without anyone waiting for it.
export async function within(promise: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))
  try {
    await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

// Runs `task` on each of `items`, in order, at most `concurrency` at a time, without starting any once `signal` aborts.
export async function eachConcurrently<T>(items: readonly T[], concurrency: number, signal: AbortSignal, task: (item: T) => Promise<void>) {
  const queue = [...items]
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined && !signal.aborted; item = queue.shift()) await task(item)
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
}
