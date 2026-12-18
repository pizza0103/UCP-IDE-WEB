// MIL-local DOM presentation. Never schedules replay, decodes messages or creates diagnostic findings.
import { wordRoute } from './replay-projection.mjs';
import { milRecovery, milSourceChange } from './recovery.mjs';
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
function drawPath(topology, p, route) {
  const host = topology.querySelector('.mil-lanes');
  host.replaceChildren();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 800 65');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '기록된 버스와 선택 워드의 논리 기대 경로');
  const add = (tag, attrs, text) => {
    const e = document.createElementNS(svg.namespaceURI, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    svg.append(e);
    return e;
  };
  for (const [bus, y] of [
    ['A', 21],
    ['B', 43]
  ]) {
    const active = p.channel === bus && route.classification !== 'UNKNOWN';
    add(
      'text',
      { x: 4, y: y + 4, fill: active ? '#a0efe8' : '#8295a6', 'font-size': 12 },
      'BUS ' + bus
    );
    add('path', {
      d: `M 122 ${y} H 668`,
      stroke: active ? '#79dcd3' : '#375569',
      'stroke-width': active ? 3 : 1.3,
      class: 'mil-bus-trace' + (active ? ' is-active' : ''),
      'data-bus': bus,
      fill: 'none'
    });
    if (active)
      add('path', {
        d: `M 650 ${y - 4} L 662 ${y} L 650 ${y + 4}`,
        stroke: '#a8f6ef',
        'stroke-width': 2,
        fill: 'none'
      });
  }
  const label = v => (v === 'BROADCAST' ? '전체 RT 그룹' : (v ?? 'UNKNOWN'));
  for (const [x, v] of [
    [66, route.source],
    [670, route.target]
  ]) {
    add('rect', { x, y: 8, width: 64, height: 45, rx: 3, fill: '#204257', stroke: '#658c9f' });
    add(
      'text',
      {
        x: x + 32,
        y: 34,
        'text-anchor': 'middle',
        fill: '#def6fb',
        'font-size': v === 'BROADCAST' ? 10 : 12
      },
      label(v)
    );
  }
  add('path', {
    d: 'M 435 21 V 58 H 487',
    stroke: '#8097a8',
    'stroke-width': 1,
    'stroke-dasharray': '3 3',
    fill: 'none'
  });
  add('text', { x: 490, y: 62, fill: '#a8bbc9', 'font-size': 11 }, 'BM · passive tap');
  host.append(svg);
  topology.querySelector('.mil-route').textContent =
    route.classification === 'UNKNOWN'
      ? 'UNKNOWN 경로 · raw 방향/주소만 기록됨'
      : `${label(route.source)} → ${label(route.target)} · 선택 워드 논리 기대 역할 DERIVED`;
  for (const el of topology.querySelectorAll('.mil-actor'))
    el.classList.toggle(
      'is-active',
      el.dataset.actor !== 'BM' && [route.source, route.target].includes(el.dataset.actor)
    );
}
export function paintReplayEvidence(detail, p, options) {
  const { playing, chooseWord, openDiagnostic } = options;
  const topology = detail.querySelector('[data-mil-topology]'),
    sequence = detail.querySelector('[data-mil-sequence]'),
    evidence = detail.querySelector('[data-mil-evidence]');
  if (!topology) return;
  topology.replaceChildren();
  const title = node('div', 'BC / RT / BM · 논리 관계 DERIVED', 'mil-topology-title');
  topology.append(title);
  const actors = node('div', undefined, 'mil-actors');
  for (const actor of [
    'BC',
    ...p.nodes,
    ...(p.route.target === 'BROADCAST' ? ['BROADCAST'] : []),
    'BM'
  ]) {
    const active = actor !== 'BM' && [p.route.source, p.route.target].includes(actor);
    const el = node(
      'span',
      actor === 'BROADCAST' ? '전체 RT · 그룹' : actor === 'BM' ? 'BM · 관찰 전용' : actor,
      'mil-actor' + (active ? ' is-active' : '')
    );
    el.dataset.actor = actor;
    actors.append(el);
  }
  topology.append(actors);
  const lanes = node('div', undefined, 'mil-lanes');
  topology.append(lanes);
  topology.append(
    node(
      'div',
      p.route.classification === 'UNKNOWN'
        ? 'UNKNOWN 경로 · raw 방향/주소만 기록됨'
        : `${p.route.source} → ${p.route.target === 'BROADCAST' ? '전체 RT 그룹' : p.route.target} · 논리 관계 DERIVED`,
      'mil-route'
    )
  );
  topology.append(
    node(
      'small',
      `채널 ${p.channel ?? 'UNKNOWN'} ${p.channel ? 'RECORDED' : ''} · 논리 강조이며 실측 전파/응답시간 아님`
    )
  );
  drawPath(topology, p, p.route);
  topology.classList.toggle('is-playing', playing);
  topology.dataset.index = String(p.index);
  // Animation is a short CSS pulse on a committed record, never a playback clock.
  if (playing) {
    topology.classList.remove('mil-arrival');
    void topology.offsetWidth;
    topology.classList.add('mil-arrival');
  } else topology.classList.remove('mil-arrival');
  sequence.replaceChildren(node('h4', '추정/기대 워드 순서 · wire 순서 UNKNOWN'));
  for (const word of p.words) {
    const b = node(
      'button',
      `${word.label} · ${word.raw} · ${word.classification}`,
      'mil-sequence-word'
    );
    b.type = 'button';
    b.dataset.wordKey = word.key;
    b.title = '원본 필드: ' + word.sourceFields;
    if (word.value === null) {
      b.disabled = true;
      b.append(node('small', '해석 UNKNOWN · 원본 값 보존'));
    } else b.onclick = () => chooseWord(word.key);
    sequence.append(b);
  }
  const missing =
    p.wc === null ? 0 : Math.max(0, p.wc - p.words.filter(w => w.kind === 'DATA').length);
  if (missing)
    sequence.append(
      node('p', `UNKNOWN · 선언 WC 대비 DATA ${missing}개 없음 (파형 생성 안 함)`, 'mil-missing')
    );
  if (!p.words.length)
    sequence.append(node('p', 'UNKNOWN · 해석 가능한 워드 없음. 원본 보기로 확인하세요.'));
  evidence.replaceChildren(node('h4', 'DETECTED · 기존 진단'));
  if (!p.diagnostics.length)
    evidence.append(node('p', '0 · 미검출 (안전·공격 부재는 미검증)', 'mil-no-finding'));
  for (const e of p.diagnostics) {
    const b = node('button', e.type, 'mil-detected');
    b.type = 'button';
    b.onclick = () => openDiagnostic(e);
    evidence.append(b, node('p', e.evidence));
  }
  if (p.diagnostics.length) {
    const change = milSourceChange(p.sha, p.sourceRow, () => {
      if (evidence.isConnected) paintReplayEvidence(detail, p, options);
    });
    const rec = milRecovery({
      types: p.diagnostics.map(e => e.type),
      channel: p.channel,
      sourceRow: p.sourceRow,
      change
    });
    evidence.append(node('h4', '복구 절차 · 모의'));
    evidence.append(
      node(
        'p',
        `1. 수신 데이터 미사용 (${rec.types.join(', ')}) · 2. ${rec.action} · 3. 재시도 응답 재검사`,
        'mil-recovery-steps'
      )
    );
    for (const x of rec.restored)
      evidence.append(
        node(
          'p',
          `${x.field}: 수신 ${x.received || '(빈 값)'} → 재시도 ${x.retried}`,
          'mil-recovery-field'
        )
      );
    evidence.append(
      node(
        'p',
        `${rec.recovered ? '복구 완료(모의)' : '복구 미확정'} · ${rec.outcome} · 실제 버스 제어 아님`,
        rec.recovered ? 'mil-recovery-ok' : 'mil-missing'
      )
    );
  }
  evidence.append(
    node('h4', `SOURCE ANNOTATION · malicious=${p.annotations.malicious} · RECORDED`)
  );
  evidence.append(
    node(
      'p',
      `error=${p.annotations.error} · malicious=${p.annotations.malicious} · injected=${p.annotations.injected}`
    )
  );
  evidence.append(
    node(
      'small',
      `처리 prefix 라벨 수 DERIVED · malicious ${p.sourceCounts.malicious} / error ${p.sourceCounts.error} / injected ${p.sourceCounts.injected}`
    )
  );
  evidence.append(node('small', `근거 row ${p.sourceRow} · 독립 진단과 출처 라벨은 별개`));
}

export function markSelectedWord(detail, key, p) {
  for (const b of detail.querySelectorAll('[data-word-key]'))
    b.setAttribute('aria-pressed', String(b.dataset.wordKey === key));
  const target = detail.querySelector('[data-mil-topology]');
  if (target) {
    target.dataset.selectedWord = key;
    if (p)
      drawPath(
        target,
        p,
        wordRoute(
          p,
          p.words.find(w => w.key === key)
        )
      );
  }
}
