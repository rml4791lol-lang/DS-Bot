// The six-state report a work ticket sends up (ADR-018): progress, waiting, ready,
// blocked, failed, dropped. Derived from the facts a work record already carries, so
// the roster can show it without a new store or a model call. `ready` carries evidence;
// a finished work without evidence is `waiting`, with the reason.
export const REPORT_STATES = Object.freeze(['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped'])

const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

const evidenceCountOf = (work) => {
  const inVerification = Array.isArray(work?.verification?.evidenceIds) ? work.verification.evidenceIds.length : 0
  const kept = Array.isArray(work?.evidence)
    ? work.evidence.filter(item => work.attempt?.id === undefined || item?.attemptId === work.attempt.id).length
    : 0
  return Math.max(inVerification, kept)
}

export function reportOf(work) {
  if (work === null || typeof work !== 'object') return undefined
  const state = work.state ?? work.status
  if (state === 'cancelled' || state === 'dropped' || state === 'abandoned') {
    return { state: 'dropped', ...(text(work.reason) === undefined ? {} : { reason: text(work.reason) }) }
  }
  if (state === 'failed') return { state: 'failed', ...(text(work.reason) === undefined ? {} : { reason: text(work.reason) }) }
  if (state === 'paused') {
    return { state: 'waiting', reason: text(work.paused?.reason) ?? 'Waiting for the user to continue this work.' }
  }
  if (state === 'need_input') {
    return { state: 'waiting', reason: text(work.question) ?? 'Waiting for the Bot that assigned this work to answer.' }
  }
  if (state === 'needs-review') {
    return { state: 'blocked', reason: text(work.verification?.reason) ?? 'The acceptance checks need a review.' }
  }
  if (work.failure !== undefined || work.attempt?.status === 'failed') {
    const reason = text(work.failure?.message) ?? text(work.failure) ?? 'The work failed.'
    return { state: 'failed', reason }
  }
  const verification = work.verification
  if (verification?.state === 'needs-review') {
    return { state: 'blocked', reason: text(verification.reason) ?? 'The acceptance checks need a review.' }
  }
  const evidence = evidenceCountOf(work)
  if (verification?.state === 'verified') {
    if (evidence === 0) {
      return { state: 'waiting', reason: 'A ready report needs evidence, and this work has none yet.' }
    }
    return { state: 'ready', evidence }
  }
  if (state === 'closed') {
    return verification?.state === 'verified'
      ? { state: 'ready', evidence }
      : { state: 'waiting', reason: 'The work closed without a verified result.' }
  }
  return { state: 'progress', ...(text(work.checkpoint?.summary) === undefined ? {} : { reason: text(work.checkpoint.summary) }) }
}
