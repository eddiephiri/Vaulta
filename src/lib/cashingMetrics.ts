import { todayLocal } from './dates';
import type { ExpectedCashing } from '../types';

/** Statuses that mean the week's money came in in full. */
export function isCollected(c: ExpectedCashing): boolean {
    return c.status === 'recorded' || c.status === 'late_admin' || c.status === 'late_driver';
}

/**
 * What a vehicle currently owes against its targets: the full target of every
 * past, unpaid regular week plus the shortfall on part-paid weeks. Works per
 * vehicle so it covers vehicles with no driver in the system (e.g. the bus).
 */
export function vehicleOwed(
    vCashings: ExpectedCashing[],
    today: string = todayLocal(),
): { amount: number; missed: number; partial: number } {
    let amount = 0, missed = 0, partial = 0;
    for (const c of vCashings) {
        if (c.is_salary_week) continue;
        if (c.status === 'pending' && c.expected_date < today && Number(c.target_amount_zmw ?? 0) > 0) {
            amount += Number(c.target_amount_zmw);
            missed++;
        } else if (c.status === 'partial' && Number(c.shortfall_zmw ?? 0) > 0) {
            amount += Number(c.shortfall_zmw);
            partial++;
        }
    }
    return { amount, missed, partial };
}

/**
 * The weeks of the cycle the admin most needs to look at, oldest first.
 * `vCashings` must be one vehicle's cashings sorted by expected_date.
 *
 * Centred on, in order of preference:
 *  1. the oldest overdue pending week (unresolved debt first),
 *  2. the next upcoming pending week,
 *  3. the last resolved week.
 */
export function getCurrentCycleCashings(vCashings: ExpectedCashing[], cycleWeeks: number): ExpectedCashing[] {
    if (!vCashings.length) return [];
    const today = todayLocal();

    const overdueIdx = vCashings.findIndex(c => c.status === 'pending' && c.expected_date <= today);
    const upcomingIdx = vCashings.findIndex(c => c.status === 'pending' && c.expected_date > today);
    let lastResolvedIdx = -1;
    vCashings.forEach((c, i) => { if (c.status !== 'pending') lastResolvedIdx = i; });

    const anchorIdx =
        overdueIdx !== -1 ? overdueIdx :
        upcomingIdx !== -1 ? upcomingIdx :
        lastResolvedIdx !== -1 ? lastResolvedIdx :
        vCashings.length - 1;

    // Walk back (week_number - 1) positions to reach week 1 of this cycle.
    const startIdx = Math.max(0, anchorIdx - (vCashings[anchorIdx].week_number - 1));
    return vCashings.slice(startIdx, startIdx + cycleWeeks);
}
