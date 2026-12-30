import { z } from 'zod'

import {
  resolveAccidentals,
  spellChord,
  transposeChord,
  type Accidentals,
  type AccidentalsPref,
} from '@/features/songs/accidentals'
import { isChordToken } from '@/features/songs/chordpro'
import { normalizeKey, semitonesBetween, transposeKey } from '@/lib/music'

// =============================================================================
// Dados estruturados dos cards de cifra (schemaVersion: 1)
//
// Formato curado por música (fiel a `exemplo-isaias-9.json`):
//   - `schemaVersion`: 1
//   - `song`: { title, artist?, originalKey, timeSignature, bpm? }
//   - `cards`: lista ordenada de cards (seção, bpm, dynamics, cue, lyricCue,
//              instruments { entering, playing, leaving }, rows [{ bars }],
//              footerNote)
//
// Valida schema, acordes reconhecíveis e fechamento de tempos por compasso
// (salvo compassos marcados com `pickup: true`).
// =============================================================================

export type ChordCardsBpmObject = {
  start: number
  changes?: number[]
  note?: string
}

export type ChordCardsBpm = number | ChordCardsBpmObject

export type ChordCardsSongMeta = {
  title: string
  artist?: string | null
  originalKey: string
  timeSignature: string
  bpm?: ChordCardsBpm | null
}

export type ChordCardInstruments = {
  entering: string[]
  playing: string[]
  leaving: string[]
}

export type ChordCardChordSlot = {
  chord: string
  beats: number
  lyric?: string
}

export type ChordCardBar = {
  chords: ChordCardChordSlot[]
  lyric?: string
  pickup?: boolean
  mark?: string
}

export type ChordCardRow = {
  bars: ChordCardBar[]
}

export type ChordCard = {
  section: string
  bpm?: number | string | null
  bpmLocked?: boolean
  dynamics?: string
  cue?: string
  lyricCue?: string
  repeat?: string
  instruments?: ChordCardInstruments
  rows: ChordCardRow[]
  footerNote?: string
}

export type ChordCardsDeck = {
  schemaVersion: 1
  song: ChordCardsSongMeta
  cards: ChordCard[]
}

export type ParseCardsResult = { ok: true; data: ChordCardsDeck } | { ok: false; errors: string[] }

/** Extrai o número de tempos por compasso do numerador de `timeSignature` (ex.: "4/4" → 4, "6/8" → 6). */
export function beatsInTimeSignature(timeSignature: string): number {
  const m = timeSignature.trim().match(/^(\d{1,2})\/(\d{1,2})$/)
  if (!m) return 4
  const num = Number(m[1])
  return Number.isFinite(num) && num > 0 ? num : 4
}

/** Formata o BPM/click do cabeçalho da música (ex.: "65 → 68 → 71 → 75 BPM"). */
export function formatSongBpm(bpm: ChordCardsBpm | null | undefined): {
  main: string
  note?: string
} | null {
  if (bpm === null || bpm === undefined) return null
  if (typeof bpm === 'number') return { main: `${bpm} BPM` }
  const steps = [bpm.start, ...(bpm.changes ?? [])]
  return {
    main: `${steps.join(' → ')} BPM`,
    note: bpm.note?.trim() || undefined,
  }
}

const bpmNumberSchema = z
  .number()
  .int('BPM deve ser um número inteiro.')
  .min(20, 'BPM mínimo é 20.')
  .max(300, 'BPM máximo é 300.')

const bpmSchema = z.union([
  bpmNumberSchema,
  z.object({
    start: bpmNumberSchema,
    changes: z.array(bpmNumberSchema).max(20).optional(),
    note: z.string().trim().max(120).optional(),
  }),
  z.null(),
])

const chordSlotSchema = z.object({
  chord: z
    .string()
    .trim()
    .max(32, 'Acorde muito longo.')
    .superRefine((c, ctx) => {
      if (c === '') return
      if (!isChordToken(c)) {
        ctx.addIssue({
          code: 'custom',
          message: `Acorde inválido: "${c}". Use notação padrão (ex.: C, G/B, Am7, F#m7(b5), A4(6)) ou "" para compasso vazio.`,
        })
      }
    }),
  beats: z
    .number()
    .int('Tempos (beats) deve ser um número inteiro.')
    .min(1, 'Cada acorde precisa ter pelo menos 1 tempo.')
    .max(16, 'Máximo de 16 tempos por acorde.'),
  lyric: z.string().trim().max(120).optional(),
})

const barSchema = z.object({
  chords: z
    .array(chordSlotSchema)
    .min(1, 'Cada compasso precisa ter pelo menos 1 acorde.')
    .max(8, 'Máximo de 8 acordes por compasso.'),
  lyric: z.string().trim().max(160).optional(),
  pickup: z.boolean().optional(),
  mark: z.string().trim().max(60).optional(),
})

const rowSchema = z.object({
  bars: z
    .array(barSchema)
    .min(1, 'Cada linha precisa ter pelo menos 1 compasso.')
    .max(2, 'Use no máximo 2 compassos por linha.'),
})

const instrumentIdSchema = z.string().trim().min(1).max(40)

const instrumentsSchema = z
  .object({
    entering: z.array(instrumentIdSchema).default([]),
    playing: z.array(instrumentIdSchema).default([]),
    leaving: z.array(instrumentIdSchema).default([]),
  })
  .optional()

const cardSchema = z.object({
  section: z
    .string()
    .trim()
    .min(1, 'Informe o nome da seção (ex.: INTRO, VERSO 1, REFRÃO).')
    .max(80, 'Nome da seção muito longo (máximo 80 caracteres).'),
  bpm: z.union([bpmNumberSchema, z.string().trim().min(1).max(40), z.null()]).optional(),
  bpmLocked: z.boolean().optional(),
  dynamics: z.string().trim().max(80).optional(),
  cue: z.string().trim().max(100).optional(),
  lyricCue: z.string().trim().max(160).optional(),
  repeat: z.string().trim().max(60).optional(),
  instruments: instrumentsSchema,
  rows: z
    .array(rowSchema)
    .min(1, 'Cada card precisa ter pelo menos 1 linha de compassos.')
    .max(12, 'Máximo de 12 linhas por card.'),
  footerNote: z.string().trim().max(140).optional(),
})

const songMetaSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Informe "song.title" com o nome da música.')
    .max(160, 'Título muito longo.'),
  artist: z.string().trim().max(120).nullable().optional(),
  originalKey: z
    .string()
    .trim()
    .min(1, 'Informe "song.originalKey" com o tom em que os acordes foram escritos.')
    .superRefine((k, ctx) => {
      if (normalizeKey(k) === null) {
        ctx.addIssue({
          code: 'custom',
          message: `Tom original inválido: "${k}". Use um tom como C, G, Bb ou F#m.`,
        })
      }
    })
    .transform((k) => normalizeKey(k) ?? k),
  timeSignature: z
    .string()
    .trim()
    .regex(/^\d{1,2}\/\d{1,2}$/, 'Compasso inválido em "song.timeSignature" (ex.: 4/4, 3/4, 6/8).'),
  bpm: bpmSchema.optional(),
})

const deckSchema = z
  .object({
    schemaVersion: z.literal(1, {
      error: 'Informe "schemaVersion": 1.',
    }),
    song: songMetaSchema,
    cards: z
      .array(cardSchema)
      .min(1, 'Cadastre pelo menos 1 card em "cards".')
      .max(60, 'Máximo de 60 cards por música.'),
  })
  .superRefine((deck, ctx) => {
    const expectedBeats = beatsInTimeSignature(deck.song.timeSignature)
    deck.cards.forEach((card, ci) => {
      card.rows.forEach((row, ri) => {
        row.bars.forEach((bar, bi) => {
          if (bar.pickup) return
          const total = bar.chords.reduce((sum, c) => sum + c.beats, 0)
          if (total !== expectedBeats) {
            ctx.addIssue({
              code: 'custom',
              path: ['cards', ci, 'rows', ri, 'bars', bi, 'chords'],
              message: `Soma dos tempos do compasso é ${total}, esperado ${expectedBeats} (${deck.song.timeSignature}). Para anacruse/virada, marque "pickup": true.`,
            })
          }
        })
      })
    })
  })

function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return 'raiz'
  return path
    .map((part, i) =>
      typeof part === 'number' ? `[${part}]` : i === 0 ? String(part) : `.${String(part)}`,
    )
    .join('')
}

/** Valida um valor desconhecido (ex.: coluna `songs.cards_data`) como deck v1. */
export function parseChordCardsData(value: unknown): ParseCardsResult {
  if (value === null || value === undefined) {
    return { ok: false, errors: ['Nenhum dado de cards encontrado.'] }
  }
  const parsed = deckSchema.safeParse(value)
  if (parsed.success) return { ok: true, data: parsed.data }
  const errors = parsed.error.issues.map(
    (issue) => `${formatIssuePath(issue.path)}: ${issue.message}`,
  )
  return { ok: false, errors }
}

/** Valida uma string JSON colada ou enviada por arquivo. */
export function parseChordCardsJson(raw: string): ParseCardsResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, errors: ['Cole o JSON dos cards ou selecione um arquivo .json.'] }
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(trimmed)
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'erro de sintaxe'
    return {
      ok: false,
      errors: [`JSON inválido (${detail}). Verifique vírgulas, chaves e aspas.`],
    }
  }
  return parseChordCardsData(parsedJson)
}

/** Retorna o deck válido ou null (útil para checar rapidamente se uma música tem cards). */
export function readChordCards(value: unknown): ChordCardsDeck | null {
  const res = parseChordCardsData(value)
  return res.ok ? res.data : null
}

export function hasChordCards(value: unknown): boolean {
  return readChordCards(value) !== null
}

/**
 * Calcula quantos semitons transpor os cards a partir do tom original do deck
 * (`deck.song.originalKey`) até o tom atual exibido na tela da música.
 */
export function semitonesForDeck(
  deckOriginalKey: string,
  targetDisplayKey: string | null | undefined,
  fallbackSemitones = 0,
): number {
  if (targetDisplayKey) {
    return semitonesBetween(deckOriginalKey, targetDisplayKey)
  }
  return fallbackSemitones
}

/**
 * Transpõe todos os acordes do deck (raiz e baixo após `/`, preservando
 * qualidade e extensões exatamente), com sustenido/bemol coerente com o tom
 * de destino.
 */
export function transposeChordCardsDeck(
  deck: ChordCardsDeck,
  semitones: number,
  accidentalsPref: AccidentalsPref = 'auto',
): {
  deck: ChordCardsDeck
  currentKey: string
  accidentals: Accidentals | null
} {
  const rawKey = transposeKey(deck.song.originalKey, semitones)
  const accidentals = resolveAccidentals(accidentalsPref, rawKey)
  const currentKey = accidentalsPref !== 'auto' ? spellChord(rawKey, accidentalsPref) : rawKey

  const cards: ChordCard[] = deck.cards.map((card) => ({
    ...card,
    rows: card.rows.map((row) => ({
      ...row,
      bars: row.bars.map((bar) => ({
        ...bar,
        chords: bar.chords.map((slot) => ({
          ...slot,
          chord: slot.chord ? transposeChord(slot.chord, semitones, accidentals) : '',
        })),
      })),
    })),
  }))

  return {
    deck: { ...deck, cards },
    currentKey,
    accidentals,
  }
}

/** Gera um JSON de exemplo válido no formato schemaVersion 1 (3 cards) para facilitar a importação. */
export function sampleChordCardsJson(song: {
  title?: string | null
  artist?: string | null
  original_key?: string | null
  bpm?: number | null
  time_signature?: string | null
}): string {
  const key = normalizeKey(song.original_key ?? '') ?? 'C'
  const bpm = song.bpm ?? 72
  const base: ChordCardsDeck = {
    schemaVersion: 1,
    song: {
      title: song.title || 'Nome da música',
      artist: song.artist || undefined,
      originalKey: 'C',
      timeSignature: '4/4',
      bpm,
    },
    cards: [
      {
        section: 'INTRO',
        bpm,
        dynamics: 'SUAVE',
        cue: '[intro]',
        repeat: '1x',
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
        ],
      },
      {
        section: 'VERSO 1',
        bpm,
        dynamics: 'BANDA SUAVE',
        cue: '[verso]',
        repeat: '1x',
        instruments: {
          entering: ['teclas'],
          playing: ['guitarra'],
          leaving: [],
        },
        rows: [
          {
            bars: [
              { chords: [{ chord: 'C', beats: 4 }], lyric: 'Primeira frase' },
              { chords: [{ chord: 'G/B', beats: 4 }], lyric: 'do verso' },
            ],
          },
          {
            bars: [
              { chords: [{ chord: 'Am7', beats: 4 }], lyric: 'Seguindo no' },
              { chords: [{ chord: 'F7M', beats: 4 }], lyric: 'segundo compasso' },
            ],
          },
        ],
      },
      {
        section: 'REFRÃO',
        bpm: `${bpm} fixo`,
        dynamics: 'BANDA FORTE',
        cue: '[refrão]',
        repeat: '2x',
        instruments: {
          entering: ['baixo', 'bateria'],
          playing: ['guitarra', 'teclas'],
          leaving: [],
        },
        rows: [
          {
            bars: [
              { chords: [{ chord: 'Am', beats: 4 }], lyric: 'Canto principal' },
              { chords: [{ chord: 'Em', beats: 4 }], lyric: 'do refrão' },
            ],
          },
          {
            bars: [
              { chords: [{ chord: 'C/G', beats: 4 }], lyric: 'Letra dentro' },
              { chords: [{ chord: 'F9', beats: 4 }], lyric: 'de cada compasso' },
            ],
          },
        ],
      },
    ],
  }
  const diff = semitonesBetween('C', key)
  const ready = diff === 0 ? base : transposeChordCardsDeck(base, diff, 'auto').deck
  return JSON.stringify(
    {
      ...ready,
      song: {
        ...ready.song,
        originalKey: key,
      },
    },
    null,
    2,
  )
}
