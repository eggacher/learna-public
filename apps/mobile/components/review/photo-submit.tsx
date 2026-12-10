/**
 * 拍照 / 相册作答入口。
 *
 * 做成文字操作而非大按钮：一屏里已经有「提交答案」这一个主按钮，
 * 再堆四个整宽按钮，页面就变成表单了。相机与相册平级并列，位置一致。
 * 选完先在设备上压缩再上传（服务端 2.5 MB 上限，原图直传会 413）。
 */
import { useState } from 'react'
import * as ImagePicker from 'expo-image-picker'
import { Label } from "../ui/Label";
import { Row } from "../ui/Row";
import { TextAction } from "../ui/TextAction";
import { prepareUpload } from '../../lib/compress-image'

export function PhotoSubmit({ disabled, onPicked }: { disabled: boolean; onPicked: (uri: string) => void }) {
  const [localError, setLocalError] = useState('')

  const pick = async (fromCamera: boolean) => {
    setLocalError('')
    try {
      if (fromCamera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync()
        if (!permission.granted) {
          setLocalError('相机权限没开，可以从相册选，或到系统设置里打开。')
          return
        }
      }
      const result = await (fromCamera
        ? ImagePicker.launchCameraAsync({ quality: 0.8 })
        : ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 }))
      if (result.canceled) return
      onPicked(await prepareUpload(result.assets[0].uri))
    } catch {
      setLocalError('当前设备打不开相机，换成相册照片试试。')
    }
  }

  // 只吐两个文字操作、不带外层容器：调用方把它和「给我一点提示」并排放在一行里
  return (
    <Row style={{ gap: 22, flexWrap: 'wrap', alignItems: 'center' }}>
      <TextAction title="拍照作答" disabled={disabled} onPress={() => void pick(true)} />
      <TextAction title="从相册选" disabled={disabled} onPress={() => void pick(false)} />
      {!!localError && (
        <Label size={11} muted>
          {localError}
        </Label>
      )}
    </Row>
  )
}
