// Virtual harness (cable) state per protocol: connected or not, and which tab it belongs to.
export const PROTOCOLS = Object.freeze(['RS-232', 'CAN', 'ARINC 429', 'MIL-STD-1553B']);
const WORKSPACES = ['datahub', 'comm', 'can', 'arinc429', 'mil1553', 'mission', 'flight', 'radar'];
export function workspaceFromHash(hash) {
  const value = hash.replace(/^#/, '');
  return WORKSPACES.includes(value) ? value : 'datahub';
}

// Page-lifetime simulation state. CSV/replay operations never reset connections.
export function createHarnessState() {
  const connections = new Map(PROTOCOLS.map(p => [p, false])),
    listeners = new Set();
  const validate = p => {
    if (!connections.has(p)) throw new RangeError('Unknown harness protocol: ' + p);
  };
  const connected = p => {
    validate(p);
    return connections.get(p);
  };
  const set = (p, value) => {
    validate(p);
    value = Boolean(value);
    if (connected(p) === value) return;
    connections.set(p, value);
    for (const listener of listeners) listener(p, value);
  };
  return Object.freeze({
    connected,
    set,
    toggle: p => set(p, !connected(p)),
    subscribe: fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
  });
}
