/** 复习题模板图：表格与条形统计图直接由服务端核对后的数据绘制。 */
import { View } from 'react-native'
import { useFormFactor } from '../../theme/FormFactorProvider'
import type { ReviewQuestionDiagram } from '@learna/contracts'
import { Label } from '../ui/Label'
import { useTheme } from '../../theme/ThemeProvider'
import { StatisticsDiagram } from './statistics-diagram'
import { SegmentDiagram } from './segment-diagram'
import { GeometryDiagram } from './geometry-diagram'

export function QuestionDiagram({ diagram }: { diagram: ReviewQuestionDiagram }) {
  const { colors } = useTheme()
  const formFactor = useFormFactor()
  const availableWidth = formFactor === 'compact' ? 300 : 420
  if (diagram.type === 'CYLINDER_NET') {
    return (
      <View accessibilityLabel={`圆柱侧面展开图，长${diagram.radius * 2}π厘米，宽${diagram.height}厘米`} style={{ alignItems: 'center', gap: 6, width: '100%' }}>
        <View style={{ width: Math.min(availableWidth, availableWidth * 0.75), height: 110, borderWidth: 2, borderColor: colors.primary }} />
        <Label size={12}>长：{diagram.radius * 2}π 厘米　宽：{diagram.height} 厘米</Label>
        <Label muted size={10}>图形仅供参考，以题干数据为准</Label>
      </View>
    )
  }
  if ('width' in diagram) {
    return <GeometryDiagram diagram={diagram} />
  }
  if ('points' in diagram) {
    return <SegmentDiagram diagram={diagram} />
  }
  const maxValue = Math.max(1, ...diagram.entries.map((entry) => entry.value))
  return (
    <View accessibilityLabel={`${diagram.title}，单位${diagram.unit}`} style={{ gap: 8, width: '100%' }}>
      <Label bold size={14}>{diagram.title}</Label>
      <Label muted size={11}>单位：{diagram.unit}</Label>
      {(diagram.type === 'LINE_CHART' || diagram.type === 'PIE_CHART') && <StatisticsDiagram diagram={diagram} />}
      {(diagram.type === 'TABLE' || diagram.type === 'BAR_CHART') && diagram.entries.map((entry) => (
        <View key={entry.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 88 }}><Label size={12}>{entry.label}</Label></View>
          {diagram.type === 'BAR_CHART' && (
            <View style={{ flex: 1, flexDirection: 'row', height: 18 }}>
              <View style={{ flex: entry.value / maxValue, backgroundColor: colors.primary, borderRadius: 3 }} />
              <View style={{ flex: 1 - entry.value / maxValue }} />
            </View>
          )}
          <View style={{ minWidth: 42 }}><Label size={12}>{entry.value}</Label></View>
        </View>
      ))}
    </View>
  )
}
