// ARINC evidence history rules shared by the Node HTTP adapter (evidence-api.mjs, JSONL files) and the
// browser (browser-evidence-store.mjs, IndexedDB). Only consented anomalies/experiments/settings are stored.
import { receiveTiming } from './timing-demo.mjs';
import { receive, RULE_VERSION } from './receiver-pipeline.mjs';
import { evaluate } from './evaluator.mjs';
import { buildIcdIndex } from './nasa429.mjs';

export const HISTORY_POLICY =
  '동의한 이상/실험/설정만 저장; 정상 전체 저장 안 함. 초기화는 보관 처리.';
const esc = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';

export function createEvidenceService({ icd, manifest, readRows, store, icdHash, directory }) {
  const index = buildIcdIndex(icd.entries);
  return {
    async history(q) {
      const page = await (await store()).page(q);
      page.events = page.events.map(({ evaluation, ...e }) => e);
      return { ...page, directory, policy: HISTORY_POLICY };
    },
    async evaluations(q) {
      const page = await (await store()).page(q);
      return {
        ...page,
        events: page.events.map(e => ({ event_id: e.event_id, evaluation: e.evaluation }))
      };
    },
    async *exportLines(q, csv) {
      if (csv)
        yield 'event_id,session_id,equipment,receiver_verdict,observed_rules,evaluation_outcome,receiver_evidence_json,evaluation_json\r\n';
      for await (const { evaluation, ...e } of (await store()).export(q))
        yield csv
          ? [
              e.event_id,
              e.session_id,
              e.equipment,
              e.receiver.verdict,
              e.receiver.symptoms.join('|'),
              evaluation?.outcome,
              JSON.stringify(e),
              JSON.stringify(evaluation)
            ]
              .map(esc)
              .join(',') + '\r\n'
          : JSON.stringify({ receiverEvidence: e, evaluation }) + '\n';
    },
    /** POST /history/{archive,config,events}. Returns {status,data}; throws Error(code) for 4xx/5xx. */
    async post(route, b) {
      if (b.timestamp && !Number.isFinite(Date.parse(b.timestamp)))
        throw Error('TIMESTAMP_INVALID');
      if (b.consent !== true)
        return { status: 400, data: { error: 'LOCAL_STORAGE_CONSENT_REQUIRED' } };
      const s = await store();
      if (route === '/history/archive') {
        if (b.confirm !== 'ARCHIVE') throw Error('CONFIRM_REQUIRED');
        return { status: 200, data: await s.archive('confirmed') };
      }
      if (route === '/history/config') {
        if (!b.session_id || !b.key) throw Error('SESSION_KEY_REQUIRED');
        return {
          status: 200,
          data: {
            saved: !(await s.configure({
              event_id: b.session_id + ':config:' + b.key,
              session_id: b.session_id,
              timestamp: b.timestamp,
              action: 'CONFIGURATION',
              timebase: 'configuration-wall-clock',
              dataset_sha: manifest.output_csv_sha256,
              icd_sha: await icdHash,
              rules_version: RULE_VERSION,
              configuration: b.configuration
            }))
          }
        };
      }
      if (route === '/history/events') {
        if (!/^[\w:-]{1,160}$/.test(b.session_id ?? '') || !/^[\w:.-]{1,160}$/.test(b.key ?? ''))
          throw Error('SESSION_KEY_INVALID');
        if (!b.timestamp) throw Error('TIMESTAMP_REQUIRED');
        const ri = Number(b.record);
        if (!Number.isInteger(ri) || ri < 1) throw Error('RECORD_REQUIRED');
        const row = (await readRows(ri - 1, 1)).rows[0];
        // Raw+legitimate channel/time only. No reference truth and no unvalidated client previous state.
        const previous = b.previousEvidence ? receive(b.previousEvidence, index) : null;
        const receiver = b.arrivalInput
          ? receiveTiming(b.arrivalInput, index)
          : receive(
              {
                rawHex: b.rawHex,
                channel: { bus: Number(row.bus_index_0based), equipment: row.equipment_id },
                clock: {
                  seconds: Number(row.time_seconds_relative),
                  timebase: 'recording',
                  epoch: String(b.epoch ?? '')
                },
                previous,
                policies: b.policies ?? {}
              },
              index
            );
        const evaluation = b.evaluation ? evaluate(receiver, b.evaluation) : null;
        if (!receiver.symptoms.length && !evaluation)
          return { status: 200, data: { saved: false, reason: 'NORMAL_NOT_STORED' } };
        const evidence = {
          event_id: b.session_id + ':' + b.key,
          session_id: b.session_id,
          timestamp: b.timestamp,
          timebase: receiver.clock.timebase,
          source_seconds: Number(row.time_seconds_relative),
          source_record: ri,
          origin: evaluation ? 'SYNTHETIC_INJECTION' : 'OFFLINE_REPLAY',
          dataset_id: manifest.dataset_title,
          dataset_sha: manifest.output_csv_sha256,
          icd_sha: await icdHash,
          equipment: receiver.channel.equipment,
          source_channel: Number(row.bus_index_0based),
          label: receiver.word?.label ?? null,
          sdi: receiver.word?.sdi ?? null,
          received_hex: receiver.word?.hex ?? null,
          receiver,
          application_version: 'UCP-IDE 1.0',
          rules_version: RULE_VERSION,
          severity_policy: '미설정 · 항공기 위험도 판단 없음',
          policies: b.policies ?? {}
        };
        return {
          status: 201,
          data: { ...(await s.append(evidence, evaluation)), saved: true, receiver, evaluation }
        };
      }
      return { status: 405, data: { error: 'METHOD_NOT_ALLOWED' } };
    }
  };
}
