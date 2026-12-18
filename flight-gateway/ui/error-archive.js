// Groups CAN frames into attempts (one message and its retries) for the history view.
export function archiveAttempts(frames) {
  const groups = new Map();
  for (const [index, f] of frames.entries()) {
    const session = f.sessionId || f.session_id || 'MANUAL',
      message = f.messageId ?? f.message_id ?? f.attemptId ?? f.attempt_id ?? index,
      key = `${session}:${message}`;
    if (!groups.has(key))
      groups.set(key, {
        session_id: session,
        message_id: message,
        attempts: [],
        finalResult: 'NO RX'
      });
    const g = groups.get(key);
    g.attempts.push({
      attempt_id: f.attemptId ?? f.attempt_id,
      can_id: f.id,
      source_row: f.sourceRow,
      time_us: f.timeUs,
      end_us: f.endUs,
      errors: f.errors || [],
      wire: f.frame?.wire || [],
      data: f.bytes,
      acked: !!f.acked,
      delivered: !!f.delivered
    });
    g.finalResult = f.delivered
      ? 'DELIVERED'
      : f.rxCompleted === false
        ? 'RX PENDING'
        : f.blocked
          ? 'BUS-OFF BLOCKED'
          : f.errors?.length
            ? 'ERROR / DROPPED'
            : 'FILTERED / NO RX';
  }
  return [...groups.values()];
}
