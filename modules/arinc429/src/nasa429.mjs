/** NASA Tail 687 / Data Bus Tools CH10 ARINC429 RX decoder.
 *  Does NOT encode or rewrite input words. Browser/Node pure independent decoder.
 *  Reference values in enriched CSV are used only for comparison.
 */
export function reverseByte(v) {
  let n = v & 255,
    r = 0;
  for (let i = 0; i < 8; i++) {
    r = (r << 1) | (n & 1);
    n >>>= 1;
  }
  return r;
}
export function decode429(rawHex) {
  if (typeof rawHex !== 'string' || !/^[0-9a-fA-F]{8}$/.test(rawHex))
    throw new Error('RAW_HEX_INVALID');
  const raw = Number.parseInt(rawHex, 16) >>> 0;
  let ones = 0;
  for (let i = 0; i < 32; i++) ones += (raw >>> i) & 1;
  const label = reverseByte(raw & 255)
    .toString(8)
    .padStart(3, '0');
  return {
    raw,
    hex: raw.toString(16).toUpperCase().padStart(8, '0'),
    binary: raw.toString(2).padStart(32, '0'),
    label,
    sdi: (raw >>> 8) & 3,
    ssm: (raw >>> 29) & 3,
    parityBit: (raw >>> 31) & 1,
    oddParity: ones % 2 === 1,
    dataBits: (raw >>> 10) & 0x7ffff
  };
}
export function buildIcdIndex(entries) {
  const index = new Map();
  for (const d of entries) {
    if (d.format !== 'BNR') throw new Error('ICD_UNSUPPORTED_FORMAT_' + d.format);
    if (!(d.msb >= d.length - 1 && d.msb <= 28 && d.length >= 2 && d.length <= 21))
      throw new Error('ICD_BIT_LAYOUT_INVALID');
    if (!(Number.isFinite(d.coefficient0) && Number.isFinite(d.coefficient1)))
      throw new Error('ICD_COEFFICIENT_INVALID');
    const k = `${d.bus}|${d.label}|${d.sdi === null ? '*' : d.sdi}`;
    if (index.has(k)) throw new Error('ICD_DUPLICATE_' + k);
    index.set(k, d);
  }
  return index;
}
export function getIcd(index, bus, label, sdi) {
  return index.get(`${bus}|${label}|${sdi}`) ?? index.get(`${bus}|${label}|*`);
}
/** Derive BNR bits and value independently from a received 32-bit word.
 *  The ICD defines the precise bit range. Do not confuse these bits with
 *  the complete 32-bit ARINC word or with a hexadecimal raw_hex field.
 */
export function readIcdBnr(raw, definition) {
  if (
    !definition ||
    !Number.isInteger(definition.msb) ||
    !Number.isInteger(definition.length) ||
    definition.length < 2 ||
    definition.length > 21 ||
    definition.msb > 28 ||
    definition.msb - definition.length + 1 < 0
  )
    throw new Error('BNR_ICD_LAYOUT_INVALID');
  const shift = definition.msb - definition.length + 1;
  const limit = 2 ** definition.length;
  const unsigned = (raw >>> shift) & (limit - 1);
  const signed = unsigned >= limit / 2 ? unsigned - limit : unsigned;
  const bits = unsigned.toString(2).padStart(definition.length, '0');
  return {
    bits,
    unsigned,
    signed,
    value: definition.coefficient0 + signed * definition.coefficient1,
    shift,
    msb: definition.msb,
    length: definition.length
  };
}
function result(status, word, definition = null, reading = null, reference = null, details = '') {
  return {
    accepted: status === 'ACCEPT',
    status,
    word,
    definition,
    reading: status === 'ACCEPT' ? reading : null,
    reference,
    details
  };
}
/** Each row is read directly from immutable publisher-derived CSV; only raw_hex is protocol data.
 *  All other input columns are either transport metadata or independent reference claims.
 *  No reference value is used to generate a reading.
 */
export function verifyNasaRow(row, icdIndex) {
  let w;
  try {
    w = decode429(row.raw_hex);
  } catch {
    return result('RAW_HEX_INVALID', null);
  }
  if (!w.oddParity) return result('PARITY_ERROR', w);
  if (String(row.ch10_format_error) !== '0') return result('CH10_FORMAT_ERROR', w);
  if (String(row.ch10_parity_error) !== '0') return result('CH10_REPORTED_PARITY_ERROR', w);
  if (
    w.label !== row.label_octal ||
    w.sdi !== Number(row.sdi) ||
    w.ssm.toString(2).padStart(2, '0') !== row.ssm_bits ||
    w.parityBit !== Number(row.parity_bit)
  )
    return result('FIELD_REFERENCE_MISMATCH', w);
  if (w.ssm !== 3)
    return result(['SSM_FAILURE_WARNING', 'SSM_NO_COMPUTED_DATA', 'SSM_FUNCTIONAL_TEST'][w.ssm], w);
  // A local CSV has no publisher ICD or reference value: word structure (parity, fields, SSM) is all that is checked.
  if (row.reference_source === 'LOCAL_CSV')
    return { ...result('ACCEPT', w), details: 'LOCAL_CSV · 구조 검사만 (ICD/기준값 없음)' };
  const bus = Number(row.bus_index_0based);
  const spec = getIcd(icdIndex, bus, w.label, w.sdi);
  if (!spec) return result('UNMAPPED_ICD', w);
  if (
    String(row.equipment_id) !== spec.equipment ||
    row.parameter_name !== spec.name ||
    row.encoding !== spec.format ||
    row.unit !== spec.unit ||
    Number(row.icd_subchannel_id) !== spec.bus + 1
  )
    return result('ICD_REFERENCE_MISMATCH', w, spec);
  if (
    row.engineering_value === undefined ||
    row.engineering_value === null ||
    String(row.engineering_value).trim() === ''
  )
    return result('MISSING_REFERENCE', w, spec);
  const reading = readIcdBnr(w.raw, spec);
  if (String(reading.signed) !== String(row.data_field_signed_integer))
    return result('BNR_INTEGER_MISMATCH', w, spec, reading);
  const reference = Number(row.engineering_value);
  if (!Number.isFinite(reference)) return result('INVALID_REFERENCE', w, spec, reading);
  // Decimal CSV generator output is precise to >1e-6 for all included ICD coefficients.
  // This is an implementation-consistency check, not independent flight sensor calibration.
  const delta = Math.abs(reading.value - reference);
  const tolerance = Math.max(1e-8, Math.abs(reference) * 1e-12);
  if (delta > tolerance)
    return result('REFERENCE_MISMATCH', w, spec, null, reference, `|Δ|=${delta}`);
  return result('ACCEPT', w, spec, reading, reference, `|Δ|=${delta}`);
}
