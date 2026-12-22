import type { FastifyBaseLogger } from 'fastify'
import { withoutValues } from '../api/errors.js'

// For `process.on('uncaughtException')`, which Node also calls for unhandled rejections: logs the crash as an error,
// at `fatal`, rather than Node printing its stack, which isn't a line of the log, then exits as Node would have. The
// logger writes the line before the process exits.
export function logCrash(log: FastifyBaseLogger, exit: (code: number) => void = (code) => process.exit(code)) {
  return (error: unknown, origin: NodeJS.UncaughtExceptionOrigin) => {
    log.fatal({ err: withoutValues(error), origin }, 'The server crashed')
    exit(1)
  }
}
