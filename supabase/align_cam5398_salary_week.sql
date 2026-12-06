-- SUPERSEDED: Do not run this script. The first cashing is a normal week.
-- Use correct_cam5398_first_cashing.sql instead.
DO $$ BEGIN RAISE EXCEPTION 'Superseded: use correct_cam5398_first_cashing.sql'; END $$;
-- One-off correction for CAM 5398 / Ngenda Vin Libanga.
-- Run in this app's Supabase SQL Editor. Defaults to a DRY RUN.
-- Review the result; replace the final ROLLBACK with COMMIT to apply.
-- No driver, income, expense, loan, or other vehicle records are changed.
BEGIN;

DO $$
DECLARE
    v_vehicle public.vehicles%ROWTYPE;
    v_schedule public.cashing_schedules%ROWTYPE;
    v_count integer;
BEGIN
    IF CURRENT_DATE NOT BETWEEN DATE '2026-10-22' AND DATE '2026-10-28' THEN
        RAISE EXCEPTION 'This correction must be reviewed again outside 22–28 October 2026';
    END IF;

    SELECT count(*) INTO v_count FROM public.vehicles WHERE upper(trim(plate)) = 'CAM 5398';
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one vehicle CAM 5398; found %', v_count;
    END IF;
    SELECT * INTO STRICT v_vehicle FROM public.vehicles
    WHERE upper(trim(plate)) = 'CAM 5398' FOR UPDATE;

    SELECT count(*) INTO v_count FROM public.drivers
    WHERE vehicle_id = v_vehicle.id AND active = true
      AND workspace_id = v_vehicle.workspace_id
      AND lower(trim(name)) = 'ngenda vin libanga';
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Expected Ngenda Vin Libanga assigned to CAM 5398 in the same workspace';
    END IF;

    SELECT count(*) INTO v_count FROM public.cashing_schedules
    WHERE vehicle_id = v_vehicle.id AND active = true;
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one active schedule; found %', v_count;
    END IF;
    SELECT * INTO STRICT v_schedule FROM public.cashing_schedules
    WHERE vehicle_id = v_vehicle.id AND active = true FOR UPDATE;
    IF v_schedule.workspace_id IS DISTINCT FROM v_vehicle.workspace_id
       OR v_schedule.cycle_weeks <> 4 OR v_schedule.salary_week <> 4 THEN
        RAISE EXCEPTION 'Workspace or four-week salary-cycle assumptions do not match';
    END IF;

    -- Abort rather than remove any collected or linked cashing.
    PERFORM 1 FROM public.expected_cashings WHERE vehicle_id = v_vehicle.id FOR UPDATE;
    IF EXISTS (
        SELECT 1 FROM public.expected_cashings ec WHERE vehicle_id = v_vehicle.id
        AND (status <> 'pending'
             OR to_jsonb(ec)->>'transaction_id' IS NOT NULL
             OR to_jsonb(ec)->>'income_record_id' IS NOT NULL
             OR workspace_id IS DISTINCT FROM v_vehicle.workspace_id)
    ) THEN
        RAISE EXCEPTION 'Found non-pending, linked, or cross-workspace cashings; inspect before proceeding';
    END IF;

    DELETE FROM public.expected_cashings WHERE vehicle_id = v_vehicle.id AND status = 'pending';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RAISE NOTICE 'Removed % test pending entries for CAM 5398', v_count;

    -- 7 October is week 1's anchor; 28 October is week 4 (salary).
    -- 4, 11, 18 November are weeks 1–3; 25 November is salary again.
    UPDATE public.cashing_schedules
    SET anchor_date = DATE '2026-10-07', cashing_day_of_week = 3,
        notes = concat_ws(E'\n', nullif(notes, ''),
          'Aligned for Ngenda Vin Libanga: first real cashing 2026-10-28 is salary week; prior pending entries were app tests.')
    WHERE id = v_schedule.id;

    PERFORM public.generate_expected_cashings(v_schedule.id, 12);

    IF NOT EXISTS (
        SELECT 1 FROM public.expected_cashings WHERE schedule_id = v_schedule.id
        AND expected_date = DATE '2026-10-28' AND is_salary_week = true AND week_number = 4
    ) OR EXISTS (
        SELECT 1 FROM public.expected_cashings WHERE vehicle_id = v_vehicle.id
        AND (expected_date < DATE '2026-10-28' OR extract(dow FROM expected_date) <> 3)
    ) THEN
        RAISE EXCEPTION 'Generated dates do not match the intended Wednesday/salary alignment';
    END IF;
END $$;

SELECT v.plate, ec.expected_date, ec.week_number, ec.is_salary_week, ec.status
FROM public.expected_cashings ec JOIN public.vehicles v ON v.id = ec.vehicle_id
WHERE upper(trim(v.plate)) = 'CAM 5398'
ORDER BY ec.expected_date;

ROLLBACK; -- DRY RUN: replace with COMMIT only after reviewing the output.
