import { isVoiceRole } from '@/features/schedule/rehearsal-groups'

export type ManualSingerKey = {
  id: string
  songId: string
  memberId: string
  name: string
  key: string
  updatedAt: string
}

export type SingerHistoryRow = {
  songId: string
  memberId: string
  name: string
  key: string
  eventId: string
  eventTitle: string
  startsAt: string
}

export type SingerKeySummary = {
  memberId: string
  name: string
  /** Tom mais recente/atual para este cantor nesta música. */
  key: string
  /** Origem do tom atual: cadastrado na música ou último culto. */
  source: 'manual' | 'history'
  /** Quantas vezes cantou esta música em cultos registrados. */
  count: number
  /** Data ISO do último culto em que cantou esta música (se houver). */
  lastSungAt: string | null
  /** Registro manual em song_singer_keys (se existir). */
  manualId: string | null
  manualKey: string | null
}

export type SuggestedSingerKey = {
  key: string
  source: 'manual' | 'history'
  lastSungAt: string | null
}

/**
 * Junta os tons cadastrados manualmente na música com o histórico real de cultos.
 * Quando existem ambos para o mesmo cantor, prevalece o mais recente (data do culto vs. updated_at).
 */
export function buildSingerSummaries(
  manual: ManualSingerKey[],
  history: SingerHistoryRow[],
): SingerKeySummary[] {
  const byMember = new Map<
    string,
    {
      memberId: string
      name: string
      manualId: string | null
      manualKey: string | null
      manualAt: string | null
      historyKey: string | null
      lastSungAt: string | null
      count: number
    }
  >()

  for (const m of manual) {
    byMember.set(m.memberId, {
      memberId: m.memberId,
      name: m.name,
      manualId: m.id,
      manualKey: m.key,
      manualAt: m.updatedAt,
      historyKey: null,
      lastSungAt: null,
      count: 0,
    })
  }

  // ordena histórico do mais recente para o mais antigo antes de agregar
  const sortedHistory = [...history].sort((a, b) => b.startsAt.localeCompare(a.startsAt))
  for (const h of sortedHistory) {
    const existing = byMember.get(h.memberId)
    if (!existing) {
      byMember.set(h.memberId, {
        memberId: h.memberId,
        name: h.name,
        manualId: null,
        manualKey: null,
        manualAt: null,
        historyKey: h.key,
        lastSungAt: h.startsAt,
        count: 1,
      })
    } else {
      existing.count += 1
      if (!existing.lastSungAt) {
        existing.historyKey = h.key
        existing.lastSungAt = h.startsAt
      }
      if (existing.name === 'Sem nome' && h.name !== 'Sem nome') {
        existing.name = h.name
      }
    }
  }

  const result: SingerKeySummary[] = []
  for (const item of byMember.values()) {
    const useManual =
      item.manualKey !== null &&
      (item.historyKey === null ||
        item.lastSungAt === null ||
        (item.manualAt !== null && item.manualAt >= item.lastSungAt))

    const key = useManual ? item.manualKey! : item.historyKey!
    if (!key) continue
    result.push({
      memberId: item.memberId,
      name: item.name,
      key,
      source: useManual ? 'manual' : 'history',
      count: item.count,
      lastSungAt: item.lastSungAt,
      manualId: item.manualId,
      manualKey: item.manualKey,
    })
  }

  return result.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count
    const aTime = a.lastSungAt ?? ''
    const bTime = b.lastSungAt ?? ''
    if (bTime !== aTime) return bTime.localeCompare(aTime)
    return a.name.localeCompare(b.name, 'pt-BR')
  })
}

/**
 * Sugere o tom de um cantor para uma música específica, combinando
 * tom cadastrado manualmente e último culto em que ele cantou (o mais recente vence).
 */
export function suggestKeyForSinger(
  songId: string,
  memberId: string,
  manual: ManualSingerKey[],
  history: SingerHistoryRow[],
): SuggestedSingerKey | null {
  const manualHit = manual.find((m) => m.songId === songId && m.memberId === memberId) ?? null
  let latestHist: SingerHistoryRow | null = null
  for (const h of history) {
    if (h.songId !== songId || h.memberId !== memberId) continue
    if (!latestHist || h.startsAt > latestHist.startsAt) latestHist = h
  }

  if (!manualHit && !latestHist) return null
  if (manualHit && (!latestHist || manualHit.updatedAt >= latestHist.startsAt)) {
    return {
      key: manualHit.key,
      source: 'manual',
      lastSungAt: latestHist?.startsAt ?? null,
    }
  }
  return {
    key: latestHist!.key,
    source: 'history',
    lastSungAt: latestHist!.startsAt,
  }
}

export type SingerOption = {
  memberId: string
  name: string
  roleLabel: string | null
}

/**
 * Agrupa os integrantes do ministério para o seletor "Quem canta" do setlist:
 * primeiro os escalados no culto (Ministro → Vozes → demais), depois os outros ativos.
 */
export function groupSingerOptions(
  members: { id: string; name: string; status: string }[],
  assignments: {
    ministry_member_id: string
    ministry_role_id: string | null
    status?: string
  }[],
  roles: { id: string; name: string }[],
  currentSingerId?: string | null,
): { scheduled: SingerOption[]; others: SingerOption[] } {
  const roleNameById = new Map(roles.map((r) => [r.id, r.name]))
  const scheduledRoles = new Map<string, string[]>()

  for (const a of assignments) {
    if (a.status === 'declined' || a.status === 'benched') continue
    const list = scheduledRoles.get(a.ministry_member_id) ?? []
    const rName = a.ministry_role_id ? roleNameById.get(a.ministry_role_id) : undefined
    if (rName && !list.includes(rName)) list.push(rName)
    scheduledRoles.set(a.ministry_member_id, list)
  }

  const priority = (roleNames: string[]): number => {
    if (roleNames.some((n) => /^ministr/i.test(n.trim()))) return 0
    if (roleNames.some((n) => isVoiceRole(n))) return 1
    return 2
  }

  const scheduled: (SingerOption & { prio: number })[] = []
  const others: SingerOption[] = []

  for (const m of members) {
    const isScheduled = scheduledRoles.has(m.id)
    if (m.status !== 'active' && !isScheduled && m.id !== currentSingerId) continue
    if (isScheduled) {
      const rNames = scheduledRoles.get(m.id) ?? []
      scheduled.push({
        memberId: m.id,
        name: m.name,
        roleLabel: rNames.length > 0 ? rNames.join(', ') : null,
        prio: priority(rNames),
      })
    } else {
      others.push({ memberId: m.id, name: m.name, roleLabel: null })
    }
  }

  scheduled.sort((a, b) => a.prio - b.prio || a.name.localeCompare(b.name, 'pt-BR'))
  others.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))

  return {
    scheduled: scheduled.map(({ memberId, name, roleLabel }) => ({ memberId, name, roleLabel })),
    others,
  }
}

/** Primeiro nome para etiquetas compactas (ex.: "Thayná Silva" → "Thayná"). */
export function firstName(fullName: string | null | undefined): string {
  const trimmed = fullName?.trim()
  if (!trimmed) return 'Sem nome'
  return trimmed.split(/\s+/)[0] ?? trimmed
}
