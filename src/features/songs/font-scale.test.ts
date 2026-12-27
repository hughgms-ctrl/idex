import { describe, expect, it } from 'vitest'

import {
  DEFAULT_FONT_SCALE,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  clampFontScale,
  fontScaleStorageKey,
  parseFontScale,
} from '@/features/songs/font-scale'

describe('tamanho da letra da cifra', () => {
  it('limita dentro da faixa permitida e arredonda para 1 casa decimal', () => {
    expect(clampFontScale(1.1 + 0.1 + 0.1)).toBe(1.3)
    expect(clampFontScale(0.2)).toBe(MIN_FONT_SCALE)
    expect(clampFontScale(3)).toBe(MAX_FONT_SCALE)
    expect(clampFontScale(Number.NaN)).toBe(DEFAULT_FONT_SCALE)
  })

  it('lê valores salvos e usa o padrão quando inválido ou ausente', () => {
    expect(parseFontScale('1.3')).toBe(1.3)
    expect(parseFontScale('0.8')).toBe(0.8)
    expect(parseFontScale('99')).toBe(MAX_FONT_SCALE)
    expect(parseFontScale('abc')).toBe(DEFAULT_FONT_SCALE)
    expect(parseFontScale(null)).toBe(DEFAULT_FONT_SCALE)
  })

  it('isola a chave de armazenamento por usuário', () => {
    expect(fontScaleStorageKey('user-a')).not.toBe(fontScaleStorageKey('user-b'))
    expect(fontScaleStorageKey('user-a')).toBe('idex:tamanho-letra:user-a')
  })
})
