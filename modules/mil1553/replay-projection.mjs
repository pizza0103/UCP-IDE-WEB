// Presentation projection only. Parsing, word analysis and diagnostics are supplied by existing engines.
import { decimal, formatWord } from './dataset-core.mjs';
const originalHashes = new Set([
  '32bbf53c2835e1243602db46250d3116895c3a7fab34108391d21042fd3532c6',
  '9386cd13da677dcdf44ee694771247b9f9d6502d70834ab198565804e73c0bab',
  'ff640fa17f7610f471f83023deb87d9b3d724c5de9b51407ae72092109bc25aa',
  '10519b4c4f3db275d9a6d64eb3ab76f4ebcb65a93c5e6d11d7ffb577f100bf94',
  '0273bd83bca55070a2925c191080f42550f058edde2b8b3a80955ed61866d9f0',
  '280c5e8f265126a65eee0edcb25d95aab523eba9145bb79227292e598f8cde3b',
  '35cfc923ea784565fb49524bd392085884379daf3690ffb671ba2cfc63ffa852'
]);
export const classifyDatasetHash = hash =>
  originalHashes.has(hash)
    ? 'ISOT_ORIGINAL'
    : hash === 'c1c2b753f3518f7a55e679b089dac02f96e528a54b0383df0cd42135e2936a7f'
      ? 'EDUCATIONAL_SYNTHETIC'
      : 'LOCAL_UNVERIFIED';
const rt = v => {
  const n = decimal(v, 0, 30);
  return n === null ? null : 'RT' + n;
};
function route(x) {
  const r = x.raw,
    unknown = { source: null, target: null, classification: 'UNKNOWN' };
  if (x.mode && decimal(r.sa) === 31) return unknown;
  let source, target;
  if (x.conn === 'BC->RT') {
    source = 'BC';
    target = decimal(r.da) === 31 ? 'BROADCAST' : rt(r.da);
  } else if (x.conn === 'RT->BC') {
    source = rt(r.sa);
    target = 'BC';
  } else if (x.conn === 'RT->RT') {
    source = rt(r.sa);
    target = decimal(r.da) === 31 ? 'BROADCAST' : rt(r.da);
  }
  return source && target ? { source, target, classification: 'DERIVED' } : unknown;
}
const present = v => v !== undefined && v !== '' && v !== 'N/A' && v !== null;
export function wordRoute(p, w) {
  if (!w || p.route.classification === 'UNKNOWN') return p.route;
  const r = p.route;
  if (w.kind === 'COMMAND')
    return {
      source: 'BC',
      target:
        p.raw.connType === 'RT->RT'
          ? w.key === 'command0'
            ? r.target
            : r.source
          : r.source === 'BC'
            ? r.target
            : r.source,
      classification: 'DERIVED'
    };
  if (w.kind === 'STATUS')
    return {
      source: w.key === 'txSts' ? r.source : r.target,
      target: 'BC',
      classification: 'DERIVED'
    };
  return r;
}
function words(x) {
  const result = x.commandWords.map((value, i) => ({
    key: 'command' + i,
    kind: 'COMMAND',
    value,
    raw: formatWord(value),
    classification: 'DERIVED',
    label: 'COMMAND ' + (i + 1) + ' · 재구성',
    sourceFields: 'connType / sa / ssa / da / dsa / wc / modeCodeVal'
  }));
  const status = (key, value, label) => {
    if (present(x.raw[key]))
      result.push({
        key,
        kind: 'STATUS',
        value,
        raw: x.raw[key],
        classification: 'RECORDED',
        label,
        sourceFields: key
      });
  };
  status('txSts', x.txStatus, 'TX STATUS');
  for (let i = 0; i < 32; i++) {
    const raw = x.raw['dw' + i];
    if (!present(raw)) continue;
    const item = x.data.find(w => w.i === i);
    result.push({
      key: 'dw' + i,
      kind: 'DATA',
      value: item?.value ?? null,
      raw,
      classification: 'RECORDED',
      label: 'DATA ' + (i + 1),
      sourceFields: 'dw' + i
    });
  }
  status('rxSts', x.rxStatus, 'RX STATUS');
  return result;
}
export function createReplayProjection({ analysis, context, diagnostics }) {
  let epoch = '',
    folded = -1,
    seen = new Set(),
    malicious = 0,
    error = 0,
    injected = 0;
  return Object.freeze({
    read(index) {
      const c = context(),
        current = c.cursor;
      if (index === undefined) index = current;
      const identity = c.sessionId + '|' + (c.generation ?? 0);
      if (identity !== epoch || current < folded) {
        epoch = identity;
        folded = -1;
        seen = new Set();
        malicious = error = injected = 0;
      }
      if (!Number.isInteger(index) || index < 0 || index > current || c.checked < index + 1)
        return null;
      for (let i = folded + 1; i <= current; i++) {
        const x = analysis(i),
          r = route(x);
        for (const node of [r.source, r.target]) if (node?.startsWith('RT')) seen.add(node);
        malicious += x.raw.malicious === 'true';
        error += x.raw.error === 'true';
        injected += x.raw.injected === 'true';
      }
      folded = current;
      const x = analysis(index),
        r = route(x),
        raw = Object.freeze({ ...x.raw });
      const events = diagnostics()
        .filter(
          e => e.meta?.row === index + 2 && (!e.meta.sessionId || e.meta.sessionId === c.sessionId)
        )
        .map(e =>
          Object.freeze({
            type: e.type,
            evidence: e.evidence,
            raw: e.raw,
            provenance: e.provenance,
            sourceRow: e.meta.row
          })
        );
      return Object.freeze({
        index,
        sourceRow: index + 2,
        sessionId: c.sessionId,
        generation: c.generation ?? 0,
        filename: c.filename,
        family: c.family,
        sha: c.sha ?? null,
        raw,
        route: Object.freeze(r),
        nodes: Object.freeze([...seen].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)))),
        channel: ['A', 'B'].includes(raw.channel) ? raw.channel : null,
        words: Object.freeze(words(x).map(Object.freeze)),
        annotations: Object.freeze({
          error: raw.error ?? 'UNKNOWN',
          malicious: raw.malicious ?? 'UNKNOWN',
          injected: raw.injected ?? 'UNKNOWN'
        }),
        sourceCounts: Object.freeze({ malicious, error, injected, processed: current + 1 }),
        diagnostics: Object.freeze(events),
        capturedParity: 'UNKNOWN',
        timingUnit: 'UNKNOWN',
        authenticatedIdentity: 'UNKNOWN',
        mode: x.mode,
        modeCode: x.code,
        wc: x.wc
      });
    }
  });
}
