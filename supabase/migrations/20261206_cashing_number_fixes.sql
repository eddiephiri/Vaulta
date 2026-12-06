-- =============================================================================
-- Migration: Cashing number fixes
-- Date: 2026-12-06
--
-- 1. Driver arrears only count weeks since the driver's hire date, so a new
--    driver no longer inherits the previous driver's missed weeks on the same
--    vehicle. A week due today is not yet "missed" (matches the app). Only
--    members of the workspace can read it (it previously answered anyone).
-- 2. Swapping a cashing week with the salary week now swaps the targets too.
--    Before, the swapped-in cashing week kept the salary week's ZMW 0 target,
--    so a missed or short payment that week was never counted as owed.
--    Future rows already affected are repaired.
-- 3. Expected cashings are generated 12 weeks ahead only when a schedule is
--    created. A daily job now tops every active schedule back up to 12 weeks,
--    appending after the last existing week (swaps and manual edits are kept).
--
-- Run AFTER, in order:
--   20261016_driver_mispost_correction.sql
--   20261019_cashing_targets_and_arrears.sql   (adds target/shortfall columns)
-- Requires pg_cron (already enabled by reminders_sender.sql).
-- Safe to re-run.
-- =============================================================================

-- ─── 0. Prerequisite check ───────────────────────────────────────────────────
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'expected_cashings'
          AND column_name = 'shortfall_zmw'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'cashing_schedules'
          AND column_name = 'target_amount_zmw'
    ) THEN
        RAISE EXCEPTION 'Run 20261019_cashing_targets_and_arrears.sql first: cashing target/shortfall columns are missing.';
    END IF;
END $$;

-- ─── 1. Arrears scoped to the driver's hire date ─────────────────────────────
CREATE OR REPLACE FUNCTION public.get_workspace_driver_arrears(
    p_workspace_id uuid
)
RETURNS TABLE (
    driver_id           uuid,
    driver_name         text,
    vehicle_plate       text,
    cashing_arrears_zmw numeric,
    active_loans_zmw    numeric,
    total_debt_zmw      numeric,
    missed_cashings_cnt int,
    partial_cashings_cnt int
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    -- SECURITY DEFINER bypasses RLS, so only members of the workspace may read
    -- its drivers' debts.
    IF NOT EXISTS (
        SELECT 1 FROM public.workspace_users wu
        WHERE wu.workspace_id = p_workspace_id AND wu.user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'Access denied';
    END IF;

    RETURN QUERY
    WITH driver_cashings AS (
        SELECT
            d.id AS d_id,
            d.name AS d_name,
            v.plate AS v_plate,
            COALESCE(SUM(CASE
                WHEN ec.status = 'pending' AND ec.expected_date < CURRENT_DATE AND ec.is_salary_week = false
                THEN ec.target_amount_zmw
                ELSE 0
            END), 0) AS pending_missed_target,
            COALESCE(SUM(CASE
                WHEN ec.status = 'partial' AND ec.is_salary_week = false
                THEN ec.shortfall_zmw
                ELSE 0
            END), 0) AS recorded_shortfall,
            COUNT(CASE WHEN ec.status = 'pending' AND ec.expected_date < CURRENT_DATE AND ec.is_salary_week = false AND ec.target_amount_zmw > 0 THEN 1 END)::int AS missed_cnt,
            COUNT(CASE WHEN ec.status = 'partial' AND ec.is_salary_week = false THEN 1 END)::int AS partial_cnt
        FROM public.drivers d
        LEFT JOIN public.vehicles v ON v.id = d.vehicle_id
        LEFT JOIN public.expected_cashings ec
               ON ec.vehicle_id = d.vehicle_id
              -- Only weeks this driver was responsible for.
              AND (d.hire_date IS NULL OR ec.expected_date >= d.hire_date)
        WHERE d.workspace_id = p_workspace_id
          AND d.active = true
        GROUP BY d.id, d.name, v.plate
    ),
    driver_loans AS (
        SELECT
            da.driver_id AS d_id,
            COALESCE(SUM(da.remaining_balance_zmw), 0) AS loan_balance
        FROM public.driver_advances da
        WHERE da.workspace_id = p_workspace_id
          AND da.status = 'active'
        GROUP BY da.driver_id
    )
    SELECT
        dc.d_id AS driver_id,
        dc.d_name AS driver_name,
        COALESCE(dc.v_plate, 'Unassigned') AS vehicle_plate,
        ROUND((dc.pending_missed_target + dc.recorded_shortfall)::numeric, 2) AS cashing_arrears_zmw,
        ROUND(COALESCE(dl.loan_balance, 0)::numeric, 2) AS active_loans_zmw,
        ROUND((dc.pending_missed_target + dc.recorded_shortfall + COALESCE(dl.loan_balance, 0))::numeric, 2) AS total_debt_zmw,
        dc.missed_cnt AS missed_cashings_cnt,
        dc.partial_cnt AS partial_cashings_cnt
    FROM driver_cashings dc
    LEFT JOIN driver_loans dl ON dl.d_id = dc.d_id
    ORDER BY total_debt_zmw DESC, dc.d_name ASC;
END;
$$;

-- ─── 2. Swap targets along with the salary flag ──────────────────────────────
CREATE OR REPLACE FUNCTION public.swap_cashing_weeks(
    p_cashing_id_1 uuid,
    p_cashing_id_2 uuid
)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_cashing_1 public.expected_cashings%ROWTYPE;
    v_cashing_2 public.expected_cashings%ROWTYPE;
BEGIN
    SELECT * INTO v_cashing_1 FROM public.expected_cashings WHERE id = p_cashing_id_1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'One or both expected cashing records not found';
    END IF;
    SELECT * INTO v_cashing_2 FROM public.expected_cashings WHERE id = p_cashing_id_2;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'One or both expected cashing records not found';
    END IF;

    IF v_cashing_1.vehicle_id != v_cashing_2.vehicle_id THEN
        RAISE EXCEPTION 'Cannot swap weeks across different vehicles';
    END IF;

    UPDATE public.expected_cashings
    SET is_salary_week    = v_cashing_2.is_salary_week,
        target_amount_zmw = v_cashing_2.target_amount_zmw
    WHERE id = p_cashing_id_1;

    UPDATE public.expected_cashings
    SET is_salary_week    = v_cashing_1.is_salary_week,
        target_amount_zmw = v_cashing_1.target_amount_zmw
    WHERE id = p_cashing_id_2;
END;
$$;

-- Repair upcoming weeks whose target doesn't match their salary flag
-- (left behind by earlier swaps). Past weeks are left as they are: giving
-- them a target now would suddenly turn old weeks into debt.
UPDATE public.expected_cashings ec
SET target_amount_zmw = CASE WHEN ec.is_salary_week THEN 0 ELSE cs.target_amount_zmw END
FROM public.cashing_schedules cs
WHERE cs.id = ec.schedule_id
  AND ec.status = 'pending'
  AND ec.expected_date >= CURRENT_DATE
  AND ec.target_amount_zmw IS DISTINCT FROM
      (CASE WHEN ec.is_salary_week THEN 0 ELSE cs.target_amount_zmw END);

-- ─── 3. Keep every active schedule 12 weeks ahead ────────────────────────────
-- Appends weeks after the schedule's last expected cashing, continuing its
-- week numbering. Never deletes or rewrites existing rows.
CREATE OR REPLACE FUNCTION public.extend_expected_cashings(
    p_weeks_ahead int DEFAULT 12
)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    r          record;
    v_last     public.expected_cashings%ROWTYPE;
    v_date     date;
    v_week     int;
    v_salary   boolean;
    v_horizon  date := CURRENT_DATE + (p_weeks_ahead * 7);
    v_added    int := 0;
BEGIN
    FOR r IN
        SELECT cs.*
        FROM public.cashing_schedules cs
        JOIN public.vehicles v ON v.id = cs.vehicle_id
        WHERE cs.active = true
          AND v.status = 'active'
    LOOP
        SELECT * INTO v_last
        FROM public.expected_cashings
        WHERE schedule_id = r.id
        ORDER BY expected_date DESC
        LIMIT 1;

        IF NOT FOUND THEN
            -- Nothing generated yet: use the original generator.
            PERFORM public.generate_expected_cashings(r.id, p_weeks_ahead);
            CONTINUE;
        END IF;

        v_date := v_last.expected_date;
        v_week := v_last.week_number;

        -- If the schedule lapsed, skip forward whole weeks to the present
        -- (without creating rows for the gap), keeping the cycle position.
        -- Stops at the last cycle date before today, so the next row lands
        -- between today and 6 days from now.
        IF v_date + 7 < CURRENT_DATE THEN
            v_week := ((v_week - 1 + ((CURRENT_DATE - v_date - 1) / 7)) % r.cycle_weeks) + 1;
            v_date := v_date + ((CURRENT_DATE - v_date - 1) / 7) * 7;
        END IF;

        WHILE v_date + 7 <= v_horizon LOOP
            v_date   := v_date + 7;
            v_week   := (v_week % r.cycle_weeks) + 1;
            v_salary := (v_week = r.salary_week);

            IF NOT EXISTS (
                SELECT 1 FROM public.expected_cashings
                WHERE vehicle_id = r.vehicle_id AND expected_date = v_date
            ) THEN
                INSERT INTO public.expected_cashings
                    (vehicle_id, schedule_id, expected_date, is_salary_week, week_number,
                     workspace_id, target_amount_zmw, shortfall_zmw)
                VALUES
                    (r.vehicle_id, r.id, v_date, v_salary, v_week,
                     r.workspace_id,
                     CASE WHEN v_salary THEN 0 ELSE COALESCE(r.target_amount_zmw, 0) END,
                     0);
                v_added := v_added + 1;
            END IF;
        END LOOP;
    END LOOP;

    RETURN v_added;
END;
$$;

REVOKE ALL ON FUNCTION public.extend_expected_cashings(int) FROM PUBLIC, anon, authenticated;

-- Run once now, then daily at 01:00 UTC (03:00 in Zambia).
SELECT public.extend_expected_cashings(12);

DO $$ BEGIN PERFORM cron.unschedule('extend-expected-cashings-daily'); EXCEPTION WHEN OTHERS THEN NULL; END $$;
SELECT cron.schedule(
    'extend-expected-cashings-daily',
    '0 1 * * *',
    $$ SELECT public.extend_expected_cashings(12); $$
);
