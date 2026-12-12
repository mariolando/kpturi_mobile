import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { FileOpener } from '@capacitor-community/file-opener'
import { authFetch } from './api'
import { currentOrg, me } from './auth'

export type DocKind = 'ata' | 'inteiro_teor'
export type MyDoc = { url: string; created_at: string }
export type MySession = {
  session_id: string
  title: string
  status: string
  origem?: string | null
  started_at?: string | null
  ended_at?: string | null
  ata: MyDoc | null
  inteiro_teor: MyDoc | null
}
export type MySessionsPage = { total: number; items: MySession[] }

export const PAGE_SIZE = 30
const KIND_LABEL: Record<DocKind, string> = { ata: 'Ata', inteiro_teor: 'Inteiro teor' }
const MAX_TITLE = 80

/** "Ata - <título> - DD-MM-AAAA.pdf", safe as a file name on Android and iOS. */
export function documentFileName(kind: DocKind, title: string, date: string | null): string {
  const clean = title
    .replace(/\//g, '-')
    .replace(/[\\:*?"<>|]/g, '')
    .replace(/[^\p{L}\p{N}\s.,()-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE)
    .trim()
  const parts = [KIND_LABEL[kind], clean || 'Sessão']
  const d = date ? new Date(date) : null
  if (d && !Number.isNaN(d.getTime())) {
    const p = (n: number) => String(n).padStart(2, '0')
    parts.push(`${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`)
  }
  return `${parts.join(' - ')}.pdf`
}

export type DocumentDeps = {
  /** Saves the URL to a local file with this name; returns its URI. */
  download(url: string, fileName: string): Promise<string>
  share(uri: string, title: string): Promise<void>
  open(uri: string): Promise<void>
}

export function createDocumentActions(deps: DocumentDeps) {
  async function fetchLocal(doc: MyDoc, kind: DocKind, title: string, date: string | null) {
    const name = documentFileName(kind, title, date)
    try {
      return { name, uri: await deps.download(doc.url, name) }
    } catch (err) {
      console.error('[documents] download failed', err)
      throw new Error('Não consegui baixar o documento. Tente de novo em instantes.')
    }
  }
  return {
    async share(doc: MyDoc, kind: DocKind, title: string, date: string | null): Promise<void> {
      const { name, uri } = await fetchLocal(doc, kind, title, date)
      await deps.share(uri, name.replace(/\.pdf$/, ''))
    },
    async open(doc: MyDoc, kind: DocKind, title: string, date: string | null): Promise<void> {
      const { uri } = await fetchLocal(doc, kind, title, date)
      await deps.open(uri)
    },
  }
}

/** Android + iOS: download to the cache, then the system share sheet / PDF viewer. */
export const documentActions = createDocumentActions({
  async download(url, fileName) {
    // Straight in the cache folder: Android's downloadFile does not create sub-folders.
    const path = fileName
    await Filesystem.downloadFile({ url, path, directory: Directory.Cache })
    return (await Filesystem.getUri({ path, directory: Directory.Cache })).uri
  },
  async share(uri, title) {
    await Share.share({ title, files: [uri], dialogTitle: title })
  },
  async open(uri) {
    await FileOpener.open({ filePath: uri, contentType: 'application/pdf' })
  },
})

/** Sessions of the logged-in user (an admin: the chosen organization). */
export async function fetchMySessions(offset = 0): Promise<MySessionsPage> {
  const org = currentOrg()
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) })
  if (org && me()?.role === 'admin') params.set('organization_id', org)
  const res = await authFetch(`/mobile/sessions/mine?${params}`)
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : `HTTP ${res.status}`)
  return body as MySessionsPage
}
