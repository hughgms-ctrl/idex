import { semitonesBetween, transposeKey } from '@/lib/music'

export type ResolvedSongKey = {
  /** Tom alvo do contexto atual (URL `?tom=` ou item do setlist). */
  effectiveTargetKey: string | null
  /** Tom de referência da música (cadastro da música ou do deck de cards). */
  baseKey: string | null
  /** Semitons do tom original até o tom alvo do setlist (0 se não houver tom alvo). */
  baseSemi: number
  /** Semitons efetivamente exibidos na cifra e nos cards. */
  semitones: number
  /** Tom efetivamente exibido após transposição (sem grafia manual de acidentes). */
  transposedKey: string | null
  /** Semitons para o botão "Voltar ao tom do culto / original". */
  resetSemi: number
}

/**
 * Resolve o tom da cifra e dos cards a partir de uma única fonte de verdade:
 *   1. Ajuste manual feito pelo usuário nesta tela (`manualSemi`), se houver;
 *   2. Senão, o tom definido no contexto do setlist (`urlTargetKey ?? setlistKey`);
 *   3. Senão, o tom original (0 semitons).
 *
 * Nunca depende do estado assíncrono do player de áudio (`files.data` ou
 * `engine.semitones`), impedindo que recarregamentos ou o carregamento tardio
 * de áudios/multitracks devolvam a cifra ao tom original durante o culto.
 */
export function resolveSongKey(params: {
  songOriginalKey: string | null | undefined
  deckOriginalKey?: string | null | undefined
  urlTargetKey: string | null | undefined
  setlistKey?: string | null | undefined
  manualSemi: number | null
}): ResolvedSongKey {
  const effectiveTargetKey = params.urlTargetKey?.trim() || params.setlistKey?.trim() || null
  const baseKey = params.songOriginalKey?.trim() || params.deckOriginalKey?.trim() || null
  const baseSemi = semitonesBetween(baseKey, effectiveTargetKey)
  const semitones = params.manualSemi ?? baseSemi
  const transposedKey = baseKey ? transposeKey(baseKey, semitones) : effectiveTargetKey
  const resetSemi = effectiveTargetKey ? baseSemi : 0
  return {
    effectiveTargetKey,
    baseKey,
    baseSemi,
    semitones,
    transposedKey,
    resetSemi,
  }
}
