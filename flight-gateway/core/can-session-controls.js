// The UI uses this explicit opt-in for the active Flight bus. Manual has its own bus.
export function configureFlightBus(
  sim,
  {
    enabled = false,
    fault = '',
    listenOnly = false,
    reject = false,
    retryLimit = 0,
    seedEnabled = false,
    seed = 1,
    faultRate = 0.25
  } = {}
) {
  if (!sim?.bus) return;
  sim.canSettings = {
    enabled: !!enabled,
    fault,
    listenOnly: !!listenOnly,
    reject: !!reject,
    retryLimit: Math.max(0, Math.min(3, Number(retryLimit) || 0)),
    seedEnabled: !!seedEnabled,
    seed: Number(seed) >>> 0,
    faultRate: Math.max(0, Math.min(1, Number(faultRate) || 0))
  };
  sim.canFault = enabled && fault ? fault : null;
  sim.canRetryLimit = enabled ? Math.max(0, Math.min(3, Number(retryLimit) || 0)) : 0;
  const receiver = sim.bus.nodes.get('FLIGHT_GCS');
  if (receiver) receiver.isListenOnly = enabled && listenOnly;
  sim.gcsFilter = new Set(enabled && reject ? [] : [16, 32, 48, 64, 80]);
}
// Stateless schedule keyed by source identity; UI speed and seek order cannot
// consume random state or move a fault to a different message/retry.
export function scheduledCanFault(sim, sourceRow, id) {
  const s = sim.canSettings;
  if (!s?.enabled) return sim.canFault;
  if (!s.seedEnabled) return sim.canFault;
  let h = (s.seed ^ Math.imul((sourceRow ?? -1) + 1, 0x9e3779b1) ^ Math.imul(id, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296 < s.faultRate ? s.fault || 'CRC_ERROR' : null;
}
