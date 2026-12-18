// Original procedural mesh, metres in body axes: X right, Y nose, Z up.
// The displayed shape may be enlarged, but the received MSL altitude is never scaled.
// Geometrically scaled generic light fixed-wing reference, not a claimed aircraft
// identity. CAD dimensions are USER DECLARED, since flight_3min.csv has no airframe
// model/wingspan metadata. Body X=right, Y=nose, Z=up, all coordinates in metres.
export const REFERENCE_AIRFRAME = { span: 12, length: 8.7, height: 3 };
export function validateAirframeDimensions(value = {}) {
  const result = {};
  for (const [key, limit] of Object.entries({ span: [3, 45], length: [3, 45], height: [1, 15] })) {
    const n = value[key] ?? REFERENCE_AIRFRAME[key];
    if (!Number.isFinite(n) || n < limit[0] || n > limit[1])
      throw Error(`Invalid airframe ${key}: expected ${limit[0]}..${limit[1]}m`);
    result[key] = n;
  }
  return result;
}
export function aircraftMesh(dimensions = REFERENCE_AIRFRAME) {
  const { span, length, height } = validateAirframeDimensions(dimensions);
  const scale = [span / 12, length / 8.7, height / 3],
    out = [];
  const light = [-0.29, 0.53, 0.79],
    normalize = v => {
      const l = Math.hypot(...v) || 1;
      return v.map(c => c / l);
    };
  const tri = (a, b, c, color) => {
    const u = a.map((v, i) => b[i] - v),
      v = a.map((w, i) => c[i] - w);
    const normal = normalize([
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0]
    ]);
    const brightness =
      0.58 +
      0.42 *
        Math.max(
          0,
          normal.reduce((sum, n, i) => sum + n * light[i], 0)
        );
    for (const pt of [a, b, c])
      out.push(...pt.map((n, i) => n * scale[i]), ...color.map(n => Math.min(1, n * brightness)));
  };
  const quad = (a, b, c, d, color) => {
    tri(a, b, c, color);
    tri(a, c, d, color);
  };
  const closedWing = (xy, zUpper, zLower, color) => {
    const upper = xy.map(([x, y], i) => [x, y, zUpper[i]]),
      lower = xy.map(([x, y], i) => [x, y, zLower[i]]);
    for (let i = 1; i < xy.length - 1; i++) {
      tri(upper[0], upper[i], upper[i + 1], color);
      tri(
        lower[0],
        lower[i + 1],
        lower[i],
        color.map(n => n * 0.65)
      );
    }
    for (let i = 0; i < xy.length; i++)
      quad(
        lower[i],
        lower[(i + 1) % xy.length],
        upper[(i + 1) % xy.length],
        upper[i],
        color.map(n => n * 0.86)
      );
  };
  const panel = (polygon, lower, upper, color) =>
    closedWing(
      polygon,
      polygon.map(() => upper),
      polygon.map(() => lower),
      color
    );
  // Aerodynamic fuselage: 16 sided longitudinal ellipsoid with smooth radius
  // distribution, unlike the earlier featureless rectangular prism.
  const fuselage = [
    [-3.7, 0.14, 0.22, 0.29],
    [-3.2, 0.33, 0.34, 0.35],
    [-2.5, 0.49, 0.47, 0.45],
    [-1.6, 0.55, 0.52, 0.52],
    [-0.5, 0.54, 0.49, 0.54],
    [0.8, 0.48, 0.44, 0.5],
    [2, 0.36, 0.36, 0.43],
    [3, 0.24, 0.27, 0.35],
    [3.9, 0.15, 0.17, 0.25],
    [4.65, 0.02, 0.03, 0.16]
  ];
  const rings = fuselage.map(([y, rx, rz, zc]) =>
    Array.from({ length: 16 }, (_, i) => {
      const a = (2 * Math.PI * i) / 16;
      return [Math.cos(a) * rx, y, zc + Math.sin(a) * rz];
    })
  );
  const white = [0.89, 0.94, 0.99],
    underside = [0.68, 0.77, 0.85],
    accent = [0.08, 0.52, 0.8];
  for (let j = 0; j < rings.length - 1; j++)
    for (let i = 0; i < 16; i++) {
      const k = (i + 1) % 16,
        a = rings[j][i],
        b = rings[j + 1][i],
        c = rings[j + 1][k],
        d = rings[j][k];
      const z = (a[2] + b[2] + c[2] + d[2]) / 4;
      quad(a, b, c, d, z < 0.3 ? underside : white);
    }
  for (let i = 1; i < 15; i++) tri(rings[0][0], rings[0][i + 1], rings[0][i], white);
  // 12m high-aspect-ratio wings with tapered tips, chord, aerodynamic camber
  for (const sign of [-1, 1]) {
    const xy = [
      [sign * 0.4, 1.0],
      [sign * 1.7, 0.85],
      [sign * 5.65, -0.24],
      [sign * 6, -0.55],
      [sign * 5.67, -1.15],
      [sign * 1.55, -1.3],
      [sign * 0.4, -1.15]
    ];
    const upper = [0.53, 0.57, 0.67, 0.66, 0.56, 0.47, 0.48],
      lower = [0.34, 0.37, 0.4, 0.41, 0.34, 0.3, 0.31];
    closedWing(
      sign < 0 ? xy.slice().reverse() : xy,
      sign < 0 ? upper.slice().reverse() : upper,
      sign < 0 ? lower.slice().reverse() : lower,
      white
    );
    // high visibility tip markings: visual material only, not extra physical span
    const tip = [
      [sign * 5.65, -0.24],
      [sign * 6, -0.55],
      [sign * 5.67, -1.15],
      [sign * 5.42, -1.11]
    ];
    panel(
      sign < 0 ? tip.reverse() : tip,
      0.66,
      0.676,
      sign < 0 ? [0.76, 0.14, 0.12] : [0.11, 0.55, 0.83]
    );
    // horizontal tailplane
    const tail = [
      [sign * 0.27, -2.85],
      [sign * 2.45, -3.23],
      [sign * 2.6, -3.72],
      [sign * 0.27, -3.62]
    ];
    panel(sign < 0 ? tail.reverse() : tail, 0.54, 0.69, underside);
  }
  // Swept vertical stabilizer with a real 3D root and tapered tip.
  const fin = [
    [-3.65, 0.57],
    [-3.37, 3.0],
    [-2.82, 3.0],
    [-2.5, 0.79]
  ];
  for (let i = 0; i < fin.length; i++) {
    const j = (i + 1) % fin.length;
    quad(
      [-0.12, ...fin[i]],
      [0.12, ...fin[i]],
      [0.12, ...fin[j]],
      [-0.12, ...fin[j]],
      [0.96, 0.95, 0.93]
    );
  }
  for (let i = 1; i < fin.length - 1; i++) {
    tri([-0.12, ...fin[0]], [-0.12, ...fin[i]], [-0.12, ...fin[i + 1]], [0.77, 0.84, 0.92]);
    tri([0.12, ...fin[0]], [0.12, ...fin[i + 1]], [0.12, ...fin[i]], [0.77, 0.84, 0.92]);
  }
  // Glazed canopy, elongated instead of a dark cuboid; rear cockpit highlights.
  const glass = [0.045, 0.13, 0.19];
  const canopy = [
    [-0.34, 0.92, 0.84],
    [0.34, 0.92, 0.84],
    [0.42, 1.15, 1.13],
    [-0.42, 1.15, 1.13],
    [-0.32, 2.7, 0.84],
    [0.32, 2.7, 0.84],
    [0, 2.6, 1.02]
  ];
  quad(canopy[0], canopy[1], canopy[2], canopy[3], glass);
  tri(canopy[3], canopy[2], canopy[6], [0.11, 0.26, 0.35]);
  tri(canopy[3], canopy[6], canopy[4], glass);
  tri(canopy[2], canopy[5], canopy[6], glass);
  // Propeller and spinner: visual recognition without replacing unknown identity.
  for (let i = 0; i < 12; i++) {
    const a = (2 * Math.PI * i) / 12,
      b = (2 * Math.PI * (i + 1)) / 12;
    tri(
      [0.0, 4.84, 0.16],
      [0.14 * Math.cos(a), 4.65, 0.16 + 0.14 * Math.sin(a)],
      [0.14 * Math.cos(b), 4.65, 0.16 + 0.14 * Math.sin(b)],
      [0.82, 0.85, 0.9]
    );
  }
  quad(
    [-0.04, 4.84, -1],
    [0.04, 4.84, -1],
    [0.04, 4.84, 1.24],
    [-0.04, 4.84, 1.24],
    [0.13, 0.18, 0.23]
  );
  // Distinct flight direction stripes on upper wings, physically surface-bound.
  for (const sign of [-1, 1]) {
    const stripe = [
      [sign * 2.9, 0.45, 0.61],
      [sign * 3.35, 0.33, 0.64],
      [sign * 3.35, -1.1, 0.57],
      [sign * 2.9, -1.04, 0.55]
    ];
    quad(...(sign < 0 ? stripe.reverse() : stripe), accent);
  }
  return out;
}
export function receivedFlightPose(t) {
  const usable = q => q && ['VALID', 'STALE'].includes(q.validity) && q.signal;
  const p = usable(t?.position),
    a = usable(t?.altitude),
    att = usable(t?.attitude);
  if (
    !p ||
    !a ||
    !att ||
    ![p.LAT, p.LON, a.ALT_MSL, att.ROLL, att.PITCH, att.HEADING].every(Number.isFinite) ||
    Math.abs(p.LAT) > 90 ||
    Math.abs(p.LON) > 180
  )
    return null;
  return {
    lon: p.LON,
    lat: p.LAT,
    altitude: a.ALT_MSL,
    roll: att.ROLL,
    pitch: att.PITCH,
    heading: att.HEADING,
    source: p.source || 'RX',
    validity: [t.position, t.altitude, t.attitude].some(q => q.validity === 'STALE')
      ? 'STALE'
      : 'VALID'
  };
}
export function rotateAircraftVertex([x, y, z], pose) {
  const r = (pose.roll * Math.PI) / 180,
    p = (pose.pitch * Math.PI) / 180,
    h = (pose.heading * Math.PI) / 180;
  const rx = x * Math.cos(r) + z * Math.sin(r),
    rz = -x * Math.sin(r) + z * Math.cos(r);
  const py = y * Math.cos(p) - rz * Math.sin(p),
    pz = y * Math.sin(p) + rz * Math.cos(p);
  return [rx * Math.cos(h) + py * Math.sin(h), -(-rx * Math.sin(h) + py * Math.cos(h)), pz];
}
export function mercatorModelMatrix(m, origin, metres) {
  const out = new Float32Array(16);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) out[col * 4 + row] = m[col * 4 + row] * metres;
    out[12 + row] = m[row] * origin.x + m[4 + row] * origin.y + m[8 + row] * origin.z + m[12 + row];
  }
  return out;
}
export function receivedFlightTrack(frames) {
  let altitude = null;
  const track = [];
  for (const f of frames || []) {
    if (!f.delivered) continue;
    if (f.id === 48 && Number.isFinite(f.values?.ALT_MSL)) altitude = f.values.ALT_MSL;
    if (f.id === 64 && Number.isFinite(f.values?.LAT) && Number.isFinite(f.values?.LON)) {
      const z = Number.isFinite(f.values.ALT_MSL) ? f.values.ALT_MSL : altitude;
      if (z !== null && Math.abs(f.values.LAT) <= 90 && Math.abs(f.values.LON) <= 180)
        track.push({ lon: f.values.LON, lat: f.values.LAT, altitude: z });
    }
  }
  return track.slice(-1800);
}
export function createAircraftLayer(
  getPose,
  {
    getTrack = () => [],
    getDimensions = () => REFERENCE_AIRFRAME,
    onDraw = () => {},
    onError = () => {},
    symbolScale = 1
  } = {}
) {
  let program,
    buffer,
    vao,
    position,
    color,
    matrix,
    count = 0;
  let modelKey = '',
    mesh = aircraftMesh(),
    lastGeometryKey = null,
    cachedVertices = null;
  return {
    id: 'primary-aircraft-3d',
    type: 'custom',
    renderingMode: '3d',
    onAdd(map, gl) {
      try {
        this.map = map;
        const compile = (type, source) => {
          const s = gl.createShader(type);
          gl.shaderSource(s, source);
          gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
          return s;
        };
        const vs = compile(
          gl.VERTEX_SHADER,
          '#version 300 es\nin vec3 a_position;in vec3 a_color;uniform mat4 u_matrix;out vec3 v_color;void main(){gl_Position=u_matrix*vec4(a_position,1.0);v_color=a_color;}'
        );
        const fs = compile(
          gl.FRAGMENT_SHADER,
          '#version 300 es\nprecision highp float;in vec3 v_color;out vec4 fragColor;void main(){fragColor=vec4(v_color,1.0);}'
        );
        program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS))
          throw Error(gl.getProgramInfoLog(program));
        position = gl.getAttribLocation(program, 'a_position');
        color = gl.getAttribLocation(program, 'a_color');
        matrix = gl.getUniformLocation(program, 'u_matrix');
        buffer = gl.createBuffer();
        vao = gl.createVertexArray();
      } catch (e) {
        onError(e.message);
      }
    },
    render(gl, args) {
      const pose = getPose();
      if (!pose || !program || gl.isContextLost()) return;
      try {
        const mapMatrix = args?.defaultProjectionData?.mainMatrix || args;
        if (!mapMatrix || mapMatrix.length !== 16) return;
        const mc = globalThis.maplibregl.MercatorCoordinate.fromLngLat(
            [pose.lon, pose.lat],
            pose.altitude
          ),
          metres = mc.meterInMercatorCoordinateUnits();
        const dimensions = getDimensions();
        const nextKey = [dimensions.span, dimensions.length, dimensions.height].join(':');
        if (nextKey !== modelKey) {
          mesh = aircraftMesh(dimensions);
          modelKey = nextKey;
        }
        const track = getTrack();
        const firstTrack = track[0],
          lastTrack = track.at(-1);
        const geometryKey = [
          modelKey,
          pose.lon,
          pose.lat,
          pose.altitude,
          pose.roll,
          pose.pitch,
          pose.heading,
          symbolScale,
          track.length,
          firstTrack?.lat,
          lastTrack?.lat,
          lastTrack?.lon,
          lastTrack?.altitude
        ].join(':');
        const geometryChanged = geometryKey !== lastGeometryKey;
        if (geometryChanged) {
          const vertices = [];
          for (let i = 0; i < mesh.length; i += 6) {
            const rotated = rotateAircraftVertex(mesh.slice(i, i + 3), pose);
            vertices.push(...rotated.map(x => x * symbolScale), ...mesh.slice(i + 3, i + 6));
          }
          // A datum-to-aircraft altitude line uses the same unscaled measured altitude.
          const datum = globalThis.maplibregl.MercatorCoordinate.fromLngLat(
            [pose.lon, pose.lat],
            0
          );
          vertices.push(0, 0, (datum.z - mc.z) / metres, 1, 0.7, 0.16, 0, 0, 0, 1, 0.7, 0.16);
          for (const p of track) {
            const c = globalThis.maplibregl.MercatorCoordinate.fromLngLat(
              [p.lon, p.lat],
              p.altitude
            );
            vertices.push(
              (c.x - mc.x) / metres,
              (c.y - mc.y) / metres,
              (c.z - mc.z) / metres,
              0.96,
              0.63,
              0.14
            );
          }
          cachedVertices = new Float32Array(vertices);
          lastGeometryKey = geometryKey;
        }
        const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING),
          prevProgram = gl.getParameter(gl.CURRENT_PROGRAM),
          prevBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING),
          depth = gl.isEnabled(gl.DEPTH_TEST),
          blend = gl.isEnabled(gl.BLEND),
          cull = gl.isEnabled(gl.CULL_FACE),
          depthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        if (geometryChanged) gl.bufferData(gl.ARRAY_BUFFER, cachedVertices, gl.DYNAMIC_DRAW);
        gl.useProgram(program);
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(color);
        gl.vertexAttribPointer(color, 3, gl.FLOAT, false, 24, 12);
        gl.uniformMatrix4fv(matrix, false, mercatorModelMatrix(mapMatrix, mc, metres));
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(true);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 6);
        gl.drawArrays(gl.LINES, mesh.length / 6, 2);
        if (track.length > 1) gl.drawArrays(gl.LINE_STRIP, mesh.length / 6 + 2, track.length);
        gl.bindVertexArray(prevVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, prevBuffer);
        gl.useProgram(prevProgram);
        gl.depthMask(depthMask);
        if (!depth) gl.disable(gl.DEPTH_TEST);
        if (blend) gl.enable(gl.BLEND);
        if (cull) gl.enable(gl.CULL_FACE);
        onDraw({ count: ++count, pose, symbolScale });
      } catch (e) {
        onError(e.message);
      }
    },
    onRemove(map, gl) {
      if (buffer) gl.deleteBuffer(buffer);
      if (vao) gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program);
    }
  };
}
