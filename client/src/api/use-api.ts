import { useEffect, useState } from 'react'
import { api } from './client'
import type { ParamsOption } from 'openapi-fetch'
import type { ApiError, Data, Init, InitParam, PathsWith } from './client'
import type { paths } from './schema'

export type Loaded<T> = { kind: 'loading' } | { kind: 'loaded'; value: T } | { kind: 'error'; message: string }

// `loaded`, with what `f` makes of its value once it's loaded, e.g. the list in what an endpoint answers.
export function mapLoaded<T, U>(loaded: Loaded<T>, f: (value: T) => U): Loaded<U> {
  return loaded.kind === 'loaded' ? { kind: 'loaded', value: f(loaded.value) } : loaded
}

// The value of `loaded` once it's loaded, or else null, while it loads or when it can't be.
export const loadedValue = <T>(loaded: Loaded<T>): T | null => (loaded.kind === 'loaded' ? loaded.value : null)

type Options<Path extends PathsWith<'get'>> = ParamsOption<paths[Path]['get']> & {
  // GETs it again whenever this changes, e.g. a counter, or an object that's replaced when it changes.
  version?: unknown
}

// GETs `path`, with the parameters it needs if it has any, e.g. `useApi('/api/admin/features')`, and again whenever the
// path, its parameters or `version` change.
export function useApi<Path extends PathsWith<'get'>>(
  path: Path,
  ...[options]: InitParam<Options<Path>>
): Loaded<Data<'get', Path> & { ok: true }> {
  const [loaded, setLoaded] = useState<Loaded<Data<'get', Path> & { ok: true }>>({ kind: 'loading' })
  // Compared by value, so that they can be written inline.
  const params = JSON.stringify(options?.params ?? {})
  const version = options?.version ?? 0

  useEffect(() => {
    let cancelled = false
    const init = [{ params: JSON.parse(params) }] as InitParam<Init<'get', Path>>
    api.GET(path, ...init).then((result) => {
      if (cancelled) return
      // TypeScript can't tell success from failure by `ok` in a type that depends on `Path`.
      const settled = result as { ok: true } | ApiError
      if (settled.ok) setLoaded({ kind: 'loaded', value: result as Data<'get', Path> & { ok: true } })
      else setLoaded({ kind: 'error', message: settled.error })
    })
    return () => {
      cancelled = true
    }
  }, [path, params, version])

  return loaded
}

// GETs `path`, which takes no parameters, then again `ms` after each answer, rather than every `ms`, so that a late answer
// never replaces a newer one, and right away once `show` is called. Gives the last value, which is kept when asking fails,
// and why that failed, until it works again. `show` replaces the value, e.g. with what a change of it answered, and drops
// the answer that's awaited, if any, which could be from before that.
export function usePolledApi<Path extends PathsWith<'get'>>(path: Path, ms: number) {
  type Value = Data<'get', Path> & { ok: true }
  const [shown, setShown] = useState<{ value?: Value; error?: string }>({})
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function ask() {
      const result = await api.GET(path, ...([] as unknown as InitParam<Init<'get', Path>>))
      if (stopped) return
      // As in `useApi`.
      const settled = result as { ok: true } | ApiError
      setShown((shown) => (settled.ok ? { value: result as Value } : { ...shown, error: settled.error }))
      timer = setTimeout(ask, ms)
    }

    ask()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [path, ms, version])

  return {
    ...shown,
    show(value: Value) {
      setShown({ value })
      setVersion((version) => version + 1)
    },
  }
}
