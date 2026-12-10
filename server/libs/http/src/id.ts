/** ID 约定（D5）：全局 ULID，对外标识与主键统一 */
import { ulid } from 'ulid'

export function newId(): string {
  return ulid()
}
