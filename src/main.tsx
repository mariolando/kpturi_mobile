import { createRoot } from 'preact/compat/client'
import './index.css'
import { Root } from './Root.tsx'

// Note: StrictMode is intentionally not used here. In development it
// double-invokes effects (mount -> cleanup -> mount), which causes the
// browser's SpeechRecognition and getUserMedia mic stream to be started,
// stopped and restarted in quick succession. The Web Speech API does not
// handle that gracefully and can end up in a silent, dead state that never
// fires onresult again — exactly the "mic isn't picking up anything"
// symptom. This is an always-listening assistant app, not a component library,
// so the StrictMode double-render safety net isn't worth that trade-off.
createRoot(document.getElementById('root')!).render(<Root />)
