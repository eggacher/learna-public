/** 一次申诉领取：处理进程与落库模块共用的最小上下文。 */
export interface AppealClaim {
  appealId: string
  frameId: string
  reportId: string
  childId: string
  owner: string
}
