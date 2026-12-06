/**
 * Calendar dates in the user's own timezone.
 *
 * `toISOString()` converts to UTC first, so in Zambia (UTC+2) local midnight
 * becomes 22:00 the previous day and `.slice(0, 10)` returns yesterday's date.
 * That shifted "today", "this week" and "this month" by one day. Use these
 * helpers for any YYYY-MM-DD date shown to or compared for the user.
 */
export function localDate(d: Date = new Date()): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

/** Today's date (YYYY-MM-DD) in local time. */
export function todayLocal(): string {
    return localDate(new Date());
}
