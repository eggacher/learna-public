/** 由用户选择待确认区域作为新题，原始未归属记录仍然保留。 */
import { useEffect, useState } from 'react'
import type { GpuGradingPreview, GpuReviewQuestion } from '@learna/contracts'
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Label } from "../ui/Label";
import { GPU_PREVIEW_QUESTION_LIMIT } from './gpu-preview-limits'

export function GpuPreviewUnassigned({ preview, resetVersion, disabled, onChange }: {
  preview: GpuGradingPreview
  resetVersion: number
  disabled: boolean
  onChange: (questions: GpuReviewQuestion[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  const [label, setLabel] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => {
      setOpen(false)
      setSelected(null)
      setLabel('')
    }, 0)
    return () => clearTimeout(timer)
  }, [resetVersion])
  if (preview.unassigned.length === 0) {
    return null
  }
  function createQuestion() {
    const region = selected === null ? null : preview.unassigned[selected]
    if (!region || !label.trim() || preview.questions.length >= GPU_PREVIEW_QUESTION_LIMIT) {
      return
    }
    onChange([...preview.questions, { label: label.trim(), regions: [{ ...region }], materials: [] }])
    setOpen(false)
    setSelected(null)
    setLabel('')
  }
  return (
    <>
      <Button secondary compact title={open ? '收起待确认区域操作' : '从待确认区域新建题目'}
        disabled={disabled} onPress={() => setOpen(!open)} />
      {open && (
        <>
          <Label muted>先显示待确认区域并核对编号；新建后原区域仍保留供复核。</Label>
          {preview.unassigned.map((_, index) => (
            <Button key={index} secondary compact title={`${selected === index ? '已选' : '选择'}待确认区域 ${index + 1}`}
              disabled={disabled} onPress={() => setSelected(index)} />
          ))}
          <Field accessibilityLabel="待确认区域的新题名称" placeholder="填写新题名称" value={label}
            onChangeText={setLabel} maxLength={80} />
          <Button compact title="复制该区域为新题" disabled={disabled || selected === null || !label.trim() || preview.questions.length >= GPU_PREVIEW_QUESTION_LIMIT}
            onPress={createQuestion} />
        </>
      )}
    </>
  )
}
