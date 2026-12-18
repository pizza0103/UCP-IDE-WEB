/** Visible 1553B UI fields for the selected message model.
 * This is presentation only; no bus/message semantics are changed.
 */
export function getMil1553InputState(model, modeBroadcast = false) {
  const supported = ['BC_TO_RT', 'RT_TO_BC', 'RT_TO_RT', 'RT_TO_ALL', 'BROADCAST', 'MODE_SYNC'];
  if (!supported.includes(model)) throw new RangeError('UNSUPPORTED_1553_MODEL');
  const sync = model === 'MODE_SYNC';
  const broadcast =
    model === 'BROADCAST' || model === 'RT_TO_ALL' || (sync && modeBroadcast === true);
  return Object.freeze({
    showRt: !broadcast,
    showSourceRt: model === 'RT_TO_RT' || model === 'RT_TO_ALL',
    showSa: !sync,
    showData: !sync,
    showModeBroadcast: sync,
    broadcast,
    showActuator: model === 'BC_TO_RT'
  });
}
