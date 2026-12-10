/** 管理预览读取、草稿编辑与保存；切换孩子时丢弃迟到响应。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import * as ImagePicker from 'expo-image-picker'
import type { GpuGradingPreview, GpuReviewQuestion, GradingBox, LatestGpuGradingPreview } from '@learna/contracts'
import { describeApiError } from '../../lib/api'
import { prepareUpload } from '../../lib/compress-image'
import { latestGradingPreview, previewGradingImage, readGradingPreview, saveGradingPreviewDraft, uploadGradingImage } from '../../lib/grading-api'
import type { PreviewSelection } from './gpu-preview-actions'

export function useGpuPreview(childId: string) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState<GpuGradingPreview | null>(null)
  const [imageId, setImageId] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [editing, setEditing] = useState(false)
  const [showUnassigned, setShowUnassigned] = useState(false)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [previewVersion, setPreviewVersion] = useState(0)
  const [latest, setLatest] = useState<LatestGpuGradingPreview | null>(null)
  const [latestLoadFailed, setLatestLoadFailed] = useState(false)
  const active = useRef(true)
  const requestVersion = useRef(0)

  const refreshLatest = useCallback(async () => {
    const version = ++requestVersion.current
    try {
      const result = await latestGradingPreview(childId)
      if (active.current && version === requestVersion.current) {
        setLatest(result)
        setLatestLoadFailed(false)
      }
    } catch {
      if (active.current && version === requestVersion.current) {
        setLatestLoadFailed(true)
      }
    }
  }, [childId])

  useEffect(() => {
    active.current = true
    const timer = setTimeout(() => void refreshLatest(), 0)
    return () => {
      clearTimeout(timer)
      active.current = false
      requestVersion.current += 1
    }
  }, [refreshLatest])

  async function choosePhoto() {
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const selected = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 })
      if (selected.canceled || !active.current) {
        return
      }
      requestVersion.current += 1
      setPreview(null)
      const uri = await prepareUpload(selected.assets[0].uri)
      if (!active.current) {
        return
      }
      const image = await uploadGradingImage(childId, uri)
      if (!active.current) {
        return
      }
      const result = await previewGradingImage(childId, image.imageId)
      if (active.current) {
        setPreview(result)
        setImageId(image.imageId)
        setLatest({ imageId: image.imageId, previewId: result.previewId })
        setLatestLoadFailed(false)
        setDirty(false)
        setEditing(false)
        setShowUnassigned(false)
        setShowSuggestions(false)
        setPreviewVersion((value) => value + 1)
      }
    } catch (cause) {
      if (active.current) {
        setError(describeApiError(cause))
      }
    } finally {
      if (active.current) {
        setBusy(false)
      }
    }
  }

  async function openLatest() {
    if (!latest?.imageId || !latest.previewId || busy) {
      return
    }
    await openSpecified(latest.imageId, latest.previewId)
  }

  /** 直接打开指定快照：待确认报告从报告卡进入对应的降级预览。 */
  async function openSpecified(specifiedImageId: string, specifiedPreviewId: string) {
    if (busy) {
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await readGradingPreview(childId, specifiedImageId, specifiedPreviewId)
      if (active.current) {
        setImageId(specifiedImageId)
        setPreview(result)
        setDirty(false)
        setEditing(false)
        setShowUnassigned(false)
        setShowSuggestions(false)
        setPreviewVersion((value) => value + 1)
      }
    } catch (cause) {
      if (active.current) {
        setError(describeApiError(cause))
      }
    } finally {
      if (active.current) {
        setBusy(false)
      }
    }
  }

  function applyRegion(selection: PreviewSelection, box: GradingBox) {
    setDirty(true)
    setMessage('')
    setPreview((current) => {
      if (!current) {
        return current
      }
      return { ...current, questions: current.questions.map((question, questionIndex) => (
        questionIndex === selection.questionIndex
          ? { ...question, [selection.kind]: question[selection.kind].map((region, regionIndex) => (
            regionIndex === selection.regionIndex ? box : region
          )) }
          : question
      )) }
    })
  }

  function applyQuestions(questions: GpuReviewQuestion[]) {
    setDirty(true)
    setMessage('')
    setPreview((current) => current ? { ...current, questions } : current)
  }

  async function saveDraft() {
    if (!preview || !imageId || busy || editing) {
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await saveGradingPreviewDraft(childId, imageId, preview.previewId, {
        expectedRevision: preview.revision,
        questions: preview.questions,
      })
      if (active.current) {
        setPreview((current) => current?.previewId === preview.previewId ? { ...current, revision: result.revision } : current)
        setDirty(false)
        setMessage('题框草稿已保存。')
      }
    } catch (cause) {
      if (active.current) {
        setError(describeApiError(cause))
      }
    } finally {
      if (active.current) {
        setBusy(false)
      }
    }
  }

  async function reloadDraft() {
    if (!preview || !imageId || busy || editing) {
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await readGradingPreview(childId, imageId, preview.previewId)
      if (active.current) {
        setPreview(result)
        setDirty(false)
        setPreviewVersion((value) => value + 1)
        setMessage('已重新读取保存的题框。')
      }
    } catch (cause) {
      if (active.current) {
        setError(describeApiError(cause))
      }
    } finally {
      if (active.current) {
        setBusy(false)
      }
    }
  }

  async function previewAlternative(source: 'original' | 'preserve-edges') {
    if (!imageId || busy || dirty || editing) {
      return
    }
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await previewGradingImage(childId, imageId, source)
      if (active.current) {
        setPreview(result)
        setLatest({ imageId, previewId: result.previewId })
        setShowUnassigned(false)
        setShowSuggestions(false)
        setPreviewVersion((value) => value + 1)
        setMessage(source === 'original' ? '已使用原图生成新预览，请重新核对题框。' : '已尝试保留边缘，请对照原图并重新核对题框。')
      }
    } catch (cause) {
      if (active.current) {
        setError(describeApiError(cause))
      }
    } finally {
      if (active.current) {
        setBusy(false)
      }
    }
  }

  return { busy, error, message, preview, dirty, editing, showUnassigned, setShowUnassigned,
    showSuggestions, setShowSuggestions, previewVersion, latest, latestLoadFailed, refreshLatest,
    choosePhoto, openLatest, openSpecified, previewAlternative, applyRegion, applyQuestions, saveDraft, reloadDraft, setEditing, imageId }
}
