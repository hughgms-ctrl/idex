import { describe, expect, it } from 'vitest'

import { parseReaderMode, readerModeStorageKey } from '@/features/songs/reader-mode'

describe('reader-mode', () => {
  it('usa "standard" como padrão para valores ausentes ou desconhecidos', () => {
    expect(parseReaderMode(null)).toBe('standard')
    expect(parseReaderMode(undefined)).toBe('standard')
    expect(parseReaderMode('')).toBe('standard')
    expect(parseReaderMode('outro')).toBe('standard')
    expect(parseReaderMode('cards')).toBe('cards')
  })

  it('isola a chave de preferência por usuário', () => {
    expect(readerModeStorageKey('user-1')).not.toBe(readerModeStorageKey('user-2'))
    expect(readerModeStorageKey('user-1')).toContain('user-1')
  })
})
