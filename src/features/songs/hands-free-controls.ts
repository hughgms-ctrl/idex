/**
 * Controles sem fio para passar cards sem tocar na tela (uso ao vivo tocando instrumento):
 * - Teclado / pedal page-turner Bluetooth / botão selfie (setas, espaço, PageUp/PageDown);
 * - Teclas de volume (AudioVolumeUp / AudioVolumeDown, quando entregues pelo navegador);
 * - Media Session API para fone Bluetooth (bloqueia play/pause; 1 toque avança imediatamente em 0ms, 2 toques rápidos em até 550ms voltam; stop/previoustrack voltam);
 * - Gamepad Bluetooth (botões padrão + remapeamento livre salvo em localStorage);
 * - Comando de voz pt-BR via Web Speech API ("próximo" / "voltar"), iniciando desligado.
 */

export type HandsFreeAction = 'next' | 'prev'

export type HandsFreeSource = 'keyboard' | 'volume' | 'media' | 'gamepad' | 'voice'

export type HandsFreeEvent = {
  action: HandsFreeAction
  source: HandsFreeSource
  /** Quantidade de passos (padrão 1; 2 ao desfazer o avanço otimista num duplo toque rápido). */
  steps?: number
}

/**
 * Janela (ms) para reconhecer 2 toques rápidos no botão play/pause do fone como "voltar".
 * O 1º toque sempre avança imediatamente (0ms de atraso); se o 2º toque chegar dentro desta janela,
 * o avanço otimista é desfeito e a tela volta 1 passo.
 */
export const MEDIA_DOUBLE_TAP_WINDOW_MS = 550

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
 * Trata toques do botão principal do fone (play/pause) com latência 0ms no avanço:
 * - 1º toque -> dispara `onNext()` imediatamente (0ms);
 * - 2º toque dentro de `windowMs` (> 0) -> desfaz o avanço otimista e volta 1 (`onPrev(2)`);
 * - Com `windowMs <= 0`: todo toque dispara `onNext()` imediatamente sem rollback.
 * Comandos explícitos de faixa (`nexttrack` / `previoustrack` / `stop`) sempre disparam na hora.
 */
export function createMediaTapAggregator({
  windowMs = MEDIA_DOUBLE_TAP_WINDOW_MS,
  onNext,
  onPrev,
}: {
  windowMs?: number
  onNext: () => void
  onPrev: (steps?: number) => void
}): MediaTapAggregator {
  let rollbackTimer: ReturnType<typeof setTimeout> | null = null

  const clear = () => {
    if (rollbackTimer !== null) {
      clearTimeout(rollbackTimer)
      rollbackTimer = null
    }
  }

  const tap = () => {
    if (windowMs <= 0) {
      onNext()
      return
    }
    if (rollbackTimer !== null) {
      clearTimeout(rollbackTimer)
      rollbackTimer = null
      onPrev(2)
      return
    }
    onNext()
    rollbackTimer = setTimeout(() => {
      rollbackTimer = null
    }, windowMs)
  }

  const triggerNext = () => {
    clear()
    onNext()
  }

  const triggerPrev = () => {
    clear()
    onPrev(1)
  }

  return { tap, triggerNext, triggerPrev, clear }
}

/**
 * Gera os bytes de um WAV PCM 16-bit mono com duração longa (padrão 10s) e amplitude
 * sub-audível (±2 em 32767 ≈ -84 dBFS).
 *
 * Por que não usar silêncio digital absoluto (0) nem 1s curto:
 * O Chromium/Android detecta streams 100% zerados ou curtos demais (< 5s) como "silenciosos"
 * e NÃO requisita AUDIOFOCUS_GAIN do sistema — deixando o botão do fone Bluetooth cair
 * no último app nativo de mídia (ex.: player de podcast/Spotify). Com 10s e ±2 LSB,
 * continua inaudível no fone, mas o Android entrega a Media Session à página.
 */
export function createSilentWavBytes(durationSeconds = 10, sampleRate = 8000): Uint8Array {
  const numSamples = Math.max(1, Math.floor(durationSeconds * sampleRate))
  const dataBytes = numSamples * 2 // 16-bit PCM mono
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM header size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // 1 channel (mono)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate (16-bit mono)
  view.setUint16(32, 2, true) // block align (2 bytes/sample)
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)

  // Sinal sub-audível (~ -84 dBFS, 20 Hz) para impedir descarte por silence-detection do Chrome Android.
  const angularStep = (2 * Math.PI * 20) / sampleRate
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.round(Math.sin(i * angularStep) * 2)
    view.setInt16(44 + i * 2, sample, true)
  }

  return new Uint8Array(buffer)
}

export type MediaSessionStatus = 'active' | 'needs-gesture' | 'unsupported'

export type MediaSessionController = {
  updateTitle: (title: string) => void
  activate: () => void
  dispose: () => void
}

const SILENT_LOOP_SECONDS = 10

/**
 * Assume os comandos do fone Bluetooth enquanto o leitor de cards está aberto:
 * - Mantém um áudio WAV sub-audível (10s em loop) anexado ao DOM para o Android/iOS
 *   conceder foco de áudio à página e impedir que o botão do fone dispare apps de podcast/música;
 * - Intercepta play, pause, stop, nexttrack, previoustrack, seekforward e seekbackward;
 * - Libera todos os handlers e para o áudio no `dispose()`.
 */
export function attachMediaSessionController({
  title,
  onCommand,
  onStatusChange,
  windowMs = MEDIA_DOUBLE_TAP_WINDOW_MS,
}: {
  title: string
  onCommand: (event: HandsFreeEvent) => void
  onStatusChange?: (status: MediaSessionStatus) => void
  windowMs?: number
}): MediaSessionController {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      updateTitle: () => undefined,
      activate: () => undefined,
      dispose: () => undefined,
    }
  }

  const hasMediaSession = 'mediaSession' in navigator
  let disposed = false
  let lastStatus: MediaSessionStatus | null = null
  let announcedState: 'playing' | 'paused' = 'playing'
  let intentionallyPaused = false

  const emitStatus = (status: MediaSessionStatus) => {
    if (disposed || status === lastStatus) return
    lastStatus = status
    onStatusChange?.(status)
  }

  if (!hasMediaSession) {
    emitStatus('unsupported')
  }

  const aggregator = createMediaTapAggregator({
    windowMs,
    onNext: () => onCommand({ action: 'next', source: 'media' }),
    onPrev: (steps = 1) =>
      onCommand(steps > 1 ? { action: 'prev', source: 'media', steps } : { action: 'prev', source: 'media' }),
  })

  const wavBytes = createSilentWavBytes(SILENT_LOOP_SECONDS, 8000)
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' })
  const objectUrl = URL.createObjectURL(blob)

  const audio = new Audio(objectUrl)
  audio.loop = true
  audio.preload = 'auto'
  audio.muted = false
  audio.volume = 1
  audio.setAttribute('playsinline', '')
  audio.setAttribute('aria-hidden', 'true')
  if (audio.style) {
    audio.style.display = 'none'
  }
  if (typeof document !== 'undefined' && document.body?.appendChild) {
    try {
      document.body.appendChild(audio)
    } catch {
      // Ambientes de teste/DOM parciais
    }
  }

  const syncMediaSessionState = (state: 'playing' | 'paused' = announcedState) => {
    announcedState = state
    if (!hasMediaSession || disposed) return
    try {
      navigator.mediaSession.playbackState = state
    } catch {
      // Ignora navegadores que restringem playbackState
    }
    try {
      navigator.mediaSession.setPositionState?.({
        duration: SILENT_LOOP_SECONDS,
        playbackRate: state === 'playing' ? 1 : 0,
        position: Math.min(SILENT_LOOP_SECONDS, Math.max(0, audio.currentTime || 0)),
      })
    } catch {
      // Nem todos os navegadores suportam setPositionState
    }
  }

  const playSilentAudio = () => {
    if (disposed) return
    intentionallyPaused = false
    announcedState = 'playing'
    if (audio.paused) {
      syncMediaSessionState('playing')
      const playResult = audio.play()
      if (playResult && typeof playResult.then === 'function') {
        playResult
          .then(() => {
            if (disposed) return
            syncMediaSessionState('playing')
            if (hasMediaSession) emitStatus('active')
          })
          .catch(() => {
            if (disposed) return
            if (hasMediaSession) emitStatus('needs-gesture')
          })
      } else {
        if (hasMediaSession) emitStatus('active')
      }
    } else {
      syncMediaSessionState('playing')
      if (hasMediaSession) emitStatus('active')
    }
  }

  const pauseSilentAudio = () => {
    if (disposed) return
    intentionallyPaused = true
    announcedState = 'paused'
    if (!audio.paused) {
      audio.pause()
    }
    syncMediaSessionState('paused')
    if (hasMediaSession) emitStatus('active')
  }

  // Tenta iniciar imediatamente e garante ativação no primeiro gesto se autoplay for bloqueado.
  playSilentAudio()
  const onUserGesture = () => {
    if (lastStatus === 'needs-gesture' || (!intentionallyPaused && audio.paused)) {
      playSilentAudio()
    }
  }
  const onVisibilityChange = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      !intentionallyPaused &&
      audio.paused
    ) {
      playSilentAudio()
    }
  }
  window.addEventListener('pointerdown', onUserGesture, { capture: true, passive: true })
  window.addEventListener('touchstart', onUserGesture, { capture: true, passive: true })
  window.addEventListener('click', onUserGesture, { capture: true, passive: true })
  window.addEventListener('keydown', onUserGesture, { capture: true, passive: true })
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  const setMetadata = (songTitle: string) => {
    if (!hasMediaSession || typeof MediaMetadata === 'undefined') return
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
    if (!hasMediaSession) return
    try {
      navigator.mediaSession.setActionHandler(action, handler)
    } catch {
      // Ação não suportada pelo navegador
    }
  }

  if (hasMediaSession) {
    setMetadata(title)
    syncMediaSessionState('playing')

    // Alterna o estado real do <audio> silencioso entre pausado e tocando:
    // no Chrome Android, se o <audio> nunca pausar, o SO descarta o comando `play` seguinte
    // (exigindo 2 cliques a partir do Card 2). Pausar/retomar o <audio> silencioso mantém o
    // IDEx como sessão ativa no Android e garante entrega de 1 clique em todos os cards.
    const handlePlay = () => {
      if (disposed) return
      aggregator.tap()
      playSilentAudio()
    }

    const handlePause = () => {
      if (disposed) return
      aggregator.tap()
      pauseSilentAudio()
    }

    const handleStop = () => {
      if (disposed) return
      aggregator.triggerPrev()
      pauseSilentAudio()
    }

    const handleNext = () => {
      if (disposed) return
      aggregator.triggerNext()
    }

    const handlePrev = () => {
      if (disposed) return
      aggregator.triggerPrev()
    }

    safeSetHandler('play', handlePlay)
    safeSetHandler('pause', handlePause)
    safeSetHandler('stop', handleStop)
    safeSetHandler('nexttrack', handleNext)
    safeSetHandler('previoustrack', handlePrev)
    safeSetHandler('seekforward', handleNext)
    safeSetHandler('seekbackward', handlePrev)
  }

  return {
    updateTitle: (nextTitle: string) => {
      if (!disposed) setMetadata(nextTitle)
    },
    activate: () => {
      playSilentAudio()
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      aggregator.clear()
      window.removeEventListener('pointerdown', onUserGesture, true)
      window.removeEventListener('touchstart', onUserGesture, true)
      window.removeEventListener('click', onUserGesture, true)
      window.removeEventListener('keydown', onUserGesture, true)
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }

      safeSetHandler('play', null)
      safeSetHandler('pause', null)
      safeSetHandler('stop', null)
      safeSetHandler('nexttrack', null)
      safeSetHandler('previoustrack', null)
      safeSetHandler('seekforward', null)
      safeSetHandler('seekbackward', null)

      if (hasMediaSession) {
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
      if (typeof audio.remove === 'function') {
        audio.remove()
      }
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

/**
 * Calcula o deslocamento vertical (em px) para virar uma "tela inteira" no modo Padrão,
 * descontando a barra sticky do topo e mantendo ~10% de sobreposição (~1-2 linhas) para
 * o músico não perder o ponto de leitura.
 */
export function computePageTurnStep(viewportHeight: number, stickyHeaderHeight = 0): number {
  const usable = Math.max(120, viewportHeight - Math.max(0, stickyHeaderHeight))
  return Math.round(usable * 0.9)
}

/** Indica se a janela já está no final da página (com tolerância em px para arredondamentos). */
export function isAtPageBottom(
  scrollY: number,
  viewportHeight: number,
  scrollHeight: number,
  threshold = 24,
): boolean {
  return scrollY + viewportHeight >= scrollHeight - threshold
}

/** Indica se a janela já está no topo da página (com tolerância em px). */
export function isAtPageTop(scrollY: number, threshold = 24): boolean {
  return scrollY <= threshold
}
