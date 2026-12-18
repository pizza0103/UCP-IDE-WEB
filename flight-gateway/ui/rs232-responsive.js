/**
 * RS-232 viewport layout adapter.
 * Owns DOM placement for the optional CAN gateway command, not its routing.
 * Does not modify the UART/CAN simulation engines or attach new TX listeners.
 */
export function installRs232ResponsiveLayout(doc = globalThis.document) {
  if (!doc?.getElementById) return false;
  if (!doc.getElementById('app-rs232-responsive-css')) {
    const link = doc.createElement('link');
    link.id = 'app-rs232-responsive-css';
    link.rel = 'stylesheet';
    link.href = new URL('./rs232-responsive.css', import.meta.url).href;
    (doc.head || doc.documentElement)?.appendChild(link);
  }
  const command = doc.getElementById('app-convert-to-can');
  const stream = doc.getElementById('uiStreamInput');
  if (!command || !stream) return false;
  // Move, never clone: existing onclick and gateway-session state stay intact.
  // Stream panel appears above RX diagnostics instead of below the clipped viewport.
  if (command.parentElement !== stream) stream.appendChild(command);
  command.removeAttribute('style');
  command.classList.add('app-convert-to-can-responsive');
  return true;
}
