/** 装配正式档案模块，替代 S0 的临时建档与归属查询。 */
import { Module } from '@nestjs/common'
import { ChildrenService } from './children.service'
import { ChildrenController } from './children.controller'

@Module({
  providers: [ChildrenService],
  controllers: [ChildrenController],
})
export class ChildrenModule {}
