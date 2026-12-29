// Approximate Labs OpenSkydive 2f2d22d, affordance/motor.tsx. Type annotations removed, exported as ESM.
function squashText(text, limit) {
  return String(text || "")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .slice(0, limit);
}

// Per-step guidance for the motor in the format it was evaluated with:
//   Next step: <imperative> | Target location: (X% from left, Y% from top) | Until: <condition>
// Returns "" when there is nothing beyond the objective itself, in which case the
// motor gets the frame alone, as in training.
export function formatMotorHint(ctl, objective, coaching) {
  const pct = (v) => Math.round(Number(v) * 100);
  const parts = [];
  const directive = squashText(ctl.directive || "", 220).replace(/LMB/g, "LB");
  if (directive && directive !== squashText(objective, 220)) {
    parts.push(`Next step: ${directive}`);
  }
  if (Array.isArray(ctl.point) && ctl.point.length === 2) {
    parts.push(`Target location: (${pct(ctl.point[0])}% from left, ${pct(ctl.point[1])}% from top)`);
  }
  if (Array.isArray(ctl.dragTo) && ctl.dragTo.length === 2) {
    parts.push(`Drag to: (${pct(ctl.dragTo[0])}% from left, ${pct(ctl.dragTo[1])}% from top)`);
  }
  const notes = coaching
    .slice(-2)
    .map(n => squashText(n, 80))
    .filter(Boolean);
  if (notes.length > 0) parts.push(`User coaching: ${notes.join("; ")}`);
  const until = squashText(ctl.until || "", 120).replace(/LMB/g, "LB");
  if (until) parts.push(`Until: ${until}`);
  return parts.join(" | ");
}
