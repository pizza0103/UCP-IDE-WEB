// Data Hub preview: finds numeric columns and draws a quick chart of them.
const escape = v =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const numeric = v => typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v));

export function numericColumns(dataset) {
  return dataset.headers.filter(h =>
    dataset.records.some((r, i) => dataset.validRows?.[i] !== false && numeric(r[h]))
  );
}

export function buildNumericChart(dataset, mapping = {}) {
  const columns = numericColumns(dataset);
  const model = {
    points: [],
    excludedRows: dataset.records.length,
    mapping: { ...mapping },
    connect: dataset.profile !== 'AIS',
    xDomain: [],
    yDomain: [],
    warning: ''
  };
  if (['mmsi', 'imo'].includes(String(mapping.x).toLowerCase())) {
    model.warning = 'MMSI/IMO는 식별 번호입니다. 시각 또는 좌표 축을 선택하세요.';
    return model;
  }
  if (!columns.includes(mapping.x) || !columns.includes(mapping.y)) {
    model.warning = 'Select numeric X and Y columns to map the chart.';
    return model;
  }
  dataset.records.forEach((r, i) => {
    if (dataset.validRows?.[i] === false || !numeric(r[mapping.x]) || !numeric(r[mapping.y]))
      return;
    model.points.push({
      x: Number(r[mapping.x]),
      y: Number(r[mapping.y]),
      row: dataset.rowNumbers?.[i] ?? i + 2
    });
  });
  model.excludedRows -= model.points.length;
  if (!model.points.length) {
    model.warning = 'No valid rows contain both numeric X and Y values.';
    return model;
  }
  const domain = key => {
    let min = Infinity,
      max = -Infinity;
    for (const p of model.points) {
      min = Math.min(min, p[key]);
      max = Math.max(max, p[key]);
    }
    if (min === max) {
      const pad = Math.abs(min) * 0.05 || 1;
      return [min - pad, max + pad];
    }
    return [min, max];
  };
  model.xDomain = domain('x');
  model.yDomain = domain('y');
  return model;
}

export function numericChartMarkup(model, selectedRow = null) {
  if (model.warning) return `<p class="ui-muted datahub-chart-empty">${escape(model.warning)}</p>`;
  const left = 74,
    top = 18,
    width = 630,
    height = 155;
  const sx = x => left + ((x - model.xDomain[0]) / (model.xDomain[1] - model.xDomain[0])) * width;
  const sy = y =>
    top + height - ((y - model.yDomain[0]) / (model.yDomain[1] - model.yDomain[0])) * height;
  const fmt = v => Number(v.toPrecision(5)).toLocaleString('en-US', { maximumFractionDigits: 5 });
  const label = axis =>
    `${model.mapping[axis + 'Label'] || model.mapping[axis]}${model.mapping[axis + 'Unit'] ? ' (' + model.mapping[axis + 'Unit'] + ')' : ''}`;
  const stride = Math.max(1, Math.ceil(model.points.length / 1200));
  const shown = model.points.filter((p, i) => i % stride === 0 || i === model.points.length - 1);
  const ticks = Array.from({ length: 5 }, (_, i) => i / 4);
  const isTimeline = ['t_s', 'time', 'timestamp'].includes(String(model.mapping.x).toLowerCase());
  const active =
    model.points.find(p => selectedRow !== null && p.row === Number(selectedRow)) || null;
  const selectedGuide = active
    ? `<g class="datahub-chart-crosshair" aria-hidden="true"><path d="M${sx(active.x).toFixed(2)} ${top}V${top + height} M${left} ${sy(active.y).toFixed(2)}H${left + width}"/><circle cx="${sx(active.x).toFixed(2)}" cy="${sy(active.y).toFixed(2)}" r="6.2"/></g>`
    : '';
  const selectedDetail = active
    ? `<div class="datahub-point-inspector" role="status"><strong>SELECTED SOURCE ROW ${active.row}</strong><span>${escape(label('x'))}: <b>${fmt(active.x)}</b></span><span>${escape(label('y'))}: <b>${fmt(active.y)}</b></span><span>CSV 원본 값 · 변환 없음</span></div>`
    : `<div class="datahub-point-inspector" role="status"><span>표의 행 또는 그래프 지점을 선택하면 해당 원본값과 위치를 연결해 표시합니다.</span></div>`;
  const polyline =
    model.connect !== false && shown.length > 1
      ? `<polyline class="datahub-series-line" points="${shown.map(p => `${sx(p.x).toFixed(3)},${sy(p.y).toFixed(3)}`).join(' ')}" fill="none" stroke="#49d6e6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" pointer-events="none"/>`
      : '';
  return `<svg id="datahub-chart-svg" viewBox="0 0 750 230" role="img" aria-label="${escape(label('y') + ' versus ' + label('x'))}" data-valid-points="${model.points.length}" data-rendered-points="${shown.length}">
 <title>${escape(label('y') + ' versus ' + label('x'))} · ${model.points.length} valid source rows</title>
 ${ticks
   .map(t => {
     const x = left + t * width,
       y = top + height - t * height;
     return `<path class="datahub-gridline" d="M${x},${top}V${top + height} M${left},${y}H${left + width}"/><text x="${x}" y="191" text-anchor="middle">${fmt(model.xDomain[0] + t * (model.xDomain[1] - model.xDomain[0]))}</text><text x="65" y="${y + 4}" text-anchor="end">${fmt(model.yDomain[0] + t * (model.yDomain[1] - model.yDomain[0]))}</text>`;
   })
   .join('')}
 <path class="datahub-axis" d="M${left},${top}V${top + height}H${left + width}"/>
 ${polyline}
 ${selectedGuide}
 ${shown
   .filter(
     (p, i) =>
       !isTimeline || i % Math.max(1, Math.floor(shown.length / 90)) === 0 || i === shown.length - 1
   )
   .map(
     p =>
       `<circle cx="${sx(p.x).toFixed(3)}" cy="${sy(p.y).toFixed(3)}" r="2.6" data-source-row="${p.row}" data-x="${p.x}" data-y="${p.y}"><title>row ${p.row}: ${escape(label('x'))}=${p.x}; ${escape(label('y'))}=${p.y}</title></circle>`
   )
   .join('')}
 <text x="${left + width / 2}" y="218" text-anchor="middle">${escape(label('x'))}</text><text transform="translate(17 ${top + height / 2}) rotate(-90)" text-anchor="middle">${escape(label('y'))}</text></svg>${selectedDetail}<div class="ui-muted">${model.points.length.toLocaleString()} valid numeric pairs · ${model.excludedRows.toLocaleString()} rows excluded (invalid row / blank / nonnumeric)${stride > 1 ? ` · ${shown.length.toLocaleString()} evenly spaced source points shown; axes use all valid pairs` : ''}</div>`;
}
