/**
 * 替身道的题面记号（S34，门禁集成用例用）：题面里带上哪个记号，替身就演哪条失败路径。
 *
 * 门禁栈只有一个进程、一套旋钮，靠记号才能在同一个栈里走到「算不出」「没能算对」这几条路，
 * 不必重启栈切旋钮。真实道不认这些记号。记号只是给集成用例「点戏」用的，
 * 用词要避开分档替身的关键词（情绪、闲聊、听写、查资料），免得题面先被分到别的意图上。
 */
export const FAKE_UNSOLVABLE_MARK = '替身记号算不出'
export const FAKE_SOLVE_MISMATCH_MARK = '替身记号算不对'
export const FAKE_PAGE_MISMATCH_MARK = '替身记号结论对不上'

export const FAKE_MARKS: readonly string[] = [FAKE_UNSOLVABLE_MARK, FAKE_SOLVE_MISMATCH_MARK, FAKE_PAGE_MISMATCH_MARK]
