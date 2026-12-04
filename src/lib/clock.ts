import { ClockSync } from './clockSync'
import { BASE_URL } from './config'

/** This phone's clock vs the server (sent with every recorded segment). */
export const clock = new ClockSync({
  fetchServerMs: async () => {
    const res = await fetch(`${BASE_URL}/time`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()).server_time_ms as number
  },
})
