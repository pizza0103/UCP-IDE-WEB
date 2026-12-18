// Data Hub charts: number/time parsing, value ranges and down-sampling shared by all protocol charts.
export const numeric = v =>
  v !== null && v !== undefined && String(v).trim() !== '' && Number.isFinite(Number(v));
export function parseUtc(input) {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|\+00:00)?$/.exec(
      String(input ?? '').trim()
    );
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number),
    ms = Number((m[7] ?? '').padEnd(3, '0'));
  const t = Date.UTC(y, mo - 1, d, h, mi, s, ms),
    v = new Date(t);
  return v.getUTCFullYear() === y &&
    v.getUTCMonth() === mo - 1 &&
    v.getUTCDate() === d &&
    h < 24 &&
    mi < 60 &&
    s < 60
    ? t
    : null;
}
export function domainsOf(points) {
  if (!points.length) return {};
  const out = {};
  for (const key of ['x', 'y']) {
    let lo = Infinity,
      hi = -Infinity;
    for (const p of points) {
      lo = Math.min(lo, p[key]);
      hi = Math.max(hi, p[key]);
    }
    out[key + 'Domain'] = lo === hi ? [lo - 1, hi + 1] : [lo, hi];
  }
  return out;
}
export function decimate(points, limit = 1200) {
  if (points.length <= limit) return points.slice();
  if (limit < 2) return points.slice(0, limit);
  return Array.from(
    { length: limit },
    (_, i) => points[Math.round((i * (points.length - 1)) / (limit - 1))]
  );
}
export function aisFields(d) {
  const h = new Map(d.headers.map(k => [k.toLowerCase(), k]));
  const pick = (...a) => a.map(k => h.get(k)).find(Boolean);
  return {
    mmsi: pick('mmsi'),
    time: pick('timestamp', 'datetime', 'time', 'tod'),
    lat: pick('latitude', 'lat'),
    lon: pick('longitude', 'lon'),
    sog: pick('sog'),
    cog: pick('cog'),
    name: pick('vessel_name', 'name')
  };
}
export function aisVessels(d) {
  const f = aisFields(d),
    seen = new Map();
  for (const r of d.records) {
    const id = String(r[f.mmsi] ?? '');
    if (/^\d{9}$/.test(id) && !seen.has(id)) seen.set(id, { id, name: r[f.name] || id });
  }
  return [...seen.values()];
}
export function aisSeries(d, { vessel, mode = 'time', measure = 'sog', limit = 1200 } = {}) {
  const f = aisFields(d);
  vessel ??= aisVessels(d)[0]?.id;
  const groups = new Map();
  let excluded = 0,
    filtered = 0;
  const key =
    f[measure] ?? (measure === 'latitude' ? f.lat : measure === 'longitude' ? f.lon : null);
  for (let i = 0; i < d.records.length; i++) {
    const r = d.records[i],
      id = String(r[f.mmsi] ?? ''),
      t = parseUtc(r[f.time]),
      lat = Number(r[f.lat]),
      lon = Number(r[f.lon]);
    if (
      d.validRows?.[i] === false ||
      !/^\d{9}$/.test(id) ||
      t === null ||
      !numeric(r[f.lat]) ||
      !numeric(r[f.lon]) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180 ||
      (mode !== 'track' &&
        (!key ||
          !numeric(r[key]) ||
          (measure === 'sog' && Number(r[key]) < 0) ||
          (measure === 'cog' && (Number(r[key]) < 0 || Number(r[key]) >= 360))))
    ) {
      excluded++;
      continue;
    }
    if (vessel !== 'ALL' && id !== vessel) {
      filtered++;
      continue;
    }
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({
      x: mode === 'track' ? lon : t,
      y: mode === 'track' ? lat : Number(r[key]),
      time: t,
      row: d.rowNumbers?.[i] ?? i + 2,
      mmsi: id,
      raw: r
    });
  }
  const matched = [...groups.values()].reduce((n, p) => n + p.length, 0),
    budget = Math.max(2, Math.floor(limit / Math.max(1, groups.size)));
  let remaining = limit;
  const series = [...groups]
    .map(([id, p]) => {
      p.sort((a, b) => a.time - b.time || a.row - b.row);
      const shown = decimate(p, Math.min(budget, remaining));
      remaining -= shown.length;
      return { id, name: id, connect: mode === 'track' || vessel !== 'ALL', points: shown };
    })
    .filter(s => s.points.length);
  const units = {
    sog: '대지속력 SOG (kn)',
    cog: '대지진로 COG (°)',
    latitude: '위도 (°)',
    longitude: '경도 (°)'
  };
  return {
    ...domainsOf([...groups.values()].flat()),
    series,
    total: d.records.length,
    matched,
    excluded,
    filtered,
    shown: series.reduce((n, s) => n + s.points.length, 0),
    xLabel: mode === 'track' ? '경도 (°)' : '기록 시각 (UTC)',
    yLabel: mode === 'track' ? '위도 (°)' : (units[measure] ?? measure),
    timeAxis: mode !== 'track',
    source: 'CSV_REPLAY',
    warning: matched ? '' : '유효한 선박 기록이 없습니다. UTC 시각·좌표·선택 항목을 확인하세요.',
    vessel,
    mode
  };
}
