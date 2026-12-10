/**
 * 报表页（S13 E 步 + S32 解惑区块）：只读单页。指标卡 + EvalRun 历史表。
 * 「指标缺失」显示「暂无数据」而非 0；端点不可达显示错误横幅，不静默。
 * 页面不鉴权、绑内网，所以只放聚合数字，不出现孩子的对话原文（S32 拍板 3）。
 */
import { useEffect, useState } from 'react'
import { fetchDictationCards, fetchDictationStats, fetchEvalRuns, fetchOnlineStats, fetchTutorQuality } from './api'
import type { DictationCards, DictationStats, EvalRun, OnlineStats, QualityRate, TutorQuality } from './api'

interface MetricCardProps {
  title: string
  value: string
  detail: string
}

function MetricCard({ title, value, detail }: MetricCardProps) {
  return (
    <div className="card">
      <div className="card-title">{title}</div>
      <div className="card-value">{value}</div>
      <div className="card-detail">{detail}</div>
    </div>
  )
}

function ratio(value: number | null | undefined): string {
  return typeof value === 'number' ? `${(value * 100).toFixed(1)}%` : '暂无数据'
}

/** 比例卡的明细：分子/分母 + 近 30 天比例，样本量摆出来，别让 1/1 看起来像 100% 的结论。 */
function rateDetail(total: QualityRate | undefined, recent: QualityRate | undefined, unit: string): string {
  return `${total?.numerator ?? 0} / ${total?.denominator ?? 0} ${unit}（近 30 天 ${ratio(recent?.ratio)}）`
}

function runValue(run: EvalRun | undefined, key: string): string {
  const value = run?.metrics[key]
  return typeof value === 'number' ? value.toFixed(4) : '暂无数据'
}

export default function App() {
  const [retrieval, setRetrieval] = useState<EvalRun[]>([])
  const [generation, setGeneration] = useState<EvalRun[]>([])
  const [online, setOnline] = useState<OnlineStats | null>(null)
  const [dictation, setDictation] = useState<DictationStats | null>(null)
  const [cards, setCards] = useState<DictationCards | null>(null)
  const [tutorClassify, setTutorClassify] = useState<EvalRun[]>([])
  const [tutor, setTutor] = useState<TutorQuality | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const [retrievalRuns, generationRuns, classifyRuns, onlineStats, dictationStats, dictationCards, tutorQuality] = await Promise.all([
          fetchEvalRuns('RETRIEVAL'),
          fetchEvalRuns('GENERATION'),
          fetchEvalRuns('TUTOR_CLASSIFY'),
          fetchOnlineStats(),
          fetchDictationStats(),
          fetchDictationCards(),
          fetchTutorQuality(),
        ])
        setRetrieval(retrievalRuns.runs)
        setGeneration(generationRuns.runs)
        setOnline(onlineStats)
        setDictation(dictationStats)
        setCards(dictationCards)
        setTutorClassify(classifyRuns.runs)
        setTutor(tutorQuality)
        setError(null)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '服务不可达')
      }
    })()
  }, [])

  const latestRetrieval = retrieval[0]
  const latestGeneration = generation[0]
  const latestClassify = tutorClassify[0]
  // 采纳率 = 听写任务数 / 词表卡片展示数（跨服务两端点合并计算）
  const adoption =
    cards && dictation && cards.cardsShown > 0 ? (dictation.total / cards.cardsShown).toFixed(4) : null

  return (
    <div className="page">
      <h1>教辅检索质量报表</h1>
      {error && <div className="banner">服务不可达：{error}</div>}

      <section className="grid">
        <MetricCard
          title="检索层 · Recall@5"
          value={runValue(latestRetrieval, 'recall_at_5')}
          detail={`golden ${String(latestRetrieval?.metrics.cases ?? '—')} 条 · ${latestRetrieval?.goldenSetVersion ?? '无快照'}`}
        />
        <MetricCard title="检索层 · MRR" value={runValue(latestRetrieval, 'mrr')} detail="期望板块首位的平均倒数排名" />
        <MetricCard
          title="生成层 · 忠实度"
          value={runValue(latestGeneration, 'faithfulness')}
          detail={`LLM 评审（${String(latestGeneration?.metrics.model ?? '未跑')}）`}
        />
        <MetricCard title="生成层 · 相关性" value={runValue(latestGeneration, 'relevance')} detail="检索证据能否回答问题" />
        <MetricCard
          title="确认页修改率"
          value={ratio(online?.draftEditedRatio)}
          detail={`已确认 ${online?.confirmedTotal ?? 0} 份 · 改过 ${online?.draftEditedTotal ?? 0} 份（近 30 天 ${ratio(online?.recent.draftEditedRatio)}）`}
        />
        <MetricCard
          title="听写完成率"
          value={ratio(dictation?.completionRatio)}
          detail={`建成 ${dictation?.total ?? 0} 次 · 完成 ${dictation?.done ?? 0} 次（近 30 天 ${ratio(dictation?.recent.completionRatio)}）`}
        />
        <MetricCard
          title="词表采纳率（粗略）"
          value={adoption ?? '暂无数据'}
          detail={`卡片展示 ${cards?.cardsShown ?? 0} 次 · 听写任务 ${dictation?.total ?? 0} 次（任务不记来源卡片，含非对话建的听写）`}
        />
      </section>

      <h2>解惑（小书童）</h2>
      <section className="grid">
        <MetricCard
          title="讲解失败率"
          value={ratio(tutor?.total.explanationFailure.ratio)}
          detail={rateDetail(tutor?.total.explanationFailure, tutor?.recent.explanationFailure, '次引导后点了「还是不会」')}
        />
        <MetricCard
          title="澄清率"
          value={ratio(tutor?.total.clarification.ratio)}
          detail={rateDetail(tutor?.total.clarification, tutor?.recent.clarification, '条回应用追问或候选卡代替回答')}
        />
        <MetricCard
          title="回复失败率"
          value={ratio(tutor?.total.replyFailure.ratio)}
          detail={rateDetail(tutor?.total.replyFailure, tutor?.recent.replyFailure, '条消息最终没生成出回应')}
        />
        <MetricCard
          title="会话工具执行率"
          value={ratio(tutor?.total.toolExecution.ratio)}
          detail={`${rateDetail(tutor?.total.toolExecution, tutor?.recent.toolExecution, '次提议出了卡')} · ${
            Object.entries(tutor?.total.toolOutcomes ?? {}).map(([outcome, times]) => `${outcome} ${times}`).join(' / ') || '暂无提议'
          }`}
        />
        <MetricCard
          title="分类 · 意图准确率"
          value={runValue(latestClassify, 'intent_accuracy')}
          detail={`golden ${String(latestClassify?.metrics.cases ?? '—')} 条 · ${String(latestClassify?.metrics.model ?? '未跑')}`}
        />
        <MetricCard
          title="分类 · 重度情绪召回"
          value={runValue(latestClassify, 'severe_recall')}
          detail="要求 1.0000：漏判一次就是安全事故"
        />
      </section>
      <p className="empty">
        统计只含 S32 上线后带决策记录的回应：{tutor?.total.tracedReplies ?? 0} 条（讲解失败率、回复失败率含历史消息）
      </p>

      <section>
        <h2>评测快照历史</h2>
        <table>
          <thead>
            <tr>
              <th>时间</th>
              <th>层</th>
              <th>指标</th>
              <th>golden 版本</th>
            </tr>
          </thead>
          <tbody>
            {[...retrieval, ...generation, ...tutorClassify].map((run) => (
              <tr key={run.id}>
                <td>{new Date(run.createdAt).toLocaleString('zh-CN')}</td>
                <td>{run.layer}</td>
                <td>
                  {Object.entries(run.metrics)
                    .map(([key, value]) => `${key}=${typeof value === 'number' ? value.toFixed(4) : value}`)
                    .join(' · ')}
                </td>
                <td>{run.goldenSetVersion ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {retrieval.length + generation.length + tutorClassify.length === 0 && (
          <p className="empty">还没有评测快照（跑 E1/E2 评测或分类评测后出现）</p>
        )}
      </section>
    </div>
  )
}
