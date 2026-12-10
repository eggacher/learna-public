/** 仅在可确认动画原生桥已补丁时声明能力；声明不是设备身份认证。 */
import Constants, { ExecutionEnvironment } from 'expo-constants'
import { Platform, UIManager } from 'react-native'

export function safeAnimationBridgeHeaders(): Record<string, string> {
  // Expo Go 使用自己的原生 WebView，项目里的补丁不能确保存在。
  if ((Platform.OS !== 'android' && Platform.OS !== 'ios') || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return {}
  }
  try {
    const manager: unknown = UIManager.getViewManagerConfig('RNCWebView')
    if (typeof manager !== 'object' || manager === null || !('NativeProps' in manager)) {
      return {}
    }
    const nativeProperties = manager.NativeProps
    if (typeof nativeProperties !== 'object' || nativeProperties === null || !Object.prototype.hasOwnProperty.call(nativeProperties, 'messagingMainFrameOnly')) {
      return {}
    }
    return { 'x-learna-animation-capability': 'native-main-frame-v1' }
  } catch {
    // 未知架构、未注册的原生组件或检查异常均不声明能力。
    return {}
  }
}
