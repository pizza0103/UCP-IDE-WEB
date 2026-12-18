// Generic twin-tail delta-wing jet, flat-shaded on a 2D canvas (no 3D library).
// Chase view from behind and above; roll and pitch come from the flight CSV row.
const ring = (z, w, h, y = 0) => [
  [0, y + h, z],
  [w * 0.8, y + h * 0.55, z],
  [w, y - h * 0.15, z],
  [w * 0.55, y - h * 0.85, z],
  [0, y - h, z],
  [-w * 0.55, y - h * 0.85, z],
  [-w, y - h * 0.15, z],
  [-w * 0.8, y + h * 0.55, z]
];
const RINGS = [
  ring(8.6, 0.04, 0.04, -0.05),
  ring(6.6, 0.52, 0.5),
  ring(4, 1, 0.86, 0.05),
  ring(1, 1.4, 0.9),
  ring(-3.5, 1.45, 0.82),
  ring(-6.6, 0.95, 0.62)
];
const mirror = pts => pts.map(([x, y, z]) => [-x, y, z]);
function buildMesh() {
  const faces = [],
    add = (pts, color, kind = 'two') => faces.push({ pts, color, kind });
  for (let r = 0; r < RINGS.length - 1; r++)
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8,
        a = RINGS[r],
        b = RINGS[r + 1];
      add([a[i], a[j], b[j], b[i]], a[i][1] + a[j][1] < -0.4 ? '#4b5d68' : '#8aa0ad', 'hull');
    }
  add(RINGS.at(-1).slice().reverse(), '#1c2226', 'hull');
  const wing = [
    [1.25, 0, 2.2],
    [6.4, -0.12, -4.1],
    [6.4, -0.12, -5],
    [1.3, 0, -5.3]
  ];
  const stab = [
    [1.1, 0, -5.3],
    [3.5, -0.08, -7.1],
    [3.5, -0.08, -7.8],
    [0.95, 0, -7.6]
  ];
  const fin = [
    [0.95, 0.65, -3.6],
    [1.75, 3.2, -6.1],
    [1.95, 3.2, -7.4],
    [1, 0.55, -7.1]
  ];
  const intake = [
    [1.15, -0.05, 3.2],
    [1.75, -0.15, 2.2],
    [1.75, -0.6, -1.5],
    [1.2, -0.7, -1.5],
    [1.1, -0.6, 3.2]
  ];
  for (const side of [x => x, mirror]) {
    add(side(wing), '#7d95a3');
    add(side(stab), '#7590a0');
    add(side(fin), '#6c8697');
    add(side(intake), '#5a707d');
  }
  const c = [
    [0, 0.62, 5.6],
    [0.46, 0.95, 3.3],
    [0, 1.42, 3],
    [-0.46, 0.95, 3.3],
    [0, 1.02, 0.9]
  ];
  add([c[0], c[1], c[2]], '#23485a', 'hull');
  add([c[0], c[2], c[3]], '#23485a', 'hull');
  add([c[2], c[1], c[4]], '#1a3746', 'hull');
  add([c[2], c[4], c[3]], '#1a3746', 'hull');
  return faces;
}
const MESH = buildMesh();
const rad = d => (d * Math.PI) / 180;
function rotate([x, y, z], roll, pitch) {
  // Roll about the nose axis (right wing down for positive roll), then pitch about the wing axis.
  const cr = Math.cos(roll),
    sr = Math.sin(roll);
  [x, y] = [x * cr + y * sr, -x * sr + y * cr];
  const cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  [y, z] = [y * cp + z * sp, -y * sp + z * cp];
  return [x, y, z];
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
const norm = v => {
  const l = Math.hypot(...v) || 1;
  return v.map(x => x / l);
};
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${[16, 8, 0].map(s => Math.round(((n >> s) & 255) * k)).join(',')})`;
}
// Camera: behind, above and slightly to the right, looking at the jet.
const EYE = [4, 9.5, -21],
  LIGHT = norm([-0.4, 1, 0.35]);
const fwd = norm(sub([0, 0, 1.5], EYE)),
  right = norm(cross([0, 1, 0], fwd)),
  up = cross(fwd, right);
export function drawJet(ctx, W, H, { roll = 0, pitch = 0, glow = 0.5 } = {}) {
  const r = rad(Math.max(-75, Math.min(75, roll))),
    p = rad(Math.max(-30, Math.min(30, pitch)));
  const f = Math.min(W * 0.62, H) * 1.45,
    cx = W / 2,
    cy = H * 0.5;
  const project = v => {
    const d = sub(v, EYE),
      z = dot(d, fwd);
    return [cx + (dot(d, right) * f) / z, cy - (dot(d, up) * f) / z, z];
  };
  const drawn = [];
  for (const face of MESH) {
    const pts = face.pts.map(v => rotate(v, r, p));
    const center = pts.reduce((a, v) => a.map((x, i) => x + v[i] / pts.length), [0, 0, 0]);
    let n = norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
    const toEye = sub(EYE, center);
    if (face.kind === 'hull') {
      const z0 = face.pts.reduce((t, v) => t + v[2], 0) / face.pts.length,
        axis = rotate([0, 0, z0], r, p);
      if (dot(n, sub(center, axis)) < 0) n = n.map(x => -x);
      if (dot(n, toEye) <= 0) continue;
    } else if (dot(n, toEye) < 0) n = n.map(x => -x);
    const light =
      0.32 +
      0.68 * Math.max(0, dot(n, LIGHT)) +
      0.18 * Math.pow(Math.max(0, dot(norm(toEye), n)), 8);
    drawn.push({
      xy: pts.map(project),
      depth: dot(sub(center, EYE), fwd),
      fill: shade(face.color, Math.min(1.25, light))
    });
  }
  drawn.sort((a, b) => b.depth - a.depth);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 0.6;
  for (const d of drawn) {
    ctx.beginPath();
    d.xy.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = d.fill;
    ctx.fill();
    ctx.strokeStyle = 'rgba(205,230,240,.16)';
    ctx.stroke();
  }
  // Twin exhaust glow at the tail, scaled by throttle.
  for (const x of [-0.42, 0.42]) {
    const [ex, ey] = project(rotate([x, -0.05, -6.7], r, p));
    const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, f * 0.022 * (1 + glow));
    g.addColorStop(0, `rgba(255,190,120,${0.55 + 0.4 * glow})`);
    g.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ex, ey, f * 0.022 * (1 + glow), 0, 7);
    ctx.fill();
  }
  return drawn.length;
}
