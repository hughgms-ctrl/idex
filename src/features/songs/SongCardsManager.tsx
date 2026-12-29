import { useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  FileJson,
  Layers,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/native-select'
import { ChordCardCanvas } from '@/features/songs/ChordCardCanvas'
import {
  parseChordCardsJson,
  readChordCards,
  sampleChordCardsJson,
  semitonesForDeck,
  transposeChordCardsDeck,
  type ChordCardsDeck,
} from '@/features/songs/chord-cards'
import { songKeys } from '@/features/songs/queries'
import { errorMessage } from '@/lib/errors'
import { KEY_OPTIONS } from '@/lib/music'
import { supabase } from '@/lib/supabase'
import type { Json } from '@/types/database'

type SongMeta = {
  id: string
  title: string
  original_key: string | null
  bpm: number | null
  time_signature: string | null
  cards_data: Json | null
}

/**
 * Painel de cadastro/importação de cards em JSON (colar texto ou enviar .json),
 * com validação detalhada e prévia dos cards desenhados (inclusive em outros tons)
 * antes de salvar. Só exibido para quem já pode editar a música.
 */
export function SongCardsEditor({ song, onSaved }: { song: SongMeta; onSaved?: () => void }) {
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const existingDeck = useMemo(() => readChordCards(song.cards_data), [song.cards_data])
  const [rawJson, setRawJson] = useState(() =>
    existingDeck ? JSON.stringify(existingDeck, null, 2) : '',
  )
  const [previewKey, setPreviewKey] = useState<string>('')

  const parsed = useMemo(() => {
    if (!rawJson.trim()) return null
    return parseChordCardsJson(rawJson)
  }, [rawJson])

  const validDeck: ChordCardsDeck | null = parsed?.ok ? parsed.data : null

  const preview = useMemo(() => {
    if (!validDeck) return null
    const target = previewKey || validDeck.song.originalKey
    const semi = semitonesForDeck(validDeck.song.originalKey, target)
    return transposeChordCardsDeck(validDeck, semi, 'auto')
  }, [validDeck, previewKey])

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: songKeys.detail(song.id) }),
      queryClient.invalidateQueries({ queryKey: songKeys.all }),
    ])

  const save = useMutation({
    mutationFn: async (deck: ChordCardsDeck | null) => {
      const { error } = await supabase
        .from('songs')
        .update({ cards_data: deck as unknown as Json })
        .eq('id', song.id)
      if (error) throw error
    },
    onSuccess: async (_, deck) => {
      await invalidate()
      toast.success(
        deck
          ? `${deck.cards.length} ${deck.cards.length === 1 ? 'card salvo' : 'cards salvos'}`
          : 'Cards removidos da música',
      )
      onSaved?.()
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const handleFile = async (file: File) => {
    try {
      const text = await file.text()
      setRawJson(text)
      setPreviewKey('')
    } catch {
      toast.error('Não foi possível ler o arquivo selecionado.')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void handleFile(file)
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload className="size-4" aria-hidden="true" />
          Importar .json
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setRawJson(sampleChordCardsJson(song))
            setPreviewKey('')
          }}
        >
          <Sparkles className="size-4" aria-hidden="true" />
          Carregar modelo
        </Button>
        {rawJson.trim() && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(rawJson)
                .then(() => toast.success('JSON copiado'))
                .catch(() => toast.error('Não foi possível copiar'))
            }}
          >
            <Copy className="size-4" aria-hidden="true" />
            Copiar JSON
          </Button>
        )}
        {existingDeck && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive ml-auto"
            disabled={save.isPending}
            onClick={() => {
              if (
                window.confirm('Remover os cards desta música? A cifra padrão não será afetada.')
              ) {
                setRawJson('')
                save.mutate(null)
              }
            }}
          >
            <Trash2 className="size-4" aria-hidden="true" />
            Remover cards
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`cards-json-${song.id}`}
          className="text-muted-foreground text-xs font-medium"
        >
          JSON estruturado dos cards (schemaVersion: 1 — compassos, tempos e acordes transponíveis)
        </label>
        <textarea
          id={`cards-json-${song.id}`}
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          rows={10}
          spellCheck={false}
          placeholder='Cole aqui o JSON dos cards (ex.: { "schemaVersion": 1, "song": { ... }, "cards": [...] }) ou clique em "Importar .json".'
          className="border-input bg-card placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-ring/50 w-full rounded-xl border p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2"
        />
      </div>

      {/* Erro de validação: aponta exatamente onde está o problema e bloqueia salvamento */}
      {parsed && !parsed.ok && (
        <div
          role="alert"
          data-cards-validation-error
          className="border-destructive/40 bg-destructive/10 text-destructive flex flex-col gap-1.5 rounded-xl border p-3 text-xs"
        >
          <p className="flex items-center gap-1.5 font-semibold">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            Corrija os erros abaixo antes de salvar:
          </p>
          <ul className="list-disc space-y-1 pl-5 font-mono">
            {parsed.errors.slice(0, 8).map((err, i) => (
              <li key={i}>{err}</li>
            ))}
            {parsed.errors.length > 8 && <li>… e mais {parsed.errors.length - 8} erro(s).</li>}
          </ul>
        </div>
      )}

      {/* Prévia ao vivo dos cards desenhados antes de salvar */}
      {validDeck && preview && (
        <div className="bg-background/60 flex flex-col gap-3 rounded-2xl border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-primary flex items-center gap-1.5 text-xs font-semibold">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              {validDeck.cards.length}{' '}
              {validDeck.cards.length === 1 ? 'card válido' : 'cards válidos'} · Tom original{' '}
              {validDeck.song.originalKey} · {validDeck.song.timeSignature}
            </p>
            <label className="text-muted-foreground flex items-center gap-2 text-xs">
              <span>Testar no tom</span>
              <NativeSelect
                aria-label="Testar prévia no tom"
                value={previewKey || validDeck.song.originalKey}
                onChange={(e) => setPreviewKey(e.target.value)}
                className="h-8 w-20 font-mono text-xs"
              >
                {KEY_OPTIONS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </div>

          <div data-cards-preview-grid className="flex gap-3 overflow-x-auto pb-2">
            {preview.deck.cards.map((card, i) => (
              <div
                key={i}
                className="w-48 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-[#0b0d11] shadow-md"
              >
                <ChordCardCanvas
                  card={card}
                  songMeta={preview.deck.song}
                  songTitle={song.title}
                  currentKey={preview.currentKey}
                  cardIndex={i}
                  totalCards={preview.deck.cards.length}
                  className="aspect-[9/16] w-full"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          disabled={!validDeck || save.isPending}
          onClick={() => {
            if (validDeck) save.mutate(validDeck)
          }}
        >
          <FileJson className="size-4" aria-hidden="true" />
          {save.isPending ? 'Salvando…' : 'Salvar cards'}
        </Button>
      </div>
    </div>
  )
}

/** Modal de cadastro/edição dos cards acessível diretamente pela tela da música (só editores). */
export function SongCardsDialog({
  open,
  onOpenChange,
  song,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  song: SongMeta
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="text-primary size-5" aria-hidden="true" />
            Cards da cifra — {song.title}
          </DialogTitle>
          <DialogDescription>
            Cole ou importe o JSON dos cards. Os acordes serão transpostos automaticamente para o
            tom do culto.
          </DialogDescription>
        </DialogHeader>
        {open && <SongCardsEditor song={song} onSaved={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}
