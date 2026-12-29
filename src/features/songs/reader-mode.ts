import { useSyncExternalStore } from 'react'

// Modo de leitura da cifra ("standard" = Padrão, "cards" = Cards):
// preferência pessoal, salva por usuário no aparelho e aplicada a todas as
// músicas até a pessoa trocar.

export type ReaderMode = 'standard' | 'cards'

export const DEFAULT_READER_MODE: ReaderMode = 'standard'

const KEY_PREFIX = 'idex:leitor-cifra:'
const listeners = new Set<() => void>()
const cache = new Map<string, ReaderMode>()

export function readerModeStorageKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`
}

export function parseReaderMode(raw: string | null | undefined): ReaderMode {
  return raw === 'cards' ? 'cards' : 'standard'
}

function read(userId: string): ReaderMode {
  const cached = cache.get(userId)
  if (cached !== undefined) return cached
  let value: ReaderMode = DEFAULT_READER_MODE
  try {
    value = parseReaderMode(localStorage.getItem(readerModeStorageKey(userId)))
  } catch {
    // sem acesso ao armazenamento: usa o padrão
  }
  cache.set(userId, value)
  return value
}

export function setReaderMode(userId: string, mode: ReaderMode) {
  const next: ReaderMode = mode === 'cards' ? 'cards' : 'standard'
  try {
    localStorage.setItem(readerModeStorageKey(userId), next)
  } catch {
    // segue só nesta sessão
  }
  cache.set(userId, next)
  listeners.forEach((l) => l())
}

export function useReaderMode(userId: string): ReaderMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => read(userId),
  )
}
