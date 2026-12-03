import { memo } from 'preact/compat'
import { useEffect, useState } from 'preact/hooks'

/** Owns its own 1s tick so the clock never re-renders the whole app. */
export const SessionTimer = memo(function SessionTimer({ startedAt }: { startedAt: number }) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)))
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [startedAt])
  return (
    <div className="timer" role="timer" aria-label="Tempo de sessão">
      {String(Math.floor(seconds / 60)).padStart(2, '0')}
      <span>:</span>
      {String(seconds % 60).padStart(2, '0')}
    </div>
  )
})
