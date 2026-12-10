/** 判断自动道产物是否具备通用播放器能绘制的对象，兼容数据库中的旧 JSON。 */
export function hasRenderableAutoFigure(script: unknown): boolean {
  if (!script || typeof script !== 'object' || !('figures' in script)) {
    return false
  }
  const figures: unknown = script.figures
  if (!Array.isArray(figures)) {
    return false
  }
  return figures.some((figure: unknown) => {
    if (!figure || typeof figure !== 'object' || !('kind' in figure)) {
      return false
    }
    if (figure.kind === 'point' || figure.kind === 'segment') {
      return true
    }
    return figure.kind === 'label' && 'text' in figure && typeof figure.text === 'string' && figure.text.trim().length > 0
  })
}
