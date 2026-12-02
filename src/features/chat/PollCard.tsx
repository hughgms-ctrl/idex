import { useState } from 'react'
import { Check, CheckCheck, Lock, Reply, Star, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { conversationTime, messageTime } from '@/features/chat/chat'
import { pollStats, votesCountLabel, type ChatPoll } from '@/features/chat/polls'
import { initials } from '@/lib/format'
import { cn } from '@/lib/utils'

export function PollCard({
  poll,
  mine,
  first,
  myId,
  names,
  createdAt,
  archived,
  canClose,
  canDelete,
  votingOptionId,
  closing,
  deleting,
  onVote,
  onReply,
  onClose,
  onDelete,
}: {
  poll: ChatPoll
  mine: boolean
  first: boolean
  myId: string
  names: Record<string, string>
  createdAt: string
  archived: boolean
  canClose: boolean
  canDelete: boolean
  votingOptionId: string | null
  closing: boolean
  deleting: boolean
  onVote: (optionId: string) => void
  onReply?: () => void
  onClose: () => void
  onDelete: () => void
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const stats = pollStats(poll, myId)
  const closed = Boolean(poll.closed_at)
  const locked = closed || archived

  return (
    <>
      <div
        className={cn(
          'bg-card w-[min(320px,84vw)] overflow-hidden rounded-2xl border text-left shadow-xs',
          mine ? cn('border-primary/45', first && 'rounded-tr-md') : cn(first && 'rounded-tl-md'),
        )}
      >
        <div className="px-3.5 pt-3 pb-2">
          {/* Pergunta + subtítulo estilo WhatsApp */}
          <p className="text-[15px] leading-snug font-semibold break-words">{poll.question}</p>
          <p className="text-muted-foreground mt-0.5 mb-3 flex items-center gap-1.5 text-xs">
            {closed ? (
              <Lock className="size-3.5 shrink-0" aria-hidden="true" />
            ) : poll.allow_multiple ? (
              <CheckCheck className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Check className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {closed
                ? 'Enquete encerrada'
                : poll.allow_multiple
                  ? 'Selecione uma ou mais opções'
                  : 'Selecione uma opção'}
            </span>
          </p>

          {/* Opções estilo WhatsApp: check + texto + mini avatares + contagem + barra abaixo */}
          <div className="flex flex-col gap-1">
            {stats.options.map((opt) => {
              const busy = votingOptionId === opt.id
              const previewVoters = opt.voterIds.slice(0, 3)
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={locked || busy}
                  aria-pressed={opt.votedByMe}
                  onClick={() => onVote(opt.id)}
                  className={cn(
                    'group flex min-h-11 w-full flex-col justify-center gap-1.5 rounded-xl px-1.5 py-2 text-left transition-colors',
                    !locked && 'hover:bg-secondary/50 active:bg-secondary/70',
                    locked && 'cursor-default opacity-90',
                  )}
                >
                  <div className="flex w-full items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                        opt.votedByMe
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-muted-foreground/50 bg-transparent',
                      )}
                    >
                      {opt.votedByMe && <Check className="size-3 stroke-[3.2]" />}
                    </span>

                    <span className="min-w-0 flex-1 text-sm leading-snug font-medium break-words">
                      {opt.label}
                    </span>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {previewVoters.length > 0 && (
                        <span className="flex -space-x-1.5" aria-hidden="true">
                          {previewVoters.map((pid) => {
                            const label = names[pid] ?? '?'
                            return (
                              <span
                                key={pid}
                                className={cn(
                                  'ring-card flex size-5 items-center justify-center rounded-full text-[9px] font-bold ring-2',
                                  pid === myId
                                    ? 'bg-primary text-primary-foreground'
                                    : 'bg-secondary text-foreground',
                                )}
                              >
                                {initials(label)}
                              </span>
                            )
                          })}
                        </span>
                      )}
                      <span className="text-muted-foreground min-w-3 text-right text-xs font-medium tabular-nums">
                        {opt.count}
                      </span>
                    </div>
                  </div>

                  {/* Barra horizontal estilo WhatsApp alinhada ao texto */}
                  <div className="bg-secondary ml-[30px] h-1.5 overflow-hidden rounded-full">
                    <div
                      className={cn(
                        'h-full rounded-full transition-[width] duration-300',
                        opt.votedByMe ? 'bg-primary' : 'bg-primary/60',
                      )}
                      style={{ width: `${opt.percent}%` }}
                    />
                  </div>
                </button>
              )
            })}
          </div>

          {/* Responder + horário */}
          <div className="mt-1 flex items-center justify-between gap-2">
            {onReply ? (
              <button
                type="button"
                onClick={onReply}
                className="text-muted-foreground hover:text-foreground flex min-h-8 items-center gap-1 text-xs font-medium transition-colors"
              >
                <Reply className="size-3.5" aria-hidden="true" />
                Responder
              </button>
            ) : (
              <span />
            )}
            <span className="text-muted-foreground text-[11px] tabular-nums">
              {messageTime(createdAt)}
            </span>
          </div>
        </div>

        {/* Rodapé centralizado "Ver votos" igual ao WhatsApp */}
        <button
          type="button"
          onClick={() => setDetailsOpen(true)}
          className="text-primary hover:bg-secondary/50 flex min-h-11 w-full items-center justify-center border-t text-sm font-semibold transition-colors"
        >
          Ver votos
        </button>
      </div>

      <PollVotesSheet
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        poll={poll}
        names={names}
        myId={myId}
        canClose={canClose && !closed && !archived}
        canDelete={canDelete}
        closing={closing}
        deleting={deleting}
        onClose={() => {
          onClose()
          setDetailsOpen(false)
        }}
        onDelete={() => {
          onDelete()
          setDetailsOpen(false)
        }}
      />
    </>
  )
}

function PollVotesSheet({
  open,
  onOpenChange,
  poll,
  names,
  myId,
  canClose,
  canDelete,
  closing,
  deleting,
  onClose,
  onDelete,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  poll: ChatPoll
  names: Record<string, string>
  myId: string
  canClose: boolean
  canDelete: boolean
  closing: boolean
  deleting: boolean
  onClose: () => void
  onDelete: () => void
}) {
  const stats = pollStats(poll, myId)
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="max-h-[88dvh] rounded-t-3xl pb-[max(1rem,env(safe-area-inset-bottom))] md:bottom-6 md:mx-auto md:max-w-lg md:rounded-3xl md:border"
      >
        <SheetHeader className="pb-0">
          <SheetTitle className="font-display text-lg leading-snug">Dados da enquete</SheetTitle>
          <SheetDescription className="text-foreground/90 font-medium">
            {poll.question}
          </SheetDescription>
          <p className="text-muted-foreground text-xs">
            {votesCountLabel(stats.totalVoters, poll.allow_multiple)}
            {poll.closed_at ? ' · Encerrada' : ''}
          </p>
        </SheetHeader>

        <div className="flex flex-col gap-3 overflow-y-auto px-4 pb-2">
          {stats.options.map((opt) => {
            const leading = stats.maxCount > 0 && opt.count === stats.maxCount
            return (
              <div key={opt.id} className="bg-secondary/40 rounded-2xl border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold break-words">{opt.label}</span>
                  <span
                    className={cn(
                      'flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
                      leading
                        ? 'bg-primary/20 text-primary'
                        : 'bg-background/60 text-muted-foreground',
                    )}
                  >
                    {leading && <Star className="size-3 fill-current" aria-hidden="true" />}
                    {opt.count} {opt.count === 1 ? 'voto' : 'votos'}
                  </span>
                </div>
                {opt.voters.length === 0 ? (
                  <p className="text-muted-foreground mt-2 text-xs">0 votos</p>
                ) : (
                  <ul className="mt-2.5 flex flex-col gap-2">
                    {opt.voters.map((voter) => {
                      const fullName = names[voter.profileId] ?? 'Ex-integrante'
                      const isMe = voter.profileId === myId
                      return (
                        <li
                          key={voter.profileId}
                          className="flex items-center justify-between gap-2.5 text-sm"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              aria-hidden="true"
                              className={cn(
                                'flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                                isMe
                                  ? 'bg-primary/20 text-primary'
                                  : 'bg-secondary text-foreground',
                              )}
                            >
                              {initials(fullName)}
                            </span>
                            <span className={cn('truncate', isMe && 'font-semibold')}>
                              {isMe ? 'Você' : fullName}
                            </span>
                          </div>
                          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                            {conversationTime(voter.createdAt)}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )
          })}

          {(canClose || canDelete) && (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canClose && (
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  disabled={closing}
                  onClick={onClose}
                >
                  <Lock className="size-4" aria-hidden="true" />
                  {closing ? 'Encerrando…' : 'Encerrar enquete'}
                </Button>
              )}
              {canDelete && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive flex-1"
                  disabled={deleting}
                  onClick={onDelete}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                  {deleting ? 'Apagando…' : 'Apagar enquete'}
                </Button>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
