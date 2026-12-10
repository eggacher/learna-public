import { Global, Module, type DynamicModule } from '@nestjs/common'
import { logger } from '@server/log'
import { RabbitEventBus } from './rabbit-event-bus'
import { EVENT_BUS, type EventBus } from './port'

export interface BusModuleOptions {
  url: string
  /** 日志回调，可选 */
  log?: (msg: string, err?: unknown) => void
}

/** 注册后用 @Inject(EVENT_BUS) 注入 EventBus 端口 */
@Global()
@Module({})
export class BusModule {
  static register(options: BusModuleOptions): DynamicModule {
    const bus: EventBus = new RabbitEventBus(options.url, options.log ?? ((message, error) => {
      if (error !== undefined) {
        logger.error(message, error)
      } else {
        logger.info(message)
      }
    }))
    return {
      module: BusModule,
      providers: [{ provide: EVENT_BUS, useValue: bus }],
      exports: [EVENT_BUS],
    }
  }
}
