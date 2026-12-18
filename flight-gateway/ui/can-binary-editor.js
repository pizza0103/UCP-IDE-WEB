/** Binary-first front-end for the existing MANUAL_CAN frame engine.
 * This module only edits the pre-existing CAN ID / DLC / HEX input controls.
 * It does not compute a pretend CRC/ACK or send synthetic PASS results.
 */
import { NEXT, bitsValue, allUnused } from '../../modules/common/bit-cells.mjs';
export const idToBits = id => {
  if (!Number.isInteger(id) || id < 0 || id > 0x7ff)
    throw Error('ID는 0~2047의 11비트 값이어야 합니다.');
  return id.toString(2).padStart(11, '0');
};
// P = unused position (sent as 0). Trailing DATA bytes that are all P are not sent, so DLC shrinks.
export function parseBinaryCanDraft(idBits, byteBits) {
  if (!/^[01P]{11}$/.test(idBits)) throw Error('ID는 0·1·P로 이루어진 정확한 11비트여야 합니다.');
  if (!Array.isArray(byteBits) || byteBits.length > 8)
    throw Error('DATA는 0~8바이트만 허용합니다.');
  if (byteBits.some(v => !/^[01P]{8}$/.test(v)))
    throw Error('각 DATA는 정확히 8비트(0·1·P)로 입력하세요.');
  const used = [...byteBits];
  while (used.length && allUnused(used.at(-1))) used.pop();
  const bytes = used.map(bitsValue);
  idBits = idBits.replace(/P/g, '0');
  return {
    id: parseInt(idBits, 2),
    idBits,
    dlc: bytes.length,
    dlcBits: bytes.length.toString(2).padStart(4, '0'),
    bytes,
    hex: bytes.map(n => n.toString(16).toUpperCase().padStart(2, '0')).join(' ')
  };
}
export function mountCanBinaryEditor(doc = document) {
  const get = id => doc.getElementById(id);
  const idInput = get('ui-binary-id'),
    bitRow = get('ui-binary-id-bits'),
    dataList = get('ui-binary-data-list'),
    help = get('ui-binary-help');
  if (!idInput || !bitRow || !dataList || !help) return () => {};
  const legacy = {
    id: get('ui-manual-id'),
    dlc: get('ui-manual-dlc'),
    hex: get('ui-manual-hex'),
    speed: get('ui-manual-bitrate')
  };
  if (Object.values(legacy).some(v => !v)) throw Error('CAN_BINARY_LEGACY_INPUT_MISSING');
  let bytes = [],
    syncing = false;
  const b = (txt, action) => {
    const e = doc.createElement('button');
    e.type = 'button';
    e.className = 'ui-binary-bit';
    e.textContent = txt;
    e.dataset.bit = txt;
    e.onclick = action;
    return e;
  };
  const toBitInput = (value, change) => {
    const row = doc.createElement('div');
    row.className = 'ui-binary-bit-row';
    for (let i = 0; i < value.length; i++) row.append(b(value[i], () => change(i)));
    return row;
  };
  function paint() {
    bitRow.replaceChildren(
      ...Array.from({ length: 11 }, (_, i) =>
        b(idInput.value[i] ?? '?', () => {
          const str = idInput.value;
          if (!/^[01P]{11}$/.test(str)) {
            showError('먼저 정확한 ID 11비트를 입력하세요.');
            return;
          }
          idInput.value = str.slice(0, i) + NEXT[str[i]] + str.slice(i + 1);
          commit();
        })
      )
    );
    dataList.replaceChildren();
    for (let index = 0; index < bytes.length; index++) {
      const row = doc.createElement('div');
      row.className = 'ui-binary-byte-row';
      const label = doc.createElement('span');
      label.textContent = `BYTE ${index + 1}`;
      row.append(label);
      const entry = doc.createElement('input');
      entry.value = bytes[index];
      entry.maxLength = 8;
      entry.inputMode = 'numeric';
      entry.setAttribute('aria-label', `DATA byte ${index + 1} binary bits`);
      entry.addEventListener('input', () => {
        bytes[index] = entry.value
          .trim()
          .toUpperCase()
          .replace(/[^01P]/g, '');
        commit({ preserveTyping: true });
      });
      row.append(entry);
      for (let i = 0; i < 8; i++)
        row.append(
          b(bytes[index][i] ?? '?', () => {
            if (!/^[01P]{8}$/.test(bytes[index])) {
              showError('먼저 BYTE를 8비트로 채워 주세요.');
              return;
            }
            const before = bytes[index];
            bytes[index] = before.slice(0, i) + NEXT[before[i]] + before.slice(i + 1);
            commit();
          })
        );
      dataList.append(row);
    }
  }
  function showError(msg) {
    help.textContent = msg;
    help.classList.add('is-error');
    get('ui-manual-send').disabled = true;
  }
  function commit({ preserveTyping = false } = {}) {
    if (syncing) return;
    let frame;
    try {
      frame = parseBinaryCanDraft(idInput.value, bytes);
    } catch (err) {
      showError(err.message);
      if (!preserveTyping) paint();
      return;
    }
    syncing = true;
    try {
      legacy.id.value = '0x' + frame.id.toString(16).toUpperCase().padStart(3, '0');
      legacy.dlc.value = String(frame.dlc);
      legacy.hex.value = frame.hex;
      legacy.speed.value = get('ui-binary-bitrate').value;
      legacy.hex.dispatchEvent(new Event('input', { bubbles: true }));
      get('ui-binary-id-hex').textContent = 'HEX ' + legacy.id.value + ' · 보조';
      get('ui-binary-dlc').textContent = frame.dlcBits;
      get('ui-binary-dlc-note').textContent = `${frame.dlc}바이트 (DATA 개수에서 자동 계산)`;
      help.classList.remove('is-error');
      help.textContent = `TX 준비 · ID ${frame.idBits} · DLC ${frame.dlcBits} · DATA ${frame.bytes.length}바이트 · 실제 CRC/ACK는 송신 후 검사`;
    } finally {
      syncing = false;
    }
    if (!preserveTyping) paint();
    else {
      for (const [i, bit] of [...bitRow.children].entries())
        bit.textContent = bit.dataset.bit = idInput.value[i] ?? '?';
      for (const [n, row] of [...dataList.children].entries()) {
        const chips = [...row.querySelectorAll('.ui-binary-bit')];
        for (let j = 0; j < chips.length; j++)
          chips[j].textContent = chips[j].dataset.bit = bytes[n]?.[j] ?? '?';
      }
    }
  }
  function syncFromLegacy() {
    if (syncing) return;
    const id = Number(legacy.id.value),
      parts = legacy.hex.value.trim() ? legacy.hex.value.trim().split(/[\s,]+/) : [];
    if (
      !Number.isInteger(id) ||
      id < 0 ||
      id > 0x7ff ||
      parts.some(x => !/^[0-9a-f]{2}$/i.test(x)) ||
      parts.length > 8
    ) {
      showError('보조 입력에 잘못된 ID 또는 HEX가 있습니다.');
      return;
    }
    idInput.value = idToBits(id);
    bytes = parts.map(x => parseInt(x, 16).toString(2).padStart(8, '0'));
    get('ui-binary-bitrate').value = legacy.speed.value;
    commit();
  }
  get('ui-binary-add').addEventListener('click', () => {
    if (bytes.length >= 8) {
      showError('Classical CAN DATA는 최대 8바이트입니다.');
      return;
    }
    bytes.push('00000000');
    commit();
  });
  get('ui-binary-remove').addEventListener('click', () => {
    if (bytes.length) {
      bytes.pop();
      commit();
    }
  });
  get('ui-binary-bitrate').addEventListener('change', () => commit());
  idInput.addEventListener('input', () => {
    idInput.value = idInput.value.toUpperCase();
    commit({ preserveTyping: true });
  });
  for (const node of [legacy.id, legacy.hex, legacy.speed])
    node.addEventListener('input', syncFromLegacy);
  // DLC remains intentionally editable in the legacy advanced controls to test mismatches.
  // The existing CAN validation reports a mismatch; the guided binary editor never silently repairs it.
  legacy.dlc.addEventListener('input', () => {
    help.textContent = '고급 DLC 직접 입력: 현재 DATA 길이와 불일치하면 송신이 차단됩니다.';
  });
  syncFromLegacy();
  return syncFromLegacy;
}
