/**
 * 知识点骨架的单元测试：树是分类的「选项表」，重复路径或同名节点会让模型随手挑一个，
 * 统计被拆散，且这类问题上线后很难靠肉眼发现。
 *
 * 计数断言对应 docs/research/2026-12-06-知识点树-第一批上线清单.json：
 * 首批只增节点、不改名不删除，现网 47 个 + 新增 75 个 = 122 个。
 */
import { describe, expect, it } from 'vitest'
import { KNOWLEDGE_POINT_SKELETON, knowledgePointPath } from '../src/mistakes/knowledge-point-skeleton'

/** 清单里的 75 个新增节点：任一条丢失都说明合入时漏了，单测要能拦住。 */
const BATCH_ONE_ADDED: Record<'MATH' | 'ENGLISH', string[]> = {
  MATH: [
    '因数与倍数',
    '用负数表示相反意义的量',
    '有理数的意义与分类',
    '实数与平方根、立方根',
    '二次根式',
    '科学记数法与近似数',
    '用字母表示数与代数式求值',
    '因式分解',
    '分式',
    '常见数量关系与估算',
    '等式的性质',
    '正比例的量',
    '二元一次方程组',
    '分式方程',
    '一元一次不等式与不等式组',
    '函数的概念',
    '反比例函数',
    '二次函数',
    '线段、射线、直线与角',
    '长度与面积单位',
    '三角形与四边形的认识',
    '长方形与正方形的面积',
    '三角形的三边关系与内角和',
    '体积、容积与单位换算',
    '圆柱与圆锥',
    '平移、旋转与轴对称',
    '方向、距离与有序数对',
    '比例尺',
    '几何体的认识',
    '线段与角的和差、尺规作图',
    '相交线与平行线',
    '三角形的外角与重要线段',
    '等腰三角形与直角三角形、勾股定理',
    '角平分线与线段垂直平分线',
    '矩形、菱形与正方形',
    '圆周角、切线与弧长扇形',
    '定义、命题与证明',
    '展开图与三视图',
    '锐角三角函数',
    '平面直角坐标系',
    '图形运动与坐标',
    '数据的收集与条形统计图',
    '平均数',
    '折线与扇形统计图',
    '随机抽样与用样本估计总体',
    '中位数、众数与方差',
    '频数分布直方图',
    '随机现象与可能性',
    '用列表、树状图求概率',
    '多边形与圆的初步认识',
  ],
  ENGLISH: [
    '字母与拼读规则',
    '元音音素',
    '辅音音素',
    '音标',
    '重音、意群与语调',
    '构词法',
    '词义辨析',
    '人称代词与物主代词',
    '指示代词、不定代词与反身代词',
    '数词',
    '冠词',
    '连词',
    '形容词与副词',
    '动词的种类：系动词、助动词、情态动词',
    '一般将来时',
    '过去进行时',
    '被动语态',
    '存现句 there be',
    '并列复合句',
    '状语从句',
    '条件状语从句',
    '动词的 -ing 与 -ed 形式',
    '听力',
    '口语',
    '阅读',
  ],
}

describe('知识点骨架', () => {
  it('路径唯一：同一路径不能出现两次', () => {
    const paths = KNOWLEDGE_POINT_SKELETON.map((node) => knowledgePointPath(node))
    const duplicated = paths.filter((path, order) => paths.indexOf(path) !== order)
    expect(duplicated).toEqual([])
  })

  it('同学科内不出现同名知识点：分类清单里同名两项会被模型随手挑一个', () => {
    const seen = new Set<string>()
    const duplicated: string[] = []
    for (const node of KNOWLEDGE_POINT_SKELETON) {
      const key = `${node.subject}/${node.label}`
      if (seen.has(key)) {
        duplicated.push(key)
      }
      seen.add(key)
    }
    expect(duplicated).toEqual([])
  })

  it('年级段不能为空，且只含约定的两个值', () => {
    const allowed = new Set(['PRIMARY_3_6', 'JUNIOR_7_9'])
    for (const node of KNOWLEDGE_POINT_SKELETON) {
      expect(node.gradeBands.length).toBeGreaterThan(0)
      for (const band of node.gradeBands) {
        expect(allowed.has(band)).toBe(true)
      }
    }
  })

  it('第一批新增节点全部在树上，且总数与清单一致', () => {

    for (const [subject, labels] of Object.entries(BATCH_ONE_ADDED)) {
      const present = new Set(
        KNOWLEDGE_POINT_SKELETON.filter((node) => node.subject === subject).map((node) => node.label),
      )
      const missing = labels.filter((label) => !present.has(label))
      expect(missing, `${subject} 缺少节点`).toEqual([])
    }
    expect(KNOWLEDGE_POINT_SKELETON.filter((node) => node.subject === 'MATH')).toHaveLength(82)
    expect(KNOWLEDGE_POINT_SKELETON.filter((node) => node.subject === 'ENGLISH')).toHaveLength(40)
    // 语文同批加入：批改不做语文，它的错题只走拍题入口
    expect(KNOWLEDGE_POINT_SKELETON.filter((node) => node.subject === 'CHINESE')).toHaveLength(22)
    expect(KNOWLEDGE_POINT_SKELETON).toHaveLength(144)
  })

  it('现网原有节点仍在：第一批只增不改名不删除', () => {
    // 这些是错题外键与学情/复习名称副本正在引用的节点，被改名或删除会让历史对不上。
    const inherited = [
      ['MATH', '数与代数', '四则混合运算', '运算顺序'],
      ['MATH', '数与代数', '有理数', '绝对值'],
      ['MATH', '数与代数', '一元一次方程', '解一元一次方程'],
      ['MATH', '图形与几何', '立体图形', '长方体与正方体体积'],
      ['MATH', '应用题', '行程问题', '相遇与追及'],
      ['ENGLISH', '语法', '词法', '名词单复数'],
      ['ENGLISH', '语法', '时态', '一般现在时'],
      ['ENGLISH', '写作', '篇章', '书面表达'],
    ]
    const paths = new Set(KNOWLEDGE_POINT_SKELETON.map((node) => knowledgePointPath(node)))
    for (const [subject, category, topic, label] of inherited) {
      expect(paths.has(`${subject}/${category}/${topic}/${label}`), `${label} 被改动`).toBe(true)
    }
  })
})
