import { useEffect, useState } from "react";

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * useState that survives reloads via localStorage.
 *
 * Stored objects are merged over `initial`, so fields added in a later app version get their
 * defaults instead of `undefined`. Nothing is written back until the stored value has been read,
 * and parsing happens outside React's render so a corrupted entry falls back to defaults.
 */
export function usePersist<T>(
  key: string,
  initial: T,
  /** Re-shape stored data into the model the app renders. A malformed entry falls back safely. */
  revive?: (stored: unknown, initial: T) => T,
) {
  const [value, setValue] = useState<T>(initial);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        const stored: unknown = JSON.parse(raw);
        setValue(
          revive
            ? revive(stored, initial)
            : isPlainObject(initial) && isPlainObject(stored)
              ? ({ ...initial, ...stored } as T)
              : Array.isArray(initial) === Array.isArray(stored)
                ? (stored as T)
                : initial,
        );
      }
    } catch {
      /* corrupted or unavailable storage: keep defaults */
    }
    setHydrated(true);
    // `initial` is only the first-render default; re-reading on identity change would clobber edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* quota or private mode: state still works for this session */
    }
  }, [key, value, hydrated]);

  return [value, setValue] as const;
}
