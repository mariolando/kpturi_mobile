import { kpturiApi, type IngestMetadata } from './api'
import { IndexedDbStore, UploadQueue } from './uploadQueue'

/** App-wide outbox of meeting audio segments (see uploadQueue.ts). */
export const segmentOutbox = new UploadQueue<IngestMetadata>(
  new IndexedDbStore<IngestMetadata>(),
  (item) => kpturiApi.ingestSegment(item.metadata, item.blob),
  (metadata) => metadata.segment_id,
)

let started = false
/** Idempotent: loads leftovers from a previous run, retries on `online`. */
export function startSegmentOutbox(): void {
  if (started) return
  started = true
  window.addEventListener('online', () => segmentOutbox.retryNow())
  void segmentOutbox.start()
}
