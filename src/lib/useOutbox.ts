import { useEffect, useState } from 'preact/hooks'
import { segmentOutbox } from './outbox'
import { audioQueue } from './queues'
import type { QueueStats } from './uploadQueue'

/**
 * Live count/bytes of meeting audio still waiting to be uploaded: segments
 * recorded natively (disk queue) plus browser-recorded ones (IndexedDB).
 */
export function useOutboxStats(): QueueStats {
  const [web, setWeb] = useState<QueueStats>(() => segmentOutbox.getStats())
  const [disk, setDisk] = useState(0)
  useEffect(() => {
    setWeb(segmentOutbox.getStats())
    void audioQueue.pending().then(setDisk)
    const offWeb = segmentOutbox.subscribe(setWeb)
    const offDisk = audioQueue.onChange(setDisk)
    return () => { offWeb(); offDisk() }
  }, [])
  return { count: web.count + disk, bytes: web.bytes }
}
