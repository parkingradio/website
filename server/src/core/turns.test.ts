import { describe, expect, it } from 'vitest'
import { turns } from './turns.js'

describe('turns', () => {
  it('runs work one at a time, in order, and goes on after some that failed', async () => {
    const inTurn = turns()
    const steps: string[] = []
    const work = (name: string, error?: Error) => async () => {
      steps.push(`${name} starts`)
      await Promise.resolve()
      steps.push(`${name} ends`)
      if (error) throw error
      return name
    }

    const [first, second] = await Promise.allSettled([inTurn(work('first', new Error('failed'))), inTurn(work('second'))])

    expect(steps).toEqual(['first starts', 'first ends', 'second starts', 'second ends'])
    expect(first).toMatchObject({ status: 'rejected', reason: new Error('failed') })
    expect(second).toEqual({ status: 'fulfilled', value: 'second' })
  })
})
