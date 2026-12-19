// Binary-first field editor shared by the RS-232, CAN, ARINC 429 and MIL-STD-1553B labs.
// Each bit is a button: click cycles 0 -> 1 -> P -> 0. P marks a position the user does not need;
// it is transmitted as 0 and shown as P so the unused part of a field stays visible.
// Pure helpers are exported for tests; mountBitCells is the only DOM part.

export const NEXT = { 0: '1', 1: 'P', P: '0' };
/** '01P1' -> 0b0101 (P counts as 0). */
export const bitsValue = bits => (bits ? parseInt(bits.replace(/P/g, '0'), 2) : 0);
/** 5, 8 -> '00000101' */
export const valueBits = (value, width) =>
  (Number(value) >>> 0).toString(2).padStart(width, '0').slice(-width);
/** Typed text -> exactly `width` characters of 0/1/P, or null when the text is not binary. */
export function cleanBits(text, width) {
  const s = String(text ?? '')
    .toUpperCase()
    .replace(/^0B/, '')
    .replace(/[\s_]/g, '');
  if (!/^[01P]*$/.test(s) || s.length > width) return null;
  return s.padStart(width, '0');
}
export const allUnused = bits => /^P+$/.test(bits);
export const fieldHint = bits => {
  const v = bitsValue(bits),
    w = bits.length;
  return `= ${v} · 0x${v
    .toString(16)
    .toUpperCase()
    .padStart(Math.ceil(w / 4), '0')}`;
};

const CSS = `.bitcells{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:flex-end}
.bitcells-field{display:flex;flex-direction:column;gap:2px}
.bitcells-field>span{font-size:11px;opacity:.8}
.bitcells-row{display:flex;gap:2px}
.bitcells-row button{width:20px;height:24px;padding:0;font:600 12px/1 ui-monospace,Consolas,monospace;border:1px solid #3b5b7a;border-radius:3px;background:#0e2233;color:#e6f1ff;cursor:pointer}
.bitcells-row button[data-bit="1"]{background:#1f6fb2;border-color:#4aa3ff}
.bitcells-row button[data-bit="P"]{background:transparent;color:#7f93a8;border-style:dashed}
.bitcells-row button:disabled{cursor:default;opacity:.55}
.bitcells-row button:focus-visible{outline:2px solid #ffd166;outline-offset:1px}
.bitcells-field small{font:11px ui-monospace,Consolas,monospace;opacity:.75}`;
function ensureStyle(host) {
  const root = host.getRootNode();
  const target = root.head ?? root;
  if (target.querySelector?.('style[data-bitcells]')) return;
  const style = (host.ownerDocument || document).createElement('style');
  style.dataset.bitcells = '';
  style.textContent = CSS;
  target.append(style);
}

/**
 * fields: [{key,label,width,bits?,locked?:index[],hint?:bits=>text}]  (locked positions are fixed to P, e.g. unused UART data bits)
 * onChange(key,bits,all) runs after every click. Returns {get,set,setFields}.
 */
export function mountBitCells(host, { fields, onChange = () => {} }) {
  ensureStyle(host);
  const doc = host.ownerDocument || document;
  let state = [];
  function draw() {
    const wrap = doc.createElement('div');
    wrap.className = 'bitcells';
    for (const f of state) {
      const box = doc.createElement('div');
      box.className = 'bitcells-field';
      box.dataset.field = f.key;
      const title = doc.createElement('span');
      title.textContent = `${f.label} · ${f.width}비트`;
      const row = doc.createElement('div');
      row.className = 'bitcells-row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', f.label + ' 비트');
      [...f.bits].forEach((bit, i) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.textContent = bit;
        b.dataset.bit = bit;
        b.dataset.index = String(i);
        b.title = `${f.label} bit ${f.width - 1 - i} · 클릭: 0 → 1 → P(미사용, 0으로 전송)`;
        b.setAttribute('aria-label', `${f.label} 비트 ${f.width - 1 - i}: ${bit}`);
        if (f.locked?.includes(i)) b.disabled = true;
        b.onclick = () => {
          f.bits = f.bits.slice(0, i) + NEXT[f.bits[i]] + f.bits.slice(i + 1);
          draw();
          onChange(f.key, f.bits, api.get());
        };
        row.append(b);
      });
      const hint = doc.createElement('small');
      hint.textContent = f.hint ? f.hint(f.bits) : fieldHint(f.bits);
      box.append(title, row, hint);
      wrap.append(box);
    }
    host.replaceChildren(wrap);
  }
  const api = {
    get: () => Object.fromEntries(state.map(f => [f.key, f.bits])),
    set(key, bits) {
      const f = state.find(x => x.key === key);
      if (!f) return;
      const clean = cleanBits(bits, f.width);
      if (clean === null) return;
      f.bits = [...clean].map((c, i) => (f.locked?.includes(i) ? 'P' : c)).join('');
      draw();
    },
    setFields(next) {
      state = next.map(f => ({
        ...f,
        bits: [...(cleanBits(f.bits ?? '', f.width) ?? '0'.repeat(f.width))]
          .map((c, i) => (f.locked?.includes(i) ? 'P' : c))
          .join('')
      }));
      draw();
    }
  };
  api.setFields(fields);
  return api;
}
