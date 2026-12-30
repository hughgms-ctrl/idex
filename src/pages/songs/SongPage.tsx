import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import {
  ArrowDown,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  Layers,
  Pause,
  Pencil,
} from 'lucide-react'

import { useUser } from '@/auth/auth-context'
import { ErrorState } from '@/components/ErrorState'
import { FullScreenLoader } from '@/components/FullScreenLoader'
import { Button } from '@/components/ui/button'
import { useChurch } from '@/features/church/church-context'
import { AudioPlayer, type AudioFile } from '@/features/songs/AudioPlayer'
import {
  ChordCardsReader,
  ReaderModeToggle,
  type NextSetlistSong,
} from '@/features/songs/ChordCardsReader'
import { ChordSheet } from '@/features/songs/ChordSheet'
import { SongCardsDialog } from '@/features/songs/SongCardsManager'
import { StandardHandsFreePageTurner } from '@/features/songs/StandardHandsFreePageTurner'
import { beatsPerBar } from '@/features/songs/audio-math'
import {
  hasChordCards,
  readChordCards,
  semitonesForDeck,
  transposeChordCardsDeck,
} from '@/features/songs/chord-cards'
import { readChordPro, sheetToHtml, sheetToText } from '@/features/songs/chordpro'
import { FONT_SCALE_STEP, stepFontScale, useFontScale } from '@/features/songs/font-scale'
import { NOTE_COLORS, setNoteColor, useNoteColor } from '@/features/songs/note-color'
import { setReaderMode, useReaderMode } from '@/features/songs/reader-mode'
import {
  ACCIDENTAL_OPTIONS,
  resolveAccidentals,
  setAccidentalsPref,
  spellChord,
  useAccidentalsPref,
  type Accidentals,
} from '@/features/songs/accidentals'
import { defaultAudio, useSongFiles } from '@/features/songs/song-files'
import { useAudioEngine } from '@/features/songs/useAudioEngine'
import { cleanMix, updateMix, useMix } from '@/features/multitracks/mix'
import { MultitrackBar } from '@/features/multitracks/MultitrackBar'
import { mixerPath, openMixerWindow, opensInNewWindow } from '@/features/multitracks/open-mixer'
import { useMultitrack } from '@/features/multitracks/useMultitrack'
import { SongFiles } from '@/features/songs/SongFiles'
import { SongSingerKeys } from '@/features/songs/SongSingerKeys'
import { songLinks } from '@/features/songs/links'
import { useSetlist, useSong } from '@/features/songs/queries'
import { firstName } from '@/features/songs/singer-keys'
import { semitonesBetween, transposeKey } from '@/lib/music'
import { cn } from '@/lib/utils'

const SPEEDS = [12, 20, 30, 45] // pixels por segundo

type SongRow = { id: string; original_key: string | null }
type FileRow = {
  id: string
  kind: string
  musical_key?: string | null
  is_default?: boolean | null
}

/** Áudio que está no player da tela (único ou 1ª faixa do Multitracks), com o tom dele. */
function linkedAudio(
  song: SongRow | null | undefined,
  files: FileRow[] | undefined,
  storedMix: Parameters<typeof cleanMix>[0],
  audioId: string | null,
): { identity: string; audioSemi: number; multitrack: boolean } | null {
  if (!song || !files) return null
  const audios = files.filter((f) => f.kind === 'audio')
  const mix = cleanMix(
    storedMix,
    audios.map((a) => a.id),
  )
  const multitrack = mix.active && mix.tracks.length > 0
  const file = multitrack
    ? audios.find((a) => a.id === mix.tracks[0])
    : (audios.find((a) => a.id === audioId) ?? defaultAudio(audios))
  if (!file) return null
  return {
    identity: `${multitrack ? 'mt' : 'a'}:${file.id}`,
    // áudio sem tom cadastrado = no tom original da música
    audioSemi: semitonesBetween(song.original_key, file.musical_key ?? song.original_key),
    multitrack,
  }
}

export function SongPage() {
  const { songId = '' } = useParams()
  const [params] = useSearchParams()
  const targetKey = params.get('tom')
  // Remonta ao trocar de música (ou de tom na URL) para zerar estado, áudio e rolagem.
  return <SongView key={`${songId}:${targetKey ?? ''}`} songId={songId} targetKey={targetKey} />
}

function SongView({ songId, targetKey }: { songId: string; targetKey: string | null }) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const user = useUser()
  const { can } = useChurch()
  const song = useSong(songId)
  const eventId = params.get('culto') ?? undefined
  const setlist = useSetlist(eventId)
  const [semi, setSemi] = useState<number | null>(null)
  const [lyricsOnly, setLyricsOnly] = useState(false)
  const fontScale = useFontScale(user.id)
  const readerMode = useReaderMode(user.id)
  const [cardsDialogOpen, setCardsDialogOpen] = useState(false)
  const [scrolling, setScrolling] = useState(false)
  const [speedIdx, setSpeedIdx] = useState(0)
  const [collapsed, setCollapsed] = useState(true)
  const [columns, setColumns] = useState<1 | 2 | 3>(1)
  const stickyBarRef = useRef<HTMLDivElement>(null)
  useAutoScroll(scrolling, SPEEDS[speedIdx] ?? 12, () => setScrolling(false))
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [songId])
  const files = useSongFiles(songId)
  const engine = useAudioEngine()
  const multitrack = useMultitrack(songId)
  const storedMix = useMix(songId)
  const [audioId, setAudioId] = useState<string | null>(null)
  const canEditSong = !!song.data && can(song.data.ministry_id, 'songs')
  const doubleTap = useDoubleTap(() => {
    if (!canEditSong) return
    window.getSelection()?.removeAllRanges()
    navigate(`/repertorio/${songId}/editar`)
  })

  const accidentalsPref = useAccidentalsPref(songId)

  // Tom da cifra e do áudio andam juntos: com áudio, o tom da tela é o do
  // áudio + o que foi mudado no player; mudar a cifra muda o player. Ao abrir
  // (ou trocar de áudio) o player vai para o tom que a tela mostra.
  const linked = linkedAudio(song.data, files.data, storedMix, audioId)
  const shownSemi = useRef<number | null>(null)
  const syncedFor = useRef<string | null>(null)
  const linkedPlayer = linked?.multitrack ? multitrack : engine
  const shownNow = linked
    ? linked.audioSemi + linkedPlayer.semitones
    : (semi ?? semitonesBetween(song.data?.original_key, targetKey))
  useEffect(() => {
    shownSemi.current = shownNow
  }, [shownNow])
  useEffect(() => {
    if (!linked || syncedFor.current === linked.identity) return
    const first = syncedFor.current === null
    syncedFor.current = linked.identity
    const original = song.data?.original_key
    const wanted = first
      ? (semi ?? (targetKey ? semitonesBetween(original, targetKey) : null))
      : shownSemi.current
    if (wanted === null) return
    linkedPlayer.setSemitones(wanted - linked.audioSemi)
  }, [linked, linkedPlayer, semi, targetKey, song.data?.original_key])

  if (song.error) return <ErrorState error={song.error} onRetry={() => void song.refetch()} />
  if (song.isPending) return <FullScreenLoader />
  if (!song.data) return <ErrorState error="Música não encontrada." />

  const s = song.data
  const audios = (files.data ?? []).filter((f) => f.kind === 'audio') as AudioFile[]
  // abre no áudio padrão; trocar vale só para esta pessoa, agora
  const audio = audios.find((a) => a.id === audioId) ?? defaultAudio(audios)
  // Multitracks: faixas escolhidas no mixer tocando juntas (no lugar do áudio único)
  const mix = cleanMix(
    storedMix,
    audios.map((a) => a.id),
  )
  const multitrackOn = !!files.data && mix.active && mix.tracks.length > 0
  const player = multitrackOn ? multitrack : engine
  // sem áudio: a cifra parte do tom do culto (ou o original) e muda sozinha;
  // com áudio: tom do áudio + o que mudou no player (os dois juntos)
  const baseSemi = semitonesBetween(s.original_key, targetKey)
  const semitones = linked ? linked.audioSemi + player.semitones : (semi ?? baseSemi)
  // "voltar": ao tom do culto; sem culto, ao do áudio (ou o original)
  const resetSemi = targetKey ? baseSemi : linked ? linked.audioSemi : 0
  const changeKey = (delta: number) => {
    if (linked) player.setSemitones(player.semitones + delta)
    else setSemi(semitones + delta)
  }
  const openMixer = () => {
    engine.pause()
    if (opensInNewWindow() && openMixerWindow(s.id)) return
    multitrack.pause()
    navigate(mixerPath(s.id))
  }
  const links = songLinks(s.links)
  const transposedKey = s.original_key ? transposeKey(s.original_key, semitones) : null
  const accidentals = resolveAccidentals(accidentalsPref, transposedKey)
  // com A#/Bb escolhido à mão, o tom mostrado segue a mesma grafia
  const currentKey =
    transposedKey && accidentalsPref !== 'auto'
      ? spellChord(transposedKey, accidentalsPref)
      : transposedKey
  const items = setlist.data?.setlist_items ?? []
  const index = items.findIndex((i) => i.song_id === s.id)
  const currentSetlistItem = index >= 0 ? items[index] : undefined
  const currentSingerName =
    currentSetlistItem?.ministry_members?.profiles?.full_name?.trim() || null
  const prev = index > 0 ? items[index - 1] : undefined
  const next = index >= 0 ? items[index + 1] : undefined
  const event = setlist.data ? { id: setlist.data.event_id } : null

  const subtitle = [
    index >= 0 && setlist.data ? `${index + 1}ª do setlist` : null,
    currentSingerName ? `Lead: ${firstName(currentSingerName)}` : null,
    s.artist,
    s.bpm ? `${s.bpm} BPM` : null,
    s.time_signature,
  ]
    .filter(Boolean)
    .join(' · ')

  const rawDeck = readChordCards(s.cards_data)
  const listHref = eventId ? `/repertorio/culto/${eventId}` : '/repertorio'
  const prevSongUrl =
    prev && event
      ? `/repertorio/${prev.song_id}?culto=${event.id}${prev.key ? `&tom=${encodeURIComponent(prev.key)}` : ''}`
      : null
  const prevSongHasCards = Boolean(prev?.songs && hasChordCards(prev.songs.cards_data))
  const nextSongUrl =
    next && event
      ? `/repertorio/${next.song_id}?culto=${event.id}${next.key ? `&tom=${encodeURIComponent(next.key)}` : ''}`
      : null
  const nextSongInfo: NextSetlistSong | null =
    next && next.songs
      ? {
          songId: next.song_id,
          title: next.songs.title,
          key: next.key ?? next.songs.original_key ?? null,
          singerName: next.ministry_members?.profiles?.full_name?.trim()
            ? firstName(next.ministry_members.profiles.full_name)
            : null,
          hasCards: hasChordCards(next.songs.cards_data),
        }
      : null

  if (readerMode === 'cards' && rawDeck) {
    const deckSemi = semitonesForDeck(rawDeck.song.originalKey, transposedKey, semitones)
    const { deck: transposedDeck, currentKey: cardKey } = transposeChordCardsDeck(
      rawDeck,
      deckSemi,
      accidentalsPref,
    )
    return (
      <>
        <ChordCardsReader
          songId={s.id}
          deck={transposedDeck}
          songTitle={s.title}
          currentKey={cardKey}
          nextSong={nextSongInfo}
          inSetlist={Boolean(eventId && setlist.data)}
          onSwitchToStandard={() => setReaderMode(user.id, 'standard')}
          onExit={() => navigate(listHref)}
          onOpenNextCards={() => {
            if (nextSongUrl) navigate(nextSongUrl, { replace: true })
          }}
          onOpenNextStandard={() => {
            setReaderMode(user.id, 'standard')
            if (nextSongUrl) navigate(nextSongUrl, { replace: true })
          }}
          onOpenPrevSong={
            prevSongUrl
              ? () => {
                  if (!prevSongHasCards) setReaderMode(user.id, 'standard')
                  navigate(prevSongUrl, { replace: true })
                }
              : undefined
          }
          onBackToList={() => navigate(listHref)}
        />
        {canEditSong && (
          <SongCardsDialog open={cardsDialogOpen} onOpenChange={setCardsDialogOpen} song={s} />
        )}
      </>
    )
  }

  return (
    <div className="-mx-5 -mt-5 flex flex-col md:-mx-8 md:-mt-8">
      <header className="flex items-center gap-2 px-3 pt-4 pb-1">
        <Button
          asChild
          variant="ghost"
          size="icon"
          aria-label={eventId ? 'Voltar para o setlist' : 'Voltar para as músicas'}
        >
          <Link to={listHref}>
            <ChevronLeft className="size-[22px]" />
          </Link>
        </Button>
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <h1 className="truncate text-[17px] font-semibold">{s.title}</h1>
          {subtitle && <p className="text-muted-foreground truncate text-xs">{subtitle}</p>}
        </div>
        <ReaderModeToggle
          mode={readerMode}
          compact
          onChange={(nextMode) => setReaderMode(user.id, nextMode)}
        />
        {canEditSong && (
          <Button asChild variant="ghost" size="icon" aria-label="Editar música">
            <Link to={`/repertorio/${s.id}/editar`}>
              <Pencil className="size-4" />
            </Link>
          </Button>
        )}
      </header>

      {readerMode === 'cards' && !rawDeck ? (
        <section
          data-cards-empty
          className="mx-auto flex max-w-md flex-col items-center gap-4 px-5 py-16 text-center"
        >
          <div className="bg-card flex size-14 items-center justify-center rounded-2xl border">
            <Layers className="text-muted-foreground size-7" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-1.5">
            <h2 className="text-lg font-semibold">Esta música ainda não tem cards</h2>
            <p className="text-muted-foreground text-sm">
              Enquanto os cards não forem cadastrados, você pode usar a cifra no formato Padrão.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <Button type="button" onClick={() => setReaderMode(user.id, 'standard')}>
              <FileText className="size-4" aria-hidden="true" />
              Voltar ao formato Padrão
            </Button>
            {canEditSong && (
              <Button type="button" variant="outline" onClick={() => setCardsDialogOpen(true)}>
                <Layers className="size-4" aria-hidden="true" />
                Cadastrar cards
              </Button>
            )}
          </div>
          {canEditSong && (
            <SongCardsDialog open={cardsDialogOpen} onOpenChange={setCardsDialogOpen} song={s} />
          )}
        </section>
      ) : (
        <>
          <div
            ref={stickyBarRef}
            className={cn(
              'bg-background sticky top-0 z-10 border-b',
              collapsed
                ? 'flex items-center gap-2 px-3 py-2'
                : 'flex max-h-[85dvh] flex-wrap items-center gap-2 overflow-y-auto px-5 pt-2 pb-3',
            )}
          >
            <StandardHandsFreePageTurner
              songTitle={s.title}
              stickyBarRef={stickyBarRef}
              onNextSong={nextSongUrl ? () => navigate(nextSongUrl, { replace: true }) : undefined}
              onPrevSong={prevSongUrl ? () => navigate(prevSongUrl, { replace: true }) : undefined}
            />
            {multitrackOn && (
              <div className={collapsed ? 'flex min-w-0 flex-1' : 'mb-1 w-full'}>
                <MultitrackBar
                  songId={s.id}
                  mix={mix}
                  files={audios}
                  songBpm={s.bpm}
                  songKey={s.original_key}
                  beats={beatsPerBar(s.time_signature)}
                  engine={multitrack}
                  onOpenMixer={openMixer}
                  minimized={collapsed}
                />
              </div>
            )}
            {audio && !multitrackOn && (
              <div className={collapsed ? 'flex min-w-0 flex-1' : 'mb-1 w-full'}>
                <AudioPlayer
                  key={audio.id}
                  compact
                  minimized={collapsed}
                  file={audio}
                  files={audios}
                  onSelect={(next) => {
                    const wasPlaying = engine.playing
                    engine.pause()
                    setAudioId(next.id)
                    if (next.url) {
                      void engine
                        .load(next.url, next.id, s.id)
                        .then((ok) => (ok && wasPlaying ? engine.play() : undefined))
                    }
                  }}
                  songBpm={s.bpm}
                  songKey={s.original_key}
                  beats={beatsPerBar(s.time_signature)}
                  engine={engine}
                  manageHref={
                    can(s.ministry_id, 'song_files') ? `/repertorio/${s.id}/audios` : undefined
                  }
                />
              </div>
            )}
            {collapsed ? (
              <>
                {!multitrackOn && !audio && (
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{s.title}</span>
                )}
                {currentKey && (
                  <span
                    className="text-primary shrink-0 font-mono text-sm font-semibold"
                    title={`Tom atual: ${currentKey}`}
                  >
                    {currentKey}
                  </span>
                )}
                <Button
                  variant="outline"
                  size="icon"
                  aria-pressed={scrolling}
                  aria-label={scrolling ? 'Pausar rolagem' : 'Iniciar rolagem'}
                  className={cn('size-11 shrink-0', scrolling && 'border-primary text-primary')}
                  onClick={() => setScrolling((v) => !v)}
                >
                  {scrolling ? (
                    <Pause className="size-4" aria-hidden="true" />
                  ) : (
                    <ArrowDown className="size-4" aria-hidden="true" />
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 shrink-0 gap-1 px-2.5 text-xs"
                  aria-expanded={false}
                  aria-label="Mostrar controles"
                  onClick={() => setCollapsed(false)}
                >
                  <ChevronDown className="size-4" aria-hidden="true" />
                  Controles
                </Button>
              </>
            ) : (
              <>
                {!multitrackOn && audios.length >= 2 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mb-1"
                    onClick={() => {
                      if (mix.tracks.length === 0) return openMixer()
                      engine.pause()
                      updateMix(s.id, (m) => ({ ...m, active: true }))
                    }}
                  >
                    <Layers aria-hidden="true" />
                    {mix.tracks.length
                      ? `Multitracks · ${mix.tracks.length} faixas`
                      : 'Multitracks: tocar várias faixas juntas'}
                  </Button>
                )}
                <div className="flex w-full flex-wrap items-center justify-between gap-2">
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="icon"
                      className="font-mono text-lg"
                      aria-label="Baixar meio tom"
                      onClick={() => changeKey(-1)}
                    >
                      −
                    </Button>
                    <div className="flex min-w-14 flex-col items-center">
                      <span className="text-muted-foreground text-[11px]">TOM</span>
                      <span className="text-primary font-mono text-xl font-semibold">
                        {currentKey ?? '—'}
                      </span>
                      {linked && (
                        <span className="text-muted-foreground text-[10px] whitespace-nowrap">
                          cifra e áudio
                        </span>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="icon"
                      className="font-mono text-lg"
                      aria-label="Subir meio tom"
                      onClick={() => changeKey(1)}
                    >
                      +
                    </Button>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-pressed={lyricsOnly}
                      className={cn(lyricsOnly && 'border-primary text-primary')}
                      onClick={() => setLyricsOnly((v) => !v)}
                    >
                      Só letra
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-pressed={scrolling}
                      className={cn(scrolling && 'border-primary text-primary')}
                      onClick={() => setScrolling((v) => !v)}
                    >
                      {scrolling ? <Pause aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
                      Rolagem
                    </Button>
                  </div>
                </div>
                {scrolling && (
                  <div className="text-muted-foreground flex w-full items-center justify-end gap-1 text-xs">
                    <span>Velocidade</span>
                    {SPEEDS.map((_, i) => (
                      <Button
                        key={i}
                        variant={i === speedIdx ? 'secondary' : 'ghost'}
                        size="sm"
                        aria-label={`Velocidade ${i + 1}`}
                        onClick={() => setSpeedIdx(i)}
                      >
                        {i + 1}
                      </Button>
                    ))}
                  </div>
                )}
                <div className="text-muted-foreground flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
                    Letra
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Diminuir letra"
                      onClick={() => stepFontScale(user.id, -FONT_SCALE_STEP)}
                    >
                      A−
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Aumentar letra"
                      onClick={() => stepFontScale(user.id, FONT_SCALE_STEP)}
                    >
                      A+
                    </Button>
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0"
                    title="Copia no formato da tela (com “Só letra”, só a letra)"
                    onClick={() => void copySheet(s.chordpro, semitones, lyricsOnly, accidentals)}
                  >
                    <Copy aria-hidden="true" />
                    {lyricsOnly ? 'Copiar letra' : 'Copiar cifra'}
                  </Button>
                  <NoteColorPicker />
                  <AccidentalsPicker songId={s.id} />
                  <span className="hidden items-center gap-1 md:flex">
                    Colunas
                    {([1, 2, 3] as const).map((col) => (
                      <Button
                        key={col}
                        variant={columns === col ? 'secondary' : 'ghost'}
                        size="sm"
                        aria-label={`${col} ${col === 1 ? 'coluna' : 'colunas'}`}
                        aria-pressed={columns === col}
                        className={cn(col === 3 && 'hidden lg:inline-flex')}
                        onClick={() => setColumns(col)}
                      >
                        {col}
                      </Button>
                    ))}
                  </span>
                  {semitones !== resetSemi && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        linked ? player.setSemitones(resetSemi - linked.audioSemi) : setSemi(null)
                      }
                    >
                      Voltar ao tom {targetKey ? 'do culto' : linked ? 'do áudio' : 'original'}
                    </Button>
                  )}
                </div>
                {links.length > 0 && <LinksToggle links={links} />}

                <div className="w-full pt-1">
                  <SongFiles
                    songId={s.id}
                    churchId={s.church_id}
                    canEdit={can(s.ministry_id, 'song_files')}
                    showAudioLink={audios.length === 0}
                  />
                </div>

                <div className="w-full pt-1">
                  <SongSingerKeys
                    songId={s.id}
                    churchId={s.church_id}
                    ministryId={s.ministry_id}
                    originalKey={s.original_key}
                    currentKey={currentKey}
                    canEdit={canEditSong || can(s.ministry_id, 'setlists')}
                    onSelectKey={(nextKey, singerName) => {
                      if (!s.original_key) {
                        toast.info(`Tom de ${firstName(singerName)}: ${nextKey}`)
                        return
                      }
                      const wanted = semitonesBetween(s.original_key, nextKey)
                      if (linked) player.setSemitones(wanted - linked.audioSemi)
                      else setSemi(wanted)
                      toast.info(`Cifra no tom de ${firstName(singerName)} (${nextKey})`)
                    }}
                  />
                </div>

                {canEditSong && (
                  <div className="w-full pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-10 w-full justify-between rounded-xl"
                      onClick={() => setCardsDialogOpen(true)}
                    >
                      <span className="flex items-center gap-2">
                        <Layers className="text-primary size-4" aria-hidden="true" />
                        Cards da cifra (JSON)
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {rawDeck
                          ? `${rawDeck.cards.length} ${rawDeck.cards.length === 1 ? 'card' : 'cards'} · editar`
                          : 'cadastrar'}
                      </span>
                    </Button>
                  </div>
                )}

                <button
                  type="button"
                  aria-expanded={true}
                  aria-label="Recolher controles"
                  onClick={() => setCollapsed(true)}
                  className="text-muted-foreground hover:text-foreground border-border/60 -mx-5 mt-1 -mb-3 flex min-h-11 w-[calc(100%+2.5rem)] items-center justify-center gap-1.5 border-t text-xs font-medium transition-colors"
                >
                  <ChevronUp className="size-4" aria-hidden="true" />
                  Recolher controles
                </button>
              </>
            )}
          </div>

          <article className="px-5 pt-4 pb-8">
            <div
              {...(canEditSong ? doubleTap : {})}
              className={cn(canEditSong && 'touch-manipulation')}
              title={canEditSong ? 'Clique duas vezes para editar' : undefined}
            >
              <ChordSheet
                chordpro={s.chordpro}
                semitones={semitones}
                lyricsOnly={lyricsOnly}
                fontScale={fontScale}
                songKey={transposedKey}
                songId={s.id}
                columns={columns}
              />
            </div>
            {canEditSong && (
              <p className="text-muted-foreground mt-6 text-xs">
                Toque duas vezes na cifra para editar.
              </p>
            )}
            {targetKey && s.original_key && targetKey !== s.original_key && (
              <p className="text-muted-foreground mt-6 border-t pt-3 text-xs">
                Tom original: {s.original_key}. O tom do culto foi definido pelo ministro e vale
                para todos.
              </p>
            )}
            {next && event && (
              <Button asChild variant="outline" className="mt-6 w-full justify-between">
                <Link
                  to={`/repertorio/${next.song_id}?culto=${event.id}${next.key ? `&tom=${encodeURIComponent(next.key)}` : ''}`}
                  replace
                >
                  Próxima: {next.songs?.title}
                  <span className="text-primary font-mono">
                    {next.key ?? next.songs?.original_key}
                  </span>
                </Link>
              </Button>
            )}
            {eventId && setlist.data && (
              <Button asChild variant="ghost" className="mt-2 w-full">
                <Link to={`/repertorio/culto/${eventId}`}>Ver setlist completo</Link>
              </Button>
            )}
          </article>
          {canEditSong && (
            <SongCardsDialog open={cardsDialogOpen} onOpenChange={setCardsDialogOpen} song={s} />
          )}
        </>
      )}
    </div>
  )
}

/** Links da música (YouTube, Spotify…) recolhidos num toggle dentro de Controles. */
function LinksToggle({ links }: { links: ReturnType<typeof songLinks> }) {
  const [open, setOpen] = useState(false)
  return (
    <section aria-label="Links da música" className="flex w-full flex-col gap-2 pt-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="hover:text-primary flex min-h-9 items-center gap-2 self-start text-left text-[15px] font-semibold transition-colors"
      >
        <ExternalLink className="text-primary size-4 shrink-0" aria-hidden="true" />
        <span>
          Links
          <span className="text-muted-foreground ml-1.5 text-xs font-normal">({links.length})</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn('text-muted-foreground size-4 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && (
        <nav aria-label="Lista de links" className="flex flex-wrap gap-2">
          {links.map((l) => (
            <Button key={l.url} asChild variant="outline" size="sm" className="min-h-11">
              <a href={l.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" /> {l.label}
              </a>
            </Button>
          ))}
        </nav>
      )}
    </section>
  )
}

/** Cor das anotações ("[Crescendo]"): gosto de cada um, salvo no aparelho. */
function NoteColorPicker() {
  const current = useNoteColor()
  const [open, setOpen] = useState(false)
  const chosen = NOTE_COLORS.find((c) => c.id === current) ?? NOTE_COLORS[0]
  return (
    <span className="flex items-center">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        aria-label={open ? 'Fechar cores' : 'Escolher cor das anotações'}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="size-3.5 rounded-full" style={{ backgroundColor: chosen.value }} />
        Cor
        <ChevronDown
          aria-hidden="true"
          className={cn('transition-transform', open && 'rotate-180')}
        />
      </Button>
      {open && (
        <span role="radiogroup" aria-label="Cor das anotações da cifra" className="flex">
          {NOTE_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={current === c.id}
              aria-label={c.label}
              title={`Anotações em ${c.label.toLowerCase()}`}
              onClick={() => {
                setNoteColor(c.id)
                setOpen(false)
              }}
              className="flex size-9 items-center justify-center"
            >
              <span
                className={cn(
                  'size-5 rounded-full transition-transform',
                  current === c.id &&
                    'ring-foreground ring-offset-background scale-110 ring-2 ring-offset-2',
                )}
                style={{ backgroundColor: c.value }}
              />
            </button>
          ))}
        </span>
      )}
    </span>
  )
}

/** Sustenido ou bemol na cifra (A# ou Bb): escolha desta música, salva no aparelho. */
function AccidentalsPicker({ songId }: { songId: string }) {
  const current = useAccidentalsPref(songId)
  const [open, setOpen] = useState(false)
  const short = { auto: 'Auto', sharp: 'A#', flat: 'Bb' } as const
  return (
    <span className="flex flex-wrap items-center">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        aria-label={open ? 'Fechar grafia dos acordes' : 'Escolher sustenido ou bemol'}
        title="Escolher como escrever os acordes desta música: A# ou Bb"
        onClick={() => setOpen((v) => !v)}
      >
        ♯/♭ <span className="text-muted-foreground">{short[current]}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn('transition-transform', open && 'rotate-180')}
        />
      </Button>
      {open && (
        <span role="radiogroup" aria-label="Sustenido ou bemol" className="flex gap-1">
          {ACCIDENTAL_OPTIONS.map((o) => (
            <Button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={current === o.id}
              variant={current === o.id ? 'secondary' : 'ghost'}
              size="sm"
              title={o.hint}
              onClick={() => {
                setAccidentalsPref(songId, o.id)
                setOpen(false)
              }}
            >
              {o.label}
            </Button>
          ))}
        </span>
      )}
    </span>
  )
}

async function copySheet(
  chordpro: string,
  semitones: number,
  lyricsOnly: boolean,
  accidentals: Accidentals | null,
) {
  try {
    const sections = readChordPro(chordpro, semitones, accidentals)
    const text = sheetToText(sections, lyricsOnly)
    // em HTML vai em fonte de largura fixa: Word/PowerPoint/Docs mantêm os acordes no lugar
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([sheetToHtml(sections, lyricsOnly)], { type: 'text/html' }),
        }),
      ])
    } catch {
      await navigator.clipboard.writeText(text) // navegador sem cópia em HTML
    }
    toast.success(lyricsOnly ? 'Letra copiada' : 'Cifra copiada')
  } catch {
    toast.error('Não foi possível copiar. Selecione o texto e copie.')
  }
}

/** Clique duplo (mouse) ou dois toques rápidos (celular) fora de botões e links. */
function useDoubleTap(onDouble: () => void) {
  const last = useRef({ t: 0, x: 0, y: 0 })
  const fired = useRef(0)
  const fire = (target: EventTarget) => {
    if (target instanceof Element && target.closest('a,button,input,select,textarea')) return
    const now = Date.now()
    if (now - fired.current < 700) return // o celular também manda o "dblclick"
    fired.current = now
    onDouble()
  }
  return {
    onDoubleClick: (e: { target: EventTarget }) => fire(e.target),
    onPointerUp: (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return
      const l = last.current
      if (e.timeStamp - l.t < 350 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 40) {
        last.current = { t: 0, x: 0, y: 0 }
        fire(e.target)
      } else {
        last.current = { t: e.timeStamp, x: e.clientX, y: e.clientY }
      }
    },
  }
}

/** Rolagem automática suave; mantém a tela acesa enquanto rola. */
function useAutoScroll(active: boolean, pxPerSecond: number, onEnd: () => void) {
  const onEndRef = useRef(onEnd)
  useEffect(() => {
    onEndRef.current = onEnd
  }, [onEnd])

  useEffect(() => {
    if (!active) return
    let frame = 0
    let last = performance.now()
    let carry = 0
    let lock: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> }
    }
    nav.wakeLock
      ?.request('screen')
      .then((l) => (lock = l))
      .catch(() => undefined)
    const tick = (now: number) => {
      carry += ((now - last) / 1000) * pxPerSecond
      last = now
      const whole = Math.floor(carry)
      if (whole > 0) {
        carry -= whole
        window.scrollBy(0, whole)
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
          onEndRef.current()
          return
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      void lock?.release().catch(() => undefined)
    }
  }, [active, pxPerSecond])
}
