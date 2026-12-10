/** 仅供隔离 iOS 模拟器验证主 frame 原生桥，不作为产品入口。 */
import React from 'react';
import { registerRootComponent } from 'expo';
import { WebView } from 'react-native-webview';

const child = `<script>
try { window.webkit.messageHandlers.ReactNativeWebView.postMessage('child-attack'); } catch (error) {}
parent.postMessage('child-executed', '*');
<\/script>`;
const html = `<!doctype html><html><body><iframe sandbox="allow-scripts"></iframe><script>
window.addEventListener('message', function (event) {
  if (event.data === 'child-executed') {
    window.ReactNativeWebView.postMessage('child-executed');
  }
});
document.querySelector('iframe').srcdoc = ${JSON.stringify(child).replace(/</g, '\\u003c')};
setTimeout(function () { window.ReactNativeWebView.postMessage('main-control'); }, 1000);
</script></body></html>`;

function TestApp() {
  React.useEffect(() => {
    fetch('http://127.0.0.1:43127/event', { method: 'POST', body: 'app-started' }).catch(() => {});
  }, []);
  return React.createElement(WebView, {
    originWhitelist: ['*'],
    source: { html },
    nativeConfig: { props: { messagingMainFrameOnly: process.env.EXPO_PUBLIC_S23_BRIDGE_BASELINE !== '1' } },
    onMessage: (event) => {
      fetch('http://127.0.0.1:43127/event', {
        method: 'POST',
        body: event.nativeEvent.data,
      }).catch(() => {});
    },
  });
}

registerRootComponent(TestApp);
