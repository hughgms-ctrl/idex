import {
  useCallback,
  useEffect,
  useLayoutEffect,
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
  Gamepad2,
  Headphones,
  Layers,
  ListMusic,
  Mic,
  MicOff,
  X,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { CARD_BG, ChordCardCanvas } from '@/features/songs/ChordCardCanvas'
import { type ChordCardsDeck } from '@/features/songs/chord-cards'
import {
  attachMediaSessionController,
  createSingleButtonKeyController,
  detectGamepadEdgePresses,
  getSpeechRecognitionConstructor,
  handsFreeSourceLabel,
  loadGamepadMapping,
  parseVoiceCommand,
  resetGamepadMapping,
  resolveGamepadButtonAction,
  saveGamepadMapping,
  type GamepadMapping,
  type HandsFreeAction,
  type HandsFreeEvent,
  type HandsFreeSource,
  type MediaSessionStatus,
  type SpeechRecognitionLike,
} from '@/features/songs/hands-free-controls'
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
  songId,
  deck,
  songTitle,
  currentKey,
  nextSong,
  inSetlist,
  onSwitchToStandard,
  onExit,
  onOpenNextCards,
  onOpenNextStandard,
  onOpenPrevSong,
  onBackToList,
}: {
  songId?: string
  deck: ChordCardsDeck
  songTitle: string
  currentKey: string
  nextSong: NextSetlistSong | null
  inSetlist: boolean
  onSwitchToStandard: () => void
  onExit: () => void
  onOpenNextCards: () => void
  onOpenNextStandard: () => void
  onOpenPrevSong?: () => void
  onBackToList: () => void
}) {
  const totalCards = deck.cards.length
  const finalIndex = totalCards
  const [trackedSongId, setTrackedSongId] = useState(songId)
  const [index, setIndex] = useState(0)
  const [instantTransition, setInstantTransition] = useState(false)
  if (songId !== trackedSongId) {
    setTrackedSongId(songId)
    setIndex(0)
  }
  const containerRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    startTime: number
  } | null>(null)

  const canSwipePastEnd = Boolean(nextSong && nextSong.hasCards)
  const canGoPrev = index > 0 || Boolean(onOpenPrevSong)
  const canGoNext = index < finalIndex || Boolean(nextSong)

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

  // Mantém a posição da trilha sincronizada antes do paint (instantâneo no fone/pedal, suave no toque).
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    track.style.transition = instantTransition ? 'none' : SNAP_TRANSITION
    track.style.transform = `translate3d(${-index * 100}%, 0, 0)`
  }, [index, instantTransition])

  const indexRef = useRef(index)
  useLayoutEffect(() => {
    indexRef.current = index
  }, [index])

  const goNext = useCallback(() => {
    const current = indexRef.current
    if (current < finalIndex) {
      const next = Math.min(finalIndex, current + 1)
      indexRef.current = next
      setIndex(next)
    } else if (nextSong?.hasCards) {
      onOpenNextCards()
    } else if (nextSong) {
      onOpenNextStandard()
    }
  }, [finalIndex, nextSong, onOpenNextCards, onOpenNextStandard])

  const goPrev = useCallback(
    (steps = 1) => {
      const current = indexRef.current
      if (current >= steps) {
        const next = Math.max(0, current - steps)
        indexRef.current = next
        setIndex(next)
      } else if (onOpenPrevSong) {
        onOpenPrevSong()
      } else if (current > 0) {
        indexRef.current = 0
        setIndex(0)
      }
    },
    [onOpenPrevSong],
  )

  // Estado do modo pedal / controle sem fio (ativa ao receber o primeiro comando sem toque).
  const [pedalActive, setPedalActive] = useState(false)
  const [lastPedalSource, setLastPedalSource] = useState<HandsFreeSource | null>(null)
  const [pedalPulse, setPedalPulse] = useState(false)
  const pedalPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [voiceEnabled, setVoiceEnabled] = useState(false)
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null)
  const voiceNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [gamepadMenuOpen, setGamepadMenuOpen] = useState(false)
  const [gamepadMapping, setGamepadMapping] = useState<GamepadMapping>(() => loadGamepadMapping())
  const [learningTarget, setLearningTarget] = useState<HandsFreeAction | null>(null)

  const showTransientNotice = useCallback((message: string) => {
    setVoiceNotice(message)
    if (voiceNoticeTimerRef.current !== null) {
      clearTimeout(voiceNoticeTimerRef.current)
    }
    voiceNoticeTimerRef.current = setTimeout(() => {
      voiceNoticeTimerRef.current = null
      setVoiceNotice(null)
    }, 3200)
  }, [])

  useEffect(() => {
    return () => {
      if (pedalPulseTimerRef.current !== null) clearTimeout(pedalPulseTimerRef.current)
      if (voiceNoticeTimerRef.current !== null) clearTimeout(voiceNoticeTimerRef.current)
    }
  }, [])

  const handleHandsFreeCommand = useCallback(
    (cmd: HandsFreeEvent) => {
      setInstantTransition(true)
      setPedalActive(true)
      setLastPedalSource(cmd.source)
      setPedalPulse(true)
      if (pedalPulseTimerRef.current !== null) {
        clearTimeout(pedalPulseTimerRef.current)
      }
      pedalPulseTimerRef.current = setTimeout(() => {
        pedalPulseTimerRef.current = null
        setPedalPulse(false)
      }, 280)

      if (cmd.action === 'next') {
        goNext()
      } else {
        goPrev(cmd.steps ?? 1)
      }
    },
    [goNext, goPrev],
  )

  const handleHandsFreeCommandRef = useRef(handleHandsFreeCommand)
  const gamepadMenuOpenRef = useRef(gamepadMenuOpen)
  const onExitRef = useRef(onExit)
  useEffect(() => {
    handleHandsFreeCommandRef.current = handleHandsFreeCommand
    gamepadMenuOpenRef.current = gamepadMenuOpen
    onExitRef.current = onExit
  }, [gamepadMenuOpen, handleHandsFreeCommand, onExit])

  // 1. Teclado, pedal Bluetooth, botão disparador de foto e teclas de volume (1 clique avança; 2 cliques ou segurar voltam).
  useEffect(() => {
    const keyController = createSingleButtonKeyController({
      onCommand: (cmd) => handleHandsFreeCommandRef.current(cmd),
    })

    const toKeyLike = (e: KeyboardEvent) => ({
      key: e.key,
      code: e.code,
      repeat: e.repeat,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      altKey: e.altKey,
      target:
        e.target instanceof HTMLElement
          ? { tagName: e.target.tagName, isContentEditable: e.target.isContentEditable }
          : null,
    })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (gamepadMenuOpenRef.current) {
          setGamepadMenuOpen(false)
          setLearningTarget(null)
        } else {
          onExitRef.current()
        }
        return
      }
      if (keyController.handleKeyDown(toKeyLike(e))) {
        e.preventDefault()
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      keyController.handleKeyUp(toKeyLike(e))
    }

    const onBlur = () => {
      keyController.clear()
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      keyController.clear()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  // 2. Media Session API + áudio sub-audível em loop (fone Bluetooth: play/pause bloqueado; 1 toque avança imediatamente).
  const { status: mediaStatus, activate: activateMediaSession } = useMediaSessionPageTurner({
    title: songTitle,
    onCommand: handleHandsFreeCommand,
  })

  // 3. Controle Bluetooth (Gamepad API com mapeamento personalizável).
  const handleLearnButton = useCallback((target: HandsFreeAction, buttonIndex: number) => {
    setGamepadMapping((prev) => {
      const next: GamepadMapping =
        target === 'next'
          ? {
              nextButton: buttonIndex,
              prevButton: prev.prevButton === buttonIndex ? null : prev.prevButton,
            }
          : {
              nextButton: prev.nextButton === buttonIndex ? null : prev.nextButton,
              prevButton: buttonIndex,
            }
      saveGamepadMapping(next)
      return next
    })
    setLearningTarget(null)
  }, [])

  const { connected: gamepadConnected } = useGamepadPageTurner({
    mapping: gamepadMapping,
    learningTarget,
    onLearnButton: handleLearnButton,
    onCommand: handleHandsFreeCommand,
  })

  // 4. Comando de voz pt-BR (Web Speech API: "próximo" / "voltar"), nasce desligado.
  const voiceListening = useVoicePageTurner({
    enabled: voiceEnabled,
    onCommand: handleHandsFreeCommand,
    onError: (msg) => {
      setVoiceEnabled(false)
      showTransientNotice(msg)
    },
  })

  const toggleVoice = useCallback(
    (button: HTMLButtonElement) => {
      button.blur()
      if (voiceEnabled) {
        setVoiceEnabled(false)
        return
      }
      if (!getSpeechRecognitionConstructor()) {
        showTransientNotice('Voz indisponível neste navegador')
        return
      }
      setVoiceEnabled(true)
    },
    [showTransientNotice, voiceEnabled],
  )

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (e.target instanceof Element && e.target.closest('[data-no-swipe="true"],button,a')) return
    setInstantTransition(false)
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
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 px-3 pt-2.5"
      >
        <div className="pointer-events-auto flex items-center gap-2">
          <ReaderModeToggle
            mode="cards"
            compact
            tone="dark"
            onChange={(nextMode) => {
              if (nextMode === 'standard') onSwitchToStandard()
            }}
          />
          {mediaStatus === 'needs-gesture' && (
            <button
              type="button"
              data-headset-activate
              onClick={(e) => {
                e.currentTarget.blur()
                activateMediaSession()
              }}
              title="Toque uma vez para o IDEx assumir o botão do fone Bluetooth"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d4f04a]/45 bg-[#d4f04a]/12 px-2.5 py-1 text-[11px] font-medium text-[#d4f04a] backdrop-blur-sm transition-colors hover:bg-[#d4f04a]/20"
            >
              <Headphones className="size-3" aria-hidden="true" />
              <span>Ativar fone</span>
            </button>
          )}
          {pedalActive && (
            <span
              role="status"
              aria-live="polite"
              data-pedal-indicator="active"
              data-pedal-source={lastPedalSource ?? 'keyboard'}
              title={`Modo pedal ativo (${handsFreeSourceLabel(lastPedalSource ?? 'keyboard')})`}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium tracking-wide backdrop-blur-sm transition-colors',
                pedalPulse
                  ? 'border-[#d4f04a]/70 bg-[#d4f04a]/20 text-[#d4f04a]'
                  : 'border-white/15 bg-black/50 text-white/75',
              )}
            >
              <span
                className={cn(
                  'size-1.5 rounded-full bg-[#d4f04a]',
                  pedalPulse && 'scale-125 transition-transform',
                )}
                aria-hidden="true"
              />
              <span>
                {lastPedalSource && lastPedalSource !== 'keyboard'
                  ? `Pedal · ${handsFreeSourceLabel(lastPedalSource)}`
                  : 'Pedal'}
              </span>
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          {gamepadConnected && (
            <button
              type="button"
              data-gamepad-config-toggle
              aria-expanded={gamepadMenuOpen}
              aria-label="Configurar controle Bluetooth"
              title="Configurar botões do controle Bluetooth"
              onClick={(e) => {
                e.currentTarget.blur()
                setGamepadMenuOpen((open) => !open)
                setLearningTarget(null)
              }}
              className={cn(
                'flex size-9 items-center justify-center rounded-full border backdrop-blur-sm transition-colors',
                gamepadMenuOpen
                  ? 'border-[#d4f04a]/60 bg-[#d4f04a]/15 text-[#d4f04a]'
                  : 'border-white/15 bg-black/50 text-white/75 hover:bg-black/75 hover:text-white',
              )}
            >
              <Gamepad2 className="size-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            data-voice-toggle
            data-voice-active={voiceEnabled ? 'true' : 'false'}
            aria-pressed={voiceEnabled}
            aria-label={
              voiceEnabled
                ? 'Desativar comando de voz'
                : 'Ativar comando de voz ("próximo" / "voltar")'
            }
            title={
              voiceEnabled
                ? 'Voz ligada ("próximo" / "voltar") — toque para desligar'
                : 'Comando de voz (desligado)'
            }
            onClick={(e) => toggleVoice(e.currentTarget)}
            className={cn(
              'relative flex size-9 items-center justify-center rounded-full border backdrop-blur-sm transition-colors',
              voiceEnabled
                ? 'border-[#d4f04a]/65 bg-[#d4f04a]/15 text-[#d4f04a]'
                : 'border-white/15 bg-black/50 text-white/65 hover:bg-black/75 hover:text-white',
            )}
          >
            {voiceEnabled ? (
              <Mic className="size-4" aria-hidden="true" />
            ) : (
              <MicOff className="size-4" aria-hidden="true" />
            )}
            {voiceEnabled && (
              <span
                data-voice-indicator={voiceListening ? 'listening' : 'starting'}
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 flex size-2.5"
              >
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#d4f04a] opacity-75" />
                <span className="relative inline-flex size-2.5 rounded-full bg-[#d4f04a]" />
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur()
              onExit()
            }}
            aria-label="Sair do leitor de cards"
            title="Sair"
            className="flex size-9 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/80 backdrop-blur-sm transition-colors hover:bg-black/75 hover:text-white"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Aviso discreto temporário (ex.: voz indisponível ou permissão negada) */}
      {voiceNotice && (
        <div
          role="status"
          aria-live="polite"
          data-no-swipe="true"
          className="pointer-events-none absolute inset-x-0 top-14 z-30 flex justify-center px-4"
        >
          <span className="rounded-full border border-white/15 bg-black/80 px-3 py-1 text-xs text-white/85 backdrop-blur-sm">
            {voiceNotice}
          </span>
        </div>
      )}

      {/* Mini painel discreto para mapear botões do controle Bluetooth */}
      {gamepadConnected && gamepadMenuOpen && (
        <div
          data-no-swipe="true"
          data-gamepad-config-panel
          className="absolute top-14 right-3 z-30 w-64 rounded-2xl border border-white/15 bg-[#12151c]/95 p-3 text-xs text-white/90 shadow-xl backdrop-blur-md"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-white">Controle Bluetooth</span>
            <button
              type="button"
              onClick={() => {
                setGamepadMapping(resetGamepadMapping())
                setLearningTarget(null)
              }}
              className="text-[11px] text-white/60 underline-offset-2 hover:text-white hover:underline"
            >
              Padrão
            </button>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setLearningTarget((t) => (t === 'next' ? null : 'next'))}
              className={cn(
                'flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors',
                learningTarget === 'next'
                  ? 'border-[#d4f04a] bg-[#d4f04a]/15 text-[#d4f04a]'
                  : 'border-white/10 bg-white/[0.04] text-white/85 hover:bg-white/[0.08]',
              )}
            >
              <span>Avançar</span>
              <span className="font-mono text-[11px]">
                {learningTarget === 'next'
                  ? 'Aperte um botão...'
                  : gamepadMapping.nextButton !== null
                    ? `Botão ${gamepadMapping.nextButton}`
                    : 'A / R1 / →'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setLearningTarget((t) => (t === 'prev' ? null : 'prev'))}
              className={cn(
                'flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors',
                learningTarget === 'prev'
                  ? 'border-[#d4f04a] bg-[#d4f04a]/15 text-[#d4f04a]'
                  : 'border-white/10 bg-white/[0.04] text-white/85 hover:bg-white/[0.08]',
              )}
            >
              <span>Voltar</span>
              <span className="font-mono text-[11px]">
                {learningTarget === 'prev'
                  ? 'Aperte um botão...'
                  : gamepadMapping.prevButton !== null
                    ? `Botão ${gamepadMapping.prevButton}`
                    : 'B / L1 / ←'}
              </span>
            </button>
          </div>
        </div>
      )}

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
          transition: instantTransition ? 'none' : SNAP_TRANSITION,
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

/**
 * Assume os comandos do fone Bluetooth enquanto o leitor está aberto:
 * - Play/pause fica bloqueado (áudio silencioso em loop);
 * - 1 toque avança imediatamente (sem espera de duplo clique);
 * - nexttrack avança, previoustrack volta;
 * - Ao sair do leitor, libera todos os handlers e o fone volta ao normal.
 */
function useMediaSessionPageTurner({
  title,
  onCommand,
}: {
  title: string
  onCommand: (cmd: HandsFreeEvent) => void
}): { status: MediaSessionStatus | null; activate: () => void } {
  const [status, setStatus] = useState<MediaSessionStatus | null>(null)
  const onCommandRef = useRef(onCommand)
  useEffect(() => {
    onCommandRef.current = onCommand
  }, [onCommand])

  const controllerRef = useRef<ReturnType<typeof attachMediaSessionController> | null>(null)
  const initialTitleRef = useRef(title)

  useEffect(() => {
    const controller = attachMediaSessionController({
      title: initialTitleRef.current,
      onCommand: (cmd) => onCommandRef.current(cmd),
      onStatusChange: (nextStatus) => setStatus(nextStatus),
    })
    controllerRef.current = controller
    return () => {
      controller.dispose()
      controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    controllerRef.current?.updateTitle(title)
  }, [title])

  const activate = useCallback(() => {
    controllerRef.current?.activate()
  }, [])

  return { status, activate }
}

/**
 * Lê botões de controles Bluetooth (Gamepad API) sem overhead quando nenhum controle está pareado.
 */
function useGamepadPageTurner({
  mapping,
  learningTarget,
  onLearnButton,
  onCommand,
}: {
  mapping: GamepadMapping
  learningTarget: HandsFreeAction | null
  onLearnButton: (target: HandsFreeAction, buttonIndex: number) => void
  onCommand: (cmd: HandsFreeEvent) => void
}) {
  const [connected, setConnected] = useState(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return false
    }
    return Array.from(navigator.getGamepads()).some(Boolean)
  })

  const mappingRef = useRef(mapping)
  const learningRef = useRef(learningTarget)
  const onLearnRef = useRef(onLearnButton)
  const onCommandRef = useRef(onCommand)

  useEffect(() => {
    mappingRef.current = mapping
    learningRef.current = learningTarget
    onLearnRef.current = onLearnButton
    onCommandRef.current = onCommand
  }, [mapping, learningTarget, onLearnButton, onCommand])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof navigator.getGamepads !== 'function') return

    const syncConnected = () => {
      const hasAny = Array.from(navigator.getGamepads()).some(Boolean)
      setConnected(hasAny)
    }

    syncConnected()
    window.addEventListener('gamepadconnected', syncConnected)
    window.addEventListener('gamepaddisconnected', syncConnected)
    return () => {
      window.removeEventListener('gamepadconnected', syncConnected)
      window.removeEventListener('gamepaddisconnected', syncConnected)
    }
  }, [])

  useEffect(() => {
    if (!connected || typeof navigator.getGamepads !== 'function') return
    let rafId = 0
    const prevStates = new Map<number, boolean[]>()
    let lastActionAt = 0

    const poll = () => {
      const pads = navigator.getGamepads()
      for (const pad of pads) {
        if (!pad) continue
        const prev = prevStates.get(pad.index) ?? []
        const { pressedNow, nextState } = detectGamepadEdgePresses(prev, pad.buttons)
        prevStates.set(pad.index, nextState)

        for (const btnIndex of pressedNow) {
          const target = learningRef.current
          if (target) {
            onLearnRef.current(target, btnIndex)
            break
          }
          const now = performance.now()
          if (now - lastActionAt < 180) continue
          const action = resolveGamepadButtonAction(btnIndex, mappingRef.current)
          if (action) {
            lastActionAt = now
            onCommandRef.current({ action, source: 'gamepad' })
            break
          }
        }
      }
      rafId = window.requestAnimationFrame(poll)
    }

    rafId = window.requestAnimationFrame(poll)
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [connected])

  return { connected }
}

/**
 * Comando de voz pt-BR via Web Speech API ("próximo" / "voltar").
 * Nasce desligado; ao ligar, ouve continuamente com reinício silencioso após pausas.
 */
function useVoicePageTurner({
  enabled,
  onCommand,
  onError,
}: {
  enabled: boolean
  onCommand: (cmd: HandsFreeEvent) => void
  onError: (message: string) => void
}): boolean {
  const [listening, setListening] = useState(false)
  const onCommandRef = useRef(onCommand)
  const onErrorRef = useRef(onError)

  useEffect(() => {
    onCommandRef.current = onCommand
    onErrorRef.current = onError
  }, [onCommand, onError])

  useEffect(() => {
    if (!enabled) return

    const SpeechRecognitionCtor = getSpeechRecognitionConstructor()
    if (!SpeechRecognitionCtor) {
      onErrorRef.current('Voz indisponível neste navegador')
      return
    }

    let cancelled = false
    let recognition: SpeechRecognitionLike | null = null
    let restartTimer: ReturnType<typeof setTimeout> | null = null
    const handledResultIndexes = new Set<number>()
    let lastDispatchedAt = 0

    const startRecognition = () => {
      if (cancelled) return
      try {
        const rec = new SpeechRecognitionCtor()
        rec.lang = 'pt-BR'
        rec.continuous = true
        rec.interimResults = true
        rec.maxAlternatives = 1

        rec.onstart = () => {
          if (!cancelled) setListening(true)
        }

        rec.onresult = (event) => {
          if (cancelled) return
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            if (handledResultIndexes.has(i)) continue
            const result = event.results[i]
            const transcript = result?.[0]?.transcript ?? ''
            const action = parseVoiceCommand(transcript)
            if (!action) continue

            const now = performance.now()
            if (now - lastDispatchedAt < 700) continue

            handledResultIndexes.add(i)
            lastDispatchedAt = now
            onCommandRef.current({ action, source: 'voice' })
            break
          }
        }

        rec.onerror = (event) => {
          if (cancelled) return
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            cancelled = true
            setListening(false)
            onErrorRef.current('Permita o microfone para usar voz')
          } else if (event.error === 'audio-capture') {
            cancelled = true
            setListening(false)
            onErrorRef.current('Microfone indisponível')
          }
        }

        rec.onend = () => {
          if (cancelled) return
          setListening(false)
          handledResultIndexes.clear()
          restartTimer = setTimeout(() => {
            restartTimer = null
            startRecognition()
          }, 250)
        }

        recognition = rec
        rec.start()
      } catch {
        if (!cancelled) {
          setListening(false)
          onErrorRef.current('Não foi possível iniciar o comando de voz')
        }
      }
    }

    startRecognition()

    return () => {
      cancelled = true
      setListening(false)
      if (restartTimer !== null) clearTimeout(restartTimer)
      if (recognition) {
        recognition.onresult = null
        recognition.onerror = null
        recognition.onend = null
        recognition.onstart = null
        try {
          recognition.stop()
        } catch {
          try {
            recognition.abort()
          } catch {
            // noop
          }
        }
      }
    }
  }, [enabled])

  return enabled && listening
}
