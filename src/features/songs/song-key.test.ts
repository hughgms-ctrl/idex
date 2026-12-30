import { describe, expect, it } from 'vitest'

import { resolveSongKey } from '@/features/songs/song-key'

describe('resolveSongKey', () => {
  it('mantém o tom do setlist vindo da URL (?tom=) sem cair para o original', () => {
    const res = resolveSongKey({
      songOriginalKey: 'D',
      deckOriginalKey: 'D',
      urlTargetKey: 'G',
      setlistKey: 'G',
      manualSemi: null,
    })
    expect(res).toEqual({
      effectiveTargetKey: 'G',
      baseKey: 'D',
      baseSemi: 5,
      semitones: 5,
      transposedKey: 'G',
      resetSemi: 5,
    })
  })

  it('usa o tom do item do setlist quando a URL não trouxe ?tom=', () => {
    const res = resolveSongKey({
      songOriginalKey: 'D',
      deckOriginalKey: 'D',
      urlTargetKey: null,
      setlistKey: 'G',
      manualSemi: null,
    })
    expect(res.effectiveTargetKey).toBe('G')
    expect(res.semitones).toBe(5)
    expect(res.transposedKey).toBe('G')
    expect(res.resetSemi).toBe(5)
  })

  it('usa o originalKey do deck de cards quando a música não tem original_key cadastrado', () => {
    const res = resolveSongKey({
      songOriginalKey: null,
      deckOriginalKey: 'D',
      urlTargetKey: 'G',
      setlistKey: null,
      manualSemi: null,
    })
    expect(res.baseKey).toBe('D')
    expect(res.semitones).toBe(5)
    expect(res.transposedKey).toBe('G')
  })

  it('respeita ajuste manual e permite voltar ao tom do setlist', () => {
    const manual = resolveSongKey({
      songOriginalKey: 'D',
      urlTargetKey: 'G',
      setlistKey: 'G',
      manualSemi: 7,
    })
    expect(manual.semitones).toBe(7)
    expect(manual.transposedKey).toBe('A')
    expect(manual.resetSemi).toBe(5)

    const back = resolveSongKey({
      songOriginalKey: 'D',
      urlTargetKey: 'G',
      setlistKey: 'G',
      manualSemi: null,
    })
    expect(back.semitones).toBe(5)
    expect(back.transposedKey).toBe('G')
  })

  it('fica no tom original quando fora de setlist e sem ajuste manual', () => {
    const res = resolveSongKey({
      songOriginalKey: 'D',
      urlTargetKey: null,
      setlistKey: null,
      manualSemi: null,
    })
    expect(res.effectiveTargetKey).toBeNull()
    expect(res.semitones).toBe(0)
    expect(res.transposedKey).toBe('D')
    expect(res.resetSemi).toBe(0)
  })
})
