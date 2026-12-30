/**
 * Controles sem fio para passar cards sem tocar na tela (uso ao vivo tocando instrumento):
 * - Teclado / pedal page-turner Bluetooth / botão selfie (setas, espaço, PageUp/PageDown);
 * - Teclas de volume (AudioVolumeUp / AudioVolumeDown, quando entregues pelo navegador);
 * - Media Session API para fone Bluetooth (bloqueia play/pause; 1 toque = avança, 2 toques = volta em ~350ms; nexttrack/previoustrack);
 * - Gamepad Bluetooth (botões padrão + remapeamento livre salvo em localStorage);
 * - Comando de voz pt-BR via Web Speech API ("próximo" / "voltar"), iniciando desligado.
 */

export type HandsFreeAction = 'next' | 'prev'

export type HandsFreeSource = 'keyboard' | 'volume' | 'media' | 'gamepad' | 'voice'

export type HandsFreeEvent = {
  action: HandsFreeAction
  source: HandsFreeSource
}

/** Janela (ms) para diferenciar 1 toque (avança) de 2 toques (volta) no botão do fone Bluetooth. */
export const MEDIA_DOUBLE_TAP_WINDOW_MS = 350

/** Botões padrão do layout Standard Gamepad quando o usuário ainda não personalizou. */
export const DEFAULT_GAMEPAD_NEXT_BUTTONS = [0, 5, 7, 15] as const
export const DEFAULT_GAMEPAD_PREV_BUTTONS = [1, 4, 6, 14] as const

const GAMEPAD_STORAGE_KEY = 'idex.cards.gamepad-mapping.v1'

export type GamepadMapping = {
  nextButton: number | null
  prevButton: number | null
}

export type KeyEventLike = {
  key: string
  code?: string
  repeat?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  target?: {
    tagName?: string
    isContentEditable?: boolean
  } | null
}

/**
 * Resolve uma tecla pressionada em ação de navegação do leitor de cards.
 * Ignora auto-repeat (pedal segurado), modificadores e campos de texto editáveis.
 */
export function resolveHandsFreeKey(event: KeyEventLike): HandsFreeEvent | null {
  if (event.repeat) return null
  if (event.ctrlKey || event.metaKey || event.altKey) return null

  const target = event.target
  if (target) {
    const tag = target.tagName?.toUpperCase()
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
      return null
    }
  }

  const key = event.key
  const code = event.code ?? ''

  if (
    key === 'AudioVolumeUp' ||
    key === 'VolumeUp' ||
    code === 'AudioVolumeUp' ||
    code === 'VolumeUp'
  ) {
    return { action: 'next', source: 'volume' }
  }

  if (
    key === 'AudioVolumeDown' ||
    key === 'VolumeDown' ||
    code === 'AudioVolumeDown' ||
    code === 'VolumeDown'
  ) {
    return { action: 'prev', source: 'volume' }
  }

  if (key === 'ArrowRight' || key === 'PageDown' || key === ' ' || code === 'Space') {
    return { action: 'next', source: 'keyboard' }
  }

  if (key === 'ArrowLeft' || key === 'PageUp') {
    return { action: 'prev', source: 'keyboard' }
  }

  return null
}

export type MediaTapAggregator = {
  tap: () => void
  triggerNext: () => void
  triggerPrev: () => void
  clear: () => void
}

/**
 * Agrupa toques do botão principal do fone (play/pause) numa janela curta (~350ms):
 * - 1 toque -> avança um card ao final da janela;
 * - 2 toques dentro da janela -> volta um card imediatamente.
 * Comandos explícitos de faixa (nexttrack / previoustrack) disparam na hora.
 */
export function createMediaTapAggregator({
  windowMs = MEDIA_DOUBLE_TAP_WINDOW_MS,
  onNext,
  onPrev,
}: {
  windowMs?: number
  onNext: () => void
  onPrev: () => void
}): MediaTapAggregator {
  let pendingTimer: ReturnType<typeof setTimeout> | null = null

  const clear = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer)
      pendingTimer = null
    }
  }

  const tap = () => {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer)
      pendingTimer = null
      onPrev()
      return
    }
    pendingTimer = setTimeout(() => {
      pendingTimer = null
      onNext()
    }, windowMs)
  }

  const triggerNext = () => {
    clear()
    onNext()
  }

  const triggerPrev = () => {
    clear()
    onPrev()
  }

  return { tap, triggerNext, triggerPrev, clear }
}

/**
 * Gera os bytes de um WAV PCM 8-bit mono de 1 segundo em silêncio absoluto (amostras = 0x80).
 * Usado para manter o foco de mídia ativo no Android/navegador sem usar `muted = true`
 * (que impede a entrega dos comandos do fone Bluetooth à página).
 */
export function createSilentWavBytes(durationSeconds = 1, sampleRate = 8000): Uint8Array {
  const numSamples = Math.max(1, Math.floor(durationSeconds * sampleRate))
  const buffer = new ArrayBuffer(44 + numSamples)
  const view = new DataView(buffer)

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + numSamples, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM header size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // 1 channel (mono)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate, true) // byte rate (8-bit mono)
  view.setUint16(32, 1, true) // block align
  view.setUint16(34, 8, true) // bits per sample
  writeAscii(36, 'data')
  view.setUint32(40, numSamples, true)

  const bytes = new Uint8Array(buffer)
  bytes.fill(0x80, 44) // 0x80 = zero amplitude em PCM 8-bit unsigned
  return bytes
}

export type MediaSessionController = {
  updateTitle: (title: string) => void
  dispose: () => void
}

/**
 * Assume os comandos do fone Bluetooth enquanto o leitor de cards está aberto:
 * - Mantém um áudio WAV silencioso em loop para o SO entregar eventos de mídia à página;
 * - Intercepta play, pause, nexttrack e previoustrack (nada vaza para outros players);
 * - Libera todos os handlers e para o áudio silencioso no `dispose()`.
 */
export function attachMediaSessionController({
  title,
  onCommand,
  windowMs = MEDIA_DOUBLE_TAP_WINDOW_MS,
}: {
  title: string
  onCommand: (event: HandsFreeEvent) => void
  windowMs?: number
}): MediaSessionController {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { updateTitle: () => undefined, dispose: () => undefined }
  }

  let disposed = false
  const aggregator = createMediaTapAggregator({
    windowMs,
    onNext: () => onCommand({ action: 'next', source: 'media' }),
    onPrev: () => onCommand({ action: 'prev', source: 'media' }),
  })

  const wavBytes = createSilentWavBytes(1, 8000)
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' })
  const objectUrl = URL.createObjectURL(blob)

  const audio = new Audio(objectUrl)
  audio.loop = true
  audio.preload = 'auto'
  audio.muted = false
  audio.setAttribute('playsinline', '')

  const keepSilentAudioPlaying = () => {
    if (disposed) return
    if (audio.paused) {
      void audio.play().catch(() => undefined)
    }
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'playing'
      } catch {
        // Ignora navegadores que restringem playbackState
      }
    }
  }

  // Se o navegador pausar o áudio silencioso por fora enquanto o leitor está aberto, tenta retomar.
  const onAudioPause = () => {
    if (disposed) return
    keepSilentAudioPlaying()
  }
  audio.addEventListener('pause', onAudioPause)

  // Tenta iniciar imediatamente e garante retomada no primeiro gesto se autoplay for bloqueado.
  keepSilentAudioPlaying()
  const onUserGesture = () => {
    keepSilentAudioPlaying()
  }
  window.addEventListener('pointerdown', onUserGesture, { capture: true, passive: true })
  window.addEventListener('keydown', onUserGesture, { capture: true, passive: true })

  const setMetadata = (songTitle: string) => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: songTitle,
        artist: 'IDEx • Modo palco',
        album: 'Leitor de cards',
      })
    } catch {
      // Alguns ambientes não permitem instanciar MediaMetadata
    }
  }

  const safeSetHandler = (
    action: MediaSessionAction,
    handler: MediaSessionActionHandler | null,
  ) => {
    if (!('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.setActionHandler(action, handler)
    } catch {
      // Ação não suportada pelo navegador
    }
  }

  if ('mediaSession' in navigator) {
    setMetadata(title)
    try {
      navigator.mediaSession.playbackState = 'playing'
    } catch {
      // noop
    }

    const handlePlayPause = () => {
      if (disposed) return
      keepSilentAudioPlaying()
      aggregator.tap()
    }

    safeSetHandler('play', handlePlayPause)
    safeSetHandler('pause', handlePlayPause)
    safeSetHandler('nexttrack', () => {
      if (disposed) return
      keepSilentAudioPlaying()
      aggregator.triggerNext()
    })
    safeSetHandler('previoustrack', () => {
      if (disposed) return
      keepSilentAudioPlaying()
      aggregator.triggerPrev()
    })
  }

  return {
    updateTitle: (nextTitle: string) => {
      if (!disposed) setMetadata(nextTitle)
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      aggregator.clear()
      window.removeEventListener('pointerdown', onUserGesture, true)
      window.removeEventListener('keydown', onUserGesture, true)
      audio.removeEventListener('pause', onAudioPause)

      safeSetHandler('play', null)
      safeSetHandler('pause', null)
      safeSetHandler('nexttrack', null)
      safeSetHandler('previoustrack', null)

      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.playbackState = 'none'
          navigator.mediaSession.metadata = null
        } catch {
          // noop
        }
      }

      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(objectUrl)
    },
  }
}

/** Normaliza texto em português para detecção de comandos de voz ("próximo" / "voltar"). */
export function parseVoiceCommand(transcript: string): HandsFreeAction | null {
  const normalized = transcript
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()

  if (!normalized) return null
  const words = normalized.split(/\s+/)

  // Verifica do fim para o começo para priorizar o último comando falado em frases contínuas.
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const w = words[i]
    if (w === 'proximo' || w === 'proxima' || w === 'avancar' || w === 'avanca') {
      return 'next'
    }
    if (w === 'voltar' || w === 'volta' || w === 'anterior') {
      return 'prev'
    }
  }
  return null
}

/** Retorna os índices dos botões que acabaram de ser pressionados (borda de subida). */
export function detectGamepadEdgePresses(
  previousPressed: readonly boolean[],
  buttons: readonly { pressed: boolean; value?: number }[],
): { pressedNow: number[]; nextState: boolean[] } {
  const pressedNow: number[] = []
  const nextState: boolean[] = new Array(buttons.length)

  for (let i = 0; i < buttons.length; i += 1) {
    const btn = buttons[i]
    const isPressed = Boolean(btn && (btn.pressed || (btn.value ?? 0) > 0.5))
    nextState[i] = isPressed
    if (isPressed && !previousPressed[i]) {
      pressedNow.push(i)
    }
  }

  return { pressedNow, nextState }
}

/** Resolve um índice de botão de gamepad para 'next' ou 'prev', respeitando o mapeamento personalizado. */
export function resolveGamepadButtonAction(
  buttonIndex: number,
  mapping: GamepadMapping,
): HandsFreeAction | null {
  if (mapping.nextButton !== null && buttonIndex === mapping.nextButton) {
    return 'next'
  }
  if (mapping.prevButton !== null && buttonIndex === mapping.prevButton) {
    return 'prev'
  }

  if (
    mapping.nextButton === null &&
    (DEFAULT_GAMEPAD_NEXT_BUTTONS as readonly number[]).includes(buttonIndex) &&
    buttonIndex !== mapping.prevButton
  ) {
    return 'next'
  }

  if (
    mapping.prevButton === null &&
    (DEFAULT_GAMEPAD_PREV_BUTTONS as readonly number[]).includes(buttonIndex) &&
    buttonIndex !== mapping.nextButton
  ) {
    return 'prev'
  }

  return null
}

export function loadGamepadMapping(): GamepadMapping {
  if (typeof window === 'undefined') {
    return { nextButton: null, prevButton: null }
  }
  try {
    const raw = window.localStorage.getItem(GAMEPAD_STORAGE_KEY)
    if (!raw) return { nextButton: null, prevButton: null }
    const parsed = JSON.parse(raw) as Partial<GamepadMapping>
    const nextButton =
      typeof parsed.nextButton === 'number' &&
      Number.isInteger(parsed.nextButton) &&
      parsed.nextButton >= 0
        ? parsed.nextButton
        : null
    const prevButton =
      typeof parsed.prevButton === 'number' &&
      Number.isInteger(parsed.prevButton) &&
      parsed.prevButton >= 0
        ? parsed.prevButton
        : null
    return { nextButton, prevButton }
  } catch {
    return { nextButton: null, prevButton: null }
  }
}

export function saveGamepadMapping(mapping: GamepadMapping): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(GAMEPAD_STORAGE_KEY, JSON.stringify(mapping))
  } catch {
    // Ignora quota/modo privado
  }
}

export function resetGamepadMapping(): GamepadMapping {
  const empty: GamepadMapping = { nextButton: null, prevButton: null }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(GAMEPAD_STORAGE_KEY)
    } catch {
      // noop
    }
  }
  return empty
}

/** Rótulo curto da origem do comando para o indicador discreto de modo pedal. */
export function handsFreeSourceLabel(source: HandsFreeSource): string {
  switch (source) {
    case 'media':
      return 'Fone'
    case 'gamepad':
      return 'Controle'
    case 'voice':
      return 'Voz'
    case 'volume':
      return 'Volume'
    case 'keyboard':
    default:
      return 'Pedal'
  }
}

/** Tipagem mínima da Web Speech API (não incluída por padrão no lib.dom do TypeScript). */
export type SpeechRecognitionAlternativeLike = {
  transcript: string
}

export type SpeechRecognitionResultLike = {
  isFinal: boolean
  length: number
  [index: number]: SpeechRecognitionAlternativeLike | undefined
}

export type SpeechRecognitionEventLike = {
  resultIndex: number
  results: {
    length: number
    [index: number]: SpeechRecognitionResultLike | undefined
  }
}

export type SpeechRecognitionErrorEventLike = {
  error: string
}

export type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  onstart: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

export type SpeechRecognitionConstructorLike = new () => SpeechRecognitionLike

export function getSpeechRecognitionConstructor(): SpeechRecognitionConstructorLike | null {
  if (typeof window === 'undefined') return null
  const win = window as Window & {
    SpeechRecognition?: SpeechRecognitionConstructorLike
    webkitSpeechRecognition?: SpeechRecognitionConstructorLike
  }
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null
}
