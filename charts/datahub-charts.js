// Data Hub charts: builds the per-protocol chart panel from the loaded CSV (initProtocolCharts).
import { arincGet } from '../modules/arinc429/src/static-dataset.mjs';
import { aisSeries, aisVessels } from './series.js';
import {
  canSeries,
  flightSeries,
  flightCanPreviewSeries,
  rs232CsvSeries,
  canRawCsvSeries
} from './protocols.js';
import { seriesMarkup, escape } from './chart-renderer.js';
import { buildIcdIndex } from '../modules/arinc429/src/nasa429.mjs';
import { detectWord } from '../modules/arinc429/src/receiver.mjs';
export function initProtocolCharts({ onSelect }) {
  const host = document.getElementById('datahub-protocol-charts'),
    state = {
      RS232: { vessel: null, mode: 'time', measure: 'sog', signal: 'roll_deg' },
      CAN: { signal: 'ROLL' },
      ARINC429: { bus: 0, key: null, from: 0, to: 60 },
      MIL: {}
    };
  let protocol = 'RS232',
    dataset = null,
    milMarkup = '',
    generation = 0,
    model = null,
    icd = null,
    index = null,
    events = [],
    redraw = null,
    controlsGeneration = 0;
  host.innerHTML =
    '<div class="datahub-protocol-tabs" role="group" aria-label="프로토콜 그래프 선택"><button data-chart-protocol="RS232">RS-232</button><button data-chart-protocol="CAN">CAN</button><button data-chart-protocol="ARINC429">ARINC 429</button><button data-chart-protocol="MIL">MIL-STD-1553B</button></div><div id="datahub-protocol-options" class="ui-actions"></div><div id="datahub-protocol-chart" aria-live="polite"></div>';
  const out = document.getElementById('datahub-protocol-chart'),
    options = document.getElementById('datahub-protocol-options');
  async function definitions() {
    if (!icd) {
      icd = (
        await arincGet('/api/arinc429/icd').catch(() => {
          throw Error('ICD 조회 실패');
        })
      ).entries;
      index = buildIcdIndex(icd);
    }
    return icd;
  }
  const key = d => [d.bus, d.label, d.sdi, d.name].join('|'),
    option = (v, n) => '<option value="' + escape(v) + '">' + escape(n) + '</option>';
  function select(id, value, fn) {
    const el = document.getElementById(id);
    el.value = value;
    el.onchange = fn;
  }
  async function controls() {
    const ticket = ++controlsGeneration,
      s = state[protocol];
    host.querySelectorAll('[data-chart-protocol]').forEach(b => {
      b.classList.toggle('is-active', b.dataset.chartProtocol === protocol);
      b.setAttribute('aria-pressed', String(b.dataset.chartProtocol === protocol));
    });
    if (protocol === 'RS232' && dataset?.profile === 'AIS') {
      const vessels = aisVessels(dataset);
      if (!s.vessel || (s.vessel !== 'ALL' && !vessels.some(v => v.id === s.vessel)))
        s.vessel = vessels[0]?.id;
      options.innerHTML =
        '<label>선박/MMSI <select id="datahub-vessel">' +
        option('ALL', '모든 선박 · 시계열 산점도') +
        vessels.map(v => option(v.id, v.name + ' · ' + v.id)).join('') +
        '</select></label><label>그래프 <select id="datahub-ais-mode">' +
        option('time', '시간에 따른 값') +
        option('track', '경도·위도 항적 (선박별)') +
        '</select></label><label>항목 <select id="datahub-ais-measure">' +
        ['sog', 'cog', 'latitude', 'longitude']
          .filter(k => dataset.headers.some(h => h.toLowerCase() === k))
          .map(k =>
            option(
              k,
              {
                sog: 'SOG · 대지속력 (kn)',
                cog: 'COG · 대지진로 (°)',
                latitude: '위도 (°)',
                longitude: '경도 (°)'
              }[k]
            )
          )
          .join('') +
        '</select></label><span class="ui-muted">AIS 원본 미리보기 · RS-232 전기 수신 증거 아님</span>';
      for (const [id, k] of [
        ['datahub-vessel', 'vessel'],
        ['datahub-ais-mode', 'mode'],
        ['datahub-ais-measure', 'measure']
      ])
        select(id, s[k], e => {
          s[k] = e.target.value;
          void draw();
        });
    } else if (protocol === 'RS232' && dataset?.profile === 'FLIGHT') {
      options.innerHTML =
        '<label>수치 <select id="datahub-rs-signal">' +
        dataset.headers
          .filter(k => k !== 't_s')
          .map(k => option(k, k))
          .join('') +
        '</select></label><span>Flight CSV 미리보기 · 수신 세션과 독립</span>';
      select('datahub-rs-signal', s.signal, e => {
        s.signal = e.target.value;
        void draw();
      });
    } else if (protocol === 'RS232' && dataset?.headers?.includes('sentence')) {
      const units = { sog: 'kn', cog: '°', heading: '°', latitude: '°', longitude: '°' };
      if (!units[s.signal]) s.signal = 'sog';
      options.innerHTML =
        '<label>AIS 값 <select id="datahub-rs-signal">' +
        Object.keys(units)
          .map(k => option(k, k.toUpperCase() + ' · 기록값 (' + units[k] + ')'))
          .join('') +
        '</select></label><span class="ui-muted">CSV 원본 문장 파싱 · 전기적 수신값 아님</span>';
      select('datahub-rs-signal', s.signal, e => {
        s.signal = e.target.value;
        void draw();
      });
    } else if (protocol === 'CAN') {
      const raw = dataset?.headers?.includes('can_id') && dataset?.headers?.includes('data_hex');
      const signals = raw
        ? ['DLC', 'ID', ...Array.from({ length: 8 }, (_, i) => 'BYTE' + i)]
        : [
            'ROLL',
            'PITCH',
            'HEADING',
            'AIRSPEED',
            'GROUNDSPEED',
            'ALT_MSL',
            'LAT',
            'LON',
            'BATT_V',
            'BATT_PCT'
          ];
      if (raw && !signals.includes(s.signal)) s.signal = 'DLC';
      if (!raw && !signals.includes(s.signal)) s.signal = 'ROLL';
      options.innerHTML =
        '<label>' +
        (raw ? '원본 필드' : 'DBC 신호') +
        ' <select id="datahub-can-signal">' +
        signals.map(k => option(k, k)).join('') +
        '</select></label><button id="datahub-can-refresh">그래프 새로 조회</button><span class="ui-muted">' +
        (raw
          ? '선택된 CAN CSV의 원본 필드 · 순번별 기록'
          : dataset?.profile === 'FLIGHT'
            ? 'Flight→DBC · 미전송 재구성'
            : '실제 CAN 수신 세션만 표시') +
        '</span>';
      select('datahub-can-signal', s.signal, e => {
        s.signal = e.target.value;
        void draw();
      });
      document.getElementById('datahub-can-refresh').onclick = () => void draw();
    } else if (protocol === 'ARINC429') {
      await definitions();
      if (ticket !== controlsGeneration) return;
      const list = icd.filter(d => d.bus === s.bus);
      if (!list.some(d => key(d) === s.key)) s.key = key(list[0]);
      options.innerHTML =
        '<label>장비 <select id="datahub-arinc-equipment">' +
        [...new Map(icd.map(d => [d.bus, d.equipmentName + ' (' + d.equipment + ')'])).entries()]
          .map(([id, n]) => option(id, n))
          .join('') +
        '</select></label><label>Label·ICD 파라미터 <select id="datahub-arinc-parameter">' +
        list.map(d => option(key(d), d.label + ' · ' + d.name + ' (' + d.unit + ')')).join('') +
        '</select></label><label>시작(s) <input id="datahub-arinc-from" type="number" min="0" max="6623" value="' +
        s.from +
        '"></label><label>끝(s) <input id="datahub-arinc-to" type="number" min="0" max="6623" value="' +
        s.to +
        '"></label><button id="datahub-arinc-range">구간 조회</button><span>최대 300초 / 1,200점</span>';
      select('datahub-arinc-equipment', String(s.bus), async e => {
        s.bus = Number(e.target.value);
        s.key = null;
        await controls();
        void draw();
      });
      select('datahub-arinc-parameter', s.key, e => {
        s.key = e.target.value;
        void draw();
      });
      document.getElementById('datahub-arinc-range').onclick = () => {
        s.from = Number(document.getElementById('datahub-arinc-from').value);
        s.to = Number(document.getElementById('datahub-arinc-to').value);
        void draw();
      };
    } else if (protocol === 'MIL') {
      options.textContent =
        'MIL 기록 메시지 분포 · 기존 시나리오 선택기에서 원본 또는 교육용 데이터를 선택하세요.';
    } else options.textContent = '선택한 데이터는 이 프로토콜 그래프의 입력이 아닙니다.';
  }
  async function draw() {
    const token = ++generation,
      s = state[protocol];
    try {
      if (protocol === 'RS232')
        model = dataset?.headers?.includes('sentence')
          ? rs232CsvSeries(dataset, s.signal)
          : dataset?.profile === 'AIS'
            ? aisSeries(dataset, s)
            : dataset?.profile === 'FLIGHT'
              ? flightSeries(dataset, s.signal)
              : { warning: '표시할 RS-232 수치 없음 · 원본 ATT/Flight/AIS CSV가 필요합니다.' };
      else if (protocol === 'CAN')
        model =
          dataset?.headers?.includes('can_id') && dataset?.headers?.includes('data_hex')
            ? canRawCsvSeries(dataset, s.signal)
            : dataset?.profile === 'FLIGHT'
              ? flightCanPreviewSeries(dataset, s.signal)
              : canSeries(window.appProtocolChartSnapshot?.(), s.signal);
      else if (protocol === 'MIL') {
        if (token === generation)
          out.innerHTML = milMarkup || '<p class="ui-muted">MIL 데이터를 선택하세요.</p>';
        return;
      } else if (dataset?.profile !== 'ARINC429')
        model = {
          warning: '표시할 ARINC 429 데이터 없음 · 상단 ARINC 429 오류 혼합 데이터를 선택하세요.'
        };
      else {
        await definitions();
        const spec = icd.find(d => key(d) === s.key);
        if (!spec) return;
        out.textContent = '서버에서 원본 워드를 조회·디코딩 중…';
        const q = new URLSearchParams({
          bus: String(s.bus),
          label: spec.label,
          parameter: spec.name,
          from: String(s.from),
          to: String(s.to),
          limit: '1000'
        });
        const data = await arincGet('/api/arinc429/series?' + q).catch(() => {
          throw Error('구간·파라미터 조회 실패 (0~6623초, 한 번에 300초 이하)');
        });
        if (token !== generation) return;
        const synthetic = events
          .filter(
            e =>
              Number(e.bus) === s.bus &&
              e.label === spec.label &&
              e.parameter === spec.name &&
              e.time >= s.from &&
              e.time <= s.to
          )
          .map(e => {
            const rx = detectWord(e.received, { bus: s.bus }, index);
            return {
              x: e.time,
              y: rx.value,
              row: e.record,
              raw: {
                raw_hex: e.received,
                original_hex: e.original,
                original_value: detectWord(e.original, { bus: s.bus }, index).value,
                received_value: rx.value,
                field: e.field,
                mode: e.injection_mode,
                origin: 'SYNTHETIC_INJECTION'
              },
              invalid: !rx.usable || (!!e.detected && e.detected !== 'ACCEPT'),
              status: [...new Set([rx.status, e.detected].filter(Boolean))].join(' / ')
            };
          })
          .filter(p => Number.isFinite(p.y))
          .slice(-200);
        model = {
          xDomain: data.xDomain,
          yDomain: data.yDomain,
          series: [
            {
              id: 'NASA_ORIGINAL',
              name: 'NASA 원본 · ' + spec.name,
              connect: true,
              points: data.points
            },
            ...(synthetic.length
              ? [
                  {
                    id: 'SYNTHETIC_INJECTION',
                    name: '합성 주입 · 빨강=사용 불가',
                    color: '#ffb778',
                    connect: false,
                    points: synthetic
                  }
                ]
              : [])
          ],
          total: dataset.meta.rows,
          matched: data.matched + synthetic.length,
          excluded: data.excluded,
          filtered: data.scanned - data.matched,
          windowText:
            '이번 조회 ' +
            data.from +
            '~' +
            data.to +
            '초 · 서버 검사 ' +
            data.scanned.toLocaleString() +
            '행 · 원본 ' +
            data.matched +
            '개 중 ' +
            data.shown +
            '개 / 합성 ' +
            synthetic.length +
            '개 (최근 수집 600건 중 해당 신호 최대 200건). 다른/미등록 신호는 진단 로그에서 확인',
          xLabel: '원본 기록 경과 시각 (s)',
          yLabel: spec.name + ' (' + data.unit + ')',
          source: 'CSV_REPLAY'
        };
      }
      if (token === generation) out.innerHTML = seriesMarkup(model);
    } catch (e) {
      if (token === generation) out.textContent = '그래프 오류: ' + e.message;
    }
  }
  host.querySelectorAll('[data-chart-protocol]').forEach(
    b =>
      (b.onclick = async () => {
        protocol = b.dataset.chartProtocol;
        await controls();
        await draw();
      })
  );
  function choose(ev) {
    if (ev.type === 'keydown' && !['Enter', ' '].includes(ev.key)) return;
    const p = ev.target.closest('[data-source-row]');
    if (!p) return;
    if (ev.type === 'keydown') ev.preventDefault();
    const point = model?.series
      .find(s => s.id === p.dataset.seriesId)
      ?.points.find(x => x.row === Number(p.dataset.sourceRow));
    if (!point) return;
    document.getElementById('datahub-chart-record').textContent =
      '원본 행 ' +
      point.row +
      (point.mmsi ? ' · MMSI ' + point.mmsi : '') +
      (point.time ? ' · UTC ' + new Date(point.time).toISOString() : '') +
      ' · ' +
      JSON.stringify(point.raw);
    onSelect?.(point.row);
  }
  out.addEventListener('click', choose);
  out.addEventListener('keydown', choose);
  window.addEventListener('app-arinc-diagnostic-event', e => {
    events.push(e.detail);
    if (events.length > 600) events.shift();
    if (protocol === 'ARINC429' && !redraw)
      redraw = setTimeout(() => {
        redraw = null;
        void draw();
      }, 300);
  });
  window.addEventListener('app-arinc-failures-cleared', () => {
    events = [];
    if (protocol === 'ARINC429') void draw();
  });
  return {
    async show(d) {
      dataset = d;
      generation++;
      milMarkup = '';
      const headers = new Set(d?.headers || []);
      protocol =
        d?.profile === 'ARINC429'
          ? 'ARINC429'
          : headers.has('can_id') && headers.has('data_hex')
            ? 'CAN'
            : 'RS232';
      await controls();
      await draw();
    },
    async showMil(records, name, html) {
      dataset = null;
      milMarkup = html;
      generation++;
      protocol = 'MIL';
      await controls();
      await draw();
    },
    refresh: draw
  };
}
