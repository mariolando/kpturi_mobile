import { BatteryCharging } from 'lucide-react'
import { KpturiRecorder } from '../plugins/kpturiRecorder'
import { markBatteryAsked } from '../lib/background'

/** Asks once to leave battery optimization so the app keeps working with the screen off. */
export function BatteryPrompt({ onClose }: { onClose: () => void }) {
  const done = () => { markBatteryAsked(); onClose() }
  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Funcionar em segundo plano">
      <div className="sheet glass app-settings">
        <div className="sheet-head">
          <h2><BatteryCharging size={20} /> Funcionar com a tela bloqueada</h2>
        </div>
        <p>
          Para o KPTURI continuar ouvindo, gravando e enviando o áudio com a tela bloqueada, permita que ele funcione
          sem restrição de bateria.
        </p>
        <p className="hint-text">
          Em celulares Xiaomi, Samsung e Motorola, confira também em Configurações → Apps → KPTURI Assistente:
          "Inicialização automática" ligada e Bateria "Sem restrições".
        </p>
        <div className="app-settings-actions">
          <button type="button" onClick={() => { void KpturiRecorder.requestBatteryExemption(); done() }}>Permitir</button>
          <button type="button" onClick={() => { void KpturiRecorder.openAppSettings(); done() }}>Abrir configurações do app</button>
          <button type="button" className="danger" onClick={done}>Agora não</button>
        </div>
      </div>
    </div>
  )
}
