/**
 * Wraps `load` so that its outcome, successful or not, is reused until the time `expiresAt` returns for it,
 * in milliseconds since the epoch. Calls made while `load` is in flight share it rather than starting their
 * own, until it's invalidated. `forget(result)` drops the outcome if it's still `result`, so that the next call
 * loads anew. Callers that find out about a bad outcome at the same time thus only cause one new load.
 * `invalidate()` drops whatever is kept, a load in flight included, whose callers still get its outcome, so
 * that the next call loads anew, e.g. once what's loaded is known to have changed.
 * `initial`, if given, is used as if it had just been loaded.
 */
export function cached<T>(
  load: () => Promise<T>,
  expiresAt: (outcome: PromiseSettledResult<T>, startedAt: number) => number,
  initial?: { value: T },
): { (): Promise<T>; forget(result: Promise<T>): void; invalidate(): void } {
  let entry: { result: Promise<T>; expiresAt: number } | null = initial
    ? { result: Promise.resolve(initial.value), expiresAt: expiresAt({ status: 'fulfilled', value: initial.value }, Date.now()) }
    : null

  function get(): Promise<T> {
    if (entry && Date.now() < entry.expiresAt) return entry.result
    const startedAt = Date.now()
    const current = { result: load(), expiresAt: Infinity }
    current.result.then(
      (value) => {
        current.expiresAt = expiresAt({ status: 'fulfilled', value }, startedAt)
      },
      (reason: unknown) => {
        current.expiresAt = expiresAt({ status: 'rejected', reason }, startedAt)
      },
    )
    entry = current
    return current.result
  }

  return Object.assign(get, {
    forget(result: Promise<T>) {
      if (entry?.result === result) entry = null
    },
    invalidate() {
      entry = null
    },
  })
}

/**
 * Like `cached`, for what's loaded through a key, e.g. credentials: the outcome is kept for the key it was loaded through,
 * and another key, as `same` tells them apart, loads anew, dropping what was kept for the one before. A key that's the
 * same as the one before replaces it, for the loads that follow, e.g. credentials entered again, with a client of their
 * own.
 */
export function cachedFor<K, T>(
  load: (key: K) => Promise<T>,
  same: (a: K, b: K) => boolean,
  expiresAt: (outcome: PromiseSettledResult<T>, startedAt: number) => number,
): (key: K) => Promise<T> {
  let last: { key: K; get: () => Promise<T> } | null = null
  return (key) => {
    if (last && same(last.key, key)) {
      last.key = key
    } else {
      const entry: { key: K; get: () => Promise<T> } = { key, get: cached(() => load(entry.key), expiresAt) }
      last = entry
    }
    return last.get()
  }
}
