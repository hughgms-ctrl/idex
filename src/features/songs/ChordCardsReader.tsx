import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { ArrowRight, CheckCircle2, FileText, Layers, ListMusic, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { CARD_BG, ChordCardCanvas } from '@/features/songs/ChordCardCanvas'
import { type ChordCardsDeck } from '@/features/songs/chord-cards'
import { type ReaderMode } from '@/features/songs/reader-mode'
import { cn } from '@/lib/utils'

export type NextSetlistSong = {
  songId: string
  title: string
  key: string | null
  singerName: string | null
  hasCards: boolean
}

/** Seletor compacto Padrão / Cards (usado na tela da música e dentro do leitor de cards). */
export function ReaderModeToggle({
  mode,
  onChange,
  compact = false,
  tone = 'dark',
  className,
}: {
  mode: ReaderMode
  onChange: (mode: ReaderMode) => void
  compact?: boolean
  tone?: 'dark' | 'light'
  className?: string
}) {
  const isLight = tone === 'light'
  return (
    <div
      role="radiogroup"
      aria-label="Formato da cifra"
      data-no-swipe="true"
      className={cn(
        'inline-flex shrink-0 items-center rounded-xl border p-0.5 backdrop-blur-sm',
        isLight ? 'border-black/15 bg-black/[0.04]' : 'border-white/15 bg-black/40',
        className,
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={mode === 'standard'}
        onClick={() => onChange('standard')}
        className={cn(
          'flex items-center gap-1 rounded-[10px] font-medium transition-colors',
          compact ? 'min-h-8 px-2.5 text-xs' : 'min-h-9 px-3 text-xs',
          mode === 'standard'
            ? isLight
              ? 'bg-[#111111] font-semibold text-white'
              : 'bg-primary text-primary-foreground font-semibold'
            : isLight
              ? 'text-neutral-600 hover:text-black'
              : 'text-white/70 hover:text-white',
        )}
      >
        <FileText className="size-3.5" aria-hidden="true" />
        Padrão
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={mode === 'cards'}
        onClick={() => onChange('cards')}
        className={cn(
          'flex items-center gap-1 rounded-[10px] font-medium transition-colors',
          compact ? 'min-h-8 px-2.5 text-xs' : 'min-h-9 px-3 text-xs',
          mode === 'cards'
            ? isLight
              ? 'bg-[#111111] font-semibold text-white'
              : 'bg-primary text-primary-foreground font-semibold'
            : isLight
              ? 'text-neutral-600 hover:text-black'
              : 'text-white/70 hover:text-white',
        )}
      >
        <Layers className="size-3.5" aria-hidden="true" />
        Cards
      </button>
    </div>
  )
}

/**
 * Leitor de cifra em cards em tela cheia (100dvh × 100vw):
 * - Fundo branco contínuo igual ao do card (sem faixas estranhas);
 * - Navegação por arrasto horizontal (swipe) acompanhando o dedo com snap;
 * - Pré-renderiza o card anterior e o seguinte para arrasto sem travar;
 * - Última página gerada pelo sistema com seta e próxima música do setlist;
 * - Mantém tela acesa via Wake Lock API;
 * - Suporta setas do teclado no computador.
 */
export function ChordCardsReader({
  deck,
  songTitle,
  currentKey,
  nextSong,
  inSetlist,
  onSwitchToStandard,
  onExit,
  onOpenNextCards,
  onOpenNextStandard,
  onBackToList,
}: {
  deck: ChordCardsDeck
  songTitle: string
  currentKey: string
  nextSong: NextSetlistSong | null
  inSetlist: boolean
  onSwitchToStandard: () => void
  onExit: () => void
  onOpenNextCards: () => void
  onOpenNextStandard: () => void
  onBackToList: () => void
}) {
  const totalCards = deck.cards.length
  const finalIndex = totalCards
  const [index, setIndex] = useState(0)
  const [dragX, setDragX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    startTime: number
    moved: boolean
  } | null>(null)

  const canSwipePastEnd = Boolean(nextSong && nextSong.hasCards)

  useWakeLock(true)

  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    const prevOverscroll = document.documentElement.style.overscrollBehaviorX
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overscrollBehaviorX = 'none'
    return () => {
      document.body.style.overflow = prevOverflow
      document.documentElement.style.overscrollBehaviorX = prevOverscroll
    }
  }, [])

  const goNext = useCallback(() => {
    if (index < finalIndex) {
      setIndex((i) => Math.min(finalIndex, i + 1))
    } else if (canSwipePastEnd) {
      onOpenNextCards()
    }
  }, [index, finalIndex, canSwipePastEnd, onOpenNextCards])

  const goPrev = useCallback(() => {
    if (index > 0) setIndex((i) => Math.max(0, i - 1))
  }, [index])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        goNext()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goPrev()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        onExit()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goNext, goPrev, onExit])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (e.target instanceof Element && e.target.closest('[data-no-swipe="true"],button,a')) return
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      moved: false,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    setDragX(0)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    if (!g || g.pointerId !== e.pointerId) return
    const rawDx = e.clientX - g.startX
    if (Math.abs(rawDx) > 6) g.moved = true

    if (index === 0 && rawDx > 0) {
      setDragX(rawDx * 0.22)
      return
    }
    if (index === finalIndex && rawDx < 0 && !canSwipePastEnd) {
      setDragX(rawDx * 0.22)
      return
    }
    setDragX(rawDx)
  }

  const finishGesture = (e: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const g = gestureRef.current
    if (!g || g.pointerId !== e.pointerId) return
    gestureRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    setDragging(false)

    if (cancelled) {
      setDragX(0)
      return
    }

    const rawDx = e.clientX - g.startX
    const dt = Math.max(1, performance.now() - g.startTime)
    const velocity = rawDx / dt
    const width = containerRef.current?.clientWidth || window.innerWidth || 360
    const threshold = Math.min(110, width * 0.18)

    setDragX(0)

    if (rawDx < -threshold || velocity < -0.35) {
      if (index < finalIndex) {
        setIndex(index + 1)
      } else if (canSwipePastEnd) {
        onOpenNextCards()
      }
    } else if (rawDx > threshold || velocity > 0.35) {
      if (index > 0) {
        setIndex(index - 1)
      }
    }
  }

  const visibleSlots = useMemo(() => {
    const slots: number[] = []
    if (index > 0) slots.push(index - 1)
    slots.push(index)
    if (index < finalIndex) slots.push(index + 1)
    return slots
  }, [index, finalIndex])

  const frameStyle: CSSProperties = {
    width: 'min(100vw, calc(100dvh * 9 / 16))',
    height: 'min(100dvh, calc(100vw * 16 / 9))',
  }

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={`Leitor de cards: ${songTitle}`}
      data-cards-reader
      data-card-index={index}
      className="fixed inset-0 z-50 h-[100dvh] w-screen overflow-hidden select-none"
      style={{ backgroundColor: CARD_BG, touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finishGesture(e, false)}
      onPointerCancel={(e) => finishGesture(e, true)}
    >
      {/* Controles discretos no topo (sobre o fundo branco, sem cobrir a cifra) */}
      <div
        data-no-swipe="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-3 pt-2.5"
      >
        <div className="pointer-events-auto">
          <ReaderModeToggle
            mode="cards"
            compact
            tone="light"
            onChange={(nextMode) => {
              if (nextMode === 'standard') onSwitchToStandard()
            }}
          />
        </div>
        <button
          type="button"
          onClick={onExit}
          aria-label="Sair do leitor de cards"
          title="Sair"
          className="pointer-events-auto flex size-9 items-center justify-center rounded-full border border-black/15 bg-black/[0.04] text-neutral-700 backdrop-blur-sm transition-colors hover:bg-black/10 hover:text-black"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      {/* Trilha deslizante acompanhando o dedo */}
      <div
        className="relative h-full w-full"
        style={{
          transform: `translate3d(${dragX}px, 0, 0)`,
          transition: dragging ? 'none' : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {visibleSlots.map((slot) => {
          const offsetPercent = (slot - index) * 100
          const isFinal = slot === finalIndex
          return (
            <div
              key={slot}
              className="absolute inset-0 flex items-center justify-center"
              style={{ transform: `translate3d(${offsetPercent}%, 0, 0)` }}
              aria-hidden={slot !== index}
            >
              {isFinal ? (
                <FinalCardSlide
                  style={frameStyle}
                  nextSong={nextSong}
                  inSetlist={inSetlist}
                  onOpenNextCards={onOpenNextCards}
                  onOpenNextStandard={onOpenNextStandard}
                  onBackToList={onBackToList}
                />
              ) : (
                <ChordCardCanvas
                  card={deck.cards[slot]!}
                  songMeta={deck.song}
                  songTitle={songTitle}
                  currentKey={currentKey}
                  cardIndex={slot}
                  totalCards={totalCards}
                  style={frameStyle}
                  topSafeSpace
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function FinalCardSlide({
  style,
  nextSong,
  inSetlist,
  onOpenNextCards,
  onOpenNextStandard,
  onBackToList,
}: {
  style: CSSProperties
  nextSong: NextSetlistSong | null
  inSetlist: boolean
  onOpenNextCards: () => void
  onOpenNextStandard: () => void
  onBackToList: () => void
}) {
  return (
    <div
      data-cards-final-slide
      className="flex flex-col items-center justify-center px-6 text-center text-[#111111]"
      style={{ ...style, backgroundColor: CARD_BG, containerType: 'size' }}
    >
      {nextSong ? (
        nextSong.hasCards ? (
          <div
            role="button"
            tabIndex={0}
            data-next-song-action
            onClick={onOpenNextCards}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onOpenNextCards()
              }
            }}
            className="flex w-full cursor-pointer flex-col items-center gap-[5cqw] rounded-[4cqw] border-2 border-[#111111] bg-white px-[6cqw] py-[10cqw] transition-colors hover:bg-neutral-50"
          >
            <span
              className="bg-[#111111] px-[3cqw] py-[1cqw] font-bold tracking-[0.12em] text-white uppercase"
              style={{ fontSize: '3.2cqw' }}
            >
              Próxima música
            </span>
            <div
              className="flex items-center justify-center rounded-full bg-[#111111] text-white"
              style={{ width: '20cqw', height: '20cqw' }}
            >
              <ArrowRight style={{ width: '10cqw', height: '10cqw' }} aria-hidden="true" />
            </div>
            <h2
              className="font-extrabold tracking-tight text-[#111111]"
              style={{ fontSize: '7cqw', lineHeight: 1.15 }}
            >
              {nextSong.title}
            </h2>
            {nextSong.key && (
              <span
                className="border-2 border-[#111111] bg-white px-[4.5cqw] py-[1.4cqw] font-mono font-bold text-[#111111]"
                style={{ fontSize: '5.2cqw' }}
              >
                Tom {nextSong.key}
              </span>
            )}
            {nextSong.singerName && (
              <p className="text-[#52525b]" style={{ fontSize: '3.4cqw' }}>
                Lead: {nextSong.singerName}
              </p>
            )}
            <p className="mt-[2cqw] text-[#52525b]" style={{ fontSize: '3.2cqw' }}>
              Arraste para a esquerda ou toque para abrir
            </p>
          </div>
        ) : (
          <div className="flex w-full flex-col items-center gap-[4.5cqw] rounded-[4cqw] border-2 border-[#d4d4d8] bg-white px-[6cqw] py-[9cqw]">
            <span
              className="bg-[#52525b] px-[3cqw] py-[1cqw] font-bold tracking-[0.12em] text-white uppercase"
              style={{ fontSize: '3.2cqw' }}
            >
              Próxima música
            </span>
            <div
              className="flex items-center justify-center rounded-full border-2 border-[#71717a] text-[#52525b]"
              style={{ width: '18cqw', height: '18cqw' }}
            >
              <ArrowRight style={{ width: '9cqw', height: '9cqw' }} aria-hidden="true" />
            </div>
            <h2
              className="font-extrabold tracking-tight text-[#111111]"
              style={{ fontSize: '6.6cqw', lineHeight: 1.15 }}
            >
              {nextSong.title}
            </h2>
            {nextSong.key && (
              <span
                className="border border-[#111111] px-[4cqw] py-[1.2cqw] font-mono font-bold text-[#111111]"
                style={{ fontSize: '4.8cqw' }}
              >
                Tom {nextSong.key}
              </span>
            )}
            <p className="text-[#52525b]" style={{ fontSize: '3.5cqw', lineHeight: 1.35 }}>
              Esta música ainda não tem cards cadastrados.
            </p>
            <Button
              type="button"
              data-no-swipe="true"
              onClick={onOpenNextStandard}
              className="mt-[2cqw] min-h-11 bg-[#111111] px-5 text-white hover:bg-neutral-800"
            >
              <FileText className="size-4" aria-hidden="true" />
              Abrir no formato Padrão
            </Button>
          </div>
        )
      ) : (
        <div className="flex w-full flex-col items-center gap-[5cqw] rounded-[4cqw] border-2 border-[#111111] bg-white px-[6cqw] py-[10cqw]">
          <CheckCircle2
            className="text-[#111111]"
            style={{ width: '16cqw', height: '16cqw' }}
            aria-hidden="true"
          />
          <h2
            className="font-extrabold tracking-tight text-[#111111]"
            style={{ fontSize: '6.8cqw', lineHeight: 1.15 }}
          >
            {inSetlist ? 'Fim do setlist' : 'Fim da música'}
          </h2>
          <p className="text-[#52525b]" style={{ fontSize: '3.5cqw', lineHeight: 1.35 }}>
            {inSetlist
              ? 'Você chegou ao último card da última música do culto.'
              : 'Você chegou ao último card desta música.'}
          </p>
          <Button
            type="button"
            data-no-swipe="true"
            onClick={onBackToList}
            className="mt-[2cqw] min-h-11 bg-[#111111] px-5 text-white hover:bg-neutral-800"
          >
            <ListMusic className="size-4" aria-hidden="true" />
            {inSetlist ? 'Voltar para o setlist' : 'Voltar para as músicas'}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Mantém a tela acesa enquanto o leitor estiver aberto (ignora sem erro se não suportado). */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return
    let cancelled = false
    let lock: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> }
    }

    const acquire = () => {
      if (cancelled || document.visibilityState !== 'visible') return
      nav.wakeLock
        ?.request('screen')
        .then((l) => {
          if (cancelled) {
            void l.release().catch(() => undefined)
          } else {
            lock = l
          }
        })
        .catch(() => undefined)
    }

    acquire()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      void lock?.release().catch(() => undefined)
    }
  }, [active])
}
