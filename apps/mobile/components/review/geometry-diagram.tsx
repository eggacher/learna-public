/** 平面几何模板：只画可程序核对的矩形与直角三角形。 */
import Svg, { Line, Polygon, Rect, Text as SvgText } from 'react-native-svg'
import type { ReviewQuestionDiagram } from '@learna/contracts'
import { useTheme } from '../../theme/ThemeProvider'

type GeometryDiagramData = Extract<ReviewQuestionDiagram, { width: unknown }>

export function GeometryDiagram({ diagram }: { diagram: GeometryDiagramData }) {
  const { colors } = useTheme()
  // 依比例缩放到固定画布，避免边长变化时图形越界。
  const scale = Math.min(220 / diagram.width, 110 / diagram.height)
  const width = diagram.width * scale
  const height = diagram.height * scale
  const left = 50
  const top = 20
  const right = left + width
  const bottom = top + height
  return (
    <Svg width="100%" height={190} viewBox="0 0 350 190" accessibilityLabel={diagram.type === 'RECTANGLE' ? '长方形' : '直角三角形'}>
      {diagram.type === 'RECTANGLE' ? (
        <Rect x={left} y={top} width={width} height={height} fill="none" stroke={colors.primary} strokeWidth="2" />
      ) : (
        <>
          <Polygon points={`${left},${top} ${left},${bottom} ${right},${bottom}`} fill="none" stroke={colors.primary} strokeWidth="2" />
          <Line x1={left} y1={bottom - 10} x2={left + 10} y2={bottom - 10} stroke={colors.primary} />
          <Line x1={left + 10} y1={bottom - 10} x2={left + 10} y2={bottom} stroke={colors.primary} />
        </>
      )}
      <SvgText x={(left + right) / 2} y={bottom + 18} textAnchor="middle" fontSize="15" fill={colors.onSurface}>{`${diagram.width}厘米`}</SvgText>
      <SvgText x={left - 5} y={(top + bottom) / 2} textAnchor="end" fontSize="14" fill={colors.onSurface}>{`${diagram.height}厘米`}</SvgText>
      <SvgText x="175" y="182" textAnchor="middle" fontSize="12" fill={colors.onSurface}>图形仅供参考，以题干数据为准</SvgText>
    </Svg>
  )
}
