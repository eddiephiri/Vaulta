-- CAM 5398: 28 October 2026 is WEEK 1, NOT salary week.
-- Run the entire script in the app's Supabase SQL Editor. This saves with COMMIT.
-- Keeps existing cashing IDs/dates. Does not change driver hire date or ledger.
BEGIN;
DO $$
DECLARE
    v_vehicle public.vehicles%ROWTYPE;
    v_schedule public.cashing_schedules%ROWTYPE;
    v_count integer;
BEGIN
    SELECT count(*) INTO v_count FROM public.vehicles
    WHERE upper(trim(plate)) = 'CAM 5398';
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one CAM 5398; found %', v_count;
    END IF;
    SELECT * INTO STRICT v_vehicle FROM public.vehicles
    WHERE upper(trim(plate)) = 'CAM 5398' FOR UPDATE;

    IF NOT EXISTS (SELECT 1 FROM public.drivers
        WHERE vehicle_id = v_vehicle.id AND active = true
        AND workspace_id = v_vehicle.workspace_id
        AND lower(trim(name)) = 'ngenda vin libanga') THEN
        RAISE EXCEPTION 'Expected Ngenda Vin Libanga assigned to CAM 5398';
    END IF;

    SELECT count(*) INTO v_count FROM public.cashing_schedules
    WHERE vehicle_id = v_vehicle.id AND active = true;
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Expected one active schedule; found %', v_count;
    END IF;
    SELECT * INTO STRICT v_schedule FROM public.cashing_schedules
    WHERE vehicle_id = v_vehicle.id AND active = true FOR UPDATE;
    IF v_schedule.workspace_id IS DISTINCT FROM v_vehicle.workspace_id
       OR v_schedule.cycle_weeks <> 4 OR v_schedule.salary_week <> 4 THEN
        RAISE EXCEPTION 'Workspace or four-week cycle differs from expected';
    END IF;

    PERFORM 1 FROM public.expected_cashings WHERE vehicle_id = v_vehicle.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.expected_cashings ec
        WHERE vehicle_id = v_vehicle.id AND (
            status <> 'pending' OR to_jsonb(ec)->>'transaction_id' IS NOT NULL
            OR to_jsonb(ec)->>'income_record_id' IS NOT NULL
            OR workspace_id IS DISTINCT FROM v_vehicle.workspace_id
            OR schedule_id IS DISTINCT FROM v_schedule.id
            OR expected_date < DATE '2026-10-28'
            OR extract(dow FROM expected_date) <> 3)) THEN
        RAISE EXCEPTION 'Unexpected, collected, or linked cashings found; review before correcting';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.expected_cashings
        WHERE schedule_id = v_schedule.id AND expected_date = DATE '2026-10-28') THEN
        RAISE EXCEPTION 'First cashing on 28 October is missing';
    END IF;

    UPDATE public.cashing_schedules
    SET anchor_date = DATE '2026-10-28', cashing_day_of_week = 3,
        notes = concat_ws(E'\n', nullif(replace(coalesce(notes, ''),
            'Aligned for Ngenda Vin Libanga: first real cashing 2026-10-28 is salary week; prior pending entries were app tests.', ''), ''),
            'Corrected for Ngenda Vin Libanga: 2026-10-28 is first normal cashing (week 1); 2026-11-18 is salary week (week 4). Prior test pending entries were cleared.')
    WHERE id = v_schedule.id;

    UPDATE public.expected_cashings
    SET week_number = ((expected_date - DATE '2026-10-28') / 7 % 4) + 1,
        is_salary_week = ((expected_date - DATE '2026-10-28') / 7 % 4) = 3
    WHERE schedule_id = v_schedule.id AND vehicle_id = v_vehicle.id;

    -- Newer installations also store per-week cashing targets.
    IF EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'expected_cashings'
          AND column_name = 'target_amount_zmw') AND EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
          AND table_name = 'cashing_schedules' AND column_name = 'target_amount_zmw') THEN
        EXECUTE 'UPDATE public.expected_cashings ec
            SET target_amount_zmw = CASE WHEN ec.is_salary_week THEN 0 ELSE s.target_amount_zmw END
            FROM public.cashing_schedules s
            WHERE ec.schedule_id = s.id AND s.id = $1' USING v_schedule.id;
    END IF;
END $$;

SELECT v.plate, ec.expected_date, ec.week_number, ec.is_salary_week, ec.status
FROM public.expected_cashings ec JOIN public.vehicles v ON v.id = ec.vehicle_id
WHERE upper(trim(v.plate)) = 'CAM 5398' ORDER BY ec.expected_date;
COMMIT;
