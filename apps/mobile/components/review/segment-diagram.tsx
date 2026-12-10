/** 路线与线段图：按节点顺序绘制，长度标注与程序验算数据同源。 */
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg'
import type { ReviewQuestionDiagram } from '@learna/contracts'
import { useTheme } from '../../theme/ThemeProvider'

type SegmentDiagramData = Extract<ReviewQuestionDiagram, { points: unknown }>

export function SegmentDiagram({ diagram }: { diagram: SegmentDiagramData }) {
  const { colors } = useTheme()
  const totalLength = diagram.segments.reduce((total, segment) => total + segment, 0)
  let elapsedLength = 0
  const coordinates = diagram.points.map((point, index) => {
    if (index > 0) {
      elapsedLength += diagram.segments[index - 1]!
    }
    return { point, x: 30 + elapsedLength * 340 / totalLength }
  })
  return (
    <Svg width="100%" height={130} viewBox="0 0 400 130" accessibilityLabel={diagram.type === 'ROUTE' ? '路线图' : '线段图'}>
      <Line x1="30" y1="65" x2="370" y2="65" stroke={colors.primary} strokeWidth="2" />
      {coordinates.map((point, index) => (
        <Circle key={point.point} cx={point.x} cy="65" r="4" fill={colors.primary} />
      ))}
      {coordinates.map((point) => (
        <SvgText key={point.point} x={point.x} y="92" textAnchor="middle" fontSize="15" fill={colors.onSurface}>{point.point}</SvgText>
      ))}
      {diagram.segments.map((length, index) => (
        <SvgText key={`${coordinates[index]!.point}-${coordinates[index + 1]!.point}`} x={(coordinates[index]!.x + coordinates[index + 1]!.x) / 2} y="52" textAnchor="middle" fontSize="14" fill={colors.onSurface}>
          {`${length}${diagram.unit}`}
        </SvgText>
      ))}
    </Svg>
  )
}
