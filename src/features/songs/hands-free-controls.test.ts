import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  attachMediaSessionController,
  computePageTurnStep,
  createMediaTapAggregator,
  createSilentWavBytes,
  detectGamepadEdgePresses,
  isAtPageBottom,
  isAtPageTop,
  MEDIA_DOUBLE_TAP_WINDOW_MS,
  parseVoiceCommand,
  resolveGamepadButtonAction,
  resolveHandsFreeKey,
  type HandsFreeEvent,
} from '@/features/songs/hands-free-controls'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('resolveHandsFreeKey (teclado e volume)', () => {
  it('avança com ArrowRight, Space e PageDown', () => {
    expect(resolveHandsFreeKey({ key: 'ArrowRight' })).toEqual({
      action: 'next',
      source: 'keyboard',
    })
    expect(resolveHandsFreeKey({ key: ' ', code: 'Space' })).toEqual({
      action: 'next',
      source: 'keyboard',
    })
    expect(resolveHandsFreeKey({ key: 'PageDown' })).toEqual({
      action: 'next',
      source: 'keyboard',
    })
  })

  it('volta com ArrowLeft e PageUp', () => {
    expect(resolveHandsFreeKey({ key: 'ArrowLeft' })).toEqual({
      action: 'prev',
      source: 'keyboard',
    })
    expect(resolveHandsFreeKey({ key: 'PageUp' })).toEqual({
      action: 'prev',
      source: 'keyboard',
    })
  })

  it('captura teclas de volume quando entregues pelo navegador', () => {
    expect(resolveHandsFreeKey({ key: 'AudioVolumeUp' })).toEqual({
      action: 'next',
      source: 'volume',
    })
    expect(resolveHandsFreeKey({ key: 'VolumeUp' })).toEqual({
      action: 'next',
      source: 'volume',
    })
    expect(resolveHandsFreeKey({ key: 'AudioVolumeDown' })).toEqual({
      action: 'prev',
      source: 'volume',
    })
    expect(resolveHandsFreeKey({ key: 'VolumeDown' })).toEqual({
      action: 'prev',
      source: 'volume',
    })
  })

  it('ignora auto-repeat, atalhos com modificadores e campos de texto', () => {
    expect(resolveHandsFreeKey({ key: 'ArrowRight', repeat: true })).toBeNull()
    expect(resolveHandsFreeKey({ key: 'ArrowRight', ctrlKey: true })).toBeNull()
    expect(resolveHandsFreeKey({ key: ' ', metaKey: true })).toBeNull()
    expect(resolveHandsFreeKey({ key: 'PageDown', altKey: true })).toBeNull()
    expect(
      resolveHandsFreeKey({ key: ' ', target: { tagName: 'INPUT', isContentEditable: false } }),
    ).toBeNull()
    expect(
      resolveHandsFreeKey({
        key: 'ArrowRight',
        target: { tagName: 'TEXTAREA', isContentEditable: false },
      }),
    ).toBeNull()
    expect(
      resolveHandsFreeKey({ key: ' ', target: { tagName: 'DIV', isContentEditable: true } }),
    ).toBeNull()
  })
})

describe('createMediaTapAggregator (avanço imediato 0ms + 2 toques rápidos voltam)', () => {
  it('avança imediatamente (0ms) no 1º toque e também avança se o próximo toque vier após a janela', () => {
    vi.useFakeTimers()
    expect(MEDIA_DOUBLE_TAP_WINDOW_MS).toBe(550)
    const onNext = vi.fn()
    const onPrev = vi.fn()
    const agg = createMediaTapAggregator({ onNext, onPrev })

    agg.tap()
    expect(onNext).toHaveBeenCalledTimes(1)
    expect(onPrev).not.toHaveBeenCalled()

    vi.advanceTimersByTime(MEDIA_DOUBLE_TAP_WINDOW_MS)
    agg.tap()
    expect(onNext).toHaveBeenCalledTimes(2)
    expect(onPrev).not.toHaveBeenCalled()
  })

  it('desfaz o avanço otimista e volta (steps = 2) com 2 toques rápidos dentro da janela', () => {
    vi.useFakeTimers()
    const onNext = vi.fn()
    const onPrev = vi.fn()
    const agg = createMediaTapAggregator({ onNext, onPrev })

    agg.tap()
    expect(onNext).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(200)
    agg.tap()
    expect(onPrev).toHaveBeenCalledTimes(1)
    expect(onPrev).toHaveBeenCalledWith(2)
    expect(onNext).toHaveBeenCalledTimes(1)

    // Após o duplo toque, o próximo toque volta a avançar normalmente
    agg.tap()
    expect(onNext).toHaveBeenCalledTimes(2)
  })

  it('dispara nexttrack e previoustrack imediatamente e limpa a janela de rollback', () => {
    vi.useFakeTimers()
    const onNext = vi.fn()
    const onPrev = vi.fn()
    const agg = createMediaTapAggregator({ onNext, onPrev })

    agg.tap()
    agg.triggerNext()
    expect(onNext).toHaveBeenCalledTimes(2)

    agg.triggerPrev()
    expect(onPrev).toHaveBeenCalledTimes(1)
    expect(onPrev).toHaveBeenCalledWith(1)
  })

  it('limpa janela de rollback ao chamar clear()', () => {
    vi.useFakeTimers()
    const onNext = vi.fn()
    const onPrev = vi.fn()
    const agg = createMediaTapAggregator({ onNext, onPrev })

    agg.tap()
    agg.clear()
    agg.tap()
    expect(onNext).toHaveBeenCalledTimes(2)
    expect(onPrev).not.toHaveBeenCalled()
  })
})

describe('createSilentWavBytes', () => {
  it('gera um WAV PCM 16-bit mono sub-audível (não-zero) válido para manter AudioFocus', () => {
    const bytes = createSilentWavBytes(10, 8000)
    expect(bytes.length).toBe(44 + 10 * 8000 * 2)
    const header = String.fromCharCode(...bytes.slice(0, 4))
    const wave = String.fromCharCode(...bytes.slice(8, 12))
    expect(header).toBe('RIFF')
    expect(wave).toBe('WAVE')

    // Garante que há amostras não-zero (para o Chromium não descartar o AudioFocus)
    // e que a amplitude máxima permanece sub-audível (<= 2 em 32767 ≈ -84 dBFS).
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let maxAbs = 0
    for (let i = 0; i < 400; i += 1) {
      const sample = Math.abs(view.getInt16(44 + i * 2, true))
      if (sample > maxAbs) maxAbs = sample
    }
    expect(maxAbs).toBeGreaterThan(0)
    expect(maxAbs).toBeLessThanOrEqual(2)
  })
})

describe('attachMediaSessionController', () => {
  it('intercepta play/pause/stop/nexttrack/previoustrack/seek, mantém áudio e libera no dispose()', () => {
    vi.useFakeTimers()
    const handlers = new Map<string, MediaSessionActionHandler | null>()
    const setPositionStateSpy = vi.fn()
    const mediaSessionMock = {
      metadata: null as unknown,
      playbackState: 'none' as MediaSessionPlaybackState,
      setPositionState: setPositionStateSpy,
      setActionHandler: vi.fn((action: string, handler: MediaSessionActionHandler | null) => {
        handlers.set(action, handler)
      }),
    }

    const playSpy = vi.fn(() => Promise.resolve())
    const pauseSpy = vi.fn()
    const loadSpy = vi.fn()
    const audioListeners = new Map<string, () => void>()

    class FakeAudio {
      loop = false
      preload = ''
      muted = false
      volume = 1
      paused = true
      style: Record<string, string> = {}
      src: string
      constructor(src: string) {
        this.src = src
      }
      setAttribute() {}
      removeAttribute() {
        this.src = ''
      }
      addEventListener(type: string, fn: () => void) {
        audioListeners.set(type, fn)
      }
      removeEventListener(type: string) {
        audioListeners.delete(type)
      }
      play() {
        this.paused = false
        return playSpy()
      }
      pause() {
        this.paused = true
        pauseSpy()
      }
      load() {
        loadSpy()
      }
      remove() {}
    }

    const revokeSpy = vi.fn()
    const prevWindow = globalThis.window
    const prevNavigator = globalThis.navigator
    const prevAudio = globalThis.Audio
    const prevCreateObjectURL = URL.createObjectURL
    const prevRevokeObjectURL = URL.revokeObjectURL

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { mediaSession: mediaSessionMock },
    })
    Object.defineProperty(globalThis, 'Audio', {
      configurable: true,
      value: FakeAudio,
    })
    URL.createObjectURL = vi.fn(() => 'blob:silent-wav')
    URL.revokeObjectURL = revokeSpy

    try {
      const received: HandsFreeEvent[] = []
      const controller = attachMediaSessionController({
        title: 'Isaías 9',
        onCommand: (cmd) => received.push(cmd),
      })

      expect(playSpy).toHaveBeenCalledTimes(1)
      expect(mediaSessionMock.playbackState).toBe('playing')
      expect(setPositionStateSpy).toHaveBeenCalled()
      expect(handlers.get('play')).toBeTypeOf('function')
      expect(handlers.get('pause')).toBeTypeOf('function')
      expect(handlers.get('stop')).toBeTypeOf('function')
      expect(handlers.get('nexttrack')).toBeTypeOf('function')
      expect(handlers.get('previoustrack')).toBeTypeOf('function')
      expect(handlers.get('seekforward')).toBeTypeOf('function')
      expect(handlers.get('seekbackward')).toBeTypeOf('function')

      // 1º card: 1 toque no botão do fone (pause) -> avança imediatamente (0ms) e pausa o <audio> silencioso para o Android aceitar o próximo `play`
      handlers.get('pause')?.({ action: 'pause' })
      expect(received).toEqual([{ action: 'next', source: 'media' }])
      expect(mediaSessionMock.playbackState).toBe('paused')
      expect(pauseSpy).toHaveBeenCalledTimes(1)

      // 2º card após a janela: 1 toque no botão do fone (play) -> avança imediatamente (0ms) e retoma o <audio> silencioso
      vi.advanceTimersByTime(MEDIA_DOUBLE_TAP_WINDOW_MS)
      handlers.get('play')?.({ action: 'play' })
      expect(received).toEqual([
        { action: 'next', source: 'media' },
        { action: 'next', source: 'media' },
      ])
      expect(mediaSessionMock.playbackState).toBe('playing')
      expect(playSpy).toHaveBeenCalledTimes(2)

      // 2 toques rápidos (pause + play dentro da janela) -> 1º avança em 0ms, 2º desfaz e volta (steps: 2)
      vi.advanceTimersByTime(MEDIA_DOUBLE_TAP_WINDOW_MS)
      handlers.get('pause')?.({ action: 'pause' })
      vi.advanceTimersByTime(180)
      handlers.get('play')?.({ action: 'play' })
      expect(received).toEqual([
        { action: 'next', source: 'media' },
        { action: 'next', source: 'media' },
        { action: 'next', source: 'media' },
        { action: 'prev', source: 'media', steps: 2 },
      ])

      // stop (toque longo em alguns fones) / nexttrack / previoustrack / seekforward / seekbackward
      handlers.get('stop')?.({ action: 'stop' })
      handlers.get('nexttrack')?.({ action: 'nexttrack' })
      handlers.get('previoustrack')?.({ action: 'previoustrack' })
      handlers.get('seekforward')?.({ action: 'seekforward' })
      handlers.get('seekbackward')?.({ action: 'seekbackward' })
      expect(received.slice(4)).toEqual([
        { action: 'prev', source: 'media' },
        { action: 'next', source: 'media' },
        { action: 'prev', source: 'media' },
        { action: 'next', source: 'media' },
        { action: 'prev', source: 'media' },
      ])

      // Ao sair do leitor, libera todos os handlers e para o áudio silencioso
      controller.dispose()
      expect(handlers.get('play')).toBeNull()
      expect(handlers.get('pause')).toBeNull()
      expect(handlers.get('stop')).toBeNull()
      expect(handlers.get('nexttrack')).toBeNull()
      expect(handlers.get('previoustrack')).toBeNull()
      expect(handlers.get('seekforward')).toBeNull()
      expect(handlers.get('seekbackward')).toBeNull()
      expect(mediaSessionMock.playbackState).toBe('none')
      expect(mediaSessionMock.metadata).toBeNull()
      expect(pauseSpy).toHaveBeenCalledTimes(4)
      expect(revokeSpy).toHaveBeenCalledWith('blob:silent-wav')
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow })
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator })
      Object.defineProperty(globalThis, 'Audio', { configurable: true, value: prevAudio })
      URL.createObjectURL = prevCreateObjectURL
      URL.revokeObjectURL = prevRevokeObjectURL
    }
  })
})

describe('gamepad (controle Bluetooth)', () => {
  it('detecta apenas borda de subida (inclusive gatilhos analógicos)', () => {
    const first = detectGamepadEdgePresses(
      [],
      [{ pressed: true }, { pressed: false, value: 0.8 }, { pressed: false, value: 0.1 }],
    )
    expect(first.pressedNow).toEqual([0, 1])
    expect(first.nextState).toEqual([true, true, false])

    // Segurar o mesmo botão não dispara novamente
    const held = detectGamepadEdgePresses(first.nextState, [
      { pressed: true },
      { pressed: false, value: 0.9 },
      { pressed: true },
    ])
    expect(held.pressedNow).toEqual([2])
  })

  it('usa botões padrão e respeita remapeamento personalizado', () => {
    const defaultMap = { nextButton: null, prevButton: null }
    expect(resolveGamepadButtonAction(0, defaultMap)).toBe('next')
    expect(resolveGamepadButtonAction(5, defaultMap)).toBe('next')
    expect(resolveGamepadButtonAction(1, defaultMap)).toBe('prev')
    expect(resolveGamepadButtonAction(4, defaultMap)).toBe('prev')
    expect(resolveGamepadButtonAction(9, defaultMap)).toBeNull()

    const customMap = { nextButton: 9, prevButton: 8 }
    expect(resolveGamepadButtonAction(9, customMap)).toBe('next')
    expect(resolveGamepadButtonAction(8, customMap)).toBe('prev')
    expect(resolveGamepadButtonAction(0, customMap)).toBeNull()
  })
})

describe('parseVoiceCommand (Web Speech API pt-BR)', () => {
  it('reconhece "próximo" e "voltar" com e sem acento', () => {
    expect(parseVoiceCommand('próximo')).toBe('next')
    expect(parseVoiceCommand('Proximo')).toBe('next')
    expect(parseVoiceCommand('vai próximo card')).toBe('next')
    expect(parseVoiceCommand('voltar')).toBe('prev')
    expect(parseVoiceCommand('Volta!')).toBe('prev')
  })

  it('ignora frases comuns sem comando e prioriza o último comando falado', () => {
    expect(parseVoiceCommand('aleluia santo é o Senhor')).toBeNull()
    expect(parseVoiceCommand('próximo não voltar')).toBe('prev')
    expect(parseVoiceCommand('')).toBeNull()
  })
})

describe('computePageTurnStep (modo Padrão tela inteira)', () => {
  it('calcula 90% da área útil descontando a barra sticky do topo', () => {
    expect(computePageTurnStep(800, 60)).toBe(666)
    expect(computePageTurnStep(900, 0)).toBe(810)
    // Garante passo mínimo seguro mesmo em telas muito baixas
    expect(computePageTurnStep(200, 150)).toBe(108)
  })

  it('detecta topo e fim da página para trocar de música no setlist', () => {
    expect(isAtPageTop(0)).toBe(true)
    expect(isAtPageTop(20)).toBe(true)
    expect(isAtPageTop(100)).toBe(false)

    expect(isAtPageBottom(1200, 800, 2000)).toBe(true)
    expect(isAtPageBottom(1180, 800, 2000)).toBe(true)
    expect(isAtPageBottom(500, 800, 2000)).toBe(false)
  })
})
