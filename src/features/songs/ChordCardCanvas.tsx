import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

import {
  formatSongBpm,
  type ChordCard,
  type ChordCardBar,
  type ChordCardsSongMeta,
} from '@/features/songs/chord-cards'
import { cn } from '@/lib/utils'

/** Cor de fundo única do card e das eventuais faixas laterais/superiores na tela cheia. */
export const CARD_BG = '#ffffff'

const INSTRUMENT_LABELS: Record<string, string> = {
  guitarra: 'GUITARRA',
  teclas: 'TECLAS',
  teclado: 'TECLAS',
  piano: 'PIANO',
  baixo: 'BAIXO',
  bateria: 'BATERIA',
  violao: 'VIOLÃO',
  voz: 'VOZ',
  vocal: 'VOCAL',
  metais: 'METAIS',
  cordas: 'CORDAS',
  percussao: 'PERCUSSÃO',
}

function instrumentLabel(id: string): string {
  const key = id
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
  return INSTRUMENT_LABELS[key] ?? id.toUpperCase()
}

function formatSectionBpm(bpm: number | string): { text: string; locked: boolean } {
  const raw = String(bpm).trim()
  const locked = /\bfixo\b/i.test(raw)
  const text = raw.startsWith('♩') || raw.startsWith('=') || raw.startsWith('≈') ? raw : `= ${raw}`
  return { text, locked }
}

/**
 * Desenha um card de cifra na proporção 9:16 (referência 1080×1920) no padrão
 * visual PraiseCharts (fundo branco, texto preto, grade de 2 compassos por linha,
 * barras inclinadas `/` por tempo e caixinhas de instrumentos), escalando
 * proporcionalmente via `container-type: size` e auto-ajuste de escala para
 * garantir que nada quebre, corte ou role dentro do card.
 */
export function ChordCardCanvas({
  card,
  songMeta,
  songTitle,
  currentKey,
  cardIndex,
  totalCards,
  className,
  style,
  topSafeSpace = false,
}: {
  card: ChordCard
  songMeta: ChordCardsSongMeta
  songTitle: string
  currentKey: string
  cardIndex: number
  totalCards: number
  className?: string
  style?: CSSProperties
  /** Reserva espaço discreto no topo para os controles da tela cheia. */
  topSafeSpace?: boolean
}) {
  const isFirst = cardIndex === 0
  const rowCount = card.rows.length
  const hasInstruments = Boolean(
    card.instruments &&
    (card.instruments.entering.length > 0 ||
      card.instruments.playing.length > 0 ||
      card.instruments.leaving.length > 0),
  )

  const density = isFirst
    ? rowCount <= 3
      ? 0.94
      : rowCount <= 4
        ? 0.82
        : 0.72
    : rowCount <= 4
      ? 1
      : rowCount <= 5
        ? 0.88
        : rowCount <= 6
          ? 0.78
          : 0.66

  const bodySlotRef = useRef<HTMLDivElement>(null)
  const bodyContentRef = useRef<HTMLDivElement>(null)
  const [fitScale, setFitScale] = useState(1)

  // Se algum card denso passar da altura disponível, reduz proporcionalmente o bloco inteiro (nunca corta nem rola).
  useLayoutEffect(() => {
    const slot = bodySlotRef.current
    const content = bodyContentRef.current
    if (!slot || !content) return

    const measure = () => {
      const availH = slot.clientHeight
      const availW = slot.clientWidth
      const contentH = content.scrollHeight
      const contentW = content.scrollWidth
      if (!availH || !availW || !contentH || !contentW) return
      const next = Math.min(1, availH / contentH, availW / contentW)
      setFitScale((prev) => (Math.abs(prev - next) < 0.005 ? prev : next))
    }

    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(slot)
    ro.observe(content)
    return () => ro.disconnect()
  }, [card, currentKey, isFirst, topSafeSpace])

  const bpmHeader = formatSongBpm(songMeta.bpm)
  const sectionBpm = card.bpm !== null && card.bpm !== undefined ? formatSectionBpm(card.bpm) : null
  const isBpmLocked = Boolean(card.bpmLocked || sectionBpm?.locked)

  const instrumentItems: { id: string; state: 'playing' | 'entering' | 'leaving' }[] = []
  if (card.instruments) {
    for (const id of card.instruments.playing) instrumentItems.push({ id, state: 'playing' })
    for (const id of card.instruments.entering) instrumentItems.push({ id, state: 'entering' })
    for (const id of card.instruments.leaving) instrumentItems.push({ id, state: 'leaving' })
  }

  return (
    <div
      data-chord-card={cardIndex}
      className={cn('relative flex flex-col overflow-hidden text-[#111111] select-none', className)}
      style={
        {
          backgroundColor: CARD_BG,
          containerType: 'size',
          '--card-density': density,
          ...style,
        } as CSSProperties
      }
    >
      <div
        className="flex h-full w-full flex-col justify-between"
        style={{
          paddingLeft: '5.2cqw',
          paddingRight: '5.2cqw',
          paddingTop: topSafeSpace ? '11cqw' : '4.8cqw',
          paddingBottom: '4cqw',
        }}
      >
        <div ref={bodySlotRef} className="relative min-h-0 flex-1 overflow-hidden">
          <div
            ref={bodyContentRef}
            className="flex w-full flex-col"
            style={{
              gap: '2.5cqw',
              transform: fitScale < 0.995 ? `scale(${fitScale})` : undefined,
              transformOrigin: 'top left',
              width: fitScale < 0.995 ? `${100 / fitScale}%` : '100%',
            }}
          >
            {/* Cabeçalho completo no 1º card; cabeçalho enxuto nos demais mantendo o tom visível */}
            {isFirst ? (
              <header className="flex flex-col" style={{ gap: '1.5cqw' }}>
                <div className="flex items-baseline justify-between gap-[2cqw]">
                  <h1
                    className="truncate font-extrabold tracking-tight text-[#111111]"
                    style={{ fontSize: '8.2cqw', lineHeight: 1.05 }}
                  >
                    {songMeta.title || songTitle}
                  </h1>
                </div>
                {songMeta.artist && (
                  <p
                    className="truncate text-[#52525b]"
                    style={{ fontSize: '3.2cqw', lineHeight: 1.2 }}
                  >
                    {songMeta.artist}
                  </p>
                )}
                <div
                  className="w-full bg-[#111111]"
                  style={{ height: '0.55cqw', marginTop: '0.3cqw' }}
                />
                <div
                  className="flex flex-col text-[#18181b]"
                  style={{ fontSize: '3.6cqw', lineHeight: 1.35, gap: '0.4cqw' }}
                >
                  <p data-card-key={currentKey} className="whitespace-nowrap">
                    Tom: <strong className="font-bold text-[#111111]">{currentKey}</strong>
                    {currentKey !== songMeta.originalKey && (
                      <span className="text-[#52525b]"> (original {songMeta.originalKey})</span>
                    )}
                    {' · '}Compasso:{' '}
                    <strong className="font-bold text-[#111111]">{songMeta.timeSignature}</strong>
                  </p>
                  {bpmHeader && (
                    <p className="truncate">
                      Click: <strong className="font-bold text-[#111111]">{bpmHeader.main}</strong>
                      {bpmHeader.note && (
                        <span className="text-[#52525b]"> ({bpmHeader.note})</span>
                      )}
                    </p>
                  )}
                </div>
                <div className="w-full bg-[#d4d4d8]" style={{ height: '0.22cqw' }} />
              </header>
            ) : (
              <header
                className="flex flex-nowrap items-center justify-between gap-[2cqw] border-b border-[#e4e4e7] pb-[1.5cqw] text-[#52525b]"
                style={{ fontSize: '3.1cqw', lineHeight: 1.2 }}
              >
                <span className="truncate font-medium">{songMeta.title || songTitle}</span>
                <span data-card-key={currentKey} className="shrink-0 font-mono whitespace-nowrap">
                  Tom <strong className="font-bold text-[#111111]">{currentKey}</strong>
                  {' · '}
                  {songMeta.timeSignature}
                </span>
              </header>
            )}

            {/* Bloco da seção: etiqueta preta + caixa BPM juntos na mesma linha sem quebrar */}
            <div className="flex flex-nowrap items-center" style={{ gap: '2cqw' }}>
              <span
                data-card-section
                className="shrink-0 bg-[#111111] font-extrabold tracking-[0.04em] whitespace-nowrap text-white uppercase"
                style={{
                  fontSize: '4.6cqw',
                  lineHeight: 1.1,
                  paddingLeft: '2.6cqw',
                  paddingRight: '2.6cqw',
                  paddingTop: '1.2cqw',
                  paddingBottom: '1.2cqw',
                }}
              >
                {card.section}
              </span>
              {sectionBpm && (
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center font-bold whitespace-nowrap',
                    isBpmLocked
                      ? 'bg-[#111111] text-white'
                      : 'border border-[#111111] bg-white text-[#111111]',
                  )}
                  style={{
                    fontSize: '4.1cqw',
                    lineHeight: 1.1,
                    paddingLeft: '2.2cqw',
                    paddingRight: '2.2cqw',
                    paddingTop: '1.05cqw',
                    paddingBottom: '1.05cqw',
                    gap: '0.9cqw',
                  }}
                >
                  <span aria-hidden="true">♩</span>
                  <span>{sectionBpm.text}</span>
                </span>
              )}
            </div>

            {/* Caixinhas de instrumentos na mesma linha sem quebrar */}
            {hasInstruments && (
              <div className="flex flex-nowrap items-center" style={{ gap: '2cqw' }}>
                {instrumentItems.map((item) => (
                  <InstrumentBadge
                    key={`${item.state}-${item.id}`}
                    id={item.id}
                    state={item.state}
                  />
                ))}
              </div>
            )}

            {/* Dinâmica, cue e trecho de letra guia */}
            {(card.dynamics || card.cue || card.lyricCue) && (
              <div className="flex flex-col" style={{ gap: '0.6cqw' }}>
                {(card.dynamics || card.cue) && (
                  <p
                    className="truncate whitespace-nowrap"
                    style={{ fontSize: '3.6cqw', lineHeight: 1.25 }}
                  >
                    {card.dynamics && (
                      <strong className="font-bold text-[#111111]">{card.dynamics}</strong>
                    )}
                    {card.dynamics && card.cue ? ' ' : ''}
                    {card.cue && <span className="text-[#52525b]">{card.cue}</span>}
                  </p>
                )}
                {card.lyricCue && (
                  <p
                    className="truncate text-[#27272a] italic"
                    style={{ fontSize: '3.7cqw', lineHeight: 1.25 }}
                  >
                    “{card.lyricCue.replace(/^[“"]|[”"]$/g, '')}”
                  </p>
                )}
              </div>
            )}

            {/* Grade de compassos: sempre 2 compassos por linha quando houver 2 (nunca vira 1) */}
            <div
              className="flex flex-col border-t border-l border-[#71717a]"
              style={{ marginTop: '0.4cqw' }}
            >
              {card.rows.map((row, ri) => {
                const cols = Math.min(row.bars.length, 2)
                return (
                  <div key={ri} className={cn('grid', cols === 1 ? 'grid-cols-1' : 'grid-cols-2')}>
                    {row.bars.map((bar, bi) => (
                      <BarCell key={bi} bar={bar} />
                    ))}
                  </div>
                )
              })}
            </div>

            {/* Aviso de mudança em destaque no fim do bloco (ex.: ↗ click sobe: 65 → 68) */}
            {card.footerNote && (
              <div className="pt-[1cqw]">
                <p
                  data-card-footer-note
                  className="inline-block border-b-[#111111] font-bold whitespace-nowrap text-[#111111]"
                  style={{
                    fontSize: '4cqw',
                    lineHeight: 1.25,
                    borderBottomWidth: '0.55cqw',
                    paddingBottom: '0.7cqw',
                  }}
                >
                  {card.footerNote}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Indicador discreto de posição no rodapé */}
        <footer className="flex items-center justify-between border-t border-[#e4e4e7] pt-[2cqw]">
          <div className="flex items-center gap-[1.3cqw]" aria-hidden="true">
            {totalCards <= 14 &&
              Array.from({ length: totalCards }, (_, i) => (
                <span
                  key={i}
                  className="rounded-full transition-all"
                  style={{
                    width: i === cardIndex ? '4.2cqw' : '1.5cqw',
                    height: '1.5cqw',
                    backgroundColor: i === cardIndex ? '#111111' : '#d4d4d8',
                  }}
                />
              ))}
          </div>
          <span
            data-card-counter
            className="font-mono font-medium text-[#52525b]"
            style={{ fontSize: '3.1cqw', lineHeight: 1 }}
          >
            {cardIndex + 1} de {totalCards}
          </span>
        </footer>
      </div>
    </div>
  )
}

function BarCell({ bar }: { bar: ChordCardBar }) {
  const maxChordLen = Math.max(...bar.chords.map((c) => c.chord.length))
  const chordSizeCqw =
    bar.chords.length > 1
      ? maxChordLen >= 6
        ? 6.2
        : maxChordLen >= 4
          ? 7.2
          : 8.2
      : maxChordLen >= 7
        ? 7.6
        : 9.2

  return (
    <div
      className="flex flex-col justify-between border-r border-b border-[#71717a] bg-white"
      style={{
        paddingLeft: '2.6cqw',
        paddingRight: '2.2cqw',
        paddingTop: `calc(2.2cqw * var(--card-density))`,
        paddingBottom: `calc(1.9cqw * var(--card-density))`,
        minHeight: `calc(21cqw * var(--card-density))`,
      }}
    >
      <div className="flex w-full flex-nowrap items-start" style={{ gap: '1.8cqw' }}>
        {bar.chords.map((slot, si) => (
          <div key={si} className="flex min-w-0 flex-col" style={{ flex: `${slot.beats} 1 0%` }}>
            <span
              data-card-chord={slot.chord}
              className="font-extrabold tracking-tight whitespace-nowrap text-[#111111]"
              style={{
                fontSize: `calc(${chordSizeCqw}cqw * var(--card-density))`,
                lineHeight: 1.08,
              }}
            >
              {slot.chord}
            </span>
            <div
              className="flex flex-nowrap items-center font-normal whitespace-nowrap text-[#52525b]"
              style={{
                fontSize: `calc(4.5cqw * var(--card-density))`,
                lineHeight: 1.1,
                gap: `calc(2cqw * var(--card-density))`,
                marginTop: `calc(1.1cqw * var(--card-density))`,
              }}
              aria-label={`${slot.beats} ${slot.beats === 1 ? 'tempo' : 'tempos'}`}
            >
              {Array.from({ length: slot.beats }, (_, beatIdx) => (
                <span key={beatIdx}>/</span>
              ))}
            </div>
          </div>
        ))}
      </div>

      {bar.lyric && (
        <p
          className="mt-[1.1cqw] truncate text-[#52525b]"
          style={{
            fontSize: `calc(2.9cqw * var(--card-density))`,
            lineHeight: 1.2,
          }}
        >
          {bar.lyric}
        </p>
      )}
    </div>
  )
}

function InstrumentBadge({ id, state }: { id: string; state: 'entering' | 'playing' | 'leaving' }) {
  const label = instrumentLabel(id)
  const isEntering = state === 'entering'
  const isLeaving = state === 'leaving'

  return (
    <div
      data-instrument={id}
      data-instrument-state={state}
      className={cn(
        'relative flex flex-col items-center justify-center rounded-[2cqw] border',
        isEntering && 'border-[#2563eb] bg-[#e8f0fe] text-[#1d4ed8]',
        state === 'playing' && 'border-[#d4d4d8] bg-white text-[#71717a]',
        isLeaving && 'border-[#e5e7eb] bg-white text-[#dc2626]',
      )}
      style={{
        width: '18.5cqw',
        paddingTop: '1.6cqw',
        paddingBottom: '1.3cqw',
        paddingLeft: '1cqw',
        paddingRight: '1cqw',
        gap: '0.8cqw',
      }}
    >
      {isEntering && (
        <span
          aria-hidden="true"
          className="absolute flex items-center justify-center rounded-full bg-[#1d4ed8] font-bold text-white"
          style={{
            top: '-1.4cqw',
            right: '-1.4cqw',
            width: '4.4cqw',
            height: '4.4cqw',
            fontSize: '3.2cqw',
            lineHeight: 1,
          }}
        >
          +
        </span>
      )}
      <div
        className="relative flex items-center justify-center"
        style={{ width: '7.5cqw', height: '7.5cqw' }}
      >
        <InstrumentIcon id={id} />
        {isLeaving && (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-1/2 -rotate-12 bg-[#dc2626]"
            style={{ height: '0.55cqw' }}
          />
        )}
      </div>
      <span
        className={cn(
          'max-w-full truncate font-bold tracking-[0.02em] uppercase',
          isLeaving && 'line-through',
        )}
        style={{ fontSize: '2.3cqw', lineHeight: 1.1 }}
      >
        {label}
      </span>
    </div>
  )
}

function InstrumentIcon({ id }: { id: string }) {
  const key = id
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

  if (key === 'guitarra' || key === 'violao') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="size-full"
        aria-hidden="true"
      >
        <path d="M11 3h2v6.5" strokeLinecap="round" />
        <path
          d="M9.5 10.5c-2.2.8-3.5 2.7-3.5 5 0 3 2.4 5.5 6 5.5s6-2.5 6-5.5c0-2.3-1.3-4.2-3.5-5"
          strokeLinecap="round"
        />
        <circle cx="12" cy="15.5" r="1.8" />
        <path d="M10.2 5h3.6" strokeLinecap="round" />
      </svg>
    )
  }

  if (key === 'teclas' || key === 'teclado' || key === 'piano') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="size-full"
        aria-hidden="true"
      >
        <rect x="3" y="6" width="18" height="12" rx="1.8" />
        <path d="M7.5 6v12M12 6v12M16.5 6v12" />
        <path d="M6.2 6v6.5M10.7 6v6.5M15.2 6v6.5" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    )
  }

  if (key === 'baixo') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="size-full"
        aria-hidden="true"
      >
        <path d="M12 2.5v8" strokeLinecap="round" />
        <path d="M10 4.5h4M10 7h3" strokeLinecap="round" />
        <path
          d="M8.5 11.5c-2 .8-3 2.6-3 4.8 0 2.9 2.5 5.2 6.5 5.2s6.5-2.3 6.5-5.2c0-2.2-1-4-3-4.8"
          strokeLinecap="round"
        />
        <path d="M9.5 16h5" strokeLinecap="round" />
      </svg>
    )
  }

  if (key === 'bateria' || key === 'percussao') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="size-full"
        aria-hidden="true"
      >
        <circle cx="12" cy="15.5" r="4.2" />
        <circle cx="12" cy="15.5" r="1.2" />
        <path d="M4.5 9.5h5M14.5 9.5h5" strokeLinecap="round" />
        <path d="M7 9.5v4M17 9.5v4M8 19.5l-1.5 2M16 19.5l1.5 2" strokeLinecap="round" />
        <path d="M9 5.5l2.5 3M15 5.5l-2.5 3" strokeLinecap="round" />
      </svg>
    )
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="size-full"
      aria-hidden="true"
    >
      <path d="M9 18V6l10-2v12" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </svg>
  )
}
