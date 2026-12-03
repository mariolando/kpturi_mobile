// Ported from the kiosk's scripts/test-localIntents.ts: every check() is one test.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import {
  INTENT_PHRASES,
  buildWakeGrammar,
  commandGrammar,
  matchLocalIntent,
  matchWake,
  normalizeSpeech,
  asksNewMeeting,
} from '../localIntents'

function check(name: string, actual: unknown, expected: unknown) {
  it(name, () => expect(actual).toEqual(expected))
}

// --- normalization -------------------------------------------------------
check('normalize accents/punct', normalizeSpeech('  Começar a SESSÃO, por favor! '), 'comecar a sessao por favor')
check('normalize [unk]', normalizeSpeech('[unk] iniciar'), 'iniciar')

// --- intents --------------------------------------------------------------
const intent = (t: string, ignore?: string[]) => matchLocalIntent(t, ignore)?.intent ?? null
check('iniciar', intent('Iniciar'), 'start')
check('começar a sessão', intent('Começar a sessão.'), 'start')
check('vamos começar a sessão por favor', intent('Vamos começar a sessão, por favor'), 'start')
check('pode iniciar agora', intent('pode iniciar agora'), 'start')
check('confirmar', intent('Confirmar!'), 'confirm')
check('confirma', intent('confirma'), 'confirm')
check('revisar', intent('revisar os dados'), 'review')
check('cancela', intent('Cancela'), 'cancel')
check('esquece', intent('esquece'), 'cancel')
check('deixa pra lá', intent('Deixa pra lá'), 'cancel')
check('voltar', intent('voltar'), 'back')
check('corrigir', intent('Corrigir'), 'back')
check('encerrar a sessão', intent('Encerrar a sessão'), 'end')
check('finalizar sessão', intent('finalizar sessão'), 'end')
check('pausar escuta', intent('pausar a escuta'), 'pause_listening')
check('retomar escuta', intent('retomar escuta'), 'resume_listening')
check('voltar a ouvir', intent('voltar a ouvir'), 'resume_listening')
check('silenciar voz', intent('silenciar a voz'), 'voice_off')
check('ativar voz', intent('Ativar a voz'), 'voice_on')
check('listar microfones', intent('listar os microfones'), 'mic_list')
check('sim', intent('Sim.'), 'yes')
check('pode', intent('pode'), 'yes')
check('não', intent('Não'), 'no')
check('wake + end', intent('ei captura encerrar a sessão', ['ei', 'captura']), 'end')
check('hey kpturi + iniciar (server text)', intent('Hey KPTURI, iniciar', ['kpturi']), 'start')
// Dictation must NOT be taken as a command.
check('confirmar o título como …', intent('confirmar o título como reunião ordinária'), null)
check('título iniciar', intent('o título é iniciar os trabalhos'), null)
check('organização câmara', intent('organização câmara municipal'), null)
check('with [unk]', intent('[unk] iniciar'), null)
check('empty', intent(''), null)
check('only fillers', intent('por favor'), null)
check('long', intent('encerrar a sessão e depois mandar o email para todos'), null)

// --- wake grammar -----------------------------------------------------------
const vocabPath = resolve(process.cwd(), 'public/models/vosk-model-small-pt-0.3.words.txt')
const vocab = new Set(readFileSync(vocabPath, 'utf8').split('\n').map((w) => w.trim()).filter(Boolean))
check('vocab loaded', vocab.size > 90000, true)

const wake = buildWakeGrammar('hey kpturi', vocab)
check('wake has "ei captura"', wake.phrases.includes('ei captura'), true)
check('wake has "rei captura"', wake.phrases.includes('rei captura'), true)
check('wake has "hei capturei"', wake.phrases.includes('hei capturei'), true)
check('wake single "captura" is weak', wake.weak.includes('captura'), true)
check('wake phrases all in vocab', wake.phrases.every((p) => p.split(' ').every((w) => vocab.has(w))), true)
check('wake partial strong', matchWake('ei captura', wake, { final: false }), true)
check('wake partial within text', matchWake('bom dia ei captura', wake, { final: false }), true)
check('wake partial weak no', matchWake('captura', wake, { final: false }), false)
check('wake final weak conf ok', matchWake('captura', wake, { final: true, confidence: 0.9 }), true)
check('wake final weak conf low', matchWake('captura', wake, { final: true, confidence: 0.5 }), false)
check('wake [unk]', matchWake('[unk]', wake, { final: true, confidence: 1 }), false)
check('wake other', matchWake('ei', wake, { final: true, confidence: 1 }), false)

const ok = buildWakeGrammar('Ok Totem', vocab)
check('custom wake ok totem', ok.phrases.includes('ok totem'), true)
const ola = buildWakeGrammar('Olá Assistente', vocab)
check('custom wake olá assistente', ola.phrases.includes('olá assistente'), true)
const nonsense = buildWakeGrammar('xzqw', vocab)
check('unknown wake → no phrases', nonsense.phrases.length, 0)

// --- command grammar ----------------------------------------------------------
const grammar = commandGrammar(vocab)
const all = Object.values(INTENT_PHRASES).flat()
const dropped = all.filter((p) => !grammar.includes(p))
check('all command phrases in vocab', dropped, [])
check('grammar ends with [unk]', grammar[grammar.length - 1], '[unk]')


// ── KBOX ────────────────────────────────────────────────────────────────────
{
  const vocabK = new Set(readFileSync(vocabPath, 'utf8').split('\n').map((w) => w.trim()).filter(Boolean))
  const g = buildWakeGrammar('KBOX', vocabK)
  check('kbox wake has phrases', g.phrases.length > 0, true)
  check('kbox: "cá box" wakes', matchWake('cá box', g, { final: true, confidence: 0.9 }), true)
  check('kbox: "ei cá box" wakes', matchWake('ei cá box', g, { final: false }), true)
  check('kbox: "cá box vamos lá" wakes', matchWake('cá box vamos lá', g, { final: false }), true)
  check('kbox: "cá box acordar" wakes', matchWake('cá box acordar', g, { final: false }), true)
  check('kbox: unrelated speech', matchWake('vamos almoçar', g, { final: true, confidence: 0.9 }), false)
  check('kbox: nova reunião asked', asksNewMeeting('cá box nova reunião', g.words), true)
  check('kbox: iniciar nova reunião trabalhista', asksNewMeeting('iniciar nova reunião trabalhista com cliente', g.words), true)
  check('kbox: vamos lá is only wake', asksNewMeeting('cá box vamos lá', g.words), false)
  for (const phrase of ['finalizar reunião', 'encerrar a reunião', 'acabar a reunião', 'terminar reunião']) {
    check(`end: ${phrase}`, matchLocalIntent(phrase)?.intent, 'end')
  }
  check('keep: manter', matchLocalIntent('manter')?.intent, 'keep')
  check('keep: pode continuar', matchLocalIntent('pode continuar')?.intent, 'keep')
  check('kbox end with wake word', matchLocalIntent('cá box finalizar reunião', g.words)?.intent, 'end')
}
