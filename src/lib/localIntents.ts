/**
 * Local (no server, no Gemini) understanding of the assistant's short voice
 * commands and of the wake word. Pure module: no DOM, no imports — it is used
 * by the app and by `scripts/test-localIntents.ts` (run with
 * `node --experimental-strip-types`).
 *
 * Two consumers:
 *  - the offline Vosk recognizer (vosk-browser), which needs *grammar*
 *    phrases spelled exactly like the words of the model vocabulary (accents
 *    included — "sessão", "não");
 *  - the matcher, which compares *normalized* text (no accents, no
 *    punctuation, no filler words) from Vosk or from /assistant/transcribe.
 *
 * Matching is deliberately strict: the whole utterance (after removing filler
 * words) must be one of the known phrases. "Confirmar o título como Reunião
 * Ordinária" is NOT a local command — it goes to the server as before.
 */

export type LocalIntent =
  | 'start'
  | 'confirm'
  | 'review'
  | 'cancel'
  | 'back'
  | 'end'
  | 'pause_listening'
  | 'resume_listening'
  | 'voice_off'
  | 'voice_on'
  | 'mic_list'
  | 'yes'
  | 'no'
  | 'keep'
  | 'new_meeting'
  | 'join_session'

/** Natural phrases per intent, spelled as in the Vosk pt vocabulary. */
export const INTENT_PHRASES: Record<LocalIntent, string[]> = {
  start: [
    'iniciar', 'iniciar a sessão', 'iniciar sessão', 'inicia', 'inicia a sessão',
    'começar', 'começar a sessão', 'começar sessão', 'começa', 'começa a sessão',
    'pode iniciar', 'pode começar', 'abrir a sessão',
  ],
  confirm: ['confirmar', 'confirmar os dados', 'confirma', 'confirmo', 'confirmado', 'tudo certo'],
  review: ['revisar', 'revisa', 'revisar os dados', 'revisar a sessão', 'conferir', 'conferir os dados', 'revisão'],
  cancel: ['cancelar', 'cancela', 'cancelar tudo', 'esquece', 'esqueça', 'esquecer', 'deixa pra lá'],
  back: ['voltar', 'volta', 'corrigir'],
  end: [
    'encerrar', 'encerrar a sessão', 'encerrar sessão', 'encerra a sessão',
    'finalizar a sessão', 'finalizar sessão', 'terminar a sessão', 'terminar sessão', 'fechar a sessão',
    'finalizar', 'finalizar reunião', 'finalizar a reunião', 'encerrar reunião', 'encerrar a reunião',
    'acabar', 'acabar reunião', 'acabar a reunião', 'terminar', 'terminar reunião', 'terminar a reunião',
    'encerrada', 'pode encerrar', 'fechar a reunião',
  ],
  pause_listening: ['pausar escuta', 'pausar a escuta', 'pausa a escuta', 'parar de ouvir', 'pare de ouvir', 'pausar o microfone'],
  resume_listening: ['retomar escuta', 'retomar a escuta', 'voltar a ouvir'],
  voice_off: ['silenciar', 'silenciar voz', 'silenciar a voz', 'desativar voz', 'desativar a voz', 'desligar a voz'],
  voice_on: ['ativar voz', 'ativar a voz', 'ligar a voz', 'reativar a voz'],
  mic_list: ['listar microfones', 'listar os microfones', 'quais são os microfones'],
  yes: ['sim', 'sim pode', 'pode', 'pode sim', 'isso', 'claro', 'positivo', 'com certeza'],
  no: ['não', 'não obrigado', 'negativo', 'nada'],
  // Answer to "a reunião deve ser mantida ou encerrada?" (3 min without audio)
  keep: ['manter', 'manter a reunião', 'mantida', 'mantém', 'continuar', 'continua', 'pode continuar', 'continuar a reunião'],
  new_meeting: [
    'nova reunião', 'iniciar reunião', 'iniciar uma reunião', 'iniciar nova reunião', 'começar reunião',
    'começar uma reunião', 'abrir reunião',
  ],
  // Phone joins a meeting someone else already started (as one more mic).
  join_session: [
    'entrar na sessão', 'entrar na sessão em andamento', 'entrar na reunião', 'entrar na reunião em andamento',
    'participar da sessão', 'participar da reunião', 'entrar como microfone',
  ],
}

/** Words/expressions ignored on both sides of the comparison. */
const FILLERS = new Set([
  'a', 'o', 'as', 'os', 'da', 'do', 'de', 'na', 'no', 'um', 'uma',
  'por', 'favor', 'gentileza', 'entao', 'ai', 'bom', 'beleza', 'agora', 'ja',
  'vamos', 'quero', 'queria', 'gostaria', 'eu', 'voce', 'assistente', 'ok', 'okay', 'hey', 'ei', 'oi',
])

/** Lowercase, no accents, no punctuation, single spaces. */
export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\[unk\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripFillers(normalized: string, extra?: Set<string>): string {
  return normalized
    .split(' ')
    .filter((w) => w && !FILLERS.has(w) && !extra?.has(w))
    .join(' ')
}

const INTENT_INDEX: Map<string, LocalIntent> = (() => {
  const index = new Map<string, LocalIntent>()
  for (const [intent, phrases] of Object.entries(INTENT_PHRASES) as [LocalIntent, string[]][]) {
    for (const phrase of phrases) {
      const key = stripFillers(normalizeSpeech(phrase))
      // First one wins ("pode" is a "yes"; "pode iniciar" stays "start").
      if (key && !index.has(key)) index.set(key, intent)
    }
  }
  return index
})()

export type IntentMatch = { intent: LocalIntent; phrase: string }

/**
 * Strict whole-utterance match. `ignoreWords` lets the caller drop the wake
 * word ("ei captura, encerrar a sessão" → "encerrar sessao"). Text containing
 * Vosk's `[unk]` (out-of-grammar speech) never matches.
 */
export function matchLocalIntent(text: string, ignoreWords?: Iterable<string>): IntentMatch | null {
  if (!text || /\[unk\]/i.test(text)) return null
  const extra = ignoreWords ? new Set([...ignoreWords].map(normalizeSpeech)) : undefined
  const key = stripFillers(normalizeSpeech(text), extra)
  if (!key) return null
  // Commands are short; anything long is dictation for the server.
  if (key.split(' ').length > 5) return null
  const intent = INTENT_INDEX.get(key)
  return intent ? { intent, phrase: key } : null
}

/** Phrases for the Vosk command grammar (+ "[unk]" for everything else). */
export function commandGrammar(vocab?: ReadonlySet<string>): string[] {
  const phrases = new Set<string>()
  for (const list of Object.values(INTENT_PHRASES)) {
    for (const phrase of list) if (inVocab(phrase, vocab)) phrases.add(phrase)
  }
  return [...phrases, '[unk]']
}

// ---------------------------------------------------------------------------
// Wake word
// ---------------------------------------------------------------------------

function inVocab(phrase: string, vocab?: ReadonlySet<string>): boolean {
  if (!vocab) return true
  return phrase.split(/\s+/).every((w) => vocab.has(w))
}

/** Common pt-BR renderings of greeting words that open the wake phrase. */
const GREETING_VARIANTS: Record<string, string[]> = {
  hey: ['ei', 'hei', 'rei', 'oi'],
  hei: ['ei', 'hei', 'rei', 'oi'],
  ei: ['ei', 'hei', 'rei', 'oi'],
  hi: ['ei', 'oi'],
  oi: ['oi', 'ei'],
  ok: ['ok'],
  okay: ['ok'],
  ola: ['olá', 'ola'],
}

/** Hand-made vocabulary renderings of "kpturi" (not a Portuguese word). */
const KNOWN_RESPELLINGS: Record<string, string[]> = {
  kpturi: ['captura', 'capturei', 'capture'],
  kapturi: ['captura', 'capturei', 'capture'],
  kbox: ['cá box', 'ca box', 'que box', 'quei box', 'cai box', 'capa box'],
  capturi: ['captura', 'capturei', 'capture'],
  capituri: ['captura', 'capturei'],
}

/** Spelling rules that map an English/brand spelling to pt-BR phonetics. */
function respell(word: string): string[] {
  const out = new Set<string>()
  const base = word
    .replace(/^kp/, 'cap')
    .replace(/k(?=[aou])/g, 'c')
    .replace(/k(?=[ei])/g, 'qu')
    .replace(/k/g, 'c')
    .replace(/y/g, 'i')
    .replace(/w/g, 'u')
    .replace(/ph/g, 'f')
    .replace(/th/g, 't')
    .replace(/sh/g, 'x')
  out.add(base)
  // Final vowel is often heard differently ("capturi" ~ "captura/capturei").
  const stem = base.replace(/[aeiou]$/, '')
  if (stem !== base) for (const end of ['a', 'e', 'ei', 'o', 'i']) out.add(stem + end)
  return [...out]
}

/** Two vocabulary words whose concatenation spells the token ("ca turi"). */
function splitInVocab(word: string, vocab: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (let i = 2; i <= word.length - 2; i++) {
    const a = word.slice(0, i)
    const b = word.slice(i)
    if (vocab.has(a) && vocab.has(b)) out.push(`${a} ${b}`)
  }
  return out
}

function tokenCandidates(token: string, vocab?: ReadonlySet<string>): string[] {
  const out = new Set<string>()
  const greeting = GREETING_VARIANTS[token]
  if (greeting) return greeting.filter((g) => inVocab(g, vocab))
  if (!vocab || vocab.has(token)) out.add(token)
  for (const r of KNOWN_RESPELLINGS[token] ?? []) out.add(r)
  for (const r of respell(token)) if (!vocab || vocab.has(r)) out.add(r)
  if (vocab && out.size === 0) for (const s of splitInVocab(token, vocab)) out.add(s)
  return [...out].filter((p) => inVocab(p, vocab))
}

export type WakeGrammar = {
  /** Phrases fed to the recognizer (no "[unk]"). */
  phrases: string[]
  /** Normalized multi-word phrases: trigger on a stable partial result. */
  strong: string[]
  /** Normalized single words: trigger only on a confident final result. */
  weak: string[]
  /** Normalized words of every phrase — ignored by the command matcher. */
  words: string[]
}

/** Said right after the wake word ("KBOX, vamos lá?"). */
export const WAKE_SUFFIXES = ['vamos lá', 'acordar', 'acorda', 'nova reunião', 'iniciar reunião', 'iniciar nova reunião']

/**
 * Wake phrases derived from the portal's `wake_word` plus common pt-BR
 * variants, restricted to words the model knows (the Vosk grammar silently
 * drops unknown words, which would turn "hey kpturi" into just "ei").
 */
export function buildWakeGrammar(wakeWord: string, vocab?: ReadonlySet<string>): WakeGrammar {
  const tokens = normalizeSpeech(wakeWord || 'hey kpturi').split(' ').filter(Boolean)
  const perToken = tokens.map((t) => tokenCandidates(t, vocab))
  const phrases = new Set<string>()
  if (perToken.every((c) => c.length)) {
    let combos: string[] = ['']
    for (const candidates of perToken) {
      const next: string[] = []
      for (const prefix of combos) for (const c of candidates) next.push(prefix ? `${prefix} ${c}` : c)
      combos = next.slice(0, 48)
    }
    combos.forEach((c) => phrases.add(c))
  }
  // "Hey KPTURI" is often said (or heard) without the greeting.
  const last = perToken[perToken.length - 1]
  if (tokens.length > 1 && last?.length && GREETING_VARIANTS[tokens[0]]) last.forEach((c) => phrases.add(c))
  // "KBOX, vamos lá" / "KBOX, acordar" / "KBOX, nova reunião" in one breath.
  const bases = [...phrases]
  for (const base of bases.slice(0, 8)) {
    for (const suffix of WAKE_SUFFIXES) phrases.add(`${base} ${suffix}`)
  }
  const list = [...phrases].filter((p) => inVocab(p, vocab))
  const strong: string[] = []
  const weak: string[] = []
  for (const p of list) (p.includes(' ') ? strong : weak).push(normalizeSpeech(p))
  // Only the wake word itself is ignored by the command matcher — not the
  // suffixes ("nova reunião" must still reach the command/new-meeting check).
  const words = new Set<string>()
  for (const p of bases.filter((b) => inVocab(b, vocab))) normalizeSpeech(p).split(' ').forEach((w) => words.add(w))
  return { phrases: list, strong, weak, words: [...words] }
}

/** Whole-word containment ("ola ei captura" contains "ei captura"). */
function containsPhrase(normalized: string, phrase: string): boolean {
  return ` ${normalized} `.includes(` ${phrase} `)
}

/**
 * `final`: Vosk final result (may carry a confidence). Partial results only
 * trigger on multi-word phrases; single words need a confident final.
 */
export function matchWake(
  text: string,
  grammar: WakeGrammar,
  opts: { final: boolean; confidence?: number; minConfidence?: number } = { final: false },
): boolean {
  const normalized = normalizeSpeech(text)
  if (!normalized) return false
  if (grammar.strong.some((p) => containsPhrase(normalized, p))) return true
  if (!opts.final) return false
  const conf = opts.confidence ?? 1
  if (conf < (opts.minConfidence ?? 0.75)) return false
  // Single-word wake ("KBOX") alone or opening the sentence ("KBOX nova reunião").
  return grammar.weak.some((p) => normalized === p || normalized.startsWith(`${p} `))
}

/** "KBOX, nova reunião" → true: the words after the wake word ask for a new meeting. */
export function asksNewMeeting(text: string, wakeWords: Iterable<string>): boolean {
  const ignore = new Set([...wakeWords].map(normalizeSpeech))
  const rest = normalizeSpeech(text).split(' ').filter((w) => w && !ignore.has(w)).join(' ')
  return /\b(nova|novo|iniciar|inicia|comecar|comeca|abrir|criar)\b.*\b(reuniao|sessao|audiencia)\b/.test(rest) ||
    /^(reuniao|sessao)\b/.test(rest)
}

/** Fixed replies of local commands — pre-synthesized at startup. */
export const LOCAL_REPLIES = {
  review: 'Confira os dados. Diga iniciar para começar.',
  missing: 'Ainda faltam dados para iniciar a sessão.',
  starting: 'Iniciando a sessão.',
  back: 'Tudo bem, pode corrigir.',
  backHome: 'Tudo bem. Estou aguardando.',
  askCancel: 'Confirma cancelar o rascunho? Diga sim ou não.',
  cancelled: 'Rascunho cancelado.',
  askEnd: 'Confirma encerrar a sessão? Diga sim ou não.',
  keep: 'Certo, nada foi alterado.',
  noSession: 'Não há sessão em andamento.',
  paused: 'Escuta pausada. Toque no microfone para retomar.',
  listening: 'Estou ouvindo.',
  voiceOn: 'Voz ativada.',
  armed: 'Pode falar.',
  ending: 'Encerrando a reunião.',
  inactive: 'Não estou captando áudio há 3 minutos. A reunião deve ser mantida ou encerrada?',
  kept: 'Ok, a reunião continua.',
  inactiveEnd: 'Sem resposta. Encerrando a reunião.',
  setupCancelled: 'Tudo bem, cancelei a preparação da reunião.',
  thinking: 'Uhum.',
} as const
