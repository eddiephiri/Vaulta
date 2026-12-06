import type { CashingSchedule, Driver, IncomeSource, Vehicle } from '../types';

/** How a vehicle makes money — decides what the setup flow asks for. */
export type EarningMode = 'driver' | 'manager' | 'none';

export const SOURCE_LABEL: Record<IncomeSource, string> = {
    yango: 'Yango',
    public_transport: 'Bus / public transport',
    rental: 'Rental',
    other: 'Other',
};

/** Sensible starting values per income source; the admin can still change them. */
export const SOURCE_DEFAULTS: Record<IncomeSource, { cycle_weeks: number; salary_week: number; fixedDay: boolean }> = {
    yango: { cycle_weeks: 4, salary_week: 4, fixedDay: true },
    rental: { cycle_weeks: 4, salary_week: 4, fixedDay: true },
    public_transport: { cycle_weeks: 4, salary_week: 4, fixedDay: false },
    other: { cycle_weeks: 4, salary_week: 4, fixedDay: false },
};

/**
 * Drivers on these sources are paid by keeping the salary week's takings,
 * so a monthly salary figure doesn't apply to them.
 */
export function paidBySalaryWeek(source: IncomeSource | null | undefined): boolean {
    return source === 'yango' || source === 'rental';
}

export type SetupGapKind = 'no_schedule' | 'no_driver' | 'no_app_access';

export interface SetupGap {
    kind: SetupGapKind;
    text: string;
}

/**
 * What's missing for an active vehicle to be tracked properly. A vehicle with
 * no schedule never has weeks expected, so it silently shows nothing owed —
 * that's the gap that matters most.
 */
export function vehicleSetupGaps(
    vehicle: Vehicle,
    schedule: CashingSchedule | undefined,
    driver: Driver | undefined,
): SetupGap[] {
    if (vehicle.status !== 'active') return [];
    const gaps: SetupGap[] = [];
    if (!schedule) {
        gaps.push({ kind: 'no_schedule', text: 'No cashing schedule, so no cashings are expected or tracked' });
    }
    // Manager-run vehicles (the bus) have no driver in the app by design.
    if (!driver && schedule && schedule.income_source !== 'public_transport') {
        gaps.push({ kind: 'no_driver', text: 'No driver assigned' });
    }
    if (driver && !driver.user_id && schedule?.income_source !== 'public_transport') {
        gaps.push({ kind: 'no_app_access', text: `${driver.name} has no app access yet` });
    }
    return gaps;
}
