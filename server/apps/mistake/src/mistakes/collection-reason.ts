/** 主动巩固与系统判错来源分开判断，不能把主动收录解释为本次作答错误。 */
export type CollectionReason = 'WRONG' | 'CORRECTED' | 'NEEDED_HELP' | 'PRACTICE'
export function validateCollectionReason(value: unknown): CollectionReason {
  if (value === undefined || value === null) {
    return 'WRONG'
  }
  if (value === 'WRONG' || value === 'CORRECTED' || value === 'NEEDED_HELP' || value === 'PRACTICE') {
    return value
  }
  throw new Error('MISTAKE_COLLECTION_REASON_INVALID')
}
export function canCollectForReason(snapshot: { result: string; appealStatus: string; canCollect: boolean }, reason: CollectionReason): boolean {
  if (reason === 'WRONG') {
    return snapshot.canCollect
  }
  return (snapshot.result === 'CORRECT' || snapshot.result === 'WRONG') &&
    snapshot.appealStatus !== 'APPEALING' && snapshot.appealStatus !== 'UNDETERMINED'
}
