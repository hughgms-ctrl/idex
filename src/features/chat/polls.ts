// Conversas: contas puras e validação de enquetes.

export const POLL_MAX_QUESTION = 200
export const POLL_MAX_OPTION = 100
export const POLL_MIN_OPTIONS = 2
export const POLL_MAX_OPTIONS = 12

export type ChatPollOption = {
  id: string
  poll_id: string
  position: number
  label: string
}

export type ChatPollVote = {
  poll_id: string
  option_id: string
  profile_id: string
  created_at: string
}

export type ChatPoll = {
  id: string
  church_id: string
  conversation_id: string
  message_id: string
  created_by: string | null
  question: string
  allow_multiple: boolean
  closed_at: string | null
  created_at: string
  options: ChatPollOption[]
  votes: ChatPollVote[]
}

export type PollVoter = {
  profileId: string
  createdAt: string
}

export type PollOptionStat = {
  id: string
  label: string
  count: number
  percent: number
  votedByMe: boolean
  voterIds: string[]
  voters: PollVoter[]
}

export type PollStats = {
  totalVoters: number
  totalVotes: number
  maxCount: number
  options: PollOptionStat[]
}

/** Calcula votos por opção, percentuais e se o usuário votou em cada opção. */
export function pollStats(poll: ChatPoll, myId: string): PollStats {
  const votersSet = new Set(poll.votes.map((v) => v.profile_id))
  const totalVoters = votersSet.size
  const totalVotes = poll.votes.length

  const byOption = new Map<string, PollVoter[]>()
  for (const vote of poll.votes) {
    const entry = { profileId: vote.profile_id, createdAt: vote.created_at }
    const list = byOption.get(vote.option_id)
    if (list) list.push(entry)
    else byOption.set(vote.option_id, [entry])
  }

  let maxCount = 0
  const options = [...poll.options]
    .sort((a, b) => a.position - b.position)
    .map((opt) => {
      const voters = (byOption.get(opt.id) ?? []).sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
      )
      const voterIds = voters.map((v) => v.profileId)
      const count = voters.length
      if (count > maxCount) maxCount = count
      const percent = totalVoters > 0 ? Math.round((count / totalVoters) * 100) : 0
      return {
        id: opt.id,
        label: opt.label,
        count,
        percent,
        votedByMe: voterIds.includes(myId),
        voterIds,
        voters,
      }
    })

  return { totalVoters, totalVotes, maxCount, options }
}

/** Aplica o voto otimista na enquete (mesma regra do banco: toggle e troca em escolha única). */
export function applyOptimisticVote(poll: ChatPoll, optionId: string, myId: string): ChatPoll {
  const already = poll.votes.some((v) => v.option_id === optionId && v.profile_id === myId)
  if (already) {
    return {
      ...poll,
      votes: poll.votes.filter((v) => !(v.option_id === optionId && v.profile_id === myId)),
    }
  }
  const base = poll.allow_multiple ? poll.votes : poll.votes.filter((v) => v.profile_id !== myId)
  return {
    ...poll,
    votes: [
      ...base,
      {
        poll_id: poll.id,
        option_id: optionId,
        profile_id: myId,
        created_at: new Date().toISOString(),
      },
    ],
  }
}

export type PollDraftResult =
  { ok: true; question: string; options: string[] } | { ok: false; error: string }

/** Valida e limpa pergunta e opções antes de enviar ao servidor. */
export function validatePollDraft(question: string, options: string[]): PollDraftResult {
  const q = question.trim()
  if (!q) return { ok: false, error: 'Escreva a pergunta da enquete.' }
  if (q.length > POLL_MAX_QUESTION) {
    return { ok: false, error: `A pergunta pode ter até ${POLL_MAX_QUESTION} caracteres.` }
  }

  const clean = options.map((o) => o.trim()).filter(Boolean)
  if (clean.length < POLL_MIN_OPTIONS) {
    return { ok: false, error: `Coloque pelo menos ${POLL_MIN_OPTIONS} opções.` }
  }
  if (clean.length > POLL_MAX_OPTIONS) {
    return { ok: false, error: `No máximo ${POLL_MAX_OPTIONS} opções por enquete.` }
  }
  if (clean.some((o) => o.length > POLL_MAX_OPTION)) {
    return { ok: false, error: `Cada opção pode ter até ${POLL_MAX_OPTION} caracteres.` }
  }
  const seen = new Set<string>()
  for (const opt of clean) {
    const key = opt.toLowerCase()
    if (seen.has(key)) {
      return { ok: false, error: 'Não repita opções na mesma enquete.' }
    }
    seen.add(key)
  }

  return { ok: true, question: q, options: clean }
}

/** Texto curto de resumo dos votos no rodapé da enquete. */
export function votesCountLabel(totalVoters: number, allowMultiple: boolean): string {
  if (totalVoters === 0) return 'Nenhum voto ainda'
  if (allowMultiple) {
    return totalVoters === 1 ? '1 participante votou' : `${totalVoters} participantes votaram`
  }
  return totalVoters === 1 ? '1 voto' : `${totalVoters} votos`
}
