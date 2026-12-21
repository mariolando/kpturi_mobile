import { useState } from 'preact/hooks'
import { Users, X } from 'lucide-react'
import { lastSharedCount, saveSharedCount, SHARED_MAX, SHARED_MIN } from '../lib/externalMic'

/** Meeting on an external mono receiver: how many people speak on that one mic? */
export function SharedMicSheet({ inputName, onDone }: { inputName: string; onDone: (answer: { people: number; names: string[] } | null) => void }) {
  const [people, setPeople] = useState(() => lastSharedCount(inputName))
  const [names, setNames] = useState<string[]>([])
  const counts = Array.from({ length: SHARED_MAX }, (_, i) => i + 1)

  const confirm = () => {
    if (people >= SHARED_MIN) saveSharedCount(inputName, people)
    onDone(people >= SHARED_MIN ? { people, names: names.slice(0, people) } : null)
  }

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Pessoas no microfone">
      <div className="sheet glass mic-check">
        <div className="sheet-head">
          <h2><Users size={20} /> Quantas pessoas vão falar neste microfone?</h2>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={() => onDone(null)}><X size={20} /></button>
        </div>
        <p>{inputName || 'Microfone externo'} · 1 canal. O servidor separa as vozes depois.</p>
        <div className="chip-row">
          {counts.map((n) => (
            <button key={n} type="button" className={`chip${n === people ? ' active' : ''}`} aria-pressed={n === people} onClick={() => setPeople(n)}>{n}</button>
          ))}
        </div>
        {people >= SHARED_MIN && (
          <div className="shared-names">
            {Array.from({ length: people }, (_, i) => (
              <input
                key={i}
                type="text"
                placeholder={`Nome da pessoa ${i + 1} (opcional)`}
                value={names[i] ?? ''}
                onInput={(e) => setNames((prev) => { const next = [...prev]; next[i] = (e.target as HTMLInputElement).value; return next })}
              />
            ))}
          </div>
        )}
        <button type="button" className="primary-button" onClick={confirm}>Começar</button>
      </div>
    </div>
  )
}
