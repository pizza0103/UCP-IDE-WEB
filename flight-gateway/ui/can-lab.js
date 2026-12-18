// CAN lab markup: lesson buttons, manual frame editor, fault controls, waveform and bus panels.
import { CAN_LESSONS } from '../can/protocol-lessons.js';
// Rendering consumes the selected bus attempt, never a decorative bit pattern.
export function injectPendingUartFault(engine, channel, fault) {
  const pending = (engine?.pending || [])
    .filter(e => e.type === channel)
    .sort((a, b) => (a.end ?? a.time) - (b.end ?? b.time));
  const event = pending[0];
  if (!event) throw Error('먼저 +1 Flight row: 해당 채널의 pending UART frame이 필요합니다.');
  if (event.uiFaultInjected)
    throw Error('이 pending frame에는 이미 one-shot fault가 적용되었습니다.');
  let bitIndex = 0;
  if (fault === 'STOP') bitIndex = 9;
  else if (fault === 'XOR') bitIndex = 51;
  else if (fault !== 'START') throw Error('Unknown UART fault');
  event.bits[bitIndex] ^= 1;
  event.uiFaultInjected = fault;
  engine.trace.push({
    stage: 'UART_FAULT_INJECTED',
    type: channel,
    fault,
    bitIndex,
    timeUs: engine.simUs,
    outcome: 'ONE_SHOT_PENDING_WIRE_CHANGED'
  });
  return { channel, fault, bitIndex };
}
export function uartControlsMarkup(engine) {
  if (!engine)
    return '<p class="ui-muted">Flight UART 세션이 없습니다. Data Hub에서 Flight CSV → RS-232를 선택하세요.</p>';
  return `<div class="ui-uart-channels">${Object.entries(engine.channels)
    .map(
      ([name, c]) =>
        `<div class="ui-uart-channel"><b>${name}</b><label><input type="checkbox" data-connect="${name}" ${c.connected ? 'checked' : ''}>Connected</label><label>TX Baud<select data-baud="${name}">${[
          ...new Set([2400, 4800, 9600, 19200, 38400, 57600, 115200, c.baud, c.rxBaud])
        ]
          .filter(Boolean)
          .sort((a, b) => a - b)
          .map(b => `<option value="${b}" ${b === c.baud ? 'selected' : ''}>${b}</option>`)
          .join(
            ''
          )}</select></label><label><input type="checkbox" data-rx-follow="${name}" ${c.rxFollowTx !== false ? 'checked' : ''}>RX follows TX</label><label>RX Baud<select data-rx-baud="${name}" ${c.rxFollowTx !== false ? 'disabled' : ''}>${[
          ...new Set([2400, 4800, 9600, 19200, 38400, 57600, 115200, c.baud, c.rxBaud])
        ]
          .filter(Boolean)
          .sort((a, b) => a - b)
          .map(
            b =>
              `<option value="${b}" ${b === (c.rxFollowTx !== false ? c.baud : (c.rxBaud ?? c.baud)) ? 'selected' : ''}>${b}</option>`
          )
          .join(
            ''
          )}</select></label><span>${c.received} RX / ${c.dropped} DROP</span><span>Pending ${(engine.pending || []).filter(e => e.type === name).length} frames · busy until ${(c.busyUntilUs / 1e6).toFixed(3)}s</span><span>Last RX ${(c.lastFinishUs / 1e6).toFixed(3)}s · ${c.lastSamples?.length || 0} wire samples</span></div>`
    )
    .join(
      ''
    )}</div><div class="ui-actions"><label>One-shot channel<select id="ui-uart-fault-channel"><option>GPS</option><option>ATT</option><option>AIR</option><option>PWR</option></select></label><button data-uart-fault="START">Start bit fault</button><button data-uart-fault="STOP">Stop bit fault</button><button data-uart-fault="XOR">XOR checksum fault</button><button data-uart-flush>Drain pending RX</button></div><p class="ui-muted">+1 row 후 pending frame 하나의 실제 8N1 bits를 변조합니다. XOR fault는 framing을 유지한 채 payload bit를 변경합니다. TX Baud는 다음 TX부터 적용. RX는 실제 TX 시간축에서 독립 클록 중심을 샘플링하며 RX follows TX가 기본입니다. RX Baud/Connected는 수신 완료 시 판정; 오류 문장은 폐기 후 다음 문장에서 재동기화합니다. 물리 수동 RS232 케이블과 별도 경로.</p><div class="ui-readout" role="status">${escapeText(
    (engine.trace || [])
      .filter(
        e => e.stage === 'UART_FAULT_INJECTED' || (e.stage === 'UART_RX' && e.outcome === 'DROP')
      )
      .slice(-5)
      .map(e => `${e.type} · ${e.fault || e.reason} · ${e.outcome}`)
      .join('\n') || 'No UART drop events'
  )}</div>`;
}
export const escapeText = value =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export function validateManualInput(idText, dlcText, hexText, bitrateText) {
  const id = Number(idText),
    dlc = Number(dlcText),
    bitrate = Number(bitrateText),
    raw = hexText.trim();
  if (!idText.trim() || !Number.isInteger(id) || id < 0 || id > 0x7ff)
    throw Error('ID: 11-bit integer 0x000–0x7FF');
  if (!dlcText.trim() || !Number.isInteger(dlc) || dlc < 0 || dlc > 8)
    throw Error('DLC: integer 0–8');
  const tokens = raw ? raw.split(/[\s,]+/) : [];
  if (tokens.some(x => !/^[0-9a-f]{2}$/i.test(x)))
    throw Error('DATA: use two-digit HEX bytes, e.g. 01 AF');
  if (tokens.length !== dlc)
    throw Error(`DLC ${dlc} requires ${dlc} DATA bytes (received ${tokens.length})`);
  if (!Number.isInteger(bitrate) || bitrate < 10000 || bitrate > 1000000)
    throw Error('Bitrate: 10000–1000000 bit/s');
  return { id, dlc, bytes: tokens.map(x => parseInt(x, 16)), bitrate };
}
export function wirePresentation(entry) {
  return { bits: entry?.frame?.wire || [], bitUs: 1e6 / (entry?.bitrate || 500000), txAck: 1 };
}
export function txMarkup() {
  return `<section class="ui-panel ui-tx"><h3>1. CAN 기본 실습 · 버튼으로 시작 <span class="layout-badge">CSV 불필요 · VIRTUAL</span></h3><div class="ui-lesson-intro">처음이라면 01 · 정상 DATA부터 누르세요. 오른쪽에서 ID → DLC → DATA → CRC → ACK 순서로 2진수를 읽습니다.</div><div class="ui-lesson-buttons" role="group" aria-label="CAN 통신 원리 검증 시나리오">${CAN_LESSONS.map(x => `<button type="button" data-can-lesson="${x.id}" title="${escapeText(x.description)}">${escapeText(x.label)}</button>`).join('')}</div><div id="ui-lesson-evidence" class="ui-lesson-evidence" role="status" aria-live="polite">시나리오를 실행하면 실제 가상 버스 attempt/ACK/오류/중재 결과가 표시됩니다. 예측된 PASS를 미리 표시하지 않습니다.</div><details class="ui-manual-editor"><summary>2. 직접 프레임 만들기 · 11비트 ID / 4비트 DLC / DATA 8비트</summary><div class="ui-binary-builder"><div class="ui-binary-intro">01 · 비트를 클릭하면 0 → 1 → P로 바뀝니다. P는 쓰지 않는 자리로 0으로 전송되며, 모두 P인 마지막 DATA 바이트는 보내지 않습니다. HEX는 보조입니다.</div><div class="ui-binary-id-line"><label for="ui-binary-id">ID · 11비트</label><input id="ui-binary-id" value="00100100011" inputmode="numeric" maxlength="11" spellcheck="false" aria-label="11-bit binary CAN ID"><small id="ui-binary-id-hex">HEX 0x123 · 보조</small></div><div id="ui-binary-id-bits" class="ui-binary-bit-row" aria-label="11 binary ID bit toggles"></div><div class="ui-binary-dlc-line"><b>DLC · <code id="ui-binary-dlc">0100</code></b><span id="ui-binary-dlc-note">4바이트 (DATA에서 자동 계산)</span></div><div class="ui-binary-data-head"><b>02 · DATA · 바이트별 8비트</b><div><button type="button" id="ui-binary-add">+ 바이트</button><button type="button" id="ui-binary-remove">− 바이트</button></div></div><div id="ui-binary-data-list" class="ui-binary-data-list" aria-label="CAN data bytes in binary"></div><label class="ui-binary-rate">Bitrate · 전송 속도 <select id="ui-binary-bitrate"><option value="125000">125 kbps</option><option value="250000">250 kbps</option><option value="500000" selected>500 kbps</option><option value="1000000">1 Mbps</option></select></label><div id="ui-binary-help" class="ui-binary-help" role="status" aria-live="polite">입력한 2진수를 기존 CAN 프레임 엔진에 연결합니다.</div></div><details class="ui-binary-advanced"><summary>HEX 보조 입력 · 고급 편집</summary><div class="ui-actions"><label>11-bit ID<input id="ui-manual-id" value="0x123" size="7" aria-label="11 bit CAN ID"></label><label>DLC<input id="ui-manual-dlc" type="number" min="0" max="8" value="4" aria-label="CAN DLC"></label><label class="ui-data-input">DATA HEX<input id="ui-manual-hex" value="01 02 03 04" aria-label="CAN data HEX"></label><label>Bitrate<select id="ui-manual-bitrate"><option value="125000">125 kbps</option><option value="250000">250 kbps</option><option value="500000" selected>500 kbps</option><option value="1000000">1 Mbps</option></select></label></div></details><div class="ui-binary-send"><label class="ui-silent">조용한 오류 <select id="ui-silent-fault"><option value="NONE">없음</option><option value="PAYLOAD_BEFORE_CRC">CRC 계산 전 DATA 손상 (CRC·ACK 정상)</option></select></label><button id="ui-manual-send">▶ CAN 프레임 송신 · CRC / ACK 검사</button></div><div id="ui-manual-result" class="ui-muted" role="status" aria-live="polite">MANUAL_CAN 분리 세션 · Flight GCS 입력에 전달하지 않습니다.</div></details><div class="ui-optional-tools"><details id="ui-advanced"><summary>Advanced / Error Injection · 오류 / 중재 / 재전송</summary><div class="ui-advanced-grid"><label><input id="ui-apply-flight" type="checkbox"> Apply RX/fault settings to Flight CAN session</label><label>Fault<select id="ui-fault"><option value="">Normal</option>${['BIT_ERROR', 'STUFF_ERROR', 'FORM_ERROR', 'CRC_ERROR', 'ACK_ERROR'].map(x => `<option>${x}</option>`).join('')}</select></label><label><input id="ui-listen" type="checkbox"> RX Listen-only</label><label><input id="ui-filter" type="checkbox"> GCS filter reject (ACK 유지)</label><label>Retry limit<input id="ui-retry" type="number" min="0" max="3" value="0"></label><label><input id="ui-seed-enabled" type="checkbox">Seeded Flight faults</label><label>Seed<input id="ui-seed" type="number" min="0" max="4294967295" value="1"></label><label>Fault probability<input id="ui-fault-rate" type="number" min="0" max="1" step="0.05" value="0.25"></label><label>Node B ID<input id="ui-node-b-id" value="0x080" size="7"></label><button id="ui-arbitrate">A + B 중재 / retry</button><button id="ui-busoff">BIT 오류 × 32</button><button id="ui-recover">복구: request + 128 × 11 recessive</button></div><p class="ui-muted">수신 필터와 프로토콜 ACK는 별개입니다. 오류는 다음 manual TX에 적용. 복구는 관측 recessive 시퀀스를 모의합니다. 이상화된 로컬 버스 모델 / 실물 컨트롤러 타이밍 인증 아님.</p></details><div id="diagnostic-practice-host"></div><div id="ui-replay-host"></div><details id="can-engineering"><summary>Trace / Golden / UART</summary><div class="ui-actions"><button id="ui-export">Export trace JSON</button><button id="ui-compare">Compare Gateway / Direct / Reference</button></div><div id="can-comparison" class="ui-muted">비교 미실행</div><div id="can-uart-tools"></div><div class="ui-muted">CAN 통신/프레임 정보는 기본 화면, Flight 수신 좌표는 독립 Flight GCS에서 확인하세요.</div></details></div></section>`;
}
export function waveformMarkup(entry, highlight = null) {
  if (!entry) return '';
  const { bits, bitUs, txAck } = wirePresentation(entry),
    step = 13,
    width = Math.max(600, bits.length * step);
  const shape = (key, base) =>
    bits
      .map((b, i) => {
        const v =
          key === 'h' ? (b.bit ? 2.5 : 3.5) : key === 'l' ? (b.bit ? 2.5 : 1.5) : b.bit ? 0 : 2;
        return `${i ? 'L' : 'M'}${i * step},${base - v * 10}H${(i + 1) * step}`;
      })
      .join(' ');
  const ack = bits.find(b => b.field === 'ACK')?.bit;
  const groups = [];
  let previous = 'SOF';
  for (let i = 0; i < bits.length; i++) {
    const b = bits[i];
    let group = b.stuff
      ? previous
      : b.field === 'SOF'
        ? 'SOF'
        : b.field === 'ID'
          ? 'ID'
          : ['RTR', 'IDE', 'r0', 'DLC'].includes(b.field)
            ? 'CONTROL'
            : b.field.startsWith('DATA')
              ? 'DATA'
              : b.field.startsWith('CRC')
                ? 'CRC'
                : b.field.startsWith('ACK')
                  ? 'ACK'
                  : ['EOF', 'IFS'].includes(b.field)
                    ? 'EOF / IFS'
                    : b.field.startsWith('ERROR_FLAG')
                      ? 'ERROR FLAG'
                      : b.field.startsWith('ERROR_DELIM')
                        ? 'ERROR DELIM'
                        : b.field;
    previous = group;
    const last = groups.at(-1);
    if (last?.name === group) last.end = i + 1;
    else groups.push({ name: group, start: i, end: i + 1 });
  }
  const labels = groups
    .map(
      g =>
        `<text x="${Math.max(12, ((g.start + g.end) * step) / 2)}" y="10" text-anchor="middle" fill="#b8c9de" font-size="9">${escapeText(g.name)}</text>`
    )
    .join('');
  return `<section class="ui-panel ui-wire-panel"><div class="ui-title"><h3>선택 프레임 · 0x${entry.id.toString(16).padStart(3, '0')} · 실제 BUS wire</h3><span class="ui-muted">${bits.length} bits · ${bitUs.toFixed(2)} µs/bit · TX ACK=${txAck} / BUS ACK=${ack ?? '—'} · CRC ${entry.crc?.toString(16).toUpperCase() ?? '—'}</span></div><div class="ui-wave-scroll"><svg viewBox="0 0 ${width} 105" width="${width}" height="105" role="img" aria-label="Selected actual CAN bus waveform"><path d="${shape('h', 48)}" fill="none" stroke="#ff9b50" stroke-width="2"/><path d="${shape('l', 73)}" fill="none" stroke="#4ba8ff" stroke-width="2"/><path d="${shape('d', 98)}" fill="none" stroke="#4ee9ac" stroke-width="2"/>${labels}${bits.map((b, i) => `${i === highlight ? `<rect x="${i * step}" y="13" width="${step}" height="90" fill="#ff3e6066"/>` : ''}`).join('')}</svg><div class="ui-bit-strip" style="width:${width}px">${bits.map((b, i) => `<button data-bit="${i}" class="ui-wire-bit ${b.stuff ? 'is-stuff' : ''} ${highlight === i ? 'is-error' : ''}" title="bit ${i} · ${escapeText(b.field)} · ${(i * bitUs).toFixed(2)}µs" style="width:${step}px">${b.bit}</button>`).join('')}</div></div><div class="ui-muted">CAN_H 주황 2.5/3.5V · CAN_L 파랑 2.5/1.5V · Vdiff 초록 0/2V · stuff=orange · error=red · 이상화 전압 / 비트 클릭으로 위치 확인 <span id="ui-bit-detail"></span></div></section>`;
}
export function busMarkup(frames, { route, selected, highlight, bus, clockUs } = {}) {
  const current = frames[selected ?? frames.length - 1],
    errors = current?.errors || [],
    nodes = bus?.nodes;
  const flag = current?.frame?.wire.find(b => b.field === 'ERROR_FLAG');
  const flagLabel = flag
    ? flag.bit === 0
      ? 'ACTIVE ERROR FLAG'
      : 'PASSIVE ERROR FLAG'
    : 'NO ERROR FLAG';
  const list = nodes instanceof Map ? [...nodes.values()] : nodes ? Object.values(nodes) : [];
  return `<section class="ui-panel ui-rx-status"><h3>RX / 버스 상태</h3><div class="ui-actions"><b>${frames.filter(x => x.delivered).length} RX accepted</b><span>${frames.length} attempt(s)</span><span>ACK ${current?.frame?.wire?.some(b => b.field === 'ACK') ? (current.acked ? 'dominant 0' : 'recessive 1') : '— NOT REACHED'}</span><span>${current?.bitrate ? current.bitrate / 1000 : 500} kbps</span><span>${Number(clockUs || 0).toFixed(0)} µs</span></div><div class="ui-muted">${list.map(n => `${escapeText(n.id || n.nodeId)}: TEC ${n.tec ?? n.TEC ?? 0} / REC ${n.rec ?? n.REC ?? 0} · ${escapeText(n.state || 'ERROR_ACTIVE')}${n.errorWarning ? ' · WARNING ≥96' : ''}${n.state === 'ERROR_PASSIVE' && Number(n.transmitReadyUs) > Number(clockUs || 0) ? ' · PASSIVE SUSPEND → TX ready @' + Number(n.transmitReadyUs).toFixed(1) + 'µs' : ''}`).join(' | ') || 'NO BUS ACTIVITY'} ${route === 'FLIGHT_UART' ? ' · UART-only: CAN frame=0 (정상), 232 → CAN으로 전환하세요.' : ''}</div></section>${current ? waveformMarkup(current, highlight) : `<section class="ui-panel"><h3>파형 / 비트 타임라인</h3><p class="ui-muted">${route === 'FLIGHT_UART' ? '현재 FLIGHT_UART 세션은 CAN 버스를 사용하지 않습니다.' : 'CAN TX 또는 Flight CAN 재생 후 프레임 행을 선택하세요.'} SOF / ID / Control / DATA / CRC / ACK / EOF가 실제 wire에서 표시됩니다.</p></section>`}<section class="ui-panel ui-frame-panel"><h3>송수신 프레임 · 행 선택 → 파형 / 오류 위치</h3><div class="ui-table-scroll"><table class="ui-table"><thead><tr><th>Time µs</th><th>Node / Attempt</th><th>ID</th><th>DLC</th><th>DATA HEX</th><th>CRC15</th><th>Stuff</th><th>ACK</th><th>RX / Result</th></tr></thead><tbody>${frames
    .slice(-150)
    .reverse()
    .map(
      (f, i) =>
        `<tr data-frame="${frames.length - 1 - i}" class="${f === current ? 'is-selected' : ''}"><td>${Number(f.timeUs || 0).toFixed(0)}</td><td>${escapeText(f.source)} / ${escapeText(f.attemptId || f.attempt_id || i)}</td><td>0x${f.id.toString(16).padStart(3, '0')}</td><td>${f.bytes.length}</td><td>${f.bytes.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')}</td><td>${f.crc?.toString(16).toUpperCase()}</td><td>${f.stuffedBits ?? 0}</td><td>${f.frame?.wire?.some(b => b.field === 'ACK') ? (f.acked ? '0 ACK' : '1 NO ACK') : '— NOT REACHED'}</td><td>${f.rxCompleted === false ? 'RX PENDING' : f.blocked ? 'BUS-OFF BLOCKED' : f.delivered ? 'DELIVERED' : f.errors?.length ? f.errors.map(e => escapeText(e.type || e.error)).join(', ') : 'FILTERED'}</td></tr>`
    )
    .join(
      ''
    )}</tbody></table></div></section><section class="ui-panel ui-error-panel"><h3>오류 / 진단 · 선택 프레임 <span class="${errors.length ? 'ui-error' : 'ui-status'}">${errors.length ? escapeText(errors[0].type || errors[0].error) + ' · ' + flagLabel : current?.blocked ? 'TX BLOCKED' : 'NO ERROR'}</span></h3><div class="ui-error-events">${errors.length ? errors.map(e => `<button data-error-bit="${e.bitIndex ?? e.index ?? 0}">${escapeText(e.type || e.error)} · bit ${e.bitIndex ?? e.index ?? '?'} · ${escapeText(e.nodeId || current.source)} · ${escapeText(e.message || e.reason || e.desc || 'frame rejected')}</button>`).join('') : '선택 프레임 오류 없음'}<span class="ui-muted">${escapeText(
    (bus?.events || [])
      .slice(-4)
      .map(e => `${e.type || e.event || ''} ${e.nodeId || ''} ${e.reason || ''}`)
      .join(' | ')
  )}</span></div><details><summary>Bus events · 최근 20개 / 비트 위치 이동</summary><div class="ui-error-events">${(
    bus?.events || []
  )
    .slice(-20)
    .reverse()
    .map(
      e =>
        `<button data-event-bit="${e.bitIndex ?? 0}" data-event-attempt="${e.attemptId ?? ''}" data-event-time="${e.timeUs ?? 0}">${escapeText(e.type)} · ${escapeText(e.nodeId)} · ${escapeText(e.field)} #${e.bitIndex ?? 0} · ${escapeText(e.desc || e.reason || '')} @${Number(e.timeUs || 0).toFixed(1)}µs</button>`
    )
    .join('')}</div></details></section>`;
}
