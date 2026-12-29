import type { z } from 'zod'

// Thrown when what's sent isn't valid: a profile, who applies, a session's fields or an image, hence its place in api.
// Its message says what's wrong, in French where artists see it. `path` is where, when it's about one of the fields.
export class InvalidProfile extends Error {
  path: PropertyKey[]

  constructor(message: string, path: PropertyKey[] = []) {
    super(message)
    this.path = path
  }
}

// Checks what's sent, e.g. a profile or a session's fields, against `schema`, and returns what's kept of it. Throws an
// InvalidProfile, saying what's wrong with the first field that's wrong, otherwise.
export function validateProfile<Schema extends z.ZodType>(sent: unknown, schema: Schema): z.output<Schema> {
  const result = schema.safeParse(sent)
  if (!result.success) throw new InvalidProfile(result.error.issues[0].message, result.error.issues[0].path)
  return result.data
}
