/**
 * S9 通知：设备注册与推送 payload 的对外形状（S9 卡「API 契约草案」定稿）。
 * 本片只消费事件、不发布；类型只描述 App 侧要用的两个东西——注册设备的请求/回执，
 * 以及极光 extras 里带什么。outbox/回执/重试属服务端内部，不进契约。
 *
 * 隐私纪律写进类型注释：横幅与 extras 不放学习细节、不放情绪信息（hasSevereEmotionAlert
 * 绝不出现）、不放孩子原话；多孩只用昵称区分。
 */

/** 设备与账号绑定，不区分家长/孩子设备（拍板 #4：家长与孩子常共用账号）。 */
export type PushPlatform = 'ANDROID' | 'IOS'

/** 两类提醒；任务提醒维持 S3 本地通知，不走本链路（拍板 #1）。 */
export type NotifyKind = 'REVIEW_REMINDER' | 'WEEKLY_REPORT'

/**
 * 点击路由（拍板 #6：路由声明在 payload 里，前端不回查后端）。
 * 常量即契约本身，与 App 的实际页面路径一一对应，两侧共用以避免手写字符串漂移。
 */
export const PUSH_ROUTES = {
  /** 今日复习：错题本 Tab 顶部的今日复习块 */
  reviewToday: '/(tabs)/mistakes',
  /** 周报：学情页 → 周报详情 */
  weeklyReport: '/report',
} as const

export type PushRoute = (typeof PUSH_ROUTES)[keyof typeof PUSH_ROUTES]

/**
 * 推送收件人解析（S9 内部查询）：按 childId 找账号与昵称。
 * 只回这两个字段——横幅要昵称区分多孩，推送要 accountId 找设备，别的一律不取。
 */
export interface NotifyTargetResponse {
  parentId: string
  nickname: string
}

export interface RegisterNotifyDeviceRequest {
  /** 极光 SDK 分配的 RegistrationID；不含个人信息（拍板 #5 直推，不做别名/标签） */
  registrationId: string
  platform: PushPlatform
}

export interface RegisterNotifyDeviceResponse {
  deviceId: string
  /** true = 同账号同 registrationId 重复上报，只刷新心跳（200）；false = 新建绑定（201） */
  refreshed: boolean
  lastSeenAt: string
}

export interface NotifyDeviceView {
  registrationId: string
  platform: PushPlatform
  lastSeenAt: string
  createdAt: string
}

export interface ListNotifyDevicesResponse {
  items: NotifyDeviceView[]
}

/**
 * 极光推送 extras（即 payload）。服务端组装，客户端只读。
 * 不放：科目/知识点/正确率/错题内容/情绪标记/孩子原话——点开 App 后由页面自己查。
 */
export interface NotifyPushExtras {
  kind: NotifyKind
  /** 多孩区分用；路由目标页据此选孩子 */
  childId: string
  /** 横幅与页内文案用（多孩可区分）；只放昵称，不带任何学习信息 */
  childName: string
  route: PushRoute
  /** 复习提醒 = 计划日；周报提醒 = weekEnd。上海日历日（YYYY-MM-DD），仅用于点击后定位 */
  date: string
}
