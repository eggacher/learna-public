/** 展示增强图与待复核题框；预览不创建批改报告，确认后恢复批改。 */
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Label } from "../ui/Label";
import { GpuPreviewCanvas } from './gpu-preview-canvas'
import { GpuPreviewUnassigned } from './gpu-preview-unassigned'
import { useGpuPreview } from './use-gpu-preview'
import { GpuPreviewConfirm } from './gpu-preview-confirm'
import { useEffect, useState } from 'react'
import { Image } from 'react-native'

export function GpuPreviewPanel({ childId, taskId, onOpenReport, initialPreview }: {
  childId: string; taskId: string | null; onOpenReport: (reportId: string) => void
  /** 待确认报告携带的降级快照；传入时自动打开并隐藏拍照入口。 */
  initialPreview?: { imageId: string; previewId: string } | null
}) {
  const [confirming, setConfirming] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const [originalFailed, setOriginalFailed] = useState(false)
  const { busy, error, message, preview, dirty, editing, showUnassigned, setShowUnassigned,
    showSuggestions, setShowSuggestions, previewVersion, latest, latestLoadFailed, refreshLatest,
    choosePhoto, openLatest, openSpecified, previewAlternative, applyRegion, applyQuestions, saveDraft, reloadDraft, setEditing, imageId } = useGpuPreview(childId)
  const locked = busy || confirming || Boolean(preview?.confirmedReportId)

  // 待确认报告进入时自动打开它的快照；只在快照变化时触发，不追踪 busy 等状态。
  const initialKey = initialPreview ? `${initialPreview.imageId}:${initialPreview.previewId}` : ''
  useEffect(() => {
    if (!initialKey) return
    const [specifiedImageId, specifiedPreviewId] = initialKey.split(':')
    void openSpecified(specifiedImageId, specifiedPreviewId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey])

  return (
    <Card>
      <Label bold>{initialPreview ? '核对这一页的题目框' : '预览处理结果'}</Label>
      {!initialPreview && <Label muted>选择一张照片，先查看增强效果和题框。题框还需要核对。</Label>}
      {!initialPreview && (
        <Button secondary title={busy ? '正在处理…' : dirty ? '选择新照片（未保存调整将丢失）' : '选择照片预览'}
          disabled={busy || confirming || editing} onPress={() => void choosePhoto()} />
      )}
      {!preview && !initialPreview && latest?.imageId && latest.previewId && (
        <Button secondary title="继续上次预览" disabled={busy} onPress={() => void openLatest()} />
      )}
      {!preview && !initialPreview && latestLoadFailed && (
        <>
          <Label muted>上次预览暂时没能读取。</Label>
          <Button secondary compact title="重试读取上次预览" disabled={busy} onPress={() => void refreshLatest()} />
        </>
      )}
      {!!error && <Label>{error}</Label>}
      {!!message && <Label>{message}</Label>}
      {preview && (
        <>
          <Label>{`识别到 ${preview.questions.length} 个题目候选，${preview.unassigned.length} 个区域待确认。`}</Label>
          {preview.enhancementReasons.includes('已使用原图；倾斜、阴影和题框仍需核对') && (
            <Label>当前使用原图生成预览，倾斜、阴影和题框仍需核对。</Label>
          )}
          {preview.enhancementReasons.includes('已尝试保留边缘，仍需对照原图核对') && (
            <Label>当前已尝试保留边缘，仍需对照原图核对。</Label>
          )}
          {preview.reasons.filter((reason) => reason.includes('可能存在内容截断')).map((reason) => (
            <Label key={reason}>{reason}</Label>
          ))}
          <Label muted>请对照原图检查边缘、题干和笔迹是否完整，再确认题框。</Label>
          <Button secondary compact title="用原图重新生成预览" disabled={locked || editing || dirty}
            onPress={() => void previewAlternative('original')} />
          <Button secondary compact title="尝试保留边缘重新生成" disabled={locked || editing || dirty}
            onPress={() => void previewAlternative('preserve-edges')} />
          {dirty && <Label muted>请先保存草稿，再生成原图预览。</Label>}
          <Button secondary compact title={showOriginal ? '隐藏原图' : '查看原图对照'}
            onPress={() => { setOriginalFailed(false); setShowOriginal(!showOriginal) }} />
          {showOriginal && <Image accessibilityLabel="上传的原图" source={{ uri: preview.originalImageUrl }}
            resizeMode="contain" style={{ width: '100%', height: 400 }} onError={() => setOriginalFailed(true)} />}
          {showOriginal && originalFailed && <Label>原图暂时无法显示，请保存草稿后重新读取预览。</Label>}
          <GpuPreviewCanvas resetVersion={previewVersion} preview={preview} showUnassigned={showUnassigned}
            showSuggestions={showSuggestions} disabled={locked} onApply={applyRegion} onQuestionsChange={applyQuestions}
            onEditingChange={setEditing} />
          <Button secondary compact title={showUnassigned ? '隐藏待确认区域' : '查看待确认区域'}
            onPress={() => setShowUnassigned(!showUnassigned)} />
          {(preview.associationSuggestions.length > 0 || preview.continuationSuggestions.length > 0) && (
            <Button secondary compact title={showSuggestions ? '隐藏关联建议' : '查看跨栏与小问建议'}
              onPress={() => setShowSuggestions(!showSuggestions)} />
          )}
          <GpuPreviewUnassigned resetVersion={previewVersion} preview={preview} disabled={locked || editing} onChange={applyQuestions} />
          <Button compact title="保存题框草稿" disabled={!dirty || locked || editing} onPress={() => void saveDraft()} />
          <Button secondary compact title={dirty ? '放弃未保存调整并重新读取' : '重新读取已保存草稿'}
            disabled={busy || confirming || editing} onPress={() => void reloadDraft()} />
          {imageId && <GpuPreviewConfirm childId={childId} imageId={imageId} taskId={taskId} preview={preview}
            disabled={busy || editing} dirty={dirty} onBusyChange={setConfirming} onOpenReport={onOpenReport} />}
        </>
      )}
    </Card>
  )
}
