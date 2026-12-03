import { useEffect, useState } from 'preact/hooks'
import { segmentOutbox } from './outbox'
import type { QueueStats } from './uploadQueue'

/** Live count/bytes of meeting audio segments still waiting to be uploaded. */
export function useOutboxStats(): QueueStats {
  const [stats, setStats] = useState<QueueStats>(() => segmentOutbox.getStats())
  useEffect(() => {
    setStats(segmentOutbox.getStats())
    return segmentOutbox.subscribe(setStats)
  }, [])
  return stats
}
