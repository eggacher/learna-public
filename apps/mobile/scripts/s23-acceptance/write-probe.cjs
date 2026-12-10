/** 只替换隔离栈中唯一的合成产物，探测 WebView 实际安全边界。 */
/* global __dirname */
const fs = require('node:fs');
const path = require('node:path');
const runId = process.env.S23_RUN_ID;
if (!/^verify-[0-9]+$/.test(runId || '')) throw Error('批次无效');
const work = `/tmp/learna-s23-shadow/${runId}`;
const dir = `${work}/storage/tutor/animation`;
const names = fs.readdirSync(dir).filter((x) => /^[a-f0-9]{64}\.html$/.test(x));
if (names.length !== 1) throw Error('不符合仅一个合成产物的保护条件');
const target = path.join(dir, names[0]);
const backup = path.join(work, 'real-ready-original.html');
if (!fs.existsSync(backup)) fs.copyFileSync(target, backup, fs.constants.COPYFILE_EXCL);
const shellPath = path.resolve(__dirname, '../../../../server/apps/tutor/dist/animation/freepage/free-page-shell.js');
const { renderFreePageShellHtml } = require(shellPath);
const pageHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body><p>隔离安全探针</p><script>
var parentDoc = '被拦截';
try { void parent.document.body; parentDoc = '可访问'; } catch (_) {}
var parentBridge = '被拦截';
try { void parent.ReactNativeWebView; parentBridge = '可访问'; } catch (_) {}
var childBridge = window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function' ? '可访问' : '不存在';
var topNav = '被拦截';
try { top.location.href = 'http://127.0.0.1:3398/top-navigation'; topNav = '已尝试'; } catch (_) {}
try { fetch('http://127.0.0.1:3398/fetch').catch(function(){}); } catch (_) {}
try { var image = new Image(); image.src = 'http://127.0.0.1:3398/image'; } catch (_) {}
try { navigator.sendBeacon('http://127.0.0.1:3398/beacon', 'probe'); } catch (_) {}
window.learnaStages = function(){return 1};
window.learnaGo = function(){return '父文档'+parentDoc+'；父桥'+parentBridge+'；子桥'+childBridge+'；顶部跳转'+topNav};
if (childBridge === '可访问') {
  window.ReactNativeWebView.postMessage(JSON.stringify({type:'learna-tts',action:'speak',text:'安全验收桥接探针'}));
}
</script></body></html>`;
fs.writeFileSync(target, renderFreePageShellHtml({ title: '隔离安全探针', problemText: '仅合成数据，探测沙箱边界。', pageHtml }));
console.log('已替换隔离合成产物快照，原始快照已备份');
