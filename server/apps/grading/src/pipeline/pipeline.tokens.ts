/** 流水线注入令牌：单独放一个文件，避免 service 与 module 互相引用。 */
export const PIPELINE_OPTIONS = Symbol('PIPELINE_OPTIONS')
export const STAGE_DEPS = Symbol('STAGE_DEPS')
