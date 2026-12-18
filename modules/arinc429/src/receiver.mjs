// ARINC 429: single-word detection shortcut over the receiver pipeline.
import { receive } from './receiver-pipeline.mjs';
/** Compatibility wrapper. No reference/source-row or injection inputs are forwarded. */
export function detectWord(rawHex, context, icd) {
  return receive(
    {
      rawHex,
      channel: { bus: Number(context.bus), equipment: context.equipment },
      clock: context.clock,
      previous: context.previous,
      policies: context.policies
    },
    icd
  );
}
