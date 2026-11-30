// What the browser remembers for the next visits, e.g. the player's volume. Storage can be unavailable, e.g. in a private
// window: what's remembered is then only forgotten.

/** What the browser remembers under `key`, as `read` makes it out, or null when it's nothing `read` takes. */
export function recall<T>(key: string, read: (saved: unknown) => T | null): T | null {
  try {
    return read(JSON.parse(localStorage.getItem(key) ?? 'null'))
  } catch {
    return null
  }
}

export function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // It's only forgotten.
  }
}
