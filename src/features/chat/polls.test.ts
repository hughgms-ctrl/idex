import { describe, expect, it } from 'vitest'

import {
  applyOptimisticVote,
  pollStats,
  validatePollDraft,
  votesCountLabel,
  type ChatPoll,
} from './polls'

const basePoll = (overrides: Partial<ChatPoll> = {}): ChatPoll => ({
  id: 'p1',
  church_id: 'c1',
  conversation_id: 'conv1',
  message_id: 'm1',
  created_by: 'u1',
  question: 'Qual horário?',
  allow_multiple: false,
  closed_at: null,
  created_at: '2026-11-15T12:00:00Z',
  options: [
    { id: 'o2', poll_id: 'p1', position: 1, label: '20h' },
    { id: 'o1', poll_id: 'p1', position: 0, label: '19h' },
  ],
  votes: [],
  ...overrides,
})

describe('pollStats', () => {
  it('ordena opções por position e calcula percentuais', () => {
    const poll = basePoll({
      votes: [
        { poll_id: 'p1', option_id: 'o1', profile_id: 'u1', created_at: '2026-11-15T12:01:00Z' },
        { poll_id: 'p1', option_id: 'o1', profile_id: 'u2', created_at: '2026-11-15T12:02:00Z' },
        { poll_id: 'p1', option_id: 'o2', profile_id: 'u3', created_at: '2026-11-15T12:03:00Z' },
      ],
    })
    const stats = pollStats(poll, 'u1')
    expect(stats.totalVoters).toBe(3)
    expect(stats.totalVotes).toBe(3)
    expect(stats.options.map((o) => o.label)).toEqual(['19h', '20h'])
    expect(stats.options[0]).toMatchObject({ count: 2, percent: 67, votedByMe: true })
    expect(stats.options[1]).toMatchObject({ count: 1, percent: 33, votedByMe: false })
  })

  it('conta participantes únicos em múltipla escolha', () => {
    const poll = basePoll({
      allow_multiple: true,
      votes: [
        { poll_id: 'p1', option_id: 'o1', profile_id: 'u1', created_at: '2026-11-15T12:01:00Z' },
        { poll_id: 'p1', option_id: 'o2', profile_id: 'u1', created_at: '2026-11-15T12:01:00Z' },
        { poll_id: 'p1', option_id: 'o1', profile_id: 'u2', created_at: '2026-11-15T12:02:00Z' },
      ],
    })
    const stats = pollStats(poll, 'u1')
    expect(stats.totalVoters).toBe(2)
    expect(stats.totalVotes).toBe(3)
    expect(stats.options[0]?.percent).toBe(100)
    expect(stats.options[1]?.percent).toBe(50)
  })
})

describe('applyOptimisticVote', () => {
  it('troca o voto em escolha única e desmarca ao clicar novamente', () => {
    let poll = basePoll()
    poll = applyOptimisticVote(poll, 'o1', 'u1')
    expect(poll.votes.map((v) => v.option_id)).toEqual(['o1'])

    poll = applyOptimisticVote(poll, 'o2', 'u1')
    expect(poll.votes.map((v) => v.option_id)).toEqual(['o2'])

    poll = applyOptimisticVote(poll, 'o2', 'u1')
    expect(poll.votes).toEqual([])
  })

  it('permite vários votos em múltipla escolha', () => {
    let poll = basePoll({ allow_multiple: true })
    poll = applyOptimisticVote(poll, 'o1', 'u1')
    poll = applyOptimisticVote(poll, 'o2', 'u1')
    expect(poll.votes.map((v) => v.option_id)).toEqual(['o1', 'o2'])

    poll = applyOptimisticVote(poll, 'o1', 'u1')
    expect(poll.votes.map((v) => v.option_id)).toEqual(['o2'])
  })
})

describe('validatePollDraft', () => {
  it('limpa espaços e ignora opções vazias', () => {
    expect(validatePollDraft('  Ensaio?  ', [' 19h ', '', '  20h'])).toEqual({
      ok: true,
      question: 'Ensaio?',
      options: ['19h', '20h'],
    })
  })

  it('recusa pergunta vazia, menos de 2 opções ou opções repetidas', () => {
    expect(validatePollDraft('   ', ['A', 'B']).ok).toBe(false)
    expect(validatePollDraft('Qual?', ['Só uma', '   ']).ok).toBe(false)
    expect(validatePollDraft('Repetida?', ['Sim', 'sim']).ok).toBe(false)
  })
})

describe('votesCountLabel', () => {
  it('formata singular, plural e vazio', () => {
    expect(votesCountLabel(0, false)).toBe('Nenhum voto ainda')
    expect(votesCountLabel(1, false)).toBe('1 voto')
    expect(votesCountLabel(4, false)).toBe('4 votos')
    expect(votesCountLabel(1, true)).toBe('1 participante votou')
    expect(votesCountLabel(3, true)).toBe('3 participantes votaram')
  })
})
