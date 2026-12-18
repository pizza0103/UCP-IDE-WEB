// RS-232 direct practice: binary bit cells for the data byte and the silent-error choice.
// The UART engine (executeTransmissionInternal in index.html) is unchanged; this module only
// decides which byte is put on the line and compares it with what the receiver accepted.
import { mountBitCells, bitsValue, valueBits } from '../common/bit-cells.mjs';
import { rs232Silent, silentVerdict } from '../common/silent-fault.mjs';

const $ = id => document.getElementById(id);
const dataBits = () => Number($('txDataBits')?.value) || 8;
// Positions above the configured data bits are not sent: fixed to P (MSB first, so they are the leading cells).
const lockedFor = bits => Array.from({ length: 8 - bits }, (_, i) => i);

export function initRs232DirectInput() {
  const input = $('txDataInput'),
    tx = $('txStopBits')?.closest('.panel');
  if (!tx || !input || $('rs232BitCells')) return;
  // Lives in the TRANSMITTER panel: what is sent and how it may be silently corrupted are transmitter-side settings.
  const box = document.createElement('div');
  box.className = 'control-group rs232-direct-bits';
  box.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-top:8px';
  box.innerHTML = '<label style="font-size:11px">전송 DATA (2진수 · 직접 입력 칸과 연동)</label>';
  tx.append(box);
  const host = document.createElement('div');
  host.id = 'rs232BitCells';
  const silent = document.createElement('label');
  silent.className = 'rs232-silent';
  silent.style.cssText = 'font-size:10.5px;display:flex;gap:6px;align-items:center';
  silent.innerHTML = `조용한 오류<select id="txSilentFault" style="font-size:10.5px">
  <option value="NONE">없음</option>
  <option value="MSB_LOSS">MSB 손실 (0xC3→0x43)</option>
  <option value="TWO_BIT">2비트 반전 (패리티 통과)</option></select>`;
  box.append(host, silent);
  const cells = mountBitCells(host, {
    fields: [
      {
        key: 'data',
        label: 'DATA D7→D0',
        width: 8,
        bits: '01000011',
        locked: lockedFor(dataBits())
      }
    ],
    onChange: (_, bits) => {
      input.value = '0b' + bits;
    }
  });
  // Typed single byte -> cells (lists and text keep the cells at the first byte).
  input.addEventListener('input', () => {
    const v = window.parseInputDataStrict?.(input.value.split(/[\s,]+/)[0] ?? '');
    if (v !== null && v !== undefined) cells.set('data', valueBits(v, 8));
  });
  for (const id of ['txDataBits', 'rxDataBits'])
    $(id)?.addEventListener('change', () =>
      cells.setFields([
        {
          key: 'data',
          label: 'DATA D7→D0',
          width: 8,
          bits: cells.get().data,
          locked: lockedFor(dataBits())
        }
      ])
    );
  input.value = '0b01000011';
  window.appRs232SilentFault = byte => rs232Silent(byte, $('txSilentFault').value, dataBits());
}

/** After one frame: report a silent error when the receiver accepted a value that differs from what was meant. */
export function reportSilent(meant, sent, note, accepted, log) {
  if (sent === meant) return null;
  const rx = Number.parseInt($('statusDecoded')?.innerText, 16);
  const verdict = silentVerdict(
    meant & ((1 << dataBits()) - 1),
    Number.isNaN(rx) ? sent : rx,
    accepted
  );
  const hex = n => '0x' + n.toString(16).toUpperCase().padStart(2, '0'),
    bin = n => valueBits(n, 8);
  if (verdict === 'SILENT_DATA_ERROR') {
    log(
      'SILENT ERROR',
      `수신기 판정 ACCEPTED · 보내려던 값 <strong>${bin(meant)}</strong> (${hex(meant)}) ≠ 수신 값 <strong>${bin(rx)}</strong> (${hex(rx)}) · ${note} · 패리티·프레이밍 검사로는 잡히지 않는 조용한 오류`,
      'warn'
    );
    window.appDiagnosis?.recordRS232({
      session: 'RS232_MANUAL',
      source: 'MANUAL_UART',
      types: ['SILENT_DATA_ERROR'],
      raw: `MEANT ${hex(meant)} / RX ${hex(rx)}`,
      evidence: 'Receiver accepted the frame; value differs from the intended byte (' + note + ')',
      meta: { silent: $('txSilentFault').value }
    });
  }
  return verdict;
}
export { bitsValue };
