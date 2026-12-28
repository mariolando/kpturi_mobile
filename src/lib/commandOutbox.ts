/**
 * Commands that must reach the server even if the network is down when the
 * user acts (e.g. "encerrar"). Kept in localStorage and retried with the same
 * backoff as the audio queue. pause/resume are local recorder actions: they
 * are recorded for the log but have no server call.
 */
import { backoffDelay } from './diskQueue'

export type Command = { kind: 'end' | 'pause' | 'resume'; session_id: string; at: string; answered?: boolean }

const KEY = 'kpturi.command_outbox'

type Options = {
  send: (cmd: Command) => Promise<Response>
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export class CommandOutbox {
  private attempts = 0
  private timer: unknown = null
  private flushing: Promise<void> | null = null
  private readonly opts: Required<Options>

  constructor(opts: Options) {
    this.opts = {
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      ...opts,
    }
  }

  private read(): Command[] {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '[]') as Command[]
    } catch {
      return []
    }
  }

  private write(list: Command[]): void {
    localStorage.setItem(KEY, JSON.stringify(list))
  }

  pending(): number {
    return this.read().length
  }

  async push(cmd: Command): Promise<void> {
    this.write([...this.read(), cmd])
    await this.flush()
  }

  flush(): Promise<void> {
    if (this.timer !== null) this.opts.clearTimer(this.timer)
    this.timer = null
    this.flushing ??= this.drain().finally(() => { this.flushing = null })
    return this.flushing
  }

  private async drain(): Promise<void> {
    for (;;) {
      const list = this.read()
      if (!list.length) return
      const [cmd, ...rest] = list
      let retry = false
      if (cmd.kind === 'end') {
        try {
          const res = await this.opts.send(cmd)
          retry = res.status >= 500 || res.status === 401 || res.status === 408 || res.status === 429
        } catch {
          retry = true
        }
      }
      if (retry) {
        this.attempts += 1
        this.timer = this.opts.setTimer(() => { this.timer = null; void this.flush() }, backoffDelay(this.attempts))
        return
      }
      this.attempts = 0
      this.write(rest)
    }
  }
}
