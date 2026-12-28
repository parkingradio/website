// Has work done one at a time, in the order it's asked for: what it returns runs `work` once everything it was asked to
// run before is done, whether that succeeded or failed. Work that waits for other work in the same turns waits for good.
export function turns(): <T>(work: () => Promise<T>) => Promise<T> {
  // Settles once the last work asked for is done, without its result, which it would otherwise keep.
  let queue: Promise<void> = Promise.resolve()
  return (work) => {
    const turn = queue.then(work)
    queue = turn.then(() => {}, () => {})
    return turn
  }
}
