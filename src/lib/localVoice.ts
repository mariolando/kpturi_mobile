/**
 * Offline speech recognition in the browser (Vosk compiled to WASM, package
 * `vosk-browser`) for the wake word and the short voice commands — no server
 * round-trip. Fed from the microphone stream the app already holds open
 * (useMicLevel), downsampled to 16 kHz on the main thread and decoded in the
 * library's Web Worker with a *restricted grammar* (a few dozen phrases plus
 * "[unk]"), which keeps the decoder cheap on the totem's old CPU.
 *
 * Model: `vosk-model-small-pt-0.3` (Apache-2.0, alphacephei.com), served
 * locally from `public/models/` — no CDN at runtime:
 *   vosk-model-small-pt-0.3.tar.gz     ~31 MB (52 MB unpacked; cached by the
 *                                       worker in IndexedDB after the 1st load)
 *   vosk-model-small-pt-0.3.words.txt  ~0.9 MB (model vocabulary, read here
 *                                       to keep grammar words the model knows)
 *
 * Turning it off (falls back to the server-only flow, exactly as before):
 *   - build time: VITE_KPTURI_LOCAL_VOICE=off
 *   - on the totem: localStorage.setItem('kpturi.localVoice', 'off') + reload
 *   - per URL: ?localVoice=off
 */

import type { KaldiRecognizer, Model } from 'vosk-browser'
import { pageHidden } from './background'

export type LocalVoiceStatus = 'disabled' | 'idle' | 'loading' | 'ready' | 'failed'

export type LocalResult = {
  text: string
  final: boolean
  /** Lowest word confidence of a final result (1 for partials). */
  confidence: number
  at: number
  /** performance.now() of the start / last frame of the current utterance. */
  speechStartAt: number
  speechEndAt: number
}

const MODEL_NAME = 'vosk-model-small-pt-0.3'
const TARGET_RATE = 16000
const LOAD_TIMEOUT_MS = 180_000
/** Slower than this on the first audio → the phone can't run Vosk well: use the server. */
export const FIRST_INFERENCE_MAX_MS = 1500

export function localVoiceEnabled(): boolean {
  const env = String(import.meta.env.VITE_KPTURI_LOCAL_VOICE ?? '').toLowerCase()
  if (['off', '0', 'false', 'no'].includes(env)) return false
  try {
    const param = new URLSearchParams(window.location.search).get('localVoice')
    if (param && ['off', '0', 'false', 'no'].includes(param.toLowerCase())) return false
    const stored = window.localStorage.getItem('kpturi.localVoice')
    if (stored && ['off', '0', 'false', 'no'].includes(stored.toLowerCase())) return false
  } catch {
    // Storage unavailable — keep the default (enabled).
  }
  return typeof WebAssembly === 'object' && typeof Worker === 'function'
}

function modelUrl(file: string): string {
  // The library's worker runs from a blob: URL — it needs an absolute URL.
  return new URL(`${import.meta.env.BASE_URL}models/${file}`, window.location.href).toString()
}

export class LocalVoiceEngine {
  status: LocalVoiceStatus = 'idle'
  vocab: ReadonlySet<string> | null = null

  private model: Model | null = null
  private rec: KaldiRecognizer | null = null
  private grammarKey = ''
  private active = false
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private proc: ScriptProcessorNode | null = null
  private sink: GainNode | null = null
  private connected = false
  private statusListeners = new Set<(s: LocalVoiceStatus) => void>()
  private resultListeners = new Set<(r: LocalResult) => void>()
  private flushWaiter: ((r: LocalResult | null) => void) | null = null
  private finals: LocalResult[] = []
  private vadRms = 0.015
  private speechStartAt = 0
  private lastSpeechAt = 0
  private firstFedAt = 0
  private inferenceChecked = false

  onStatus(cb: (s: LocalVoiceStatus) => void): () => void {
    this.statusListeners.add(cb)
    return () => this.statusListeners.delete(cb)
  }

  onResult(cb: (r: LocalResult) => void): () => void {
    this.resultListeners.add(cb)
    return () => this.resultListeners.delete(cb)
  }

  private setStatus(status: LocalVoiceStatus) {
    this.status = status
    for (const cb of this.statusListeners) cb(status)
  }

  get ready(): boolean {
    return this.status === 'ready'
  }

  /** First audio handed to the recognizer (starts the latency check). */
  markFed(now = performance.now()) {
    if (!this.firstFedAt && !this.inferenceChecked) this.firstFedAt = now
  }

  /** First answer from the recognizer: too slow → fall back to the server. */
  markAnswered(now = performance.now()) {
    if (this.inferenceChecked || !this.firstFedAt) return
    this.inferenceChecked = true
    const ms = now - this.firstFedAt
    if (ms > FIRST_INFERENCE_MAX_MS) {
      console.warn(`[LOCAL-VOICE] primeira inferência levou ${Math.round(ms)} ms — usando o servidor`)
      this.setActive(false)
      this.model?.terminate()
      this.model = null
      this.setStatus('failed')
    }
  }

  setVadThreshold(rms: number) {
    if (rms > 0) this.vadRms = rms
  }

  /** Downloads/initializes the model in the background (idempotent). */
  async load(): Promise<void> {
    if (this.status !== 'idle') return
    if (!localVoiceEnabled()) {
      this.setStatus('disabled')
      return
    }
    this.setStatus('loading')
    const t0 = performance.now()
    try {
      const [{ Model: VoskModel }, vocab] = await Promise.all([
        import('vosk-browser'),
        fetch(modelUrl(`${MODEL_NAME}.words.txt`)).then(async (r) => {
          if (!r.ok) throw new Error(`vocabulary HTTP ${r.status}`)
          return new Set((await r.text()).split('\n').map((w) => w.trim()).filter(Boolean))
        }),
      ])
      this.vocab = vocab
      const model = new VoskModel(modelUrl(`${MODEL_NAME}.tar.gz`), -1)
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('model load timeout')), LOAD_TIMEOUT_MS)
        model.on('load', (msg) => {
          window.clearTimeout(timer)
          if ('result' in msg && msg.result) resolve()
          else reject(new Error('model load failed'))
        })
        model.on('error', (msg) => {
          window.clearTimeout(timer)
          reject(new Error('error' in msg ? msg.error : 'model error'))
        })
      }).catch((error) => {
        model.terminate()
        throw error
      })
      this.model = model
      console.info(`[LOCAL-VOICE] modelo ${MODEL_NAME} pronto em ${Math.round(performance.now() - t0)} ms`)
      this.setStatus('ready')
    } catch (error) {
      console.warn('[LOCAL-VOICE] reconhecimento local indisponível — usando só o servidor', error)
      this.model = null
      this.setStatus('failed')
    }
  }

  /** Uses the app's already-open mic stream/AudioContext (idempotent). */
  attach(stream: MediaStream | null, ctx: AudioContext | null) {
    if (stream === this.stream && ctx === this.ctx) return
    this.detach()
    if (!stream || !ctx || ctx.state === 'closed') return
    this.stream = stream
    this.ctx = ctx
    const proc = ctx.createScriptProcessor(4096, 1, 1)
    proc.onaudioprocess = (e) => this.handleAudio(e.inputBuffer)
    // ScriptProcessor only runs when connected to the graph; a muted gain
    // keeps it out of the speakers.
    const sink = ctx.createGain()
    sink.gain.value = 0
    proc.connect(sink)
    sink.connect(ctx.destination)
    this.source = ctx.createMediaStreamSource(stream)
    this.proc = proc
    this.sink = sink
    this.syncConnection()
  }

  get attached(): boolean {
    return Boolean(this.proc && this.stream?.getAudioTracks().some((t) => t.readyState === 'live'))
  }

  private detach() {
    this.connected = false
    this.source?.disconnect()
    this.proc?.disconnect()
    this.sink?.disconnect()
    if (this.proc) this.proc.onaudioprocess = null
    this.source = null
    this.proc = null
    this.sink = null
    this.stream = null
    this.ctx = null
  }

  /**
   * Single recognizer; recreated only when the phrase list changes (wake ↔
   * command grammar, or the portal changed the wake word) or when it is
   * (re)activated, which also clears any half-heard utterance.
   */
  setGrammar(phrases: string[]) {
    const key = JSON.stringify(phrases)
    if (key === this.grammarKey && this.rec) return
    this.grammarKey = key
    if (this.active) this.resetRecognizer()
  }

  setActive(active: boolean) {
    if (active === this.active) return
    this.active = active
    if (active) this.resetRecognizer()
    else this.dropRecognizer()
    this.syncConnection()
  }

  private syncConnection() {
    const want = this.active && Boolean(this.rec)
    if (!this.source || !this.proc) return
    if (want && !this.connected) {
      this.source.connect(this.proc)
      this.connected = true
      if (this.ctx?.state === 'suspended' && !pageHidden()) this.ctx.resume().catch(() => {})
    } else if (!want && this.connected) {
      this.source.disconnect()
      this.connected = false
    }
  }

  private dropRecognizer() {
    const rec = this.rec
    this.rec = null
    this.finals = []
    this.resolveFlush(null)
    if (rec) {
      try {
        rec.remove()
      } catch {
        // Worker already gone.
      }
    }
  }

  private resetRecognizer() {
    this.dropRecognizer()
    if (!this.model || !this.grammarKey) return
    let rec: KaldiRecognizer
    try {
      rec = new this.model.KaldiRecognizer(TARGET_RATE, this.grammarKey)
    } catch (error) {
      console.warn('[LOCAL-VOICE] falha ao criar o reconhecedor', error)
      this.setStatus('failed')
      return
    }
    rec.setWords(true)
    rec.on('partialresult', (msg) => {
      if (rec !== this.rec || msg.event !== 'partialresult') return
      this.markAnswered()
      const text = msg.result.partial?.trim() ?? ''
      if (text) this.emit({ text, final: false, confidence: 1 })
    })
    rec.on('result', (msg) => {
      if (rec !== this.rec || msg.event !== 'result') return
      this.markAnswered()
      const words = msg.result.result ?? []
      const confidence = words.length ? Math.min(...words.map((w) => w.conf)) : 0
      const result = this.makeResult(msg.result.text?.trim() ?? '', true, confidence)
      if (result.text) this.finals.push(result)
      this.resolveFlush(result)
      if (result.text) for (const cb of this.resultListeners) cb(result)
    })
    rec.on('error', (msg) => {
      if (rec !== this.rec) return
      console.warn('[LOCAL-VOICE] erro no reconhecedor', 'error' in msg ? msg.error : msg)
    })
    this.rec = rec
    this.syncConnection()
  }

  private makeResult(text: string, final: boolean, confidence: number): LocalResult {
    return { text, final, confidence, at: performance.now(), speechStartAt: this.speechStartAt, speechEndAt: this.lastSpeechAt }
  }

  private emit(partial: { text: string; final: boolean; confidence: number }) {
    const result = this.makeResult(partial.text, partial.final, partial.confidence)
    for (const cb of this.resultListeners) cb(result)
  }

  private resolveFlush(result: LocalResult | null) {
    const waiter = this.flushWaiter
    this.flushWaiter = null
    waiter?.(result)
  }

  /** Final results gathered since the last call (one utterance window). */
  takeFinals(): LocalResult[] {
    const out = this.finals
    this.finals = []
    return out
  }

  /** Forces the recognizer to close the current utterance and returns its
   *  final result (null on timeout / nothing pending). */
  flush(timeoutMs = 400): Promise<LocalResult | null> {
    const rec = this.rec
    if (!rec || !this.active) return Promise.resolve(null)
    this.resolveFlush(null)
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        if (this.flushWaiter === done) this.flushWaiter = null
        resolve(null)
      }, timeoutMs)
      const done = (r: LocalResult | null) => {
        window.clearTimeout(timer)
        resolve(r)
      }
      this.flushWaiter = done
      rec.retrieveFinalResult()
    })
  }

  private handleAudio(buffer: AudioBuffer) {
    const rec = this.rec
    if (!rec || !this.active || pageHidden()) return
    const input = buffer.getChannelData(0)
    const rate = buffer.sampleRate
    let sum = 0
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i]
    const rms = Math.sqrt(sum / input.length)
    const now = performance.now()
    if (rms > this.vadRms) {
      if (now - this.lastSpeechAt > 700) this.speechStartAt = now - (input.length / rate) * 1000
      this.lastSpeechAt = now
    }
    let out: Float32Array
    if (rate === TARGET_RATE) {
      out = new Float32Array(input)
    } else {
      // Box-filter decimation to 16 kHz: cheap and good enough for ASR.
      const ratio = rate / TARGET_RATE
      const len = Math.floor(input.length / ratio)
      out = new Float32Array(len)
      for (let i = 0; i < len; i++) {
        const start = Math.floor(i * ratio)
        const end = Math.min(input.length, Math.floor((i + 1) * ratio))
        let acc = 0
        for (let j = start; j < end; j++) acc += input[j]
        out[i] = acc / Math.max(1, end - start)
      }
    }
    try {
      this.markFed()
      rec.acceptWaveformFloat(out, TARGET_RATE)
    } catch (error) {
      console.warn('[LOCAL-VOICE] acceptWaveform falhou', error)
    }
  }

  dispose() {
    this.setActive(false)
    this.detach()
    this.model?.terminate()
    this.model = null
  }
}
