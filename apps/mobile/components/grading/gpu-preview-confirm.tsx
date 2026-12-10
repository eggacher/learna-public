/** 明确确认整页后创建报告；保存草稿本身不会触发批改。 */
import { useEffect, useRef, useState } from 'react'
import { Pressable } from 'react-native'
import type { GpuGradingPreview } from '@learna/contracts'
import { Button } from "../ui/Button";
import { Label } from "../ui/Label";
import { describeApiError } from '../../lib/api'
import { confirmGradingPreview } from '../../lib/grading-api'
import { GPU_GRADING_QUESTION_LIMIT } from './gpu-preview-limits'

export function GpuPreviewConfirm({ childId, imageId, taskId, preview, disabled, dirty, onBusyChange, onOpenReport }: {
  childId: string
  imageId: string
  taskId: string | null
  preview: GpuGradingPreview
  disabled: boolean
  dirty: boolean
  onBusyChange: (busy: boolean) => void
  onOpenReport: (reportId: string) => void
}) {
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(true)

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  useEffect(() => {
    // 新版本或未保存修改出现后，必须重新确认页面内容。
    const timer = setTimeout(() => setAcknowledged(false), 0)
    return () => clearTimeout(timer)
  }, [preview.previewId, preview.revision, dirty])

  async function confirm() {
    if (!acknowledged || busy || disabled || dirty || preview.questions.length === 0 ||
        preview.questions.length > GPU_GRADING_QUESTION_LIMIT) {
      return
    }
    setBusy(true)
    onBusyChange(true)
    setError('')
    try {
      const result = await confirmGradingPreview(childId, imageId, preview.previewId, {
        expectedRevision: preview.revision, acknowledgedPage: true, taskId,
      })
      if (active.current) {
        onOpenReport(result.reportId)
      }
    } catch (cause) {
      if (active.current) {
        setError(describeApiError(cause))
      }
    } finally {
      if (active.current) {
        setBusy(false)
        onBusyChange(false)
      }
    }
  }

  const confirmedReportId = preview.confirmedReportId
  if (confirmedReportId) {
    return <Button title="查看批改报告" onPress={() => onOpenReport(confirmedReportId)} />
  }
  return (
    <>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: acknowledged, disabled: disabled || busy || dirty }}
        disabled={disabled || busy || dirty} onPress={() => setAcknowledged(!acknowledged)}>
        <Label>{`${acknowledged ? '☑' : '☐'} 我已核对整页、每道题和所有待确认区域`}</Label>
      </Pressable>
      {dirty && <Label muted>请先保存修改，再确认整页。</Label>}
      {preview.questions.length === 0 && <Label muted>请先添加至少一道题。</Label>}
      {preview.questions.length > GPU_GRADING_QUESTION_LIMIT && (
        <Label muted>{`当前一次最多批改 ${GPU_GRADING_QUESTION_LIMIT} 道题，请删减后再确认。`}</Label>
      )}
      {!!error && <Label>{error}</Label>}
      <Button title={busy ? '正在提交…' : '确认并开始批改'}
        disabled={!acknowledged || busy || disabled || dirty || preview.questions.length === 0 ||
          preview.questions.length > GPU_GRADING_QUESTION_LIMIT} onPress={() => void confirm()} />
    </>
  )
}
