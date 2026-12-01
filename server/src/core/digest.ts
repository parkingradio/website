import { createHash } from 'node:crypto'

// A short id made from `values`, e.g. what something is about, which is the same as long as they are: the first 32
// hexadecimal digits of the SHA-256 of their JSON. Changing how it's made changes every id made with it, e.g. those that
// conflicts' approvals are kept by (see calendar/approvals.ts).
export function digest(values: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 32)
}
