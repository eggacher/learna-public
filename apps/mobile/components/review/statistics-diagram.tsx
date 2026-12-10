/** 折线与扇形统计图：只绘制已校验的数据，不执行模型输出的代码。 */
import { View } from 'react-native'
import Svg, { Circle, Line, Path, Polyline, Text as SvgText } from 'react-native-svg'
import type { ReviewQuestionDiagram } from '@learna/contracts'
import { Label } from '../ui/Label'
import { useTheme } from '../../theme/ThemeProvider'

type StatisticsDiagramData = Extract<ReviewQuestionDiagram, { entries: unknown }>
const SECTOR_COLORS = ['#2874A6', '#E67E22', '#27AE60', '#8E44AD', '#C0392B', '#16A085', '#7F8C8D', '#D4AC0D']

export function StatisticsDiagram({ diagram }: { diagram: StatisticsDiagramData }) {
  const { colors } = useTheme()
  if (diagram.type === 'LINE_CHART') {
    const maxValue = Math.max(1, ...diagram.entries.map((entry) => entry.value))
    const coordinates = diagram.entries.map((entry, index) => ({
      x: 35 + index * 330 / (diagram.entries.length - 1),
      y: 155 - entry.value / maxValue * 120,
      entry,
    }))
    return (
      <Svg width="100%" height={200} viewBox="0 0 400 200" accessibilityLabel={`${diagram.title}折线图`}>
        <Line x1="35" y1="155" x2="370" y2="155" stroke={colors.primary} strokeWidth="1" />
        <Line x1="35" y1="20" x2="35" y2="155" stroke={colors.primary} strokeWidth="1" />
        <Polyline points={coordinates.map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke={colors.primary} strokeWidth="2" />
        {coordinates.map((point) => (
          <DiagramPoint key={point.entry.label} x={point.x} y={point.y} label={point.entry.label} value={point.entry.value} color={colors.onSurface} />
        ))}
      </Svg>
    )
  }
  let startAngle = -Math.PI / 2
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
      <Svg width={160} height={160} viewBox="0 0 160 160" accessibilityLabel={`${diagram.title}扇形图`}>
        {diagram.entries.map((entry, index) => {
          const endAngle = startAngle + entry.value / 100 * Math.PI * 2
          const x1 = 80 + 70 * Math.cos(startAngle)
          const y1 = 80 + 70 * Math.sin(startAngle)
          const x2 = 80 + 70 * Math.cos(endAngle)
          const y2 = 80 + 70 * Math.sin(endAngle)
          const path = `M 80 80 L ${x1} ${y1} A 70 70 0 ${entry.value > 50 ? 1 : 0} 1 ${x2} ${y2} Z`
          startAngle = endAngle
          return <Path key={entry.label} d={path} fill={SECTOR_COLORS[index]} stroke="#ffffff" strokeWidth="1" />
        })}
      </Svg>
      <View style={{ gap: 4 }}>
        {diagram.entries.map((entry, index) => (
          <View key={entry.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 10, height: 10, backgroundColor: SECTOR_COLORS[index] }} />
            <Label size={12}>{entry.label}：{entry.value}%</Label>
          </View>
        ))}
      </View>
    </View>
  )
}

function DiagramPoint({ x, y, label, value, color }: { x: number; y: number; label: string; value: number; color: string }) {
  return (
    <>
      <Circle cx={x} cy={y} r="3" fill={color} />
      <SvgText x={x} y={y - 8} fontSize="14" textAnchor="middle" fill={color}>{value}</SvgText>
      <SvgText x={x} y="175" fontSize="14" textAnchor="middle" fill={color}>{label}</SvgText>
    </>
  )
}
