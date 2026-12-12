import { describe, expect, it, vi } from 'vitest'

const downloadFile = vi.fn(async () => ({ path: '/cache/x.pdf' }))
const getUri = vi.fn(async () => ({ uri: 'file:///cache/x.pdf' }))
vi.mock('@capacitor/filesystem', () => ({ Directory: { Cache: 'CACHE' }, Filesystem: { downloadFile, getUri } }))
vi.mock('@capacitor/share', () => ({ Share: { share: vi.fn(async () => undefined) } }))
vi.mock('@capacitor-community/file-opener', () => ({ FileOpener: { open: vi.fn(async () => undefined) } }))

describe('native document download', () => {
  it('saves straight in the cache folder: Android does not create sub-folders for downloads', async () => {
    const { documentActions } = await import('../mySessions')
    await documentActions.share({ url: 'https://s3/atas/a.pdf', created_at: '' }, 'ata', 'Reunião', null)
    const opts = (downloadFile.mock.calls[0] as unknown as [{ path: string; directory: string }])[0]
    expect(opts.path).toBe('Ata - Reunião.pdf')
    expect(opts.directory).toBe('CACHE')
    expect(getUri).toHaveBeenCalledWith({ path: 'Ata - Reunião.pdf', directory: 'CACHE' })
  })
})
