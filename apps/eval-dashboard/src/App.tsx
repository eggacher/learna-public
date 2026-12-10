/** 评价报表单页原型：四层指标 + 历史快照曲线，全部为演示数据，未连接 EvalRun 表。 */
import { useMemo, useState } from "react";

/** 指标层：与调研文档四层一一对应。 */
type LayerKey = "INTAKE" | "RETRIEVAL" | "GENERATION" | "ONLINE";

interface MetricCard {
  key: string;
  label: string;
  unit: string;
  currentValue: string;
  /** 演示历史序列：正式版来自 EvalRun 快照或持续统计。 */
  history: number[];
  /** 是否越高越好；false 表示下降更好（如修改率、延迟）。 */
  higherIsBetter: boolean;
  /** 持续指标实时产生；快照指标离线评测才有。 */
  cadence: "持续" | "快照";
}

interface LayerSection {
  key: LayerKey;
  title: string;
  description: string;
  metrics: MetricCard[];
}

const LAYER_SECTIONS: LayerSection[] = [
  {
    key: "INTAKE",
    title: "录入层",
    description: "OCR + LLM 结构化抽取的质量：样张人工标注 + 确认页修改率（在线）。",
    metrics: [
      {
        key: "intake-accuracy",
        label: "抽取准确率",
        unit: "%",
        currentValue: "96.4",
        history: [91.0, 93.5, 95.2, 96.4],
        higherIsBetter: true,
        cadence: "快照",
      },
      {
        key: "intake-edit-rate",
        label: "确认页修改率",
        unit: "%",
        currentValue: "7.8",
        history: [18.2, 14.0, 10.5, 7.8],
        higherIsBetter: false,
        cadence: "持续",
      },
    ],
  },
  {
    key: "RETRIEVAL",
    title: "检索层",
    description: "golden QA 集离线评测（进门禁的确定性指标）；词表完备率必须 100%。",
    metrics: [
      {
        key: "recall-at-5",
        label: "Recall@5",
        unit: "",
        currentValue: "0.91",
        history: [0.78, 0.84, 0.88, 0.91],
        higherIsBetter: true,
        cadence: "快照",
      },
      {
        key: "mrr",
        label: "MRR",
        unit: "",
        currentValue: "0.86",
        history: [0.72, 0.79, 0.83, 0.86],
        higherIsBetter: true,
        cadence: "快照",
      },
      {
        key: "completeness",
        label: "词表完备率",
        unit: "%",
        currentValue: "100",
        history: [100, 100, 100, 100],
        higherIsBetter: true,
        cadence: "快照",
      },
    ],
  },
  {
    key: "GENERATION",
    title: "生成层",
    description: "解感能引用教辅作答的质量：LLM-as-judge 离线评审（RAGAS 定义）。",
    metrics: [
      {
        key: "faithfulness",
        label: "忠实度（1−幻觉率）",
        unit: "",
        currentValue: "0.94",
        history: [0.81, 0.87, 0.92, 0.94],
        higherIsBetter: true,
        cadence: "快照",
      },
      {
        key: "answer-relevance",
        label: "答案相关性",
        unit: "",
        currentValue: "0.89",
        history: [0.77, 0.83, 0.87, 0.89],
        higherIsBetter: true,
        cadence: "快照",
      },
    ],
  },
  {
    key: "ONLINE",
    title: "在线层",
    description: "真实使用信号：家长/孩子采纳与完成情况，评价最终有没有用。",
    metrics: [
      {
        key: "adoption-rate",
        label: "词表采纳率",
        unit: "%",
        currentValue: "88",
        history: [60, 72, 81, 88],
        higherIsBetter: true,
        cadence: "持续",
      },
      {
        key: "dictation-completion",
        label: "听写完成率",
        unit: "%",
        currentValue: "92",
        history: [70, 78, 88, 92],
        higherIsBetter: true,
        cadence: "持续",
      },
      {
        key: "p95-latency",
        label: "检索 P95",
        unit: "ms",
        currentValue: "410",
        history: [820, 650, 500, 410],
        higherIsBetter: false,
        cadence: "持续",
      },
    ],
  },
];

const SNAPSHOT_DATES = ["10-12", "10-19", "10-26", "11-02"];

/** 纯 SVG 折线：无图表库依赖，点数少（快照次数），首版足够。 */
function TrendChart({ metric }: { metric: MetricCard }) {
  const width = 260;
  const height = 72;
  const padding = 6;
  const points = useMemo(() => {
    const series = metric.history;
    const peak = Math.max(...series);
    const floor = Math.min(...series);
    const span = peak - floor || 1;
    return series.map((value, index) => {
      const x =
        padding +
        (index * (width - padding * 2)) / Math.max(series.length - 1, 1);
      const y =
        height -
        padding -
        ((value - floor) / span) * (height - padding * 2);
      return { x, y, value };
    });
  }, [metric.history]);
  const polyline = points.map((point) => `${point.x},${point.y}`).join(" ");
  const lastPoint = points[points.length - 1];
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${metric.label}趋势`}
    >
      <polyline
        points={polyline}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {points.map((point) => (
        <circle
          key={`${point.x}-${point.y}`}
          cx={point.x}
          cy={point.y}
          r="2.5"
          fill="currentColor"
        />
      ))}
      {lastPoint && (
        <circle
          cx={lastPoint.x}
          cy={lastPoint.y}
          r="4.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

function MetricCardView({ metric }: { metric: MetricCard }) {
  const trendDirection = metric.higherIsBetter ? "↑ 越高越好" : "↓ 越低越好";
  return (
    <article className="metric-card">
      <header>
        <span className="metric-label">{metric.label}</span>
        <span className={`cadence cadence-${metric.cadence === "持续" ? "live" : "snapshot"}`}>
          {metric.cadence}
        </span>
      </header>
      <div className="metric-value">
        <strong>{metric.currentValue}</strong>
        <span className="metric-unit">{metric.unit}</span>
      </div>
      <TrendChart metric={metric} />
      <footer>
        <span>{trendDirection}</span>
        <span>近 {metric.history.length} 次：{SNAPSHOT_DATES[metric.history.length - 1]} 最新</span>
      </footer>
    </article>
  );
}

export default function App() {
  const [activeLayer, setActiveLayer] = useState<LayerKey | "ALL">("ALL");
  const visibleSections =
    activeLayer === "ALL"
      ? LAYER_SECTIONS
      : LAYER_SECTIONS.filter((section) => section.key === activeLayer);
  return (
    <div className="page">
      <header className="page-header">
        <div className="brand">时习之 · 教辅 RAG 评价报表</div>
        <p className="page-note">
          交互原型 · 演示数据，未连接 EvalRun 表与统计服务；正式版快照来自离线评测，持续指标来自事件统计。
        </p>
        <nav className="layer-tabs">
          {(
            [
              ["ALL", "全部"],
              ["INTAKE", "录入层"],
              ["RETRIEVAL", "检索层"],
              ["GENERATION", "生成层"],
              ["ONLINE", "在线层"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              className={activeLayer === key ? "tab tab-active" : "tab"}
              onClick={() => setActiveLayer(key)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>
      {visibleSections.map((section) => (
        <section key={section.key} className="layer-section">
          <h2>{section.title}</h2>
          <p className="layer-desc">{section.description}</p>
          <div className="metric-grid">
            {section.metrics.map((metric) => (
              <MetricCardView key={metric.key} metric={metric} />
            ))}
          </div>
        </section>
      ))}
      <footer className="page-footer">
        评价体系定义借 RAGAS、实现为 TS 自研脚本；确定性指标进门禁，LLM 评审离线跑。见 docs/research/S13-RAG评价体系调研.md。
      </footer>
    </div>
  );
}
