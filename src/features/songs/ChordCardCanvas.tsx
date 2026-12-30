import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

import {
  formatSongBpm,
  type ChordCard,
  type ChordCardBar,
  type ChordCardsSongMeta,
} from '@/features/songs/chord-cards'
import { cn } from '@/lib/utils'

/** Cor de fundo única do card e das eventuais faixas laterais/superiores na tela cheia. */
export const CARD_BG = '#0b0d11'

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
 * Desenha um card de cifra v2 na proporção 9:16 (referência 1080×1920):
 * - Fundo escuro (#0b0d11) com destaque verde-limão (#d4f04a) em acordes e seção;
 * - Textos superiores grandes e legíveis de longe no pedestal;
 * - Trecho da letra (`lyricCue`) em destaque no começo da seção + selo grande de repetição (`repeat`);
 * - Grade de 2 compassos por linha aproveitando toda a altura útil, com barras `/` por tempo;
 * - Sem quebra de linha e com auto-ajuste proporcional de escala para nunca cortar ou rolar.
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

  const hasBarLyrics = card.rows.some((r) =>
    r.bars.some((b) => Boolean(b.lyric) || b.chords.some((c) => Boolean(c.lyric))),
  )

  // Aproveita o máximo de espaço quando há 1..4 linhas; ajusta em cards com letra por compasso ou 1º card para nunca cortar.
  const baseDensity = isFirst
    ? rowCount <= 2
      ? 1.06
      : rowCount <= 3
        ? 0.96
        : rowCount <= 4
          ? 0.84
          : 0.72
    : rowCount <= 2
      ? 1.12
      : rowCount <= 3
        ? 1.04
        : rowCount <= 4
          ? 0.94
          : rowCount <= 5
            ? 0.84
            : 0.74
  const density =
    hasBarLyrics && rowCount >= 4 ? Number((baseDensity * 0.88).toFixed(2)) : baseDensity

  const bodySlotRef = useRef<HTMLDivElement>(null)
  const bodyContentRef = useRef<HTMLDivElement>(null)
  const [fitScale, setFitScale] = useState(1)

  // Se algum card muito denso passar da altura disponível, reduz proporcionalmente o bloco inteiro (nunca corta nem rola).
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
      className={cn('relative flex flex-col overflow-hidden text-[#f5f5f0] select-none', className)}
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
          paddingLeft: '4.6cqw',
          paddingRight: '4.6cqw',
          paddingTop: topSafeSpace ? '11.2cqw' : '4.4cqw',
          paddingBottom: '3.6cqw',
        }}
      >
        <div ref={bodySlotRef} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            ref={bodyContentRef}
            className="flex min-h-full w-full flex-col"
            style={{
              gap: '2.8cqw',
              transform: fitScale < 0.995 ? `scale(${fitScale})` : undefined,
              transformOrigin: 'top left',
              width: fitScale < 0.995 ? `${100 / fitScale}%` : '100%',
            }}
          >
            {/* Cabeçalho da música: grande, limpo e com tom atual destacado em verde */}
            {isFirst ? (
              <header
                className="flex flex-col border-b border-white/15 pb-[2.4cqw]"
                style={{ gap: '1.4cqw' }}
              >
                <div className="flex items-start justify-between gap-[2.5cqw]">
                  <div className="min-w-0 flex-1">
                    <h1
                      className="truncate font-extrabold tracking-tight text-[#f5f5f0]"
                      style={{ fontSize: '7.4cqw', lineHeight: 1.08 }}
                    >
                      {songMeta.title || songTitle}
                    </h1>
                    {songMeta.artist && (
                      <p
                        className="mt-[0.6cqw] truncate text-[#a1a1aa]"
                        style={{ fontSize: '3.8cqw', lineHeight: 1.2 }}
                      >
                        {songMeta.artist}
                      </p>
                    )}
                  </div>
                  <div
                    data-card-key={currentKey}
                    className="flex shrink-0 flex-col items-center rounded-[2.4cqw] border border-[#d4f04a]/50 bg-[#d4f04a]/15 px-[3.2cqw] py-[1.2cqw]"
                  >
                    <span
                      className="font-bold tracking-[0.12em] text-[#d4f04a]/85 uppercase"
                      style={{ fontSize: '2.4cqw', lineHeight: 1.05 }}
                    >
                      TOM
                    </span>
                    <span
                      className="font-mono font-extrabold text-[#d4f04a]"
                      style={{ fontSize: '6.4cqw', lineHeight: 1.05 }}
                    >
                      {currentKey}
                    </span>
                  </div>
                </div>

                <div
                  className="flex flex-wrap items-center gap-x-[2.4cqw] gap-y-[0.5cqw] text-[#d4d4d8]"
                  style={{ fontSize: '3.8cqw', lineHeight: 1.25 }}
                >
                  {currentKey !== songMeta.originalKey && (
                    <span className="whitespace-nowrap text-[#a1a1aa]">
                      Original{' '}
                      <strong className="font-semibold text-[#f5f5f0]">
                        {songMeta.originalKey}
                      </strong>
                    </span>
                  )}
                  <span className="whitespace-nowrap">
                    Compasso{' '}
                    <strong className="font-bold text-[#f5f5f0]">{songMeta.timeSignature}</strong>
                  </span>
                  {bpmHeader && (
                    <span className="truncate">
                      Click <strong className="font-bold text-[#f5f5f0]">{bpmHeader.main}</strong>
                    </span>
                  )}
                </div>
              </header>
            ) : (
              <header className="flex flex-nowrap items-center justify-between gap-[2.4cqw] border-b border-white/15 pb-[2cqw]">
                <span
                  className="truncate font-semibold text-[#e4e4e7]"
                  style={{ fontSize: '4.4cqw', lineHeight: 1.15 }}
                >
                  {songMeta.title || songTitle}
                </span>
                <span
                  data-card-key={currentKey}
                  className="shrink-0 rounded-[1.8cqw] border border-[#d4f04a]/45 bg-[#d4f04a]/12 px-[2.6cqw] py-[0.8cqw] font-mono font-bold whitespace-nowrap text-[#d4f04a]"
                  style={{ fontSize: '4.4cqw', lineHeight: 1.1 }}
                >
                  TOM {currentKey}
                </span>
              </header>
            )}

            {/* Barra da seção: etiqueta verde grande + selo de repetição + BPM (sem quebrar) */}
            <div className="flex flex-nowrap items-center" style={{ gap: '2cqw' }}>
              <span
                data-card-section
                className="shrink-0 rounded-[1.8cqw] bg-[#d4f04a] font-extrabold tracking-[0.04em] whitespace-nowrap text-[#0b0d11] uppercase"
                style={{
                  fontSize: '5.4cqw',
                  lineHeight: 1.08,
                  paddingLeft: '3cqw',
                  paddingRight: '3cqw',
                  paddingTop: '1.5cqw',
                  paddingBottom: '1.5cqw',
                }}
              >
                {card.section}
              </span>

              {card.repeat && (
                <span
                  data-card-repeat={card.repeat}
                  className="shrink-0 rounded-[1.8cqw] border-[#d4f04a] bg-[#d4f04a]/18 font-extrabold tracking-[0.03em] whitespace-nowrap text-[#d4f04a] uppercase"
                  style={{
                    fontSize: '5cqw',
                    lineHeight: 1.08,
                    borderWidth: '0.45cqw',
                    paddingLeft: '2.6cqw',
                    paddingRight: '2.6cqw',
                    paddingTop: '1.15cqw',
                    paddingBottom: '1.15cqw',
                  }}
                >
                  {card.repeat}
                </span>
              )}

              {sectionBpm && (
                <span
                  className={cn(
                    'ml-auto inline-flex shrink-0 items-center rounded-[1.8cqw] font-bold whitespace-nowrap',
                    isBpmLocked
                      ? 'border border-white/30 bg-white/15 text-[#f5f5f0]'
                      : 'border border-white/25 bg-white/[0.06] text-[#e4e4e7]',
                  )}
                  style={{
                    fontSize: '4.4cqw',
                    lineHeight: 1.08,
                    paddingLeft: '2.4cqw',
                    paddingRight: '2.4cqw',
                    paddingTop: '1.2cqw',
                    paddingBottom: '1.2cqw',
                    gap: '0.9cqw',
                  }}
                >
                  <span aria-hidden="true">♩</span>
                  <span>{sectionBpm.text}</span>
                </span>
              )}
            </div>

            {/* Dinâmica e deixa da guia: grandes e bem contrastadas */}
            {(card.dynamics || card.cue) && (
              <p
                className="truncate whitespace-nowrap"
                style={{ fontSize: '4.4cqw', lineHeight: 1.2 }}
              >
                {card.dynamics && (
                  <strong className="font-bold tracking-wide text-[#f5f5f0] uppercase">
                    {card.dynamics}
                  </strong>
                )}
                {card.dynamics && card.cue ? '  ' : ''}
                {card.cue && <span className="font-medium text-[#a1a1aa]">{card.cue}</span>}
              </p>
            )}

            {/* Instrumentos da seção: grandes, na mesma linha sem quebrar */}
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

            {/* Trecho da letra em destaque no começo da seção */}
            {card.lyricCue && (
              <div
                data-card-lyric-cue
                className="rounded-r-[2cqw] border-l-[#d4f04a] bg-white/[0.06]"
                style={{
                  borderLeftWidth: '1cqw',
                  paddingLeft: '3.2cqw',
                  paddingRight: '3cqw',
                  paddingTop: '2cqw',
                  paddingBottom: '2cqw',
                }}
              >
                <p
                  className="line-clamp-2 font-semibold text-[#f5f5f0] italic"
                  style={{ fontSize: '4.4cqw', lineHeight: 1.2 }}
                >
                  “{card.lyricCue.replace(/^[“"]|[”"]$/g, '')}”
                </p>
              </div>
            )}

            {/* Grade de compassos: ocupa todo o espaço restante da tela, sempre 2 compassos por linha */}
            <div className="flex flex-1 flex-col overflow-hidden rounded-[2.4cqw] border border-white/20 bg-[#12151c]">
              {card.rows.map((row, ri) => {
                const cols = Math.min(row.bars.length, 2)
                const isLastRow = ri === card.rows.length - 1
                return (
                  <div
                    key={ri}
                    className={cn(
                      'grid flex-1',
                      cols === 1 ? 'grid-cols-1' : 'grid-cols-2',
                      !isLastRow && 'border-b border-white/15',
                    )}
                  >
                    {row.bars.map((bar, bi) => (
                      <BarCell key={bi} bar={bar} hasRightBorder={cols > 1 && bi === 0} />
                    ))}
                  </div>
                )
              })}
            </div>

            {/* Aviso de mudança em destaque no fim do bloco (ex.: ↗ click sobe: 65 → 68) */}
            {card.footerNote && (
              <div className="pt-[0.4cqw]">
                <p
                  data-card-footer-note
                  className="inline-block border-b-[#d4f04a] font-bold whitespace-nowrap text-[#d4f04a]"
                  style={{
                    fontSize: '4.5cqw',
                    lineHeight: 1.2,
                    borderBottomWidth: '0.5cqw',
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
        <footer className="flex items-center justify-between border-t border-white/10 pt-[2.2cqw]">
          <div className="flex items-center gap-[1.5cqw]" aria-hidden="true">
            {totalCards <= 14 &&
              Array.from({ length: totalCards }, (_, i) => (
                <span
                  key={i}
                  className="rounded-full transition-all"
                  style={{
                    width: i === cardIndex ? '4.8cqw' : '1.7cqw',
                    height: '1.7cqw',
                    backgroundColor: i === cardIndex ? '#d4f04a' : 'rgba(255,255,255,0.24)',
                  }}
                />
              ))}
          </div>
          <span
            data-card-counter
            className="font-mono font-semibold text-white/65"
            style={{ fontSize: '3.4cqw', lineHeight: 1 }}
          >
            {cardIndex + 1} de {totalCards}
          </span>
        </footer>
      </div>
    </div>
  )
}

function BarCell({ bar, hasRightBorder }: { bar: ChordCardBar; hasRightBorder: boolean }) {
  const mark = bar.mark?.trim() || undefined
  const hasAnyChord = bar.chords.some((c) => c.chord.trim() !== '')
  const maxChordLen = Math.max(0, ...bar.chords.map((c) => c.chord.length))
  const chordSizeCqw =
    bar.chords.length > 1
      ? maxChordLen >= 6
        ? 6.4
        : maxChordLen >= 4
          ? 7.6
          : 8.8
      : maxChordLen >= 7
        ? 8.4
        : 10.4

  return (
    <div
      data-bar-marked={mark ? 'true' : undefined}
      data-bar-empty={!hasAnyChord ? 'true' : undefined}
      className={cn(
        'relative flex flex-col justify-center',
        hasRightBorder && 'border-r border-white/15',
        mark && 'z-10 bg-[#d4f04a]/[0.09]',
      )}
      style={{
        paddingLeft: '3cqw',
        paddingRight: '2.4cqw',
        paddingTop: `calc(2.1cqw * var(--card-density))`,
        paddingBottom: `calc(1.9cqw * var(--card-density))`,
        ...(mark ? { boxShadow: 'inset 0 0 0 0.9cqw #d4f04a' } : {}),
      }}
    >
      {mark && (
        <span
          data-bar-mark={mark}
          className="max-w-full self-start truncate rounded-[1.1cqw] bg-[#d4f04a] font-extrabold tracking-[0.04em] text-[#0b0d11] uppercase"
          style={{
            fontSize: `calc(2.9cqw * var(--card-density))`,
            lineHeight: 1.08,
            paddingLeft: '1.6cqw',
            paddingRight: '1.6cqw',
            paddingTop: '0.55cqw',
            paddingBottom: '0.55cqw',
            marginBottom: `calc(0.9cqw * var(--card-density))`,
          }}
        >
          {mark}
        </span>
      )}
      <div className="flex w-full flex-nowrap items-start" style={{ gap: '2cqw' }}>
        {bar.chords.map((slot, si) => {
          const isEmpty = slot.chord.trim() === ''
          return (
            <div key={si} className="flex min-w-0 flex-col" style={{ flex: `${slot.beats} 1 0%` }}>
              {hasAnyChord && (
                <span
                  data-card-chord={isEmpty ? undefined : slot.chord}
                  aria-hidden={isEmpty || undefined}
                  className={cn(
                    'font-mono font-extrabold tracking-tight whitespace-nowrap text-[#d4f04a]',
                    isEmpty && 'invisible',
                  )}
                  style={{
                    fontSize: `calc(${chordSizeCqw}cqw * var(--card-density))`,
                    lineHeight: 1.06,
                  }}
                >
                  {isEmpty ? '\u00A0' : slot.chord}
                </span>
              )}
              <div
                className="flex flex-nowrap items-center font-mono font-medium whitespace-nowrap text-white/55"
                style={{
                  fontSize: `calc(4.5cqw * var(--card-density))`,
                  lineHeight: 1.05,
                  gap: `calc(1.9cqw * var(--card-density))`,
                  marginTop: hasAnyChord ? `calc(0.8cqw * var(--card-density))` : 0,
                }}
                aria-label={`${slot.beats} ${slot.beats === 1 ? 'tempo' : 'tempos'}`}
              >
                {Array.from({ length: slot.beats }, (_, beatIdx) => (
                  <span key={beatIdx}>/</span>
                ))}
              </div>
              {slot.lyric && (
                <p
                  data-bar-lyric
                  className="mt-[1.1cqw] line-clamp-2 font-medium text-[#f5f5f0]"
                  style={{
                    fontSize: `calc(4cqw * var(--card-density))`,
                    lineHeight: 1.18,
                  }}
                >
                  {slot.lyric}
                </p>
              )}
            </div>
          )
        })}
      </div>

      {bar.lyric && (
        <p
          data-bar-lyric
          className="mt-[1.2cqw] line-clamp-2 font-medium text-[#f5f5f0]"
          style={{
            fontSize: `calc(4.1cqw * var(--card-density))`,
            lineHeight: 1.18,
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
        'relative flex flex-1 flex-col items-center justify-center rounded-[2.2cqw] border',
        isEntering && 'border-[#d4f04a] bg-[#d4f04a]/15 text-[#d4f04a]',
        state === 'playing' && 'border-white/15 bg-white/[0.04] text-white/55',
        isLeaving && 'border-[#ff6b5a]/55 bg-[#ff6b5a]/10 text-[#ff6b5a]',
      )}
      style={{
        maxWidth: '21.5cqw',
        paddingTop: '1.8cqw',
        paddingBottom: '1.4cqw',
        paddingLeft: '1.2cqw',
        paddingRight: '1.2cqw',
        gap: '0.9cqw',
      }}
    >
      {isEntering && (
        <span
          aria-hidden="true"
          className="absolute flex items-center justify-center rounded-full bg-[#d4f04a] font-extrabold text-[#0b0d11]"
          style={{
            top: '-1.5cqw',
            right: '-1.5cqw',
            width: '4.8cqw',
            height: '4.8cqw',
            fontSize: '3.5cqw',
            lineHeight: 1,
          }}
        >
          +
        </span>
      )}
      <div
        className="relative flex items-center justify-center"
        style={{ width: '8.2cqw', height: '8.2cqw' }}
      >
        <InstrumentIcon id={id} />
        {isLeaving && (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-1/2 -rotate-12 bg-[#ff6b5a]"
            style={{ height: '0.6cqw' }}
          />
        )}
      </div>
      <span
        className={cn(
          'max-w-full truncate font-bold tracking-[0.03em] uppercase',
          isLeaving && 'line-through',
        )}
        style={{ fontSize: '2.7cqw', lineHeight: 1.1 }}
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
        strokeWidth="1.9"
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
        strokeWidth="1.9"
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
        strokeWidth="1.9"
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
        strokeWidth="1.9"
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
      strokeWidth="1.9"
      className="size-full"
      aria-hidden="true"
    >
      <path d="M9 18V6l10-2v12" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="16" r="2.5" />
    </svg>
  )
}
