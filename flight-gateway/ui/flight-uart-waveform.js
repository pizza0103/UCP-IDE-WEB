// Virtual Flight 8N1 waveform is a view over verified receiver evidence.
// Never fabricate a waveform from CSV values, and never mutate physical RS-232 controls.
export function waveformWindow(evidence, { maxBytes = 12 } = {}) {
  if (
    !evidence ||
    !Array.isArray(evidence.bits) ||
    !Array.isArray(evidence.samples) ||
    !evidence.rxText
  )
    return null;
  const bitCount = evidence.bits.length;
  if (!bitCount || bitCount % 10 !== 0) return null;
  const count = bitCount / 10;
  // Show a changing numeric segment and the checksum, not just a static "$GPS" prefix.
  const n = Math.min(count, Math.max(1, Math.floor(maxBytes)));
  const first = Math.max(0, count - n);
  const start = first * 10,
    end = (first + n) * 10;
  const bitTimeUs = 1e6 / evidence.txBaud;
  return {
    type: evidence.type,
    sourceRow: evidence.sourceRow,
    outcome: evidence.outcome,
    firstByte: first,
    totalBytes: count,
    shownBytes: n,
    baud: evidence.txBaud,
    text: evidence.rxText.slice(first, first + n),
    bits: evidence.bits.slice(start, end),
    samples: evidence.samples
      .filter(x => x.wireBit >= start && x.wireBit < end)
      .map(x => ({
        bit: x.bit,
        slot: x.slot,
        relativeBit: (x.timeUs - evidence.startUs) / bitTimeUs - start
      })),
    startUs: evidence.startUs + start * bitTimeUs,
    bitTimeUs
  };
}
// Display one ACTUAL received byte through the legacy RS-232 renderer.
// This intentionally shares the manual scope's idle/start/D0...D7/stop labeling,
// bit colors, sample markers, and y-axis positions.  The underlying verified
// UART sentence remains whole and has not been changed.
export function legacyFrameFromEvidence(evidence) {
  if (!evidence || evidence.outcome !== 'ACCEPT') return null;
  const view = waveformWindow(evidence, { maxBytes: 12 });
  if (!view || !Number.isFinite(evidence.txBaud) || evidence.txBaud <= 0) return null;
  const stop = evidence.rxText.lastIndexOf('*');
  // Choose a numeric sensor payload byte (not the repeated "$GPS" prefix or checksum).
  const content = evidence.rxText.slice(0, stop > 0 ? stop : evidence.rxText.length);
  let index = -1;
  for (let i = content.length - 1; i >= 0; i--)
    if (/[0-9]/.test(content[i])) {
      index = i;
      break;
    }
  if (index < 0) index = Math.max(0, Math.min(evidence.rxText.length - 1, view.firstByte));
  const start = index * 10;
  const actual = evidence.bits.slice(start, start + 10);
  if (actual.length !== 10 || actual[0] !== 0 || actual[9] !== 1) return null;
  const bitTime = 1 / evidence.txBaud;
  const intervals = [];
  const add = (bit, type, label, duration = bitTime) => {
    const from = intervals.length ? intervals.at(-1).endTime : 0;
    intervals.push({ startTime: from, endTime: from + duration, bit, type, label });
  };
  for (let i = 0; i < 6; i++) add(1, 'idle', 'Idle');
  add(actual[0], 'start', 'Start(0)');
  for (let i = 0; i < 8; i++)
    add(actual[i + 1], 'data', i === 0 ? 'D0 (LSB)' : i === 7 ? 'D7 (MSB)' : `D${i}`);
  add(actual[9], 'stop', 'Stop(1b)');
  const samples = [];
  for (const source of evidence.samples) {
    if (source.wireBit < start || source.wireBit >= start + 10) continue;
    const relative = (source.timeUs - evidence.startUs) * evidence.txBaud - start;
    samples.push({
      time: (6 + relative) * bitTime,
      sampledBit: source.bit,
      name: source.slot === 0 ? 'Start' : source.slot === 9 ? 'Stop' : `D${source.slot - 1}`
    });
  }
  return {
    intervals,
    samples,
    totalTime: intervals.at(-1).endTime,
    sourceRow: evidence.sourceRow,
    type: evidence.type,
    baud: evidence.txBaud,
    byteIndex: index,
    totalBytes: evidence.bits.length / 10,
    ascii: evidence.rxText[index],
    byteValue: actual.slice(1, 9).reduce((a, b, i) => a | (b << i), 0)
  };
}
export function drawFlightUartWaveform(canvas, info, evidence) {
  const frame = legacyFrameFromEvidence(evidence);
  if (
    !canvas ||
    !frame ||
    typeof window === 'undefined' ||
    typeof window.appDrawVerifiedUartFrame !== 'function'
  )
    return false;
  const success = window.appDrawVerifiedUartFrame(frame);
  if (success && info) {
    const hex = frame.byteValue.toString(16).toUpperCase().padStart(2, '0');
    info.textContent = `VIRTUAL FLIGHT UART RX · ${frame.type} · ${frame.baud} 8N1 · row ${frame.sourceRow ?? '—'} · byte ${frame.byteIndex + 1}/${frame.totalBytes} = 0x${hex}`;
    info.style.color = '#00d2ff';
  }
  return !!success;
}
