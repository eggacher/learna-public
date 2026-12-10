/**
 * 知识点骨架树（D2/D3 拍板）：预置课标节点，分类只允许挂到已有节点。
 *
 * 层级固定「学科 → 大类 → 主题 → 知识点」；一份树 + 节点标适用年级段，
 * 不为每个年级建独立树。同一知识点若在小学与初中都出现，就共享同一节点。
 *
 * 说明：这是首版骨架，覆盖数学/英语高频知识点；扩充节点属于内容维护，
 * 不引入「模型随意造同义词」。模型认不出时按分类失败处理，不硬造节点。
 *
 * 2026-12-06 第一批补充（75 个）：按《义务教育课程标准（2022 年版）》并以七年级上册
 * 教材目录核对，只增节点、不改名不删除——现网节点已被错题外键与学情/复习的名称副本引用。
 * 清单见 docs/research/2026-12-06-知识点树-第一批上线清单.json。
 * 语文 22 个节点同批加入：语文只走拍题/教辅入口（批改不做语文），错因来自 AI 推断。
 */
import type { GradeBand, MistakeSubject } from '@learna/contracts'

export interface SkeletonNode {
  subject: MistakeSubject
  category: string
  topic: string
  label: string
  gradeBands: GradeBand[]
}

const PRIMARY: GradeBand[] = ['PRIMARY_3_6']
const JUNIOR: GradeBand[] = ['JUNIOR_7_9']
const BOTH: GradeBand[] = ['PRIMARY_3_6', 'JUNIOR_7_9']

export const KNOWLEDGE_POINT_SKELETON: SkeletonNode[] = [
  // --- 数学：数与代数 ---
  { subject: 'MATH', category: '数与代数', topic: '整数运算', label: '多位数的乘法', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '整数运算', label: '除数是两位数的除法', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '四则混合运算', label: '运算顺序', gradeBands: BOTH },
  { subject: 'MATH', category: '数与代数', topic: '四则混合运算', label: '乘法分配律', gradeBands: BOTH },
  { subject: 'MATH', category: '数与代数', topic: '分数', label: '同分母分数加减法', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '分数', label: '异分母分数加减法', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '分数', label: '分数乘法', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '分数', label: '分数除法', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '小数', label: '小数加减法', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '小数', label: '小数乘法', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '百分数', label: '百分数与分数互化', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '有理数', label: '绝对值', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '有理数', label: '绝对值的实际应用', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '有理数', label: '有理数加减法', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '有理数', label: '有理数乘除法', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '整式', label: '整式加减', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '整式', label: '幂的运算', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '一元一次方程', label: '解一元一次方程', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '一元二次方程', label: '解一元二次方程', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '比与比例', label: '比例的应用', gradeBands: PRIMARY },

  // --- 数学：图形与几何 ---
  { subject: 'MATH', category: '图形与几何', topic: '平面图形', label: '长方形与正方形的周长', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '平面图形', label: '三角形面积', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '平面图形', label: '圆的周长与面积', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '立体图形', label: '长方体与正方体体积', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '三角形', label: '全等三角形判定', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '三角形', label: '相似三角形判定', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '圆', label: '垂径定理', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '四边形', label: '平行四边形性质与判定', gradeBands: JUNIOR },

  // --- 数学：应用题 ---
  { subject: 'MATH', category: '应用题', topic: '行程问题', label: '相遇与追及', gradeBands: BOTH },
  { subject: 'MATH', category: '应用题', topic: '工程问题', label: '工作效率', gradeBands: BOTH },
  { subject: 'MATH', category: '应用题', topic: '浓度问题', label: '溶液浓度', gradeBands: PRIMARY },
  { subject: 'MATH', category: '应用题', topic: '函数应用', label: '一次函数建模', gradeBands: JUNIOR },

  // --- 数学：课标重建第一批补充（2026-12-06） ---
  // 数与代数 · 整数运算
  { subject: 'MATH', category: '数与代数', topic: '整数运算', label: '因数与倍数', gradeBands: PRIMARY },

  // 数与代数 · 有理数
  { subject: 'MATH', category: '数与代数', topic: '有理数', label: '用负数表示相反意义的量', gradeBands: PRIMARY },

  // 数与代数 · 数与式
  { subject: 'MATH', category: '数与代数', topic: '数与式', label: '有理数的意义与分类', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '数与式', label: '实数与平方根、立方根', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '数与式', label: '二次根式', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '数与式', label: '科学记数法与近似数', gradeBands: JUNIOR },

  // 数与代数 · 整式
  { subject: 'MATH', category: '数与代数', topic: '整式', label: '用字母表示数与代数式求值', gradeBands: BOTH },

  // 数与代数 · 数与式
  { subject: 'MATH', category: '数与代数', topic: '数与式', label: '因式分解', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '数与式', label: '分式', gradeBands: JUNIOR },

  // 数与代数 · 数量关系
  { subject: 'MATH', category: '数与代数', topic: '数量关系', label: '常见数量关系与估算', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '数量关系', label: '等式的性质', gradeBands: PRIMARY },
  { subject: 'MATH', category: '数与代数', topic: '数量关系', label: '正比例的量', gradeBands: PRIMARY },

  // 数与代数 · 方程与不等式
  { subject: 'MATH', category: '数与代数', topic: '方程与不等式', label: '二元一次方程组', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '方程与不等式', label: '分式方程', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '方程与不等式', label: '一元一次不等式与不等式组', gradeBands: JUNIOR },

  // 数与代数 · 函数
  { subject: 'MATH', category: '数与代数', topic: '函数', label: '函数的概念', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '函数', label: '反比例函数', gradeBands: JUNIOR },
  { subject: 'MATH', category: '数与代数', topic: '函数', label: '二次函数', gradeBands: JUNIOR },

  // 图形与几何 · 平面图形
  { subject: 'MATH', category: '图形与几何', topic: '平面图形', label: '线段、射线、直线与角', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '平面图形', label: '长度与面积单位', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '平面图形', label: '三角形与四边形的认识', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '平面图形', label: '长方形与正方形的面积', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '平面图形', label: '三角形的三边关系与内角和', gradeBands: PRIMARY },

  // 图形与几何 · 立体图形
  { subject: 'MATH', category: '图形与几何', topic: '立体图形', label: '体积、容积与单位换算', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '立体图形', label: '圆柱与圆锥', gradeBands: PRIMARY },

  // 图形与几何 · 图形的位置与运动
  { subject: 'MATH', category: '图形与几何', topic: '图形的位置与运动', label: '平移、旋转与轴对称', gradeBands: BOTH },
  { subject: 'MATH', category: '图形与几何', topic: '图形的位置与运动', label: '方向、距离与有序数对', gradeBands: PRIMARY },
  { subject: 'MATH', category: '图形与几何', topic: '图形的位置与运动', label: '比例尺', gradeBands: PRIMARY },

  // 图形与几何 · 图形的性质
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '几何体的认识', gradeBands: BOTH },
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '线段与角的和差、尺规作图', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '相交线与平行线', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '三角形的外角与重要线段', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '等腰三角形与直角三角形、勾股定理', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '角平分线与线段垂直平分线', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '矩形、菱形与正方形', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '圆周角、切线与弧长扇形', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '定义、命题与证明', gradeBands: JUNIOR },

  // 图形与几何 · 图形的变化
  { subject: 'MATH', category: '图形与几何', topic: '图形的变化', label: '展开图与三视图', gradeBands: BOTH },
  { subject: 'MATH', category: '图形与几何', topic: '图形的变化', label: '锐角三角函数', gradeBands: JUNIOR },

  // 图形与几何 · 图形与坐标
  { subject: 'MATH', category: '图形与几何', topic: '图形与坐标', label: '平面直角坐标系', gradeBands: JUNIOR },
  { subject: 'MATH', category: '图形与几何', topic: '图形与坐标', label: '图形运动与坐标', gradeBands: JUNIOR },

  // 统计与概率 · 数据的收集、整理与表达
  { subject: 'MATH', category: '统计与概率', topic: '数据的收集、整理与表达', label: '数据的收集与条形统计图', gradeBands: PRIMARY },
  { subject: 'MATH', category: '统计与概率', topic: '数据的收集、整理与表达', label: '平均数', gradeBands: BOTH },
  { subject: 'MATH', category: '统计与概率', topic: '数据的收集、整理与表达', label: '折线与扇形统计图', gradeBands: BOTH },

  // 统计与概率 · 抽样与数据分析
  { subject: 'MATH', category: '统计与概率', topic: '抽样与数据分析', label: '随机抽样与用样本估计总体', gradeBands: JUNIOR },
  { subject: 'MATH', category: '统计与概率', topic: '抽样与数据分析', label: '中位数、众数与方差', gradeBands: JUNIOR },
  { subject: 'MATH', category: '统计与概率', topic: '抽样与数据分析', label: '频数分布直方图', gradeBands: JUNIOR },

  // 统计与概率 · 随机现象与概率
  { subject: 'MATH', category: '统计与概率', topic: '随机现象与概率', label: '随机现象与可能性', gradeBands: PRIMARY },
  { subject: 'MATH', category: '统计与概率', topic: '随机现象与概率', label: '用列表、树状图求概率', gradeBands: JUNIOR },

  // 图形与几何 · 图形的性质
  { subject: 'MATH', category: '图形与几何', topic: '图形的性质', label: '多边形与圆的初步认识', gradeBands: JUNIOR },

  // --- 英语：语法 ---
  { subject: 'ENGLISH', category: '语法', topic: '时态', label: '一般现在时', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '时态', label: '现在进行时', gradeBands: PRIMARY },
  { subject: 'ENGLISH', category: '语法', topic: '时态', label: '一般过去时', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '时态', label: '现在完成时', gradeBands: JUNIOR },
  { subject: 'ENGLISH', category: '语法', topic: '时态', label: '宾语从句时态呼应', gradeBands: JUNIOR },
  { subject: 'ENGLISH', category: '语法', topic: '从句', label: '定语从句', gradeBands: JUNIOR },
  { subject: 'ENGLISH', category: '语法', topic: '非谓语', label: '动名词与不定式', gradeBands: JUNIOR },
  { subject: 'ENGLISH', category: '语法', topic: '一致关系', label: '主谓一致', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '名词单复数', gradeBands: PRIMARY },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '形容词与副词比较级', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '介词用法', gradeBands: BOTH },

  // --- 英语：词汇与写作 ---
  { subject: 'ENGLISH', category: '词汇', topic: '拼写', label: '常用单词拼写', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '词汇', topic: '搭配', label: '固定搭配与短语', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '写作', topic: '句子', label: '句子结构与改错', gradeBands: JUNIOR },
  { subject: 'ENGLISH', category: '写作', topic: '篇章', label: '书面表达', gradeBands: JUNIOR },

  // --- 英语：课标重建第一批补充（2026-12-06） ---
  // 语音 · 基本读音
  { subject: 'ENGLISH', category: '语音', topic: '基本读音', label: '字母与拼读规则', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语音', topic: '基本读音', label: '元音音素', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语音', topic: '基本读音', label: '辅音音素', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语音', topic: '基本读音', label: '音标', gradeBands: JUNIOR },

  // 语音 · 重音与语调
  { subject: 'ENGLISH', category: '语音', topic: '重音与语调', label: '重音、意群与语调', gradeBands: BOTH },

  // 词汇 · 拼写与构词
  { subject: 'ENGLISH', category: '词汇', topic: '拼写与构词', label: '构词法', gradeBands: JUNIOR },

  // 词汇 · 词义与搭配
  { subject: 'ENGLISH', category: '词汇', topic: '词义与搭配', label: '词义辨析', gradeBands: BOTH },

  // 语法 · 词法
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '人称代词与物主代词', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '指示代词、不定代词与反身代词', gradeBands: JUNIOR },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '数词', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '冠词', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '连词', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '形容词与副词', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '词法', label: '动词的种类：系动词、助动词、情态动词', gradeBands: JUNIOR },

  // 语法 · 时态
  { subject: 'ENGLISH', category: '语法', topic: '时态', label: '一般将来时', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语法', topic: '时态', label: '过去进行时', gradeBands: JUNIOR },

  // 语法 · 语态
  { subject: 'ENGLISH', category: '语法', topic: '语态', label: '被动语态', gradeBands: JUNIOR },

  // 语法 · 句法
  { subject: 'ENGLISH', category: '语法', topic: '句法', label: '存现句 there be', gradeBands: JUNIOR },
  { subject: 'ENGLISH', category: '语法', topic: '句法', label: '并列复合句', gradeBands: JUNIOR },

  // 语法 · 从句
  { subject: 'ENGLISH', category: '语法', topic: '从句', label: '状语从句', gradeBands: JUNIOR },
  { subject: 'ENGLISH', category: '语法', topic: '从句', label: '条件状语从句', gradeBands: JUNIOR },

  // 语法 · 非谓语
  { subject: 'ENGLISH', category: '语法', topic: '非谓语', label: '动词的 -ing 与 -ed 形式', gradeBands: JUNIOR },

  // 语言技能 · 听、说、读、写
  { subject: 'ENGLISH', category: '语言技能', topic: '听、说、读、写', label: '听力', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语言技能', topic: '听、说、读、写', label: '口语', gradeBands: BOTH },
  { subject: 'ENGLISH', category: '语言技能', topic: '听、说、读、写', label: '阅读', gradeBands: BOTH },

  // --- 语文：课标重建（2026-12-06） ---
  // 识字与写字 · 字词
  { subject: 'CHINESE', category: '识字与写字', topic: '字词', label: '字音与字形', gradeBands: BOTH },
  { subject: 'CHINESE', category: '识字与写字', topic: '字词', label: '词语的理解与运用', gradeBands: BOTH },

  // 阅读与鉴赏 · 古诗文
  { subject: 'CHINESE', category: '阅读与鉴赏', topic: '古诗文', label: '古诗文默写', gradeBands: BOTH },
  { subject: 'CHINESE', category: '阅读与鉴赏', topic: '古诗文', label: '古代诗词诵读', gradeBands: JUNIOR },
  { subject: 'CHINESE', category: '阅读与鉴赏', topic: '古诗文', label: '文言文阅读', gradeBands: JUNIOR },

  // 阅读与鉴赏 · 现代文阅读
  { subject: 'CHINESE', category: '阅读与鉴赏', topic: '现代文阅读', label: '记叙文阅读', gradeBands: BOTH },
  { subject: 'CHINESE', category: '阅读与鉴赏', topic: '现代文阅读', label: '说明性文章阅读', gradeBands: BOTH },
  { subject: 'CHINESE', category: '阅读与鉴赏', topic: '现代文阅读', label: '议论文阅读', gradeBands: JUNIOR },
  { subject: 'CHINESE', category: '阅读与鉴赏', topic: '现代文阅读', label: '非连续性文本阅读', gradeBands: BOTH },

  // 阅读与鉴赏 · 整本书阅读
  { subject: 'CHINESE', category: '阅读与鉴赏', topic: '整本书阅读', label: '名著阅读', gradeBands: BOTH },

  // 表达与交流 · 语言知识
  { subject: 'CHINESE', category: '表达与交流', topic: '语言知识', label: '词类、短语与句子成分', gradeBands: BOTH },
  { subject: 'CHINESE', category: '表达与交流', topic: '语言知识', label: '复句的类型', gradeBands: JUNIOR },
  { subject: 'CHINESE', category: '表达与交流', topic: '语言知识', label: '修辞手法', gradeBands: BOTH },
  { subject: 'CHINESE', category: '表达与交流', topic: '语言知识', label: '标点符号', gradeBands: BOTH },
  { subject: 'CHINESE', category: '表达与交流', topic: '语言知识', label: '病句修改与句子仿写', gradeBands: BOTH },

  // 表达与交流 · 写作
  { subject: 'CHINESE', category: '表达与交流', topic: '写作', label: '记叙文写作：观察与记事', gradeBands: BOTH },
  { subject: 'CHINESE', category: '表达与交流', topic: '写作', label: '记叙文写作：突出中心', gradeBands: BOTH },
  { subject: 'CHINESE', category: '表达与交流', topic: '写作', label: '记叙文写作：联想和想象', gradeBands: BOTH },
  { subject: 'CHINESE', category: '表达与交流', topic: '写作', label: '说明类写作', gradeBands: BOTH },
  { subject: 'CHINESE', category: '表达与交流', topic: '写作', label: '议论文写作', gradeBands: JUNIOR },
  { subject: 'CHINESE', category: '表达与交流', topic: '写作', label: '应用文写作', gradeBands: BOTH },

  // 表达与交流 · 口语交际
  { subject: 'CHINESE', category: '表达与交流', topic: '口语交际', label: '口语交际与综合性学习', gradeBands: BOTH },
]

/** 规范化路径：唯一索引与「优先复用已有节点」的精确匹配都依赖它。 */
export function knowledgePointPath(node: {
  subject: string
  category: string
  topic: string
  label: string
}): string {
  return [node.subject, node.category, node.topic, node.label]
    .map((segment) => segment.trim())
    .join('/')
}
