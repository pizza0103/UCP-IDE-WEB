// Data Hub charts: draws one protocol series as an SVG line chart (escape, seriesMarkup).
import { protocolSource } from './protocols.js';
export const escape = v =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export function seriesMarkup(m) {
  if (m.warning)
    return '<p class="datahub-chart-empty" role="status">' + escape(m.warning) + '</p>';
  const all = m.series.flatMap(s => s.points);
  if (!all.length) return '<p>표시할 유효한 수치가 없습니다.</p>';
  const domain = k => {
      let lo = Infinity,
        hi = -Infinity;
      for (const p of all) {
        lo = Math.min(lo, p[k]);
        hi = Math.max(hi, p[k]);
      }
      const provided = m[k + 'Domain'];
      if (provided) {
        lo = Math.min(lo, provided[0]);
        hi = Math.max(hi, provided[1]);
      }
      return lo === hi ? [lo - 1, hi + 1] : [lo, hi];
    },
    xd = domain('x'),
    yd = domain('y');
  const sx = x => 70 + ((x - xd[0]) / (xd[1] - xd[0])) * 620,
    sy = y => 170 - ((y - yd[0]) / (yd[1] - yd[0])) * 145,
    fmt = n => Number(n.toPrecision(6)).toLocaleString('en-US', { maximumFractionDigits: 5 }),
    time = n => new Date(n).toISOString().slice(11, 19);
  const ticks = [0, 0.25, 0.5, 0.75, 1]
    .map(t => {
      const x = 70 + t * 620,
        y = 170 - t * 145;
      return (
        '<path d="M' +
        x +
        ' 25V170M70 ' +
        y +
        'H690" stroke="#284150"/><text x="' +
        x +
        '" y="188" text-anchor="middle">' +
        escape(m.timeAxis ? time(xd[0] + t * (xd[1] - xd[0])) : fmt(xd[0] + t * (xd[1] - xd[0]))) +
        '</text><text x="62" y="' +
        (y + 4) +
        '" text-anchor="end">' +
        fmt(yd[0] + t * (yd[1] - yd[0])) +
        '</text>'
      );
    })
    .join('');
  const colors = ['#65e0e7', '#ffa968', '#a5db83', '#d8a3f4', '#f4db77'];
  const series = m.series
    .map((s, i) => {
      const color = s.color ?? colors[i % colors.length];
      return (
        '<g data-series="' +
        escape(s.id) +
        '">' +
        (s.connect && s.points.length > 1
          ? '<polyline data-series-line="' +
            escape(s.id) +
            '" points="' +
            s.points.map(p => sx(p.x).toFixed(2) + ',' + sy(p.y).toFixed(2)).join(' ') +
            '" fill="none" stroke="' +
            color +
            '" stroke-width="1.7"/>'
          : '') +
        s.points
          .map(
            p =>
              '<circle tabindex="0" role="button" aria-label="원본 행 ' +
              p.row +
              '" data-source-row="' +
              p.row +
              '" data-series-id="' +
              escape(s.id) +
              '" cx="' +
              sx(p.x).toFixed(2) +
              '" cy="' +
              sy(p.y).toFixed(2) +
              '" r="2.7" fill="' +
              (p.invalid ? '#ff8f8f' : color) +
              '"><title>' +
              escape(
                '원본 행 ' +
                  p.row +
                  (p.mmsi ? ' · MMSI ' + p.mmsi : '') +
                  (p.time ? ' · ' + new Date(p.time).toISOString() : '') +
                  ' · ' +
                  m.yLabel +
                  ' = ' +
                  p.y +
                  (p.raw?.raw_hex ? ' · HEX ' + p.raw.raw_hex : '') +
                  (p.status ? ' · ' + p.status : '')
              ) +
              '</title></circle>'
          )
          .join('') +
        '</g>'
      );
    })
    .join('');
  const last = all.reduce((a, b) => (a.x > b.x ? a : b));
  return (
    '<div class="datahub-chart-source">' +
    escape(protocolSource(m.source)) +
    ' · ' +
    escape(m.session ?? '원본 미리보기 · 전송 없음') +
    '</div><svg class="datahub-protocol-svg" viewBox="0 0 740 225" role="img" aria-label="' +
    escape(m.yLabel + ' / ' + m.xLabel) +
    '"><g fill="#c0d4e0" font-size="10">' +
    ticks +
    series +
    '<text x="380" y="214" text-anchor="middle">' +
    escape(m.xLabel) +
    '</text><text transform="translate(15 100) rotate(-90)" text-anchor="middle">' +
    escape(m.yLabel) +
    '</text></g></svg><div class="datahub-chart-legend">' +
    m.series
      .map(
        (s, i) =>
          '<span style="color:' +
          (s.color ?? colors[i % colors.length]) +
          '">' +
          escape(s.name ?? s.id) +
          (s.connect ? ' · 연결선' : ' · 산점도') +
          '</span>'
      )
      .join(' ') +
    '</div><p class="ui-muted">' +
    escape(m.windowText ?? '') +
    ' · 원본 ' +
    (m.total ?? 0).toLocaleString() +
    '개 · 선택 조건 ' +
    (m.matched ?? all.length).toLocaleString() +
    '개 · 표시 ' +
    all.length.toLocaleString() +
    '개 · 필터 제외 ' +
    (m.filtered ?? 0).toLocaleString() +
    '개 · 잘못된 값 제외 ' +
    (m.excluded ?? 0).toLocaleString() +
    '개 · 표본 생략 ' +
    Math.max(0, (m.matched ?? all.length) - all.length).toLocaleString() +
    '개 · 최대 1,200개 균등 표본 · 마지막 ' +
    escape(
      m.timeAxis
        ? new Date(last.x).toISOString()
        : fmt(last.x) + (String(m.xLabel).includes('순번') ? ' 번' : ' s')
    ) +
    '</p><div id="datahub-chart-record" class="datahub-point-inspector" aria-live="polite">점을 선택하면 원본 행·시각·HEX/수치를 표시합니다.</div>'
  );
}
