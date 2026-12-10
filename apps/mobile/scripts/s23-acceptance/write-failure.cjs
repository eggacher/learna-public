/** 将隔离合成快照替换成运行时故障或握手超时夹具，不改数据库或真实产物。 */
/* global __dirname */
const fs = require('node:fs');
const path = require('node:path');
const runId = process.env.S23_RUN_ID;
const mode = process.argv[2];
if (!/^verify-[0-9]+$/.test(runId || '') || !['runtime', 'timeout'].includes(mode)) throw Error('输入无效');
const work = `/tmp/learna-s23-shadow/${runId}`;
if (!fs.existsSync(`${work}/real-ready-original.html`)) throw Error('原始合成快照未备份');
const dir = `${work}/storage/tutor/animation`;
const names = fs.readdirSync(dir).filter((x) => /^[a-f0-9]{64}\.html$/.test(x));
if (names.length !== 1) throw Error('不符合仅一个合成产物的保护条件');
const shellPath = path.resolve(__dirname, '../../../../server/apps/tutor/dist/animation/freepage/free-page-shell.js');
const { renderFreePageShellHtml } = require(shellPath);
const body = mode === 'runtime'
  ? 'window.learnaStages=function(){throw new Error("合成运行时故障")};'
  : 'var originalAdd=window.addEventListener.bind(window);window.addEventListener=function(type,fn,opts){if(type!=="load")originalAdd(type,fn,opts)};window.learnaStages=function(){return 1};';
const pageHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body><p>隔离故障夹具</p><script>${body}</script></body></html>`;
fs.writeFileSync(path.join(dir, names[0]), renderFreePageShellHtml({title:'隔离故障夹具',problemText:'仅合成数据，验证失败回退。',pageHtml}));
console.log(`已写入隔离故障夹具：${mode}`);
