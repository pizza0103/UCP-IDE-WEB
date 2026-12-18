// Server-only answer store. Browser receives observations, never the selected fault.
// Web Crypto works in browsers (GitHub Pages) and Node 19+.
const randomUUID = () => globalThis.crypto.randomUUID();
// shortcut: modulo bias is < 1e-9 for 5 fault types, irrelevant for practice exercises.
const randomInt = n => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % n;
import { CanBusEmulator } from '../can/bus.js';
import { createFrame } from '../can/frame.js';
import { archiveAttempts } from '../ui/error-archive.js';
const TYPES = ['BIT_ERROR', 'STUFF_ERROR', 'FORM_ERROR', 'CRC_ERROR', 'ACK_ERROR'];
const explanations = {
  BIT_ERROR: '송신 기준 비트와 관측 BUS 비트가 중재 영역 밖에서 달라졌습니다.',
  STUFF_ERROR: '동일 비트가 5개 연속된 뒤 보수 stuff bit 규칙을 위반했습니다.',
  FORM_ERROR: 'CRC delimiter 등 고정 recessive 필드가 dominant였습니다.',
  CRC_ERROR: 'de-stuff한 수신 비트에서 계산한 CRC15와 관측 CRC가 다릅니다.',
  ACK_ERROR: 'CRC가 유효한 프레임의 ACK 슬롯이 recessive로 남았습니다.'
};
export class DiagnosticExercises {
  constructor({ chooseFault = () => TYPES[randomInt(TYPES.length)], capacity = 64 } = {}) {
    this.chooseFault = chooseFault;
    this.capacity = capacity;
    this.records = new Map();
  }
  create() {
    const selected = this.chooseFault();
    if (!TYPES.includes(selected)) throw Error('INVALID_EXERCISE');
    const id = randomUUID(),
      bus = new CanBusEmulator({ sessionId: 'exercise-' + id, captureWaveform: false });
    bus.registerNode('TX');
    bus.registerNode('RX');
    const tx = createFrame(0x123, [0, 0, 0x43, 0x91]);
    const attempts = bus.transmitBatch([{ nodeId: 'TX', frame: tx }], {
      fault: selected,
      retryLimit: 1
    });
    const frames = attempts.map(a => ({
      ...a,
      id: a.frame.id,
      bytes: a.frame.data,
      timeUs: a.startUs,
      endUs: a.endUs,
      delivered: a.ok && a.accepted,
      frame: a.frame
    }));
    const record = { selected, submitted: false, archive: archiveAttempts(frames) };
    this.records.set(id, record);
    while (this.records.size > this.capacity) this.records.delete(this.records.keys().next().value);
    const wire = bits =>
      bits.map(b => ({ bit: b.bit, field: b.field, fieldIndex: b.fieldIndex, stuff: !!b.stuff }));
    return {
      exercise_id: id,
      bitrate: bus.bitrate,
      task: '관측 BUS 비트와 TX 기준을 비교해 최초 프로토콜 오류를 진단하고 근거를 제출하세요.',
      tx_reference: wire(tx.wire),
      attempts: attempts.map(a => ({
        attempt_id: a.attemptId,
        message_id: a.messageId,
        start_us: a.startUs,
        end_us: a.endUs,
        acked: a.acked,
        received: a.ok && a.accepted,
        wire: wire(a.frame.wire)
      })),
      controllers: [...bus.nodes.values()].map(n => ({
        node: n.id,
        tec: n.tec,
        rec: n.rec,
        state: n.state
      }))
    };
  }
  submit(id, diagnosis, notes) {
    const r = this.records.get(id);
    if (!r) throw Error('EXERCISE_NOT_FOUND');
    if (r.submitted) throw Error('ALREADY_SUBMITTED');
    if (!TYPES.includes(diagnosis)) throw Error('INVALID_DIAGNOSIS');
    if (typeof notes !== 'string' || notes.length > 4000) throw Error('INVALID_NOTES');
    r.submitted = true;
    return {
      exercise_id: id,
      submitted: true,
      correct: diagnosis === r.selected,
      chosen: diagnosis,
      revealed_error: r.selected,
      explanation: explanations[r.selected],
      notes,
      archive: r.archive
    };
  }
}
