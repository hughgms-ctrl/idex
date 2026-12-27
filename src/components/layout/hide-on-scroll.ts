export const TOP_VISIBLE_PX = 32
export const SCROLL_DELTA_PX = 16

export type ScrollHideState = {
  hidden: boolean
  lastY: number
  anchorY: number
  direction: 'down' | 'up' | null
}

/**
 * Rota de leitura da cifra (`/repertorio/:songId`), excluindo subrotas fixas
 * como `/repertorio/nova` e `/repertorio/cultos-passados`.
 */
export function isSongViewPath(pathname: string): boolean {
  const match = /^\/repertorio\/([^/]+)\/?$/.exec(pathname)
  if (!match) return false
  const segment = match[1]
  return segment !== 'nova' && segment !== 'cultos-passados'
}

export function initialScrollHideState(scrollY = 0): ScrollHideState {
  const y = Math.max(0, scrollY)
  return { hidden: false, lastY: y, anchorY: y, direction: null }
}

/**
 * Atualiza a visibilidade da barra inferior conforme a rolagem:
 * - rolar para baixo (acumulando >= SCROLL_DELTA_PX além do topo) esconde;
 * - rolar para cima (acumulando >= SCROLL_DELTA_PX) ou voltar ao topo mostra;
 * - limita `scrollY` entre 0 e `maxScroll` para ignorar o elástico (bounce) do iOS.
 */
export function stepScrollHide(
  state: ScrollHideState,
  rawScrollY: number,
  maxScroll?: number,
): ScrollHideState {
  let y = Math.max(0, rawScrollY)
  if (maxScroll !== undefined) {
    y = Math.min(y, Math.max(0, maxScroll))
  }

  if (y <= TOP_VISIBLE_PX) {
    return { hidden: false, lastY: y, anchorY: y, direction: null }
  }

  if (y === state.lastY) return state

  const direction: 'down' | 'up' = y > state.lastY ? 'down' : 'up'
  const anchorY = state.direction === direction ? state.anchorY : state.lastY

  if (direction === 'down') {
    if (!state.hidden && y - anchorY >= SCROLL_DELTA_PX) {
      return { hidden: true, lastY: y, anchorY: y, direction }
    }
    return { ...state, lastY: y, anchorY, direction }
  }

  if (state.hidden && anchorY - y >= SCROLL_DELTA_PX) {
    return { hidden: false, lastY: y, anchorY: y, direction }
  }
  return { ...state, lastY: y, anchorY, direction }
}
