import { memo } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { RefObject } from 'preact'
import { ArrowRight, Mic, MicOff } from 'lucide-react'
import { VoiceOrb, type OrbMode } from './VoiceOrb'

export type Message = { role: 'assistant' | 'user'; text: string }

export const ConversationPanel = memo(function ConversationPanel({
  messages,
  interpreting,
  speaking,
  listening,
  muted,
  orbMode,
  levelRef,
  lowPerf,
  onToggleMuted,
  onSubmit,
}: {
  messages: Message[]
  interpreting: boolean
  speaking: boolean
  listening: boolean
  muted: boolean
  orbMode: OrbMode
  levelRef: RefObject<number>
  lowPerf: boolean
  onToggleMuted: () => void
  onSubmit: (text: string) => void
}) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const [input, setInput] = useState('')

  // Pin the list to the newest message. Direct scrollTop (no smooth scroll,
  // no ancestor scrolling) is much cheaper than scrollIntoView on a Pi.
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, interpreting])

  const state = interpreting ? 'thinking' : speaking ? 'speaking' : muted ? 'muted' : listening ? 'listening' : 'ready'
  const stateText =
    state === 'thinking'
      ? 'Pensando…'
      : state === 'speaking'
        ? 'Respondendo…'
        : state === 'muted'
          ? 'Microfone pausado'
          : state === 'listening'
            ? 'Ouvindo…'
            : 'Pronta para ajudar'
  const hint =
    state === 'thinking'
      ? 'Preenchendo o resumo da sessão'
      : state === 'speaking'
        ? 'Assistente KPTURI'
        : state === 'muted'
          ? 'Toque em “Reativar” para voltar a ouvir'
          : 'Fale naturalmente ou digite abaixo'

  return (
    <div className="glass conversation-panel">
      <div className={`voice-band ${state}`}>
        <div className="voice-band-orb">
          <VoiceOrb levelRef={levelRef} mode={orbMode} lowPerf={lowPerf} variant="mini" />
        </div>
        <div className="voice-band-text">
          <small>{hint}</small>
          <h2 key={state} className={`status-text ${state}`} role="status" aria-live="polite">{stateText}</h2>
        </div>
        <button type="button" className={`mic-toggle ${muted ? 'muted' : ''}`} onClick={onToggleMuted}>
          {muted ? <MicOff size={20} /> : <Mic size={20} />}
          <span>{muted ? 'Reativar' : 'Pausar mic'}</span>
        </button>
      </div>

      <div className="messages" ref={listRef}>
        {messages.map((message, index) => (
          <div key={index} className={`message ${message.role}`}>{message.text}</div>
        ))}
        {interpreting && (
          <div className="message assistant typing" aria-label="Interpretando">
            <span /><span /><span />
          </div>
        )}
      </div>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          const text = input.trim()
          if (!text || interpreting) return
          setInput('')
          onSubmit(text)
        }}
      >
        <input value={input} onInput={(e) => setInput(e.currentTarget.value)} placeholder="Digite ou fale o que deseja fazer..." enterKeyHint="send" inputMode="text" autoCapitalize="sentences" />
        <button type="submit" disabled={interpreting} aria-label="Enviar"><ArrowRight size={24} /></button>
      </form>
    </div>
  )
})
