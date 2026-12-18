// Flight UART sentences: build/parse with XOR checksum and 8N1 serialise/sample/receive.
export const sensorFields = {
  ATT: ['roll_deg', 'pitch_deg', 'yaw_deg', 'heading_deg'],
  AIR: ['airspeed_mps', 'groundspeed_mps', 'climb_mps', 'throttle_pct'],
  GPS: ['lat_deg', 'lon_deg', 'alt_msl_m', 'alt_rel_m', 'gps_fix', 'gps_sats'],
  PWR: ['batt_v', 'batt_a', 'batt_pct']
};
export function xor(text) {
  let v = 0;
  for (const c of text) v ^= c.charCodeAt(0);
  return v;
}
export function createSentence(type, record) {
  const fields = sensorFields[type];
  if (!fields) throw Error('unknown sentence');
  const body = [type, ...fields.map(k => String(record[k]))].join(',');
  return `$${body}*${xor(body).toString(16).toUpperCase().padStart(2, '0')}\r\n`;
}
export function parseSentence(text) {
  const m = /^\$([A-Z]+(?:,[^*\r\n]*)?)\*([A-Fa-f0-9]{2})\r\n$/.exec(text);
  if (!m) throw Error('UART_SENTENCE_FORMAT');
  if (xor(m[1]) !== parseInt(m[2], 16)) throw Error('UART_CHECKSUM');
  const [type, ...values] = m[1].split(',');
  const fields = sensorFields[type];
  if (!fields || values.length !== fields.length) throw Error('UART_FIELDS');
  const obj = {};
  fields.forEach((key, i) => {
    const n = Number(values[i]);
    if (values[i] === '' || !Number.isFinite(n)) throw Error('UART_VALUE');
    obj[key] = n;
  });
  return { type, values: obj };
}
export function serialize8n1(text, baud = 9600) {
  const bytes = Array.from(text, c => c.charCodeAt(0));
  if (bytes.some(x => x > 127)) throw Error('non ASCII');
  return {
    bytes,
    bitTimeUs: 1e6 / baud,
    durationUs: (bytes.length * 10e6) / baud,
    bits: bytes.flatMap(byte => [0, ...Array.from({ length: 8 }, (_, i) => (byte >> i) & 1), 1])
  };
}
export function sample8n1(bits) {
  if (bits.length % 10) throw Error('UART_FRAMING');
  const out = [];
  for (let i = 0; i < bits.length; i += 10) {
    if (bits[i] !== 0 || bits[i + 9] !== 1) throw Error('UART_FRAMING');
    out.push(bits.slice(i + 1, i + 9).reduce((a, b, k) => a | (b << k), 0));
  }
  return String.fromCharCode(...out);
}
// Independent receiver oscillator. Only falling wire edges acquire a byte; data
// and stop values are sampled at RX bit centers against the TX time domain.
export function receive8n1(bits, { txBaud = 9600, rxBaud = txBaud, startUs = 0 } = {}) {
  if (!Number.isFinite(txBaud) || txBaud <= 0 || !Number.isFinite(rxBaud) || rxBaud <= 0)
    throw Error('UART_BAUD');
  const txBitUs = 1e6 / txBaud,
    rxBitUs = 1e6 / rxBaud,
    samples = [],
    bytes = [];
  const fail = reason => {
    const e = Error(reason);
    e.samples = samples;
    throw e;
  };
  if (!bits.length || bits.length % 10 || bits[0] !== 0) fail('UART_FRAMING');
  let edge = 0;
  while (edge < bits.length) {
    let byte = 0;
    for (let slot = 0; slot < 10; slot++) {
      const offsetUs = edge * txBitUs + (slot + 0.5) * rxBitUs,
        index = Math.floor(offsetUs / txBitUs + 1e-9);
      if (index >= bits.length) fail('UART_INCOMPLETE');
      const bit = bits[index];
      samples.push({ timeUs: startUs + offsetUs, wireBit: index, slot, bit });
      if ((slot === 0 && bit !== 0) || (slot === 9 && bit !== 1)) fail('UART_FRAMING');
      if (slot > 0 && slot < 9) byte |= bit << (slot - 1);
    }
    bytes.push(byte);
    // Search after the sampled stop, not inside the just-received data bits.
    let next = Math.max(edge + 1, Math.ceil(edge + (9.5 * rxBitUs) / txBitUs - 1e-9));
    while (next < bits.length && !(bits[next] === 0 && bits[next - 1] === 1)) next++;
    edge = next;
  }
  return { text: String.fromCharCode(...bytes), bytes, samples, txBaud, rxBaud };
}
