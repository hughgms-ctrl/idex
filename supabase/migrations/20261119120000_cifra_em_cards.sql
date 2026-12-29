-- =============================================================================
-- Leitor de cifra em cards (dados estruturados em JSON por música).
--
-- Coluna aditiva e reversível em `public.songs`:
--   - Músicas existentes permanecem intactas com `cards_data = null`.
--   - Leitura e escrita herdam integralmente as políticas RLS já existentes em
--     `public.songs` (membros da igreja leem; quem pode editar a música salva,
--     atualiza ou remove os cards).
--   - Reversão: `alter table public.songs drop column if exists cards_data;`
-- =============================================================================

alter table public.songs
  add column if not exists cards_data jsonb
    check (cards_data is null or jsonb_typeof(cards_data) = 'object');

comment on column public.songs.cards_data is
  'Dados estruturados (JSON) dos cards de cifra da música, transponíveis por tom.';
