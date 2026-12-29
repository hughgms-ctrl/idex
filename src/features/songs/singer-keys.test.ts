import { describe, expect, it } from 'vitest'

import {
  buildSingerSummaries,
  firstName,
  groupSingerOptions,
  suggestKeyForSinger,
  type ManualSingerKey,
  type SingerHistoryRow,
} from './singer-keys'

const MANUAL: ManualSingerKey[] = [
  {
    id: 'm1',
    songId: 's1',
    memberId: 'thayna',
    name: 'Thayná',
    key: 'G',
    updatedAt: '2026-10-01T12:00:00Z',
  },
  {
    id: 'm2',
    songId: 's1',
    memberId: 'debora',
    name: 'Débora',
    key: 'F',
    updatedAt: '2026-10-10T12:00:00Z',
  },
]

const HISTORY: SingerHistoryRow[] = [
  {
    songId: 's1',
    memberId: 'thayna',
    name: 'Thayná',
    key: 'F#',
    eventId: 'e1',
    eventTitle: 'Culto de Domingo',
    startsAt: '2026-10-12T22:00:00Z',
  },
  {
    songId: 's1',
    memberId: 'thayna',
    name: 'Thayná',
    key: 'G',
    eventId: 'e2',
    eventTitle: 'Culto de Jovens',
    startsAt: '2026-09-14T22:00:00Z',
  },
  {
    songId: 's1',
    memberId: 'bruno',
    name: 'Bruno',
    key: 'D',
    eventId: 'e3',
    eventTitle: 'Culto de Domingo',
    startsAt: '2026-09-28T22:00:00Z',
  },
]

describe('buildSingerSummaries', () => {
  it('combina tons manuais e histórico, usando o mais recente quando há ambos', () => {
    const list = buildSingerSummaries(MANUAL, HISTORY)
    expect(list.map((s) => s.memberId)).toEqual(['thayna', 'bruno', 'debora'])

    // Thayná cantou em 12/10 (F#) depois do cadastro manual de 01/10 (G)
    expect(list[0]).toMatchObject({
      memberId: 'thayna',
      key: 'F#',
      source: 'history',
      count: 2,
      manualId: 'm1',
      manualKey: 'G',
    })

    // Bruno só tem histórico
    expect(list[1]).toMatchObject({
      memberId: 'bruno',
      key: 'D',
      source: 'history',
      count: 1,
      manualId: null,
    })

    // Débora só tem cadastro manual (ainda não cantou em culto)
    expect(list[2]).toMatchObject({
      memberId: 'debora',
      key: 'F',
      source: 'manual',
      count: 0,
      lastSungAt: null,
      manualId: 'm2',
    })
  })

  it('usa o tom manual quando ele é mais recente que o último culto', () => {
    const updatedManual: ManualSingerKey[] = [
      { ...MANUAL[0]!, key: 'A', updatedAt: '2026-10-20T12:00:00Z' },
    ]
    const list = buildSingerSummaries(updatedManual, HISTORY)
    const thayna = list.find((s) => s.memberId === 'thayna')
    expect(thayna).toMatchObject({ key: 'A', source: 'manual', count: 2 })
  })
})

describe('suggestKeyForSinger', () => {
  it('retorna null quando não há registro do cantor na música', () => {
    expect(suggestKeyForSinger('s1', 'lucas', MANUAL, HISTORY)).toBeNull()
    expect(suggestKeyForSinger('s2', 'thayna', MANUAL, HISTORY)).toBeNull()
  })

  it('retorna o tom do último culto quando mais recente que o manual', () => {
    expect(suggestKeyForSinger('s1', 'thayna', MANUAL, HISTORY)).toEqual({
      key: 'F#',
      source: 'history',
      lastSungAt: '2026-10-12T22:00:00Z',
    })
  })

  it('retorna o tom manual quando o cantor nunca cantou a música em culto', () => {
    expect(suggestKeyForSinger('s1', 'debora', MANUAL, HISTORY)).toEqual({
      key: 'F',
      source: 'manual',
      lastSungAt: null,
    })
  })
})

describe('groupSingerOptions', () => {
  it('coloca escalados primeiro (Ministro → Voz → demais) e outros ativos abaixo', () => {
    const members = [
      { id: '1', name: 'Carlos', status: 'active' },
      { id: '2', name: 'Thayná', status: 'active' },
      { id: '3', name: 'Bruno', status: 'active' },
      { id: '4', name: 'Débora', status: 'active' },
      { id: '5', name: 'Inativo', status: 'inactive' },
    ]
    const roles = [
      { id: 'r-min', name: 'Ministro' },
      { id: 'r-voc', name: 'Vocal' },
      { id: 'r-gtr', name: 'Guitarra' },
    ]
    const assignments = [
      { ministry_member_id: '1', ministry_role_id: 'r-gtr', status: 'scheduled' },
      { ministry_member_id: '2', ministry_role_id: 'r-voc', status: 'confirmed' },
      { ministry_member_id: '3', ministry_role_id: 'r-min', status: 'scheduled' },
    ]

    const grouped = groupSingerOptions(members, assignments, roles)
    expect(grouped.scheduled.map((s) => s.name)).toEqual(['Bruno', 'Thayná', 'Carlos'])
    expect(grouped.others.map((s) => s.name)).toEqual(['Débora'])
  })
})

describe('firstName', () => {
  it('extrai o primeiro nome com fallback', () => {
    expect(firstName('Thayná Silva')).toBe('Thayná')
    expect(firstName('  Bruno  ')).toBe('Bruno')
    expect(firstName(null)).toBe('Sem nome')
  })
})
