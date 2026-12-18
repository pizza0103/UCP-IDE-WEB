// Read-only educational 8N1 reconstruction from original recorded ASCII bytes.
// Not a measured waveform, parity/framing capture, or proof of physical reception.
export function csvUartFrame(sentence, previous = '', baud = 9600) {
  const value = String(sentence ?? ''),
    prior = String(previous ?? '');
  if (!value.length || !Number.isFinite(baud) || baud <= 0) return null;
  // Prefer the rightmost changed numeric payload byte, which is much more
  // informative than the fixed $ATT prefix. Treat an unchanged sentence honestly.
  const star = value.lastIndexOf('*');
  const payloadEnd = star >= 0 ? star : value.length;
  const changed = [...value].map((c, i) => i).filter(i => value[i] !== prior[i]);
  const payloadChanged = changed.filter(i => i < payloadEnd && /[0-9.\-]/.test(value[i]));
  let i = payloadChanged.length
    ? payloadChanged.at(-1)
    : changed.length
      ? changed.at(-1)
      : Math.max(0, payloadEnd - 1);
  // Never use a synthetic byte: use this exact code unit from the CSV field.
  const byte = value.charCodeAt(i);
  if (!Number.isInteger(byte) || byte < 0 || byte > 0x7f) return null;
  const bitTime = 1 / baud,
    frames = [
      ...Array(6).fill([1, 'idle']),
      [0, 'start'],
      ...Array.from({ length: 8 }, (_, bit) => [(byte >>> bit) & 1, 'data']),
      [1, 'stop'],
      [1, 'idle']
    ];
  const intervals = frames.map(([bit, type], pos) => ({
    bit,
    type,
    startTime: pos * bitTime,
    endTime: (pos + 1) * bitTime,
    label:
      type === 'data'
        ? `D${pos - 7}`
        : type === 'start'
          ? 'Start(0)'
          : type === 'stop'
            ? 'Stop(1)'
            : 'Idle'
  }));
  return {
    offline: true,
    intervals,
    totalTime: intervals.at(-1).endTime,
    samples: [],
    selectedIndex: i,
    selectedChar: value[i],
    byteValue: byte,
    unchanged: value === prior,
    changedCharacters: changed.length,
    baud
  };
}
