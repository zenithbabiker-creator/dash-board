import { useEffect, useState } from 'react';

/**
 * Runs `callback` on an interval (default 60s) only while `enabled` is true
 * and the browser tab is visible (`!document.hidden`).
 */
export function useVisibilityPolling(
  callback: () => void,
  intervalMs: number = 60_000,
  enabled: boolean = true
) {
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document !== 'undefined' ? !document.hidden : true
  );

  useEffect(() => {
    const onVisibilityChange = () => {
      const visible = !document.hidden;
      setIsTabVisible(visible);
      if (visible && enabled) {
        callback();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [callback, enabled]);

  useEffect(() => {
    if (!enabled || !isTabVisible) return;
    const id = window.setInterval(callback, intervalMs);
    return () => window.clearInterval(id);
  }, [callback, intervalMs, enabled, isTabVisible]);

  return { isTabVisible };
}
