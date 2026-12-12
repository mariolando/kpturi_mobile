import { describe, expect, it, vi } from 'vitest'
import { createDocumentActions, documentFileName, type DocumentDeps } from '../mySessions'

describe('documentFileName', () => {
  it('kind, title and the date, without characters files cannot have', () => {
    expect(documentFileName('ata', 'Ligação com Maria: 1/2 ❤', '2026-12-11T17:58:30+00:00'))
      .toBe('Ata - Ligação com Maria 1-2 - 11-12-2026.pdf')
    expect(documentFileName('inteiro_teor', 'Reunião', null)).toBe('Inteiro teor - Reunião.pdf')
  })

  it('a long title is cut', () => {
    const name = documentFileName('ata', 'x'.repeat(200), null)
    expect(name).toBe(`Ata - ${'x'.repeat(80)}.pdf`)
  })
})

function deps(over: Partial<DocumentDeps> = {}) {
  const d: DocumentDeps = {
    download: vi.fn(async () => 'file:///cache/docs/Ata - Reunião.pdf'),
    share: vi.fn(async () => undefined),
    open: vi.fn(async () => undefined),
    ...over,
  }
  return d
}

describe('document actions', () => {
  const doc = { url: 'https://s3.kpturi.com.br/atas/a.pdf', created_at: '2026-12-11' }

  it('share downloads with the readable name, then shares that file', async () => {
    const d = deps()
    await createDocumentActions(d).share(doc, 'ata', 'Reunião', null)
    expect(d.download).toHaveBeenCalledWith('https://s3.kpturi.com.br/atas/a.pdf', 'Ata - Reunião.pdf')
    expect(d.share).toHaveBeenCalledWith('file:///cache/docs/Ata - Reunião.pdf', 'Ata - Reunião')
  })

  it('open downloads and opens the PDF', async () => {
    const d = deps()
    await createDocumentActions(d).open(doc, 'inteiro_teor', 'Reunião', null)
    expect(d.download).toHaveBeenCalledWith(doc.url, 'Inteiro teor - Reunião.pdf')
    expect(d.open).toHaveBeenCalledWith('file:///cache/docs/Ata - Reunião.pdf')
  })

  it('a failed download is reported in plain words', async () => {
    const d = deps({ download: vi.fn(async () => { throw new Error('net::ERR') }) })
    await expect(createDocumentActions(d).share(doc, 'ata', 'Reunião', null)).rejects.toThrow('Não consegui baixar o documento')
    expect(d.share).not.toHaveBeenCalled()
  })
})
