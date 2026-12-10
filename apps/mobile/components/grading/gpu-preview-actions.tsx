/** 预览结构操作只修改未确认草稿，所有新增区域来自用户选定的现有区域或建议。 */
import { useState } from 'react'
import type { GpuGradingPreview, GpuReviewQuestion, GradingBox } from '@learna/contracts'
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Label } from "../ui/Label";
import { GPU_PREVIEW_QUESTION_LIMIT } from './gpu-preview-limits'

export interface PreviewSelection {
  questionIndex: number
  kind: 'regions' | 'materials'
  regionIndex: number
}

function uniqueBoxes(boxes: GradingBox[]): GradingBox[] {
  const seen = new Set<string>()
  return boxes.filter((box) => {
    const key = `${box.x}:${box.y}:${box.width}:${box.height}`
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

export function GpuPreviewActions({ preview, selection, disabled, onChange }: {
  preview: GpuGradingPreview
  selection: PreviewSelection
  disabled: boolean
  onChange: (questions: GpuReviewQuestion[], selection: PreviewSelection | null) => void
}) {
  const [mode, setMode] = useState<'none' | 'split' | 'merge'>('none')
  const [label, setLabel] = useState('')
  const question = preview.questions[selection.questionIndex]
  const box = question?.[selection.kind][selection.regionIndex]
  if (!question || !box) {
    return null
  }

  function updateQuestion(updated: GpuReviewQuestion, nextSelection: PreviewSelection | null) {
    onChange(preview.questions.map((item, index) => index === selection.questionIndex ? updated : item), nextSelection)
  }

  function copyArea(kind: 'regions' | 'materials') {
    const nextIndex = question[kind].length
    updateQuestion({ ...question, [kind]: [...question[kind], { ...box }] },
      { questionIndex: selection.questionIndex, kind, regionIndex: nextIndex })
  }

  function removeArea() {
    if (selection.kind === 'regions' && question.regions.length === 1) {
      return
    }
    const areas = question[selection.kind].filter((_, index) => index !== selection.regionIndex)
    updateQuestion({ ...question, [selection.kind]: areas }, null)
  }

  function splitArea() {
    const nextLabel = label.trim()
    if (!nextLabel || preview.questions.length >= GPU_PREVIEW_QUESTION_LIMIT) {
      return
    }
    const added = { label: nextLabel, regions: [{ ...box }], materials: question.materials.map((item) => ({ ...item })) }
    onChange([...preview.questions, added], { questionIndex: preview.questions.length, kind: 'regions', regionIndex: 0 })
  }

  function mergeInto(targetIndex: number) {
    const target = preview.questions[targetIndex]
    if (!target || targetIndex === selection.questionIndex) {
      return
    }
    const merged = { ...target, regions: [...target.regions, ...question.regions],
      materials: uniqueBoxes([...target.materials, ...question.materials]) }
    const updated = preview.questions.map((item, index) => index === targetIndex ? merged : item)
      .filter((_, index) => index !== selection.questionIndex)
    const newIndex = targetIndex > selection.questionIndex ? targetIndex - 1 : targetIndex
    onChange(updated, { questionIndex: newIndex, kind: 'regions', regionIndex: 0 })
  }

  return (
    <>
      <Label muted>复制区域后可再拖动调整；修改需另行保存。</Label>
      <Button secondary compact title="复制为正文区域" disabled={disabled} onPress={() => copyArea('regions')} />
      <Button secondary compact title="复制为共同材料" disabled={disabled} onPress={() => copyArea('materials')} />
      <Button secondary compact title="删除当前区域" disabled={disabled || (selection.kind === 'regions' && question.regions.length === 1)}
        onPress={removeArea} />
      <Button secondary compact title="删除当前题" disabled={disabled} onPress={() => {
        onChange(preview.questions.filter((_, index) => index !== selection.questionIndex), null)
      }} />
      {selection.kind === 'regions' && preview.questions.length < GPU_PREVIEW_QUESTION_LIMIT && (
        <Button secondary compact title="复制此区域为新题" disabled={disabled} onPress={() => setMode('split')} />
      )}
      {mode === 'split' && (
        <>
          <Field accessibilityLabel="新题名称" placeholder="填写新题名称，如 7(2)" value={label} onChangeText={setLabel} maxLength={80} />
          <Button compact title="添加新题" disabled={disabled || !label.trim()} onPress={splitArea} />
        </>
      )}
      {preview.questions.length > 1 && (
        <Button secondary compact title="将当前题合并到其他题" disabled={disabled} onPress={() => setMode('merge')} />
      )}
      {mode === 'merge' && preview.questions.map((target, index) => index !== selection.questionIndex && (
        <Button key={`merge:${index}`} secondary compact title={`合并到 ${target.label}（第 ${index + 1} 项）`}
          disabled={disabled} onPress={() => mergeInto(index)} />
      ))}
      {preview.associationSuggestions.filter((item) => item.label === question.label).map((item, index) => (
        <Button key={`association:${index}`} secondary compact title={`将跨栏建议 ${index + 1} 加入正文`}
          disabled={disabled} onPress={() => {
            const nextIndex = question.regions.length
            updateQuestion({ ...question, regions: [...question.regions, { ...item.region }] },
              { questionIndex: selection.questionIndex, kind: 'regions', regionIndex: nextIndex })
          }} />
      ))}
      {preview.continuationSuggestions.filter((item) => item.parentLabel === question.label).map((item, index) => (
        <Button key={`continuation:${index}`} secondary compact title={`添加建议小问 ${item.label}`}
          disabled={disabled || preview.questions.length >= GPU_PREVIEW_QUESTION_LIMIT} onPress={() => {
            onChange([...preview.questions, { label: item.label, regions: [{ ...item.region }], materials: [...question.materials] }],
              { questionIndex: preview.questions.length, kind: 'regions', regionIndex: 0 })
          }} />
      ))}
    </>
  )
}
