/**
 * Voice/text commands for the multi-mic hub, parsed locally from the
 * transcript (no server round-trip): rename a recording mic and list them.
 *
 * Mics are referred to by the number shown on their card ("Mic 1", "Mic 2"
 * — order of the recording mics on screen) or by their current name:
 *   "renomear microfone 2 para Presidente"
 *   "mudar o nome do microfone três para Mesa da Secretaria"
 *   "o microfone 1 vai se chamar Vereador João"
 *   "renomear microfone teste para Plenário"
 *   "quais são os microfones?"
 */

import type { HubInput } from './micHub'

export type MicVoiceCommand =
  | { kind: 'rename'; target: HubInput; number: number; name: string }
  | { kind: 'rename-not-found'; ref: string }
  | { kind: 'list' }

const NUMBER_WORDS: Record<string, number> = {
  um: 1, uma: 1, primeiro: 1, primeira: 1,
  dois: 2, duas: 2, segundo: 2, segunda: 2,
  tres: 3, terceiro: 3, terceira: 3,
  quatro: 4, quarto: 4, quarta: 4,
  cinco: 5, quinto: 5, quinta: 5,
  seis: 6, sexto: 6, sexta: 6,
  sete: 7, setimo: 7, setima: 7,
  oito: 8, oitavo: 8, oitava: 8,
  nove: 9, nono: 9, nona: 9,
  dez: 10, decimo: 10, decima: 10,
}

function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()
}

/** Recording mics in on-screen order — the numbers spoken by the operator. */
export function numberedRecordMics(inputs: HubInput[]): HubInput[] {
  return inputs.filter((i) => i.role === 'record')
}

function cleanName(raw: string): string {
  const name = raw.trim().replace(/^["'“”]+|["'“”.!?,;:]+$/g, '').trim()
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : ''
}

function resolveRef(ref: string, mics: HubInput[]): { target: HubInput; number: number } | null {
  const folded = fold(ref).replace(/^(o |a |do |da |numero |n )/, '').trim()
  const asNumber = /^\d+$/.test(folded) ? Number(folded) : NUMBER_WORDS[folded]
  if (asNumber) return mics[asNumber - 1] ? { target: mics[asNumber - 1], number: asNumber } : null
  let index = mics.findIndex((m) => fold(m.name) === folded)
  if (index < 0) {
    index = mics.findIndex((m) => fold(m.name).includes(folded) || (folded.length >= 3 && folded.includes(fold(m.name))))
  }
  return index >= 0 ? { target: mics[index], number: index + 1 } : null
}

// Matched on the ORIGINAL text so the new name keeps its casing/accents.
// "renomear/nomear/chamar/mudar o nome do (o) microfone X para/como/de NOME"
const RENAME_VERB = String.raw`(?:(?:re)?nome(?:ar|ia|ie)|cham(?:ar|a|e)|(?:mud|troc|alter)(?:ar|a|e)\s+o\s+nome\s+d[oa])\s+(?:o\s+|a\s+)?(?:microfone|mic)\s+(.+?)`
// "para/pra/como" first: "de" also appears inside names ("Mesa de Som").
const RENAME_TO_RE = new RegExp(`${RENAME_VERB}\\s+(?:para|pra|como)\\s+(.+)$`, 'i')
const RENAME_DE_RE = new RegExp(`${RENAME_VERB}\\s+de\\s+(.+)$`, 'i')
const WILL_BE_CALLED_RE =
  /(?:o\s+|a\s+)?(?:microfone|mic)\s+(.+?)\s+(?:vai\s+se\s+chamar|se\s+chama|passa\s+a\s+se\s+chamar|agora\s+[eé])\s+(.+)$/i
const LIST_RE = /\b(?:quais\s+(?:s[aã]o\s+)?(?:os\s+)?microfones|list(?:ar|e|a)\s+(?:os\s+)?microfones|nomes?\s+dos\s+microfones)\b/i

export function parseMicVoiceCommand(text: string, inputs: HubInput[]): MicVoiceCommand | null {
  const value = text.trim()
  if (!value) return null
  if (LIST_RE.test(value)) return { kind: 'list' }

  const match = value.match(RENAME_TO_RE) ?? value.match(WILL_BE_CALLED_RE) ?? value.match(RENAME_DE_RE)
  if (!match) return null
  const [, ref, rawName] = match
  const name = cleanName(rawName)
  if (!name) return null
  const resolved = resolveRef(ref, numberedRecordMics(inputs))
  if (!resolved) return { kind: 'rename-not-found', ref: ref.trim() }
  return { kind: 'rename', target: resolved.target, number: resolved.number, name }
}
