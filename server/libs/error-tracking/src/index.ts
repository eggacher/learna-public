/** 错误追踪共享模块；业务链路尚未接入。 */
export { initErrorTracking, reportHttpError, reportMqError, reportCronError, reportProcessError, shutdownErrorTracking, flushQueue } from './sender'
export { installProcessErrorMonitor } from './process-monitor'
export { createEvent, serializeEvent, validateEnvelope } from './envelope'
export type { Environment, ErrorCategory, SafeEvent, ServiceName } from './envelope'
