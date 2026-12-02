import { useEffect, useMemo } from 'react'
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query'

import {
  mergeMessages,
  sortConversations,
  type ChatMessage,
  type ReplySnippet,
} from '@/features/chat/chat'
import type { ChatPoll } from '@/features/chat/polls'
import { supabase } from '@/lib/supabase'

export const chatKeys = {
  list: (churchId: string) => ['chat', 'list', churchId] as const,
  messages: (conversationId: string) => ['chat', 'messages', conversationId] as const,
  polls: (conversationId: string) => ['chat', 'polls', conversationId] as const,
  people: (churchId: string) => ['chat', 'people', churchId] as const,
  ofEvent: (eventId: string) => ['chat', 'event', eventId] as const,
}

const PAGE = 50

export const MESSAGE_COLUMNS =
  'id, conversation_id, church_id, sender_id, body, created_at, deleted_at, mentions, mention_all, image_path, image_width, image_height, reply_to_id, reply:chat_messages!reply_to_id(id, sender_id, body, image_path, deleted_at)'

/** Normaliza o embed `reply` (auto-relacionamento no PostgREST pode vir tipado como array). */
export function normalizeMessage<T extends { reply?: ReplySnippet | ReplySnippet[] | null }>(
  row: T,
): ChatMessage {
  const reply = Array.isArray(row.reply) ? (row.reply[0] ?? null) : (row.reply ?? null)
  return { ...row, reply } as unknown as ChatMessage
}

/** Conversas da pessoa nesta igreja (grupo, cultos da semana, diretas). */
export function useConversations(churchId: string) {
  return useQuery({
    queryKey: chatKeys.list(churchId),
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_conversations', { p_church_id: churchId })
      if (error) throw error
      return sortConversations(data)
    },
  })
}

export type ConversationListRow = NonNullable<ReturnType<typeof useConversations>['data']>[number]

/** Pessoas da igreja (nomes nas mensagens e "Nova conversa"). */
export function useChurchPeople(churchId: string) {
  return useQuery({
    queryKey: chatKeys.people(churchId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [people, inMinistry] = await Promise.all([
        supabase
          .from('church_members')
          .select('user_id, role, profiles(full_name)')
          .eq('church_id', churchId),
        supabase.from('ministry_members').select('user_id').eq('church_id', churchId),
      ])
      if (people.error) throw people.error
      if (inMinistry.error) throw inMinistry.error
      const members = new Set(inMinistry.data.map((m) => m.user_id))
      return people.data
        .map((m) => ({
          id: m.user_id,
          name: m.profiles?.full_name?.trim() || 'Sem nome',
          // sem ministério (ex.: apoio do som/data show): não usa as conversas
          chat: m.role === 'owner' || members.has(m.user_id),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    },
  })
}

/** Quem participa da conversa (sugestões ao digitar @). */
export function useConversationPeople(conversationId: string) {
  return useQuery({
    queryKey: ['chat', 'people-of', conversationId] as const,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('conversation_people', {
        p_conversation_id: conversationId,
      })
      if (error) throw error
      return data.map((p) => ({ id: p.profile_id, name: p.full_name }))
    },
  })
}

/** Nome por perfil (objeto simples). */
export function usePeopleNames(churchId: string) {
  const people = useChurchPeople(churchId)
  return useMemo(
    () =>
      Object.fromEntries((people.data ?? []).map((p) => [p.id, p.name])) as Record<string, string>,
    [people.data],
  )
}

type Pages = InfiniteData<ChatMessage[], string | null>

/** Mensagens da conversa, das mais novas para trás (páginas de 50). */
export function useMessages(conversationId: string) {
  return useInfiniteQuery({
    queryKey: chatKeys.messages(conversationId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      let query = supabase
        .from('chat_messages')
        .select(MESSAGE_COLUMNS)
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(PAGE)
      if (pageParam) query = query.lt('created_at', pageParam)
      const { data, error } = await query
      if (error) throw error
      return data.map(normalizeMessage)
    },
    getNextPageParam: (last) =>
      last.length < PAGE ? null : (last[last.length - 1]?.created_at ?? null),
  })
}

/** Lista única em ordem de envio, a partir das páginas. */
export function flattenPages(
  data: InfiniteData<ChatMessage[], unknown> | undefined,
): ChatMessage[] {
  return mergeMessages([], (data?.pages ?? []).flat())
}

/** Coloca/atualiza uma mensagem no cache da conversa (envio e Realtime). */
export function upsertMessageInCache(client: QueryClient, message: ChatMessage) {
  client.setQueryData<Pages>(chatKeys.messages(message.conversation_id), (data) => {
    if (!data) return data
    const exists = data.pages.some((p) => p.some((m) => m.id === message.id))
    const pages = exists
      ? data.pages.map((p) => p.map((m) => (m.id === message.id ? { ...m, ...message } : m)))
      : [[message, ...(data.pages[0] ?? [])], ...data.pages.slice(1)]
    return { ...data, pages }
  })
}

export function removeMessageFromCache(client: QueryClient, conversationId: string, id: string) {
  client.setQueryData<Pages>(chatKeys.messages(conversationId), (data) =>
    data ? { ...data, pages: data.pages.map((p) => p.filter((m) => m.id !== id)) } : data,
  )
}

/**
 * Realtime das mensagens da igreja (o RLS só entrega as conversas da pessoa):
 * atualiza a conversa aberta e a lista/selo de não lidas. Fica no AppLayout.
 */
export function useChatRealtime(churchId: string) {
  const client = useQueryClient()
  useEffect(() => {
    const channel = supabase
      .channel(`chat-messages:${churchId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_messages',
          filter: `church_id=eq.${churchId}`,
        },
        (payload) => {
          const message = payload.new as ChatMessage | undefined
          if (message?.id) upsertMessageInCache(client, { ...message, pending: false })
          void client.invalidateQueries({ queryKey: chatKeys.list(churchId) })
        },
      )
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [churchId, client])
}

/** Conversa da equipe de um culto (para o ensaio, a do culto). */
export function useEventConversation(eventId: string | undefined) {
  return useQuery({
    queryKey: chatKeys.ofEvent(eventId ?? ''),
    enabled: Boolean(eventId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('chat_conversations')
        .select('id')
        .eq('event_id', eventId ?? '')
        .maybeSingle()
      if (error) throw error
      return data?.id ?? null
    },
  })
}

export type PollsByMessage = Record<string, ChatPoll>

/** Enquetes da conversa (indexadas por `message_id`), com atualização ao vivo de votos. */
export function useConversationPolls(conversationId: string) {
  const client = useQueryClient()

  useEffect(() => {
    if (!conversationId) return
    const invalidate = () =>
      void client.invalidateQueries({ queryKey: chatKeys.polls(conversationId) })
    const channel = supabase
      .channel(`chat-polls:${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_polls',
          filter: `conversation_id=eq.${conversationId}`,
        },
        invalidate,
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_poll_votes',
          filter: `conversation_id=eq.${conversationId}`,
        },
        invalidate,
      )
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [conversationId, client])

  return useQuery({
    queryKey: chatKeys.polls(conversationId),
    enabled: Boolean(conversationId),
    queryFn: async (): Promise<PollsByMessage> => {
      const { data, error } = await supabase
        .from('chat_polls')
        .select(
          'id, church_id, conversation_id, message_id, created_by, question, allow_multiple, closed_at, created_at, options:chat_poll_options(id, poll_id, position, label), votes:chat_poll_votes(poll_id, option_id, profile_id, created_at)',
        )
        .eq('conversation_id', conversationId)
      if (error) throw error
      const map: PollsByMessage = {}
      for (const row of data) {
        map[row.message_id] = {
          ...row,
          options: [...row.options].sort((a, b) => a.position - b.position),
        }
      }
      return map
    },
  })
}

/** Atualiza uma enquete no cache local (voto otimista / encerramento). */
export function updatePollInCache(
  client: QueryClient,
  conversationId: string,
  messageId: string,
  updater: (poll: ChatPoll) => ChatPoll,
) {
  client.setQueryData<PollsByMessage>(chatKeys.polls(conversationId), (current) => {
    if (!current || !current[messageId]) return current
    return { ...current, [messageId]: updater(current[messageId]) }
  })
}
