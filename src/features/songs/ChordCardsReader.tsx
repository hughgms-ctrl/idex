import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers,
  ListMusic,
  X,
} from 'lucide-react'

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

const SNAP_TRANSITION = 'transform 170ms cubic-bezier(0.22, 1, 0.36, 1)'
/** Largura da faixa lateral sensível ao toque (20% de cada borda; meio 60% não passa). */
const EDGE_TAP_RATIO = 0.2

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
        isLight ? 'border-black/15 bg-black/[0.04]' : 'border-white/15 bg-black/50',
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
 * Leitor de cifra em cards v2 em tela cheia (100dvh × 100vw):
 * - Fundo escuro contínuo (#0b0d11) com destaque verde-limão (#d4f04a);
 * - Arrasto horizontal direto no DOM (sem re-render por frame) com snap curto (170ms);
 * - Toque generoso nas bordas laterais (20% direita avança, 20% esquerda volta; meio não passa);
 * - Pré-renderiza o card anterior e o seguinte para arrasto instantâneo;
 * - Última página gerada pelo sistema com seta e próxima música do setlist;
 * - Wake Lock API + atalhos de teclado no computador.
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
  const containerRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    startTime: number
  } | null>(null)

  const canSwipePastEnd = Boolean(nextSong && nextSong.hasCards)
  const canGoPrev = index > 0
  const canGoNext = index < finalIndex || canSwipePastEnd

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

  // Mantém a posição da trilha sincronizada quando o índice muda (toque nas bordas ou teclado).
  useEffect(() => {
    const track = trackRef.current
    if (!track) return
    track.style.transition = SNAP_TRANSITION
    track.style.transform = `translate3d(${-index * 100}%, 0, 0)`
  }, [index])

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
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    if (trackRef.current) {
      trackRef.current.style.transition = 'none'
    }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    const track = trackRef.current
    if (!g || g.pointerId !== e.pointerId || !track) return
    const rawDx = e.clientX - g.startX
    let offset = rawDx

    if (index === 0 && rawDx > 0) {
      offset = rawDx * 0.22
    } else if (index === finalIndex && rawDx < 0 && !canSwipePastEnd) {
      offset = rawDx * 0.22
    }

    track.style.transform = `translate3d(calc(${-index * 100}% + ${offset}px), 0, 0)`
  }

  const finishGesture = (e: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const g = gestureRef.current
    if (!g || g.pointerId !== e.pointerId) return
    gestureRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }

    const track = trackRef.current
    const rawDx = e.clientX - g.startX
    const rawDy = e.clientY - g.startY
    const dt = Math.max(1, performance.now() - g.startTime)
    const width = containerRef.current?.clientWidth || window.innerWidth || 360

    if (cancelled) {
      if (track) {
        track.style.transition = SNAP_TRANSITION
        track.style.transform = `translate3d(${-index * 100}%, 0, 0)`
      }
      return
    }

    // Toque/clique limpo nas bordas do card (22% esquerda volta, 22% direita avança; meio não passa)
    const isTap = Math.abs(rawDx) < 10 && Math.abs(rawDy) < 10 && dt < 350
    if (isTap) {
      if (track) {
        track.style.transition = SNAP_TRANSITION
        track.style.transform = `translate3d(${-index * 100}%, 0, 0)`
      }
      const rect = containerRef.current?.getBoundingClientRect()
      if (rect) {
        const cardWidth = Math.min(rect.width, (rect.height * 9) / 16)
        const cardLeft = rect.left + (rect.width - cardWidth) / 2
        const cardRight = cardLeft + cardWidth
        const edgePx = cardWidth * EDGE_TAP_RATIO
        if (e.clientX >= cardRight - edgePx) {
          goNext()
        } else if (e.clientX <= cardLeft + edgePx) {
          goPrev()
        }
      }
      return
    }

    const velocity = rawDx / dt
    const threshold = Math.min(72, width * 0.14)
    let nextIndex = index

    if (rawDx < -threshold || velocity < -0.25) {
      if (index < finalIndex) {
        nextIndex = index + 1
      } else if (canSwipePastEnd) {
        onOpenNextCards()
        return
      }
    } else if (rawDx > threshold || velocity > 0.25) {
      if (index > 0) {
        nextIndex = index - 1
      }
    }

    if (track) {
      track.style.transition = SNAP_TRANSITION
      track.style.transform = `translate3d(${-nextIndex * 100}%, 0, 0)`
    }
    if (nextIndex !== index) setIndex(nextIndex)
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
      {/* Controles discretos no topo (sem cobrir a cifra) */}
      <div
        data-no-swipe="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between px-3 pt-2.5"
      >
        <div className="pointer-events-auto">
          <ReaderModeToggle
            mode="cards"
            compact
            tone="dark"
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
          className="pointer-events-auto flex size-9 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/80 backdrop-blur-sm transition-colors hover:bg-black/75 hover:text-white"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      {/* Indicação visual discreta nas bordas de toque (20% esquerda volta, 20% direita avança) */}
      {canGoPrev && (
        <div
          aria-hidden="true"
          data-edge-indicator="prev"
          className="pointer-events-none absolute inset-y-0 left-0 z-10 flex w-[18%] max-w-20 items-center justify-start pl-1.5"
        >
          <span className="flex h-12 w-5 items-center justify-center rounded-full bg-white/[0.06] text-white/30">
            <ChevronLeft className="size-4" />
          </span>
        </div>
      )}
      {canGoNext && (
        <div
          aria-hidden="true"
          data-edge-indicator="next"
          className="pointer-events-none absolute inset-y-0 right-0 z-10 flex w-[18%] max-w-20 items-center justify-end pr-1.5"
        >
          <span className="flex h-12 w-5 items-center justify-center rounded-full bg-[#d4f04a]/[0.08] text-[#d4f04a]/40">
            <ChevronRight className="size-4" />
          </span>
        </div>
      )}

      {/* Trilha deslizante direta no DOM (acompanha o dedo sem atraso) */}
      <div
        ref={trackRef}
        className="relative h-full w-full will-change-transform"
        style={{
          transform: `translate3d(${-index * 100}%, 0, 0)`,
          transition: SNAP_TRANSITION,
        }}
      >
        {visibleSlots.map((slot) => {
          const isFinal = slot === finalIndex
          return (
            <div
              key={slot}
              className="absolute inset-0 flex items-center justify-center"
              style={{ transform: `translate3d(${slot * 100}%, 0, 0)` }}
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
      className="flex flex-col items-center justify-center px-6 text-center text-[#f5f5f0]"
      style={{ ...style, backgroundColor: CARD_BG, containerType: 'size' }}
    >
      {nextSong ? (
        nextSong.hasCards ? (
          <div
            role="button"
            tabIndex={0}
            data-next-song-action
            data-no-swipe="true"
            onClick={onOpenNextCards}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onOpenNextCards()
              }
            }}
            className="flex w-full cursor-pointer flex-col items-center gap-[5cqw] rounded-[4.5cqw] border-2 border-[#d4f04a]/45 bg-[#d4f04a]/[0.07] px-[6cqw] py-[10cqw] transition-colors hover:bg-[#d4f04a]/[0.12]"
          >
            <span
              className="rounded-[1.6cqw] bg-[#d4f04a] px-[3.2cqw] py-[1cqw] font-extrabold tracking-[0.12em] text-[#0b0d11] uppercase"
              style={{ fontSize: '3.4cqw' }}
            >
              Próxima música
            </span>
            <div
              className="flex items-center justify-center rounded-full border border-[#d4f04a]/50 bg-[#d4f04a]/15 text-[#d4f04a]"
              style={{ width: '21cqw', height: '21cqw' }}
            >
              <ArrowRight style={{ width: '10.5cqw', height: '10.5cqw' }} aria-hidden="true" />
            </div>
            <h2
              className="font-extrabold tracking-tight text-white"
              style={{ fontSize: '7.4cqw', lineHeight: 1.12 }}
            >
              {nextSong.title}
            </h2>
            {nextSong.key && (
              <span
                className="rounded-[2.2cqw] border border-[#d4f04a]/50 bg-[#d4f04a]/15 px-[4.8cqw] py-[1.4cqw] font-mono font-extrabold text-[#d4f04a]"
                style={{ fontSize: '5.6cqw' }}
              >
                Tom {nextSong.key}
              </span>
            )}
            {nextSong.singerName && (
              <p className="text-white/70" style={{ fontSize: '3.8cqw' }}>
                Lead: {nextSong.singerName}
              </p>
            )}
            <p className="mt-[2cqw] text-white/60" style={{ fontSize: '3.4cqw' }}>
              Arraste para a esquerda ou toque para abrir
            </p>
          </div>
        ) : (
          <div className="flex w-full flex-col items-center gap-[4.5cqw] rounded-[4.5cqw] border border-white/20 bg-white/[0.04] px-[6cqw] py-[9cqw]">
            <span
              className="rounded-[1.6cqw] bg-white/15 px-[3.2cqw] py-[1cqw] font-bold tracking-[0.12em] text-white/80 uppercase"
              style={{ fontSize: '3.4cqw' }}
            >
              Próxima música
            </span>
            <div
              className="flex items-center justify-center rounded-full border border-white/25 bg-white/5 text-white/80"
              style={{ width: '18cqw', height: '18cqw' }}
            >
              <ArrowRight style={{ width: '9cqw', height: '9cqw' }} aria-hidden="true" />
            </div>
            <h2
              className="font-extrabold tracking-tight text-white"
              style={{ fontSize: '6.8cqw', lineHeight: 1.15 }}
            >
              {nextSong.title}
            </h2>
            {nextSong.key && (
              <span
                className="rounded-[2.2cqw] border border-[#d4f04a]/40 bg-[#d4f04a]/12 px-[4cqw] py-[1.2cqw] font-mono font-bold text-[#d4f04a]"
                style={{ fontSize: '5cqw' }}
              >
                Tom {nextSong.key}
              </span>
            )}
            <p className="text-white/70" style={{ fontSize: '3.7cqw', lineHeight: 1.35 }}>
              Esta música ainda não tem cards cadastrados.
            </p>
            <Button
              type="button"
              data-no-swipe="true"
              onClick={onOpenNextStandard}
              className="mt-[2cqw] min-h-11 px-5"
            >
              <FileText className="size-4" aria-hidden="true" />
              Abrir no formato Padrão
            </Button>
          </div>
        )
      ) : (
        <div className="flex w-full flex-col items-center gap-[5cqw] rounded-[4.5cqw] border border-white/20 bg-white/[0.04] px-[6cqw] py-[10cqw]">
          <CheckCircle2
            className="text-[#d4f04a]"
            style={{ width: '16cqw', height: '16cqw' }}
            aria-hidden="true"
          />
          <h2
            className="font-extrabold tracking-tight text-white"
            style={{ fontSize: '7cqw', lineHeight: 1.15 }}
          >
            {inSetlist ? 'Fim do setlist' : 'Fim da música'}
          </h2>
          <p className="text-white/65" style={{ fontSize: '3.7cqw', lineHeight: 1.35 }}>
            {inSetlist
              ? 'Você chegou ao último card da última música do culto.'
              : 'Você chegou ao último card desta música.'}
          </p>
          <Button
            type="button"
            variant="outline"
            data-no-swipe="true"
            onClick={onBackToList}
            className="mt-[2cqw] min-h-11 px-5"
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
