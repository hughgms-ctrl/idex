import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowLeft, ChevronDown, Layers, Trash2, Wand2 } from 'lucide-react'
import { z } from 'zod'

import { useUser } from '@/auth/auth-context'
import { ErrorState } from '@/components/ErrorState'
import { FormField } from '@/components/FormField'
import { FullScreenLoader } from '@/components/FullScreenLoader'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useChurch } from '@/features/church/church-context'
import { ChordSheet } from '@/features/songs/ChordSheet'
import { CategoryChips } from '@/features/songs/CategoryChips'
import { useSongCategories } from '@/features/songs/categories'
import { CapoFix } from '@/features/songs/CapoFix'
import { CifraClubImport } from '@/features/songs/CifraClubImport'
import { SongCardsEditor } from '@/features/songs/SongCardsManager'
import { stripCapoLines, transposeChordPro } from '@/features/songs/capo'
import { readChordCards } from '@/features/songs/chord-cards'
import {
  chordsOverWordsToChordPro,
  cleanPastedText,
  looksLikeChordPro,
} from '@/features/songs/chordpro'
import { songKeys, useSong } from '@/features/songs/queries'
import { errorMessage } from '@/lib/errors'
import { KEY_OPTIONS, normalizeKey } from '@/lib/music'
import { removeSongStorage } from '@/features/songs/song-files'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import type { Tables } from '@/types/database'

const schema = z.object({
  title: z.string().trim().min(1, { message: 'Informe o nome da música' }).max(160),
  artist: z.string().trim().max(120),
  originalKey: z.string(),
  bpm: z.string().regex(/^(\d{2,3})?$/, { message: 'BPM entre 20 e 300' }),
  timeSignature: z.string().regex(/^(\d{1,2}\/\d{1,2})?$/, { message: 'Ex.: 4/4, 6/8' }),
  tags: z.string().max(200),
  isNew: z.boolean(),
  links: z.string().max(2000),
  chordpro: z.string().max(50_000),
})
type Values = z.infer<typeof schema>

export function SongEditorPage() {
  const { songId } = useParams()
  const song = useSong(songId)
  if (songId && song.error) return <ErrorState error={song.error} />
  if (songId && song.isPending) return <FullScreenLoader />
  return <Editor song={songId ? (song.data ?? null) : null} />
}

function linksToText(links: unknown): string {
  if (!Array.isArray(links)) return ''
  return links
    .map((l: { label?: string; url?: string }) =>
      l.label ? `${l.label} | ${l.url}` : (l.url ?? ''),
    )
    .join('\n')
}

// Link do Cifra Club já salvo na música (preenche a busca ao editar).
function cifraClubLink(links: unknown): string | undefined {
  if (!Array.isArray(links)) return undefined
  const found = links.find((l: { url?: string }) =>
    /^https:\/\/(www\.|m\.)?cifraclub\.com\.br\//.test(l?.url ?? ''),
  ) as { url?: string } | undefined
  return found?.url
}

function textToLinks(text: string): { label: string; url: string }[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [a, b] = line.split('|').map((s) => s.trim())
      return b ? { label: a ?? '', url: b } : { label: '', url: a ?? '' }
    })
    .filter((l) => /^https?:\/\//.test(l.url))
}

function Editor({ song }: { song: Tables<'songs'> | null }) {
  const navigate = useNavigate()
  const user = useUser()
  const queryClient = useQueryClient()
  const { ministry, isLeader, can } = useChurch()
  const [view, setView] = useState<'texto' | 'previa'>('texto')
  const [cardsOpen, setCardsOpen] = useState(false)
  const existingCards = song ? readChordCards(song.cards_data) : null
  const categories = useSongCategories(ministry?.id).data ?? []
  const [categoryIds, setCategoryIds] = useState<string[]>(song?.category_ids ?? [])
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: song?.title ?? '',
      artist: song?.artist ?? '',
      originalKey: song?.original_key ?? '',
      bpm: song?.bpm ? String(song.bpm) : '',
      timeSignature: song?.time_signature ?? '4/4',
      tags: song?.tags.join(', ') ?? '',
      isNew: song?.is_new ?? false,
      links: linksToText(song?.links),
      chordpro: song?.chordpro ?? '',
    },
  })
  const { errors } = form.formState
  const chordpro = useWatch({ control: form.control, name: 'chordpro' })
  const originalKey = useWatch({ control: form.control, name: 'originalKey' })

  const convert = () => {
    const text = form.getValues('chordpro')
    if (!text.trim()) return
    try {
      form.setValue(
        'chordpro',
        chordsOverWordsToChordPro(text, {
          title: form.getValues('title'),
          key: form.getValues('originalKey'),
        }),
      )
      toast.success('Cifra convertida para ChordPro')
    } catch {
      toast.error('Não consegui converter. Confira se os acordes estão na linha de cima da letra.')
    }
  }

  // Capotraste: acordes da forma do violão → tom real (ver `capo.ts`).
  const applyCapo = (fret: number, realKey: string | null) => {
    const text = stripCapoLines(cleanPastedText(form.getValues('chordpro')))
    const chordPro = looksLikeChordPro(text)
      ? text
      : safeConvert(text, realKey ?? form.getValues('originalKey'), form.getValues('title'))
    form.setValue('chordpro', transposeChordPro(chordPro, fret, realKey), { shouldDirty: true })
    if (realKey) form.setValue('originalKey', realKey, { shouldDirty: true })
    toast.success(
      realKey
        ? `Acordes passados para ${realKey}. Confira a prévia e salve.`
        : `Acordes subiram ${fret} ${fret === 1 ? 'meio tom' : 'meios tons'}. Confira e salve.`,
    )
  }

  const save = useMutation({
    mutationFn: async (v: Values) => {
      if (!ministry) throw new Error('Nenhum ministério selecionado')
      const text =
        v.chordpro.trim() && !looksLikeChordPro(v.chordpro)
          ? chordsOverWordsToChordPro(v.chordpro, { title: v.title, key: v.originalKey })
          : v.chordpro
      const row = {
        title: v.title,
        artist: v.artist || null,
        original_key: v.originalKey || null,
        bpm: v.bpm ? Number(v.bpm) : null,
        time_signature: v.timeSignature || null,
        is_new: v.isNew,
        tags: v.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        links: textToLinks(v.links),
        chordpro: text,
        // só tipos que ainda existem
        category_ids: categoryIds.filter((id) => categories.some((c) => c.id === id)),
      }
      if (song) {
        const { error } = await supabase.from('songs').update(row).eq('id', song.id)
        if (error) throw error
        return song.id
      }
      const { data, error } = await supabase
        .from('songs')
        .insert({
          ...row,
          church_id: ministry.church_id,
          ministry_id: ministry.id,
          created_by: user.id,
        })
        .select('id')
        .single()
      if (error) throw error
      return data.id
    },
    onSuccess: async (id) => {
      await queryClient.invalidateQueries({ queryKey: songKeys.all })
      toast.success('Música salva')
      navigate(`/repertorio/${id}`, { replace: true })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const remove = useMutation({
    mutationFn: async () => {
      if (!song) return
      await removeSongStorage(song.id)
      const { error } = await supabase.from('songs').delete().eq('id', song.id)
      if (error) throw error
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: songKeys.all })
      toast.success('Música apagada')
      navigate('/repertorio', { replace: true })
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  if (ministry && !can(ministry.id, 'songs')) {
    return <ErrorState error="Só o líder ou quem tem a permissão de cifras cadastra músicas." />
  }

  return (
    <>
      <Button asChild variant="ghost" className="-ml-3 self-start">
        <Link to={song ? `/repertorio/${song.id}` : '/repertorio'}>
          <ArrowLeft aria-hidden="true" /> Voltar
        </Link>
      </Button>
      <PageHeader title={song ? 'Editar música' : 'Nova música'} />
      {ministry && (
        <CifraClubImport
          ministryId={ministry.id}
          collapsible={!!song}
          initialArtist={song?.artist ?? undefined}
          initialTitle={song?.title}
          initialLink={cifraClubLink(song?.links)}
          onImported={(r) => {
            // Música já salva: o nome e o artista ficam como o líder deixou.
            if (!song) {
              if (r.title) form.setValue('title', r.title)
              if (r.artist) form.setValue('artist', r.artist)
            }
            if (
              song &&
              form.getValues('chordpro').trim() &&
              !window.confirm('Substituir a cifra atual pela do Cifra Club?')
            ) {
              return
            }
            const key = r.key ? normalizeKey(r.key) : null
            if (key) form.setValue('originalKey', key, { shouldDirty: true })
            let text = safeConvert(r.text, key ?? '', r.title ?? form.getValues('title'))
            // Capotraste: o site dá o tom real (F#) com acordes na forma do
            // violão (E); a banda toca no tom real, então os acordes sobem.
            if (r.capo) {
              text = transposeChordPro(text, r.capo, key)
              toast.info(
                `A cifra usava capotraste na ${r.capo}ª casa` +
                  (r.shapeKey ? ` (forma de ${r.shapeKey})` : '') +
                  (key ? `: acordes passados para ${key}.` : ': acordes passados para o tom real.'),
              )
            }
            form.setValue('chordpro', text, { shouldDirty: true })
            const links = form.getValues('links')
            if (!links.includes(r.sourceUrl)) {
              form.setValue(
                'links',
                [links, `Cifra Club | ${r.sourceUrl}`].filter(Boolean).join('\n'),
                { shouldDirty: true },
              )
            }
            setView('previa')
            if (song) toast.success('Cifra trazida. Confira e toque em Salvar.')
          }}
        />
      )}
      <form
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
        className="flex flex-col gap-4"
        noValidate
      >
        <FormField id="song-title" label="Nome" error={errors.title?.message}>
          <Input id="song-title" {...form.register('title')} />
        </FormField>
        <FormField id="song-artist" label="Artista / ministério (opcional)">
          <Input id="song-artist" {...form.register('artist')} />
        </FormField>
        <div className="grid grid-cols-3 gap-3">
          <FormField id="song-key" label="Tom original">
            <NativeSelect id="song-key" {...form.register('originalKey')}>
              <option value="">—</option>
              {KEY_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="song-bpm" label="BPM" error={errors.bpm?.message}>
            <Input id="song-bpm" inputMode="numeric" {...form.register('bpm')} />
          </FormField>
          <FormField id="song-ts" label="Compasso" error={errors.timeSignature?.message}>
            <NativeSelect id="song-ts" {...form.register('timeSignature')}>
              {timeSignatureOptions(song?.time_signature).map((ts) => (
                <option key={ts} value={ts}>
                  {ts}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <Controller
          control={form.control}
          name="isNew"
          render={({ field }) => (
            <Label className="min-h-11 cursor-pointer font-normal">
              <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} />
              Música nova (a banda ainda está aprendendo)
            </Label>
          )}
        />
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Tipo</span>
          {categories.length > 0 ? (
            <CategoryChips categories={categories} value={categoryIds} onChange={setCategoryIds} />
          ) : (
            <p className="text-muted-foreground text-[13px]">
              {isLeader(ministry?.id ?? '')
                ? 'Cadastre os tipos (celebração, adoração…) em Planejamento → Ajustar regras.'
                : 'O líder ainda não cadastrou os tipos de música.'}
            </p>
          )}
        </div>
        <FormField
          id="song-tags"
          label="Etiquetas (separadas por vírgula)"
          hint="Ex.: adoração, ceia, rápida"
        >
          <Input id="song-tags" {...form.register('tags')} />
        </FormField>
        <FormField
          id="song-links"
          label="Links (um por linha)"
          hint="Ex.: YouTube | https://youtube.com/…"
        >
          <textarea
            id="song-links"
            rows={2}
            className="border-input rounded-md border bg-transparent px-3 py-2 text-base md:text-sm"
            {...form.register('links')}
          />
        </FormField>

        <div className="flex flex-col gap-2">
          <div className="flex items-end justify-between gap-2">
            <label htmlFor="song-chordpro" className="text-sm font-medium">
              Cifra
            </label>
            <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
              <TabsList className="h-10 w-auto">
                <TabsTrigger value="texto" className="px-3">
                  Texto
                </TabsTrigger>
                <TabsTrigger value="previa" className="px-3">
                  Prévia
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          {view === 'texto' ? (
            <>
              <p className="text-muted-foreground text-xs">
                Cole a cifra como está no site (acordes na linha de cima da letra) e toque em
                “Converter”, ou escreva em ChordPro: <code className="font-mono">[G]Letra</code>.
              </p>
              <textarea
                id="song-chordpro"
                rows={16}
                spellCheck={false}
                className="border-input rounded-md border bg-transparent px-3 py-2 font-mono text-sm leading-relaxed"
                {...form.register('chordpro')}
              />
              <Button type="button" variant="outline" className="self-start" onClick={convert}>
                <Wand2 aria-hidden="true" /> Converter “acordes sobre a letra”
              </Button>
              <CapoFix text={chordpro} currentKey={originalKey} onApply={applyCapo} />
            </>
          ) : (
            <div className="bg-card rounded-2xl border p-4">
              <ChordSheet
                chordpro={
                  chordpro.trim() && !looksLikeChordPro(chordpro)
                    ? safeConvert(chordpro, originalKey)
                    : chordpro
                }
                songKey={originalKey}
                songId={song?.id}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap justify-between gap-2">
          {song && ministry && isLeader(ministry.id) ? (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Apagar "${song.title}"? Ela sai também dos setlists.`))
                  remove.mutate()
              }}
            >
              <Trash2 aria-hidden="true" /> Apagar música
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" size="lg" disabled={save.isPending}>
            {save.isPending ? 'Salvando…' : 'Salvar música'}
          </Button>
        </div>
      </form>

      {song && (
        <section
          aria-label="Cards da cifra"
          className="bg-card mt-6 flex flex-col gap-3 rounded-2xl border p-4"
        >
          <button
            type="button"
            aria-expanded={cardsOpen}
            onClick={() => setCardsOpen((v) => !v)}
            className="hover:text-primary flex min-h-9 items-center justify-between gap-2 text-left text-[15px] font-semibold transition-colors"
          >
            <span className="flex items-center gap-2">
              <Layers className="text-primary size-4 shrink-0" aria-hidden="true" />
              Cards da cifra (JSON)
              {existingCards && (
                <span className="text-muted-foreground text-xs font-normal">
                  ({existingCards.cards.length}{' '}
                  {existingCards.cards.length === 1 ? 'card' : 'cards'})
                </span>
              )}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'text-muted-foreground size-4 transition-transform',
                cardsOpen && 'rotate-180',
              )}
            />
          </button>
          {cardsOpen && <SongCardsEditor song={song} />}
        </section>
      )}
    </>
  )
}

function safeConvert(text: string, key: string, title?: string): string {
  try {
    return chordsOverWordsToChordPro(text, { key, title })
  } catch {
    return text
  }
}

/** Compassos comuns no louvor; o metrônomo acentua o 1º de cada compasso. */
const TIME_SIGNATURES = ['4/4', '3/4', '6/8', '2/4', '12/8', '6/4', '5/4', '7/8']

function timeSignatureOptions(current: string | null | undefined): string[] {
  return current && !TIME_SIGNATURES.includes(current)
    ? [current, ...TIME_SIGNATURES]
    : TIME_SIGNATURES
}
