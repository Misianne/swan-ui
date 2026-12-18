export type ChallengeSubmitSnapshot = {
  challengeId: string
  accountId: string
  work: string
  note: string
  epoch?: number
}

export type ChallengeSubmitCurrent = {
  challengeId: string
  accountId: string
  work: string
  note: string
  epoch?: number
}

export function reconcileDraftAfterSubmit(
  snapshot: ChallengeSubmitSnapshot,
  current: ChallengeSubmitCurrent,
): { sameContext: boolean; nextWork: string; nextNote: string } {
  const sameContext =
    current.challengeId === snapshot.challengeId &&
    current.accountId === snapshot.accountId &&
    (snapshot.epoch === undefined || current.epoch === snapshot.epoch)
  if (!sameContext) {
    return { sameContext: false, nextWork: current.work, nextNote: current.note }
  }
  return {
    sameContext: true,
    nextWork: current.work === snapshot.work ? '' : current.work,
    nextNote: current.note === snapshot.note ? '' : current.note,
  }
}
