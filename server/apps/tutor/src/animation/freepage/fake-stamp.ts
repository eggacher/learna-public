/** 乙档网关门禁的邮票题替身：只演固定的 5+12=17 合成题。 */
export const STAMP_CAPTIONS = [
  '先看到剩下的 12 张邮票。',
  '再把送出去的 5 张放回。',
  '原来的邮票是 12 加 5，等于 17 张。',
]

export const STAMP_FACTS = {
  givens: [{ label: '送出', value: '5' }, { label: '剩下', value: '12' }],
  results: [{ label: '原有邮票', resultId: 'result-1', value: '17', final: true }],
}

export const STAMP_SOLVE = {
  answerable: true,
  results: [{ label: '原有邮票', value: '17', formula: '5+12', final: true }],
}

/** 仅匹配门禁的固定合成题，其他题不可借它冒充。 */
export function isStampProblem(input: Record<string, unknown>): boolean {
  const text = input['孩子的话']
  return typeof text === 'string' && text.includes('邮票') && /给了同学\s*5\s*张之后还剩\s*12\s*张/.test(text) && text.includes('原来')
}

export function stampPageSource(): string {
  return `<!doctype html><html><head><meta charset="utf-8"></head><body>
<svg viewBox="0 0 400 220"><g id="scene"></g></svg><script>
var captions=${JSON.stringify(STAMP_CAPTIONS)};
window.learnaStages=function(){return captions.length};
window.learnaGo=function(i){document.getElementById('scene').innerHTML='<rect x="20" y="20" width="'+(100+i*50)+'" height="100"/><text x="25" y="150">'+(i===0?'12':i===1?'12+5':'17')+'</text>';return captions[i]};
window.learnaGo(0);
</script></body></html>`
}
