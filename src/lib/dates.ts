/** Today's date as YYYY-MM-DD in the device's own timezone.
 *  (`toISOString()` is UTC, which is yesterday for 5 hours every night in Pakistan.) */
export function todayISO(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
