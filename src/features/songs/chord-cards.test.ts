import { describe, expect, it } from 'vitest'

import {
  beatsInTimeSignature,
  formatSongBpm,
  hasChordCards,
  parseChordCardsData,
  parseChordCardsJson,
  sampleChordCardsJson,
  semitonesForDeck,
  transposeChordCardsDeck,
} from '@/features/songs/chord-cards'

// Fiel a `exemplo-isaias-9.json` entregue no pacote de referência
const EXEMPLO_ISAIAS_9 = {
  schemaVersion: 1,
  song: {
    title: 'Isaías 9',
    artist: 'Rodolfo Abrantes',
    originalKey: 'C',
    timeSignature: '4/4',
    bpm: {
      start: 65,
      changes: [68, 71, 75],
      note: 'subidas, depois fixo',
    },
  },
  cards: [
    {
      section: 'INTRO',
      bpm: 65,
      dynamics: 'SUAVE',
      cue: '[intro]',
      instruments: {
        entering: ['guitarra'],
        playing: [],
        leaving: [],
      },
      rows: [
        {
          bars: [
            {
              chords: [
                { chord: 'C', beats: 2 },
                { chord: 'G/B', beats: 2 },
              ],
            },
            { chords: [{ chord: 'Am', beats: 4 }] },
          ],
        },
        {
          bars: [
            {
              chords: [
                { chord: 'C', beats: 2 },
                { chord: 'G/B', beats: 2 },
              ],
            },
            {
              chords: [
                { chord: 'Am', beats: 2 },
                { chord: 'F', beats: 2 },
              ],
            },
          ],
        },
        {
          bars: [
            {
              chords: [
                { chord: 'C', beats: 2 },
                { chord: 'G/B', beats: 2 },
              ],
            },
            { chords: [{ chord: 'Am', beats: 4 }] },
          ],
        },
      ],
      footerNote: '↗ click sobe: 65 → 68',
    },
  ],
}

describe('chord-cards (schemaVersion 1)', () => {
  it('valida o JSON exato de exemplo-isaias-9.json', () => {
    const res = parseChordCardsJson(JSON.stringify(EXEMPLO_ISAIAS_9))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.schemaVersion).toBe(1)
    expect(res.data.song.title).toBe('Isaías 9')
    expect(res.data.song.originalKey).toBe('C')
    expect(res.data.cards[0]!.rows).toHaveLength(3)
  })

  it('valida soma de tempos por compasso e aceita pickup: true para anacruse', () => {
    const badBeats = parseChordCardsData({
      ...EXEMPLO_ISAIAS_9,
      cards: [
        {
          section: 'INTRO',
          rows: [{ bars: [{ chords: [{ chord: 'C', beats: 3 }] }] }],
        },
      ],
    })
    expect(badBeats.ok).toBe(false)
    if (!badBeats.ok) {
      expect(badBeats.errors[0]).toContain('cards[0].rows[0].bars[0].chords')
      expect(badBeats.errors[0]).toContain('esperado 4')
    }

    const withPickup = parseChordCardsData({
      ...EXEMPLO_ISAIAS_9,
      cards: [
        {
          section: 'INTRO',
          rows: [{ bars: [{ chords: [{ chord: 'C', beats: 2 }], pickup: true }] }],
        },
      ],
    })
    expect(withPickup.ok).toBe(true)
  })

  it('recusa mais de 2 compassos por linha e acordes inválidos apontando o caminho', () => {
    const threeBars = parseChordCardsData({
      ...EXEMPLO_ISAIAS_9,
      cards: [
        {
          section: 'INTRO',
          rows: [
            {
              bars: [
                { chords: [{ chord: 'C', beats: 4 }] },
                { chords: [{ chord: 'G', beats: 4 }] },
                { chords: [{ chord: 'Am', beats: 4 }] },
              ],
            },
          ],
        },
      ],
    })
    expect(threeBars.ok).toBe(false)
    if (!threeBars.ok) expect(threeBars.errors[0]).toContain('cards[0].rows[0].bars')

    const badChord = parseChordCardsData({
      ...EXEMPLO_ISAIAS_9,
      cards: [
        {
          section: 'INTRO',
          rows: [{ bars: [{ chords: [{ chord: 'Z9', beats: 4 }] }] }],
        },
      ],
    })
    expect(badChord.ok).toBe(false)
    if (!badChord.ok) {
      expect(badChord.errors[0]).toContain('cards[0].rows[0].bars[0].chords[0].chord')
      expect(badChord.errors[0]).toContain('Z9')
    }
  })

  it('transpõe raiz e baixo preservando extensões (F#m7(b5), A4(6), G/B) com acidentes coerentes', () => {
    const parsed = parseChordCardsData({
      schemaVersion: 1,
      song: { title: 'Teste', originalKey: 'C', timeSignature: '4/4' },
      cards: [
        {
          section: 'VERSO',
          rows: [
            {
              bars: [
                {
                  chords: [
                    { chord: 'C', beats: 2 },
                    { chord: 'G/B', beats: 2 },
                  ],
                },
                {
                  chords: [
                    { chord: 'F#m7(b5)', beats: 2 },
                    { chord: 'A4(6)', beats: 2 },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    // C -> D (+2, sustenidos)
    const inD = transposeChordCardsDeck(parsed.data, semitonesForDeck('C', 'D'), 'auto')
    expect(inD.currentKey).toBe('D')
    expect(inD.deck.cards[0]!.rows[0]!.bars[0]!.chords.map((c) => c.chord)).toEqual(['D', 'A/C#'])
    expect(inD.deck.cards[0]!.rows[0]!.bars[1]!.chords.map((c) => c.chord)).toEqual([
      'G#m7(b5)',
      'B4(6)',
    ])

    // C -> Bb (-2, bemóis)
    const inBb = transposeChordCardsDeck(parsed.data, semitonesForDeck('C', 'Bb'), 'auto')
    expect(inBb.currentKey).toBe('Bb')
    expect(inBb.deck.cards[0]!.rows[0]!.bars[0]!.chords.map((c) => c.chord)).toEqual(['Bb', 'F/A'])
    expect(inBb.deck.cards[0]!.rows[0]!.bars[1]!.chords.map((c) => c.chord)).toEqual([
      'Em7(b5)',
      'G4(6)',
    ])
  })

  it('formata BPM numérico e progressivo corretamente e lê compassos', () => {
    expect(beatsInTimeSignature('4/4')).toBe(4)
    expect(beatsInTimeSignature('6/8')).toBe(6)
    expect(formatSongBpm(72)).toEqual({ main: '72 BPM' })
    expect(
      formatSongBpm({ start: 65, changes: [68, 71, 75], note: 'subidas, depois fixo' }),
    ).toEqual({ main: '65 → 68 → 71 → 75 BPM', note: 'subidas, depois fixo' })
  })

  it('sampleChordCardsJson gera modelo sempre válido para qualquer tom', () => {
    for (const key of ['C', 'D', 'G', 'Bb', 'F#m', null]) {
      const json = sampleChordCardsJson({ title: 'Teste', original_key: key, bpm: 80 })
      const res = parseChordCardsJson(json)
      expect(res.ok).toBe(true)
      if (res.ok) expect(res.data.cards.length).toBeGreaterThanOrEqual(3)
    }
  })

  it('hasChordCards identifica músicas com e sem cards v1', () => {
    expect(hasChordCards(null)).toBe(false)
    expect(hasChordCards({})).toBe(false)
    expect(hasChordCards(EXEMPLO_ISAIAS_9)).toBe(true)
  })

  it('aceita lyricCue e repeat por seção mantendo compatibilidade com JSON v1 sem eles', () => {
    const withV2 = parseChordCardsData({
      schemaVersion: 1,
      song: { title: 'Preciosa Graça', originalKey: 'G', timeSignature: '4/4', bpm: 72 },
      cards: [
        {
          section: 'REFRÃO',
          repeat: '2x',
          lyricCue: 'Preciosa graça de Jesus...',
          dynamics: 'BANDA FORTE',
          rows: [
            {
              bars: [
                { chords: [{ chord: 'G', beats: 4 }], lyric: 'Preciosa graça' },
                {
                  chords: [
                    { chord: 'D/F#', beats: 2, lyric: 'de' },
                    { chord: 'Em7', beats: 2, lyric: 'Jesus' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })
    expect(withV2.ok).toBe(true)
    if (!withV2.ok) return
    expect(withV2.data.cards[0]!.repeat).toBe('2x')
    expect(withV2.data.cards[0]!.lyricCue).toBe('Preciosa graça de Jesus...')

    const transposed = transposeChordCardsDeck(withV2.data, semitonesForDeck('G', 'A'), 'auto')
    expect(transposed.deck.cards[0]!.repeat).toBe('2x')
    expect(transposed.deck.cards[0]!.lyricCue).toBe('Preciosa graça de Jesus...')
    expect(transposed.deck.cards[0]!.rows[0]!.bars[0]!.lyric).toBe('Preciosa graça')
    expect(transposed.deck.cards[0]!.rows[0]!.bars[1]!.chords[0]).toEqual({
      chord: 'E/G#',
      beats: 2,
      lyric: 'de',
    })
    expect(transposed.deck.cards[0]!.rows[0]!.bars[1]!.chords[1]).toEqual({
      chord: 'F#m7',
      beats: 2,
      lyric: 'Jesus',
    })
  })

  it('aceita compasso vazio (chord: "") e mark por compasso, preserva na transposição e renderiza corretamente', async () => {
    const parsed = parseChordCardsData({
      schemaVersion: 1,
      song: {
        title: 'Sou Grato Por Seu Amor',
        artist: 'Get Worship',
        originalKey: 'D',
        timeSignature: '4/4',
        bpm: 72,
      },
      cards: [
        {
          section: 'REFRÃO',
          repeat: '4 de 5',
          bpm: 72,
          dynamics: 'CRESCENDO',
          cue: '[ENTRA NO D — grande pausa no compasso 2, toda a banda no 3]',
          rows: [
            {
              bars: [
                { chords: [{ chord: '', beats: 4 }] },
                { chords: [{ chord: '   ', beats: 4 }] },
              ],
            },
            {
              bars: [
                {
                  mark: ' ENTRA AQUI ',
                  chords: [
                    { chord: 'A', beats: 2 },
                    { chord: 'G', beats: 2 },
                  ],
                },
                {
                  chords: [
                    { chord: 'A', beats: 2 },
                    { chord: 'G', beats: 2 },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    expect(parsed.data.cards[0]!.rows[0]!.bars[0]!.chords[0]!.chord).toBe('')
    expect(parsed.data.cards[0]!.rows[0]!.bars[1]!.chords[0]!.chord).toBe('')

    const barMarked = parsed.data.cards[0]!.rows[1]!.bars[0]!
    const barNormal = parsed.data.cards[0]!.rows[1]!.bars[1]!
    expect(barMarked.mark).toBe('ENTRA AQUI')
    expect(barNormal.mark).toBeUndefined()

    // Transposição de D para G (+5): vazios continuam "", A–G vira D–C e a marca acompanha o compasso
    const inG = transposeChordCardsDeck(parsed.data, semitonesForDeck('D', 'G'), 'auto')
    expect(inG.currentKey).toBe('G')
    expect(inG.deck.cards[0]!.rows[0]!.bars[0]!.chords[0]!.chord).toBe('')
    expect(inG.deck.cards[0]!.rows[0]!.bars[1]!.chords[0]!.chord).toBe('')
    const markedInG = inG.deck.cards[0]!.rows[1]!.bars[0]!
    const normalInG = inG.deck.cards[0]!.rows[1]!.bars[1]!
    expect(markedInG.chords.map((c) => c.chord)).toEqual(['D', 'C'])
    expect(markedInG.mark).toBe('ENTRA AQUI')
    expect(normalInG.mark).toBeUndefined()

    // Renderização do canvas: 2 compassos vazios só com tracinhos, 1 compasso destacado com selo
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { ChordCardCanvas } = await import('@/features/songs/ChordCardCanvas')
    const html = renderToStaticMarkup(
      createElement(ChordCardCanvas, {
        card: inG.deck.cards[0]!,
        songMeta: inG.deck.song,
        songTitle: inG.deck.song.title,
        currentKey: inG.currentKey,
        cardIndex: 9,
        totalCards: 13,
      }),
    )
    expect(html.match(/data-bar-empty="true"/g)).toHaveLength(2)
    expect(html.match(/data-bar-marked="true"/g)).toHaveLength(1)
    expect(html.match(/data-bar-mark="ENTRA AQUI"/g)).toHaveLength(1)
    expect(html.match(/data-card-chord=/g)).toHaveLength(4)
    expect(html).toContain('ENTRA AQUI')
    expect(html).toContain('#d4f04a')
  })
})

