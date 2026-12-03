import { useCallback, useLayoutEffect, useRef } from 'preact/hooks'

/** Returns a function with a stable identity that always calls the latest
 *  `fn`. Lets memoised children receive handlers defined inline in a parent
 *  without being re-rendered every time the parent renders. */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn)
  useLayoutEffect(() => {
    ref.current = fn
  })
  return useCallback((...args: A) => ref.current(...args), [])
}
