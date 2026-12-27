import { useSyncExternalStore } from 'react'

// Tamanho da letra da cifra: preferência pessoal, salva por usuário entre sessões
// e aplicada em todas as músicas.

export const DEFAULT_FONT_SCALE = 1
export const MIN_FONT_SCALE = 0.8
export const MAX_FONT_SCALE = 1.6
export const FONT_SCALE_STEP = 0.1

const KEY_PREFIX = 'idex:tamanho-letra:'
const listeners = new Set<() => void>()
const cache = new Map<string, number>()

export function fontScaleStorageKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`
}

export function clampFontScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_FONT_SCALE
  const clamped = Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, value))
  return Math.round(clamped * 10) / 10
}

export function parseFontScale(raw: string | null | undefined): number {
  if (!raw) return DEFAULT_FONT_SCALE
  return clampFontScale(Number(raw))
}

function read(userId: string): number {
  const cached = cache.get(userId)
  if (cached !== undefined) return cached
  let value = DEFAULT_FONT_SCALE
  try {
    value = parseFontScale(localStorage.getItem(fontScaleStorageKey(userId)))
  } catch {
    // sem acesso ao armazenamento: usa o padrão
  }
  cache.set(userId, value)
  return value
}

export function setFontScale(userId: string, scale: number) {
  const next = clampFontScale(scale)
  try {
    localStorage.setItem(fontScaleStorageKey(userId), String(next))
  } catch {
    // segue só nesta sessão
  }
  cache.set(userId, next)
  listeners.forEach((l) => l())
}

export function stepFontScale(userId: string, delta: number) {
  setFontScale(userId, read(userId) + delta)
}

export function useFontScale(userId: string): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => read(userId),
  )
}
