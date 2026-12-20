const DATE_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDateInputParts(dateStr: string): { year: number; month: number; day: number } | null {
  const trimmed = dateStr.trim();
  const match = DATE_INPUT_RE.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

/**
 * Converts a user-selected local calendar date (`YYYY-MM-DD`) to the start of that local day
 * (`00:00:00.000` in the user's local timezone) serialized as a UTC ISO timestamp.
 */
export function startOfLocalDayIso(dateStr: string): string | undefined {
  const parts = parseDateInputParts(dateStr);
  if (!parts) return undefined;
  return new Date(parts.year, parts.month - 1, parts.day, 0, 0, 0, 0).toISOString();
}

/**
 * Converts a user-selected local calendar date (`YYYY-MM-DD`) to the end of that local day
 * (`23:59:59.999` in the user's local timezone) serialized as a UTC ISO timestamp.
 */
export function endOfLocalDayIso(dateStr: string): string | undefined {
  const parts = parseDateInputParts(dateStr);
  if (!parts) return undefined;
  return new Date(parts.year, parts.month - 1, parts.day, 23, 59, 59, 999).toISOString();
}

/**
 * Builds consistent `from` and `to` ISO bounds from `YYYY-MM-DD` date inputs using local day boundaries.
 */
export function buildLocalDateRangeIso(
  fromDate: string,
  toDate: string
): { from?: string; to?: string } {
  const from = fromDate ? startOfLocalDayIso(fromDate) : undefined;
  const to = toDate ? endOfLocalDayIso(toDate) : undefined;
  return { from, to };
}
