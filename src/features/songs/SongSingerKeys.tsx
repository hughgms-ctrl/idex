import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, History, Mic, Plus, X } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { useMinistryMembers } from '@/features/members/queries'
import { songKeys, useSongSingerKeys } from '@/features/songs/queries'
import { buildSingerSummaries, firstName } from '@/features/songs/singer-keys'
import { errorMessage } from '@/lib/errors'
import { formatDayMonth } from '@/lib/format'
import { KEY_OPTIONS } from '@/lib/music'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

type Props = {
  songId: string
  churchId: string
  ministryId: string
  originalKey: string | null
  currentKey: string | null
  canEdit: boolean
  onSelectKey: (key: string, singerName: string) => void
}

/** Bloco "Tons por cantor" na página da música: chips para transpor, cadastro manual e histórico. */
export function SongSingerKeys({
  songId,
  churchId,
  ministryId,
  originalKey,
  currentKey,
  canEdit,
  onSelectKey,
}: Props) {
  const data = useSongSingerKeys(songId)
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [memberId, setMemberId] = useState('')
  const [key, setKey] = useState(originalKey ?? '')
  const members = useMinistryMembers(canEdit && adding ? ministryId : undefined)
  const queryClient = useQueryClient()

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: songKeys.singerKeys(songId) }),
      queryClient.invalidateQueries({ queryKey: songKeys.ministrySingerKeys(ministryId) }),
    ])

  const save = useMutation({
    mutationFn: async ({ mId, nextKey }: { mId: string; nextKey: string }) => {
      const { error } = await supabase.from('song_singer_keys').upsert(
        {
          church_id: churchId,
          song_id: songId,
          ministry_member_id: mId,
          key: nextKey,
        },
        { onConflict: 'song_id,ministry_member_id' },
      )
      if (error) throw error
    },
    onSuccess: async () => {
      await invalidate()
      setAdding(false)
      setMemberId('')
      toast.success('Tom do cantor salvo')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const removeManual = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('song_singer_keys').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: async () => {
      await invalidate()
      toast.success('Tom cadastrado removido')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const summaries = useMemo(
    () => buildSingerSummaries(data.data?.manual ?? [], data.data?.history ?? []),
    [data.data],
  )
  const history = data.data?.history ?? []
  const activeMembers = useMemo(
    () => (members.data ?? []).filter((m) => m.status === 'active'),
    [members.data],
  )

  // Se não há nada salvo nem histórico e o usuário não pode cadastrar, não polui a tela
  if (!data.isPending && summaries.length === 0 && !canEdit) return null

  return (
    <section aria-label="Tons por cantor" className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="hover:text-primary flex min-h-9 items-center gap-2 text-left text-[15px] font-semibold transition-colors"
        >
          <Mic className="text-primary size-4 shrink-0" aria-hidden="true" />
          <span>
            Tons por cantor
            {summaries.length > 0 && (
              <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                ({summaries.length})
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'text-muted-foreground size-4 transition-transform',
              open && 'rotate-180',
            )}
          />
        </button>
        {canEdit && open && !adding && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setKey(currentKey ?? originalKey ?? '')
              setAdding(true)
            }}
          >
            <Plus aria-hidden="true" /> Definir tom
          </Button>
        )}
      </div>

      {open && (
        <div className="bg-card flex flex-col gap-3 rounded-2xl border p-3.5">
          {summaries.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              Nenhum tom por cantor registrado ainda. Cadastre aqui ou escolha quem canta ao montar
              um setlist.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {summaries.map((s) => {
                const active = currentKey === s.key
                const meta =
                  s.count > 0
                    ? `${s.count}x${s.lastSungAt ? ` · ${formatDayMonth(s.lastSungAt)}` : ''}`
                    : 'salvo'
                return (
                  <div
                    key={s.memberId}
                    className={cn(
                      'bg-background flex items-center overflow-hidden rounded-xl border text-xs transition-colors',
                      active && 'border-primary',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectKey(s.key, s.name)}
                      title={`Transpor cifra para ${s.key} (tom de ${s.name})`}
                      className="hover:bg-secondary/60 flex min-h-9 items-center gap-1.5 px-2.5 py-1.5"
                    >
                      <span className="font-medium">{firstName(s.name)}</span>
                      <span className="text-primary font-mono font-semibold">{s.key}</span>
                      <span className="text-muted-foreground">({meta})</span>
                    </button>
                    {canEdit && s.manualId && (
                      <button
                        type="button"
                        aria-label={`Remover tom cadastrado de ${s.name}`}
                        title="Remover tom cadastrado manualmente"
                        disabled={removeManual.isPending}
                        onClick={() => removeManual.mutate(s.manualId!)}
                        className="text-muted-foreground hover:text-destructive flex min-h-9 w-8 items-center justify-center border-l"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {canEdit && adding && (
            <form
              className="bg-background flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center"
              onSubmit={(e) => {
                e.preventDefault()
                if (!memberId || !key) return
                save.mutate({ mId: memberId, nextKey: key })
              }}
            >
              <NativeSelect
                aria-label="Cantor"
                wrapperClassName="flex-1"
                value={memberId}
                onChange={(e) => {
                  const id = e.target.value
                  setMemberId(id)
                  const existing = summaries.find((s) => s.memberId === id)
                  if (existing) setKey(existing.key)
                }}
              >
                <option value="">Escolha o cantor…</option>
                {activeMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label="Tom do cantor"
                wrapperClassName="sm:w-24 shrink-0"
                className="font-mono"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              >
                <option value="">Tom…</option>
                {KEY_OPTIONS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </NativeSelect>
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={!memberId || !key || save.isPending}>
                  Salvar
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAdding(false)
                    setMemberId('')
                  }}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          )}

          {history.length > 0 && (
            <details className="border-t pt-2.5">
              <summary className="text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1.5 text-xs font-medium select-none">
                <History className="size-3.5" aria-hidden="true" />
                Histórico nos cultos ({history.length})
              </summary>
              <ul className="mt-2 flex flex-col divide-y text-xs">
                {history.slice(0, 12).map((h, i) => (
                  <li key={`${h.eventId}-${h.memberId}-${i}`} className="py-1.5">
                    <Link
                      to={`/repertorio/culto/${h.eventId}`}
                      className="hover:text-foreground text-muted-foreground flex items-center gap-2"
                    >
                      <span className="font-mono">{formatDayMonth(h.startsAt)}</span>
                      <span className="min-w-0 flex-1 truncate">{h.eventTitle}</span>
                      <span className="text-foreground font-medium">{firstName(h.name)}</span>
                      <span className="text-primary w-7 text-right font-mono font-semibold">
                        {h.key}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  )
}
