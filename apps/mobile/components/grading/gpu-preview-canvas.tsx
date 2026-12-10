/** 预览题框选择与本地调整；不保存或提交批改。 */
import { useEffect, useState } from 'react'
import { Image, Pressable, View } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated from 'react-native-reanimated'
import type { GpuGradingPreview, GpuReviewQuestion, GradingBox } from '@learna/contracts'
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { useTheme } from '../../theme/ThemeProvider'
import { useFrameGestures } from './use-frame-gestures'
import { GpuPreviewActions, type PreviewSelection } from './gpu-preview-actions'

export function GpuPreviewCanvas({ preview, resetVersion, showUnassigned, showSuggestions, disabled, onApply, onQuestionsChange, onEditingChange }: {
  preview: GpuGradingPreview
  resetVersion: number
  showUnassigned: boolean
  showSuggestions: boolean
  disabled: boolean
  onApply: (selection: PreviewSelection, box: GradingBox) => void
  onQuestionsChange: (questions: GpuReviewQuestion[]) => void
  onEditingChange: (editing: boolean) => void
}) {
  const { colors } = useTheme()
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [selection, setSelection] = useState<PreviewSelection | null>(null)
  const [draft, setDraft] = useState<GradingBox | null>(null)
  useEffect(() => {
    // 读取其他快照时清理选中状态；保持同一画布实例避免动画层保留旧画布。
    const timer = setTimeout(() => {
      setSelection(null)
      setDraft(null)
    }, 0)
    return () => clearTimeout(timer)
  }, [resetVersion])
  const { drag, resize, draftStyle } = useFrameGestures(draft, size, setDraft)
  const current = selection && preview.questions[selection.questionIndex]
  const currentBox = selection && current?.[selection.kind][selection.regionIndex]

  function startAdjusting() {
    if (currentBox) {
      setDraft({ ...currentBox })
      onEditingChange(true)
    }
  }

  function applyDraft() {
    if (selection && draft) {
      onApply(selection, draft)
      setDraft(null)
      onEditingChange(false)
    }
  }

  return (
    <>
      <View style={{ width: '100%', aspectRatio: preview.width / preview.height, overflow: 'hidden' }}
        onLayout={(event) => setSize(event.nativeEvent.layout)}>
        <Image source={{ uri: `data:image/png;base64,${preview.imageBase64}` }} resizeMode="stretch"
          style={{ width: '100%', height: '100%' }} />
        {preview.questions.flatMap((question, questionIndex) => question.regions.map((region, regionIndex) => {
          const selected = selection?.questionIndex === questionIndex && selection.kind === 'regions' && selection.regionIndex === regionIndex
          return (
            <Pressable key={`${questionIndex}:${regionIndex}`} accessibilityRole="button"
              accessibilityLabel={`选择题框 ${question.label} 区域 ${regionIndex + 1}`}
              accessibilityState={{ selected, disabled: Boolean(draft) || disabled }} disabled={Boolean(draft) || disabled}
              onPress={() => setSelection({ questionIndex, kind: 'regions', regionIndex })} style={{
                position: 'absolute', left: `${region.x}%`, top: `${region.y}%`,
                width: `${region.width}%`, height: `${region.height}%`,
                borderWidth: selected ? 3 : 2, borderColor: colors.primary,
              }}>
              <View style={{ alignSelf: 'flex-start', backgroundColor: colors.primary, paddingHorizontal: 3 }}>
                <Label size={10} color={colors.onPrimary}>{question.label}</Label>
              </View>
            </Pressable>
          )
        }))}
        {preview.questions.flatMap((question, questionIndex) => question.materials.map((region, regionIndex) => {
          const selected = selection?.questionIndex === questionIndex && selection.kind === 'materials' && selection.regionIndex === regionIndex
          return (
            <Pressable key={`material:${questionIndex}:${regionIndex}`} accessibilityRole="button"
              accessibilityLabel={`选择题框 ${question.label} 材料 ${regionIndex + 1}`}
              accessibilityState={{ selected, disabled: Boolean(draft) || disabled }} disabled={Boolean(draft) || disabled}
              onPress={() => setSelection({ questionIndex, kind: 'materials', regionIndex })} style={{
                position: 'absolute', left: `${region.x}%`, top: `${region.y}%`,
                width: `${region.width}%`, height: `${region.height}%`,
                borderWidth: selected ? 3 : 2, borderColor: '#b56a00', borderStyle: 'dashed',
              }}>
              <View style={{ alignSelf: 'flex-start', backgroundColor: '#b56a00', paddingHorizontal: 3 }}>
                <Label size={10} color="#ffffff">{`${question.label} 材料`}</Label>
              </View>
            </Pressable>
          )
        }))}
        {showUnassigned && preview.unassigned.map((region, index) => (
          <View key={`unassigned:${index}`} pointerEvents="none" style={{
            position: 'absolute', left: `${region.x}%`, top: `${region.y}%`,
            width: `${region.width}%`, height: `${region.height}%`,
            borderWidth: 2, borderColor: colors.error, borderStyle: 'dashed',
          }}>
            <View style={{ alignSelf: 'flex-start', backgroundColor: colors.error, paddingHorizontal: 3 }}>
              <Label size={10} color={colors.onError}>{`待确认 ${index + 1}`}</Label>
            </View>
          </View>
        ))}
        {showSuggestions && [
          ...preview.associationSuggestions.map((item) => ({ label: `${item.label} 关联`, region: item.region })),
          ...preview.continuationSuggestions.map((item) => ({ label: item.label, region: item.region })),
        ].map((item, index) => (
          <View key={`suggestion:${index}`} pointerEvents="none" style={{
            position: 'absolute', left: `${item.region.x}%`, top: `${item.region.y}%`,
            width: `${item.region.width}%`, height: `${item.region.height}%`,
            borderWidth: 2, borderColor: '#8e24aa', borderStyle: 'dashed',
          }}>
            <View style={{ alignSelf: 'flex-start', backgroundColor: '#8e24aa', paddingHorizontal: 3 }}>
              <Label size={10} color="#ffffff">{item.label}</Label>
            </View>
          </View>
        ))}
        {draft && (
          <GestureDetector gesture={drag}>
            <Animated.View accessibilityLabel="正在调整的预览题框" style={[{
              position: 'absolute', borderWidth: 3, borderColor: colors.primary,
              backgroundColor: 'rgba(0,0,0,0.05)',
            }, draftStyle]}>
              <GestureDetector gesture={resize}>
                <View accessibilityLabel="拖这里调整预览题框大小" style={{
                  position: 'absolute', right: -10, bottom: -10, width: 30, height: 30,
                  borderRadius: 15, backgroundColor: colors.primary,
                }} />
              </GestureDetector>
            </Animated.View>
          </GestureDetector>
        )}
      </View>
      {current && <Label>{`当前：${current.label}，${selection?.kind === 'materials' ? '材料' : '正文'} ${(selection?.regionIndex ?? 0) + 1}`}</Label>}
      {current && !draft && <Button secondary compact title="调整当前题框" disabled={disabled} onPress={startAdjusting} />}
      {current && selection && !draft && (
        <GpuPreviewActions key={`${selection.questionIndex}:${selection.kind}:${selection.regionIndex}`}
          preview={preview} selection={selection} disabled={disabled} onChange={(questions, nextSelection) => {
            onQuestionsChange(questions)
            setSelection(nextSelection)
          }} />
      )}
      {draft && (
        <>
          <Label muted>拖动题框移动，拖右下角调整大小。</Label>
          <Button compact title="应用本次调整" disabled={disabled} onPress={applyDraft} />
          <Button secondary compact title="取消调整" disabled={disabled} onPress={() => {
            setDraft(null)
            onEditingChange(false)
          }} />
        </>
      )}
    </>
  )
}
