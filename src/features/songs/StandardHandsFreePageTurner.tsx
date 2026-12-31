import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Headphones } from 'lucide-react'

import {
  attachMediaSessionController,
  computePageTurnStep,
  createSingleButtonKeyController,
  detectGamepadEdgePresses,
  handsFreeSourceLabel,
  isAtPageBottom,
  isAtPageTop,
  loadGamepadMapping,
  resolveGamepadButtonAction,
  type HandsFreeEvent,
  type HandsFreeSource,
  type MediaSessionStatus,
} from '@/features/songs/hands-free-controls'
import { cn } from '@/lib/utils'

/**
 * Controle sem fio para o modo Padrão da cifra:
 * - Move a tela inteira instantaneamente (como virar um card) a cada comando:
 *   1 clique no fone / nexttrack / seta direita / espaço / PageDown -> desce 1 tela (no fim da página, vai para a próxima música);
 *   previoustrack / seta esquerda / PageUp -> sobe 1 tela (no topo da página, volta para a música anterior);
 * - Bloqueia play/pause do fone (não pausa a música/multitrack tocando no IDEx);
 * - Libera os handlers do fone automaticamente ao sair da música ou trocar de modo.
 */
export function StandardHandsFreePageTurner({
  songTitle,
  stickyBarRef,
  onNextSong,
  onPrevSong,
}: {
  songTitle: string
  stickyBarRef: RefObject<HTMLDivElement | null>
  onNextSong?: () => void
  onPrevSong?: () => void
}) {
  const [mediaStatus, setMediaStatus] = useState<MediaSessionStatus | null>(null)
  const [pedalActive, setPedalActive] = useState(false)
  const [lastSource, setLastSource] = useState<HandsFreeSource | null>(null)
  const [pulse, setPulse] = useState(false)
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const controllerRef = useRef<ReturnType<typeof attachMediaSessionController> | null>(null)
  const initialTitleRef = useRef(songTitle)
  const lastBeforeNextRef = useRef<{ scrollY: number; atTop: boolean } | null>(null)

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) clearTimeout(pulseTimerRef.current)
    }
  }, [])

  const handleCommand = useCallback(
    (cmd: HandsFreeEvent) => {
      setPedalActive(true)
      setLastSource(cmd.source)
      setPulse(true)
      if (pulseTimerRef.current !== null) clearTimeout(pulseTimerRef.current)
      pulseTimerRef.current = setTimeout(() => {
        pulseTimerRef.current = null
        setPulse(false)
      }, 280)

      const stickyHeight = stickyBarRef.current?.getBoundingClientRect().height ?? 0
      const step = computePageTurnStep(window.innerHeight, stickyHeight)

      if (cmd.action === 'next') {
        if (
          onNextSong &&
          isAtPageBottom(window.scrollY, window.innerHeight, document.documentElement.scrollHeight)
        ) {
          lastBeforeNextRef.current = null
          onNextSong()
          return
        }
        lastBeforeNextRef.current = {
          scrollY: window.scrollY,
          atTop: isAtPageTop(window.scrollY),
        }
        window.scrollBy({ top: step, behavior: 'instant' })
        return
      }

      const steps = cmd.steps ?? 1
      if (steps > 1 && lastBeforeNextRef.current) {
        const prevAnchor = lastBeforeNextRef.current
        lastBeforeNextRef.current = null
        if (prevAnchor.atTop && onPrevSong) {
          onPrevSong()
          return
        }
        window.scrollTo({ top: Math.max(0, prevAnchor.scrollY - step), behavior: 'instant' })
        return
      }

      lastBeforeNextRef.current = null
      if (onPrevSong && isAtPageTop(window.scrollY)) {
        onPrevSong()
        return
      }
      window.scrollBy({ top: -step * steps, behavior: 'instant' })
    },
    [onNextSong, onPrevSong, stickyBarRef],
  )

  const handleCommandRef = useRef(handleCommand)
  useEffect(() => {
    handleCommandRef.current = handleCommand
  }, [handleCommand])

  // 1. Media Session (fone Bluetooth: bloqueia play/pause; 1 clique desce imediatamente, 2 cliques rápidos sobem).
  useEffect(() => {
    const controller = attachMediaSessionController({
      title: initialTitleRef.current,
      onCommand: (cmd) => handleCommandRef.current(cmd),
      onStatusChange: (status) => setMediaStatus(status),
    })
    controllerRef.current = controller
    return () => {
      controller.dispose()
      controllerRef.current = null
    }
  }, [])

  useEffect(() => {
    controllerRef.current?.updateTitle(songTitle)
  }, [songTitle])

  // 2. Teclado / pedal Bluetooth / disparador de foto / volume (1 clique avança; 2 cliques ou segurar voltam).
  useEffect(() => {
    const keyController = createSingleButtonKeyController({
      onCommand: (cmd) => handleCommandRef.current(cmd),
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

  // 3. Controle Bluetooth (Gamepad API, sem overhead quando nenhum controle está conectado).
  useEffect(() => {
    if (typeof window === 'undefined' || typeof navigator.getGamepads !== 'function') return
    let rafId = 0
    let running = false
    const prevStates = new Map<number, boolean[]>()
    let lastActionAt = 0

    const poll = () => {
      const pads = navigator.getGamepads()
      let anyConnected = false
      const mapping = loadGamepadMapping()

      for (const pad of pads) {
        if (!pad) continue
        anyConnected = true
        const prev = prevStates.get(pad.index) ?? []
        const { pressedNow, nextState } = detectGamepadEdgePresses(prev, pad.buttons)
        prevStates.set(pad.index, nextState)

        for (const btnIndex of pressedNow) {
          const now = performance.now()
          if (now - lastActionAt < 180) continue
          const action = resolveGamepadButtonAction(btnIndex, mapping)
          if (action) {
            lastActionAt = now
            handleCommandRef.current({ action, source: 'gamepad' })
            break
          }
        }
      }

      if (anyConnected) {
        rafId = window.requestAnimationFrame(poll)
      } else {
        running = false
      }
    }

    const startIfConnected = () => {
      if (running) return
      if (Array.from(navigator.getGamepads()).some(Boolean)) {
        running = true
        rafId = window.requestAnimationFrame(poll)
      }
    }

    startIfConnected()
    window.addEventListener('gamepadconnected', startIfConnected)
    return () => {
      window.removeEventListener('gamepadconnected', startIfConnected)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [])

  if (mediaStatus !== 'needs-gesture' && !pedalActive) {
    return null
  }

  return (
    <div className="flex items-center gap-1.5">
      {mediaStatus === 'needs-gesture' && (
        <button
          type="button"
          data-standard-headset-activate
          onClick={(e) => {
            e.currentTarget.blur()
            controllerRef.current?.activate()
          }}
          title="Toque uma vez para o fone Bluetooth virar a tela inteira sem pausar o áudio"
          className="border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors"
        >
          <Headphones className="size-3.5" aria-hidden="true" />
          <span>Ativar fone</span>
        </button>
      )}
      {pedalActive && (
        <span
          role="status"
          aria-live="polite"
          data-standard-pedal-indicator="active"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
            pulse
              ? 'border-primary/60 bg-primary/15 text-primary'
              : 'border-border bg-muted/60 text-muted-foreground',
          )}
        >
          <span className="bg-primary size-1.5 rounded-full" aria-hidden="true" />
          <span>
            {lastSource && lastSource !== 'keyboard'
              ? `Pedal · ${handsFreeSourceLabel(lastSource)}`
              : 'Pedal'}
          </span>
        </span>
      )}
    </div>
  )
}
