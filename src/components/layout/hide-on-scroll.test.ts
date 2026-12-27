import { describe, expect, it } from 'vitest'

import {
  SCROLL_DELTA_PX,
  TOP_VISIBLE_PX,
  initialScrollHideState,
  isSongViewPath,
  stepScrollHide,
} from './hide-on-scroll'

describe('isSongViewPath', () => {
  it('identifica a tela de leitura da cifra', () => {
    expect(isSongViewPath('/repertorio/abc-123')).toBe(true)
    expect(isSongViewPath('/repertorio/abc-123/')).toBe(true)
  })

  it('ignora lista, cadastro, edição, áudios, setlist e outras telas', () => {
    expect(isSongViewPath('/repertorio')).toBe(false)
    expect(isSongViewPath('/repertorio/nova')).toBe(false)
    expect(isSongViewPath('/repertorio/cultos-passados')).toBe(false)
    expect(isSongViewPath('/repertorio/abc-123/editar')).toBe(false)
    expect(isSongViewPath('/repertorio/abc-123/audios')).toBe(false)
    expect(isSongViewPath('/repertorio/culto/ev-1')).toBe(false)
    expect(isSongViewPath('/escalas')).toBe(false)
  })
})

describe('stepScrollHide', () => {
  it('esconde ao rolar para baixo além do topo e mostra ao rolar para cima', () => {
    let s = initialScrollHideState(0)
    s = stepScrollHide(s, 100, 1000)
    expect(s.hidden).toBe(true)

    // pequeno tremor para cima não mostra
    s = stepScrollHide(s, 92, 1000)
    expect(s.hidden).toBe(true)

    // rolar para cima acima do limiar mostra
    s = stepScrollHide(s, 100 - SCROLL_DELTA_PX, 1000)
    expect(s.hidden).toBe(false)
  })

  it('esconde também durante rolagem automática (incrementos de 1px)', () => {
    let s = initialScrollHideState(0)
    for (let y = 1; y <= TOP_VISIBLE_PX + SCROLL_DELTA_PX; y++) {
      s = stepScrollHide(s, y, 1000)
    }
    expect(s.hidden).toBe(true)
  })

  it('sempre mostra quando volta ao topo da página', () => {
    let s = initialScrollHideState(0)
    s = stepScrollHide(s, 200, 1000)
    expect(s.hidden).toBe(true)

    s = stepScrollHide(s, TOP_VISIBLE_PX, 1000)
    expect(s.hidden).toBe(false)
  })

  it('ignora elástico (overscroll) no topo e no final da página', () => {
    let s = initialScrollHideState(0)
    s = stepScrollHide(s, 1000, 1000)
    expect(s.hidden).toBe(true)

    // bounce além do fim e volta ao fim não deve reexibir a barra
    s = stepScrollHide(s, 1040, 1000)
    expect(s.hidden).toBe(true)
    s = stepScrollHide(s, 1000, 1000)
    expect(s.hidden).toBe(true)

    // bounce negativo no topo mantém visível
    s = stepScrollHide(s, -25, 1000)
    expect(s.hidden).toBe(false)
  })
})
