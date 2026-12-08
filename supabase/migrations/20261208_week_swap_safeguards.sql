-- =============================================================================
-- Migration: Salary-week swap safeguards
-- Date: 2026-12-08
--
-- A driver can ask to take the salary week early (keep this week's takings)
-- and cash the cycle's salary week instead. Before this migration a swap was
-- just two flipped flags, with no rules on the server, so a cycle could end up
-- with two salary weeks: swaps across cycles, swaps of weeks already paid,
-- repeat swaps, stale approvals, and schedule rebuilds that silently put the
-- original salary week back after the driver had already taken it early.
--
-- 1. week_swaps: a permanent record of every swap (who, why, which weeks,
--    original dates and target), linked from both expected_cashings rows.
-- 2. One server-side rule set for every swap, driver-requested or recorded by
--    an admin on the driver's behalf:
--      * one salary week and one cashing week, same vehicle and schedule,
--        same cycle, and that cycle has exactly one salary week;
--      * both weeks still pending with nothing recorded against them;
--      * the salary week hasn't passed; the cashing week is this week or the
--        week just gone (a driver who couldn't cash may still swap it);
--      * one swap per cycle, and the vehicle's current driver is on record.
-- 3. RPCs: request_week_swap (driver), approve/reject_swap_request,
--    admin_swap_weeks (on the driver's behalf, reason required),
--    cancel_week_swap, settle_week_swaps_for_handover.
-- 4. Weeks in an open swap can't be deleted (schedule rebuilds, deactivation)
--    until the swap is settled. Settling at a handover restores the original
--    salary pattern for weeks after the handover and, when the outgoing driver
--    took the salary early and leaves before the payback week, records the
--    payback amount as a cash advance they owe.
-- 5. Access: swap requests, swaps and driver advances are readable only inside
--    their workspace (drivers: their own); all swap writes go through the RPCs.
--    driver_advances is no longer open to every signed-in user.
--
-- Run AFTER 20261019_cashing_targets_and_arrears.sql. Picks up the activity
-- log (20261025) and vehicle deactivation trigger (20260809) if present.
-- Creates driver_swap_requests and driver_advances itself when
-- swap_requests.sql / loans_and_swaps.sql were never run; don't run those
-- older files, as they open the tables to every signed-in user.
-- Safe to re-run.
-- =============================================================================

-- ─── 0. Prerequisites ────────────────────────────────────────────────────────
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'expected_cashings'
          AND column_name = 'target_amount_zmw'
    ) THEN
        RAISE EXCEPTION 'Run 20261019_cashing_targets_and_arrears.sql first.';
    END IF;
END $$;

-- ─── 0b. Tables from swap_requests.sql / loans_and_swaps.sql, if missing ─────
-- Same columns as those files. Access rules are set in section 6.
CREATE TABLE IF NOT EXISTS public.driver_advances (
    id                     uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id           uuid         NOT NULL,
    driver_id              uuid         NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
    amount_zmw             numeric      NOT NULL CHECK (amount_zmw > 0),
    issued_date            date         NOT NULL DEFAULT CURRENT_DATE,
    repayment_type         text         NOT NULL DEFAULT 'salary_deduction'
                                            CHECK (repayment_type IN ('salary_deduction', 'cash', 'other')),
    deduction_per_week_zmw numeric      NOT NULL DEFAULT 0 CHECK (deduction_per_week_zmw >= 0),
    remaining_balance_zmw  numeric      NOT NULL DEFAULT 0 CHECK (remaining_balance_zmw >= 0),
    status                 text         NOT NULL DEFAULT 'active'
                                            CHECK (status IN ('active', 'repaid', 'cancelled')),
    notes                  text,
    created_at             timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.driver_swap_requests (
    id              uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id    uuid         NOT NULL,
    driver_id       uuid         NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
    cashing_id_1    uuid         NOT NULL REFERENCES public.expected_cashings(id) ON DELETE CASCADE,
    cashing_id_2    uuid         NOT NULL REFERENCES public.expected_cashings(id) ON DELETE CASCADE,
    status          text         NOT NULL DEFAULT 'pending'
                                     CHECK (status IN ('pending', 'approved', 'rejected')),
    reason          text,
    rejection_notes text,
    created_at      timestamptz  NOT NULL DEFAULT now()
);

ALTER TABLE public.driver_advances      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_swap_requests ENABLE ROW LEVEL SECURITY;

-- ─── 1. Swap ledger ──────────────────────────────────────────────────────────
-- "salary" = the week that BECAME the salary week (was a cashing week).
-- "payback" = the week that BECAME a cashing week (was the salary week).
-- Dates, week numbers and the target are snapshots, so the record survives
-- the weeks themselves being rebuilt or deleted.
CREATE TABLE IF NOT EXISTS public.week_swaps (
    id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id         uuid        NOT NULL,
    vehicle_id           uuid        NOT NULL REFERENCES public.vehicles(id) ON DELETE CASCADE,
    schedule_id          uuid        REFERENCES public.cashing_schedules(id) ON DELETE SET NULL,
    driver_id            uuid        REFERENCES public.drivers(id) ON DELETE SET NULL,
    request_id           uuid        REFERENCES public.driver_swap_requests(id) ON DELETE SET NULL,
    source               text        NOT NULL CHECK (source IN ('driver', 'admin')),
    salary_cashing_id    uuid        REFERENCES public.expected_cashings(id) ON DELETE SET NULL,
    payback_cashing_id   uuid        REFERENCES public.expected_cashings(id) ON DELETE SET NULL,
    salary_date          date        NOT NULL,
    salary_week_number   int         NOT NULL,
    payback_date         date        NOT NULL,
    payback_week_number  int         NOT NULL,
    payback_target_zmw   numeric     NOT NULL DEFAULT 0,
    reason               text,
    status               text        NOT NULL DEFAULT 'active'
                                     CHECK (status IN ('active', 'cancelled', 'settled')),
    advance_id           uuid        REFERENCES public.driver_advances(id) ON DELETE SET NULL,
    closing_note         text,
    created_by           uuid        DEFAULT auth.uid(),
    created_at           timestamptz NOT NULL DEFAULT now(),
    closed_by            uuid,
    closed_at            timestamptz
);

CREATE INDEX IF NOT EXISTS week_swaps_vehicle_status_idx ON public.week_swaps (vehicle_id, status);
CREATE INDEX IF NOT EXISTS week_swaps_workspace_idx      ON public.week_swaps (workspace_id);
CREATE INDEX IF NOT EXISTS week_swaps_driver_idx         ON public.week_swaps (driver_id);

ALTER TABLE public.expected_cashings
    ADD COLUMN IF NOT EXISTS swap_id uuid REFERENCES public.week_swaps(id) ON DELETE SET NULL;

ALTER TABLE public.driver_swap_requests
    ADD COLUMN IF NOT EXISTS reviewed_by uuid,
    ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
    ADD COLUMN IF NOT EXISTS swap_id     uuid REFERENCES public.week_swaps(id) ON DELETE SET NULL;

-- ─── 2. Shared validation ────────────────────────────────────────────────────
-- Locks both weeks and checks every rule. Internal: not callable by clients.
CREATE OR REPLACE FUNCTION public._check_week_swap(
    p_cashing_id_1   uuid,
    p_cashing_id_2   uuid,
    OUT o_salary_id  uuid,   -- current salary week (will become the cashing week)
    OUT o_cashing_id uuid,   -- current cashing week (will become the salary week)
    OUT o_driver_id  uuid,
    OUT o_workspace  uuid
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    a         public.expected_cashings%ROWTYPE;
    b         public.expected_cashings%ROWTYPE;
    sal       public.expected_cashings%ROWTYPE;
    csh       public.expected_cashings%ROWTYPE;
    sched     public.cashing_schedules%ROWTYPE;
    first_row public.expected_cashings%ROWTYPE;
    last_row  public.expected_cashings%ROWTYPE;
    drv       public.drivers%ROWTYPE;
    v_start   date;
    v_end     date;
    v_salary_count int;
BEGIN
    IF p_cashing_id_1 IS NULL OR p_cashing_id_2 IS NULL THEN
        RAISE EXCEPTION 'Pick two weeks to swap.';
    END IF;
    IF p_cashing_id_1 = p_cashing_id_2 THEN
        RAISE EXCEPTION 'Pick two different weeks.';
    END IF;

    -- Lock in a fixed order so two concurrent swaps can't deadlock.
    PERFORM 1 FROM public.expected_cashings
    WHERE id IN (p_cashing_id_1, p_cashing_id_2)
    ORDER BY id FOR UPDATE;

    SELECT * INTO a FROM public.expected_cashings WHERE id = p_cashing_id_1;
    IF NOT FOUND THEN RAISE EXCEPTION 'That week no longer exists. Refresh and try again.'; END IF;
    SELECT * INTO b FROM public.expected_cashings WHERE id = p_cashing_id_2;
    IF NOT FOUND THEN RAISE EXCEPTION 'That week no longer exists. Refresh and try again.'; END IF;

    IF a.vehicle_id IS DISTINCT FROM b.vehicle_id THEN
        RAISE EXCEPTION 'Both weeks must belong to the same vehicle.';
    END IF;
    IF a.schedule_id IS NULL OR a.schedule_id IS DISTINCT FROM b.schedule_id THEN
        RAISE EXCEPTION 'Both weeks must belong to the same cashing schedule.';
    END IF;
    IF a.is_salary_week = b.is_salary_week THEN
        RAISE EXCEPTION 'Pick one salary week and one cashing week.';
    END IF;

    IF a.is_salary_week THEN sal := a; csh := b; ELSE sal := b; csh := a; END IF;

    IF sal.swap_id IS NOT NULL OR csh.swap_id IS NOT NULL THEN
        RAISE EXCEPTION 'One of these weeks has already been swapped. Cancel that swap first.';
    END IF;
    IF sal.status <> 'pending' OR sal.transaction_id IS NOT NULL
       OR csh.status <> 'pending' OR csh.transaction_id IS NOT NULL THEN
        RAISE EXCEPTION 'Both weeks must still be pending, with no cashing recorded.';
    END IF;
    IF sal.expected_date < CURRENT_DATE THEN
        RAISE EXCEPTION 'The salary week (Week %, %) has already passed.', sal.week_number, sal.expected_date;
    END IF;
    IF csh.expected_date < CURRENT_DATE - 7 THEN
        RAISE EXCEPTION 'Week % (%) is too far in the past to swap. Only this week or last week can be swapped.',
            csh.week_number, csh.expected_date;
    END IF;

    SELECT * INTO sched FROM public.cashing_schedules WHERE id = sal.schedule_id;
    IF NOT FOUND OR NOT sched.active THEN
        RAISE EXCEPTION 'This vehicle''s cashing schedule is not active.';
    END IF;

    -- Same cycle: less than one full cycle apart, and the week numbers don't
    -- wrap past week 1 between them.
    IF sal.expected_date < csh.expected_date THEN first_row := sal; last_row := csh;
    ELSE first_row := csh; last_row := sal; END IF;
    IF (last_row.expected_date - first_row.expected_date) >= sched.cycle_weeks * 7
       OR last_row.week_number <= first_row.week_number THEN
        RAISE EXCEPTION 'Both weeks must be in the same %-week cycle.', sched.cycle_weeks;
    END IF;

    v_start := first_row.expected_date - (first_row.week_number - 1) * 7;
    v_end   := v_start + sched.cycle_weeks * 7 - 1;

    SELECT count(*) INTO v_salary_count
    FROM public.expected_cashings
    WHERE schedule_id = sched.id AND is_salary_week
      AND expected_date BETWEEN v_start AND v_end;
    IF v_salary_count <> 1 THEN
        RAISE EXCEPTION 'This cycle has % salary weeks instead of 1. Fix the schedule before swapping.', v_salary_count;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.week_swaps ws
        WHERE ws.vehicle_id = sal.vehicle_id AND ws.status = 'active'
          AND (ws.salary_date BETWEEN v_start AND v_end
               OR ws.payback_date BETWEEN v_start AND v_end)
    ) THEN
        RAISE EXCEPTION 'This cycle already has a salary-week swap. Only one swap is allowed per cycle.';
    END IF;

    SELECT * INTO drv FROM public.drivers
    WHERE vehicle_id = sal.vehicle_id AND active = true
    LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No active driver is assigned to this vehicle.';
    END IF;
    IF drv.hire_date IS NOT NULL AND first_row.expected_date < drv.hire_date THEN
        RAISE EXCEPTION 'Week % (%) is before % started on this vehicle (%).',
            first_row.week_number, first_row.expected_date, drv.name, drv.hire_date;
    END IF;

    o_salary_id  := sal.id;
    o_cashing_id := csh.id;
    o_driver_id  := drv.id;
    o_workspace  := sal.workspace_id;
END;
$$;

-- Checks, swaps the two weeks and writes the swap record. Internal.
CREATE OR REPLACE FUNCTION public._apply_week_swap(
    p_cashing_id_1 uuid,
    p_cashing_id_2 uuid,
    p_source       text,
    p_reason       text,
    p_request_id   uuid DEFAULT NULL,
    p_driver_id    uuid DEFAULT NULL   -- when set, must still be the vehicle's driver
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    chk     record;
    sal     public.expected_cashings%ROWTYPE;  -- currently salary → becomes payback
    csh     public.expected_cashings%ROWTYPE;  -- currently cashing → becomes salary
    v_target numeric;
    v_swap   uuid;
BEGIN
    SELECT * INTO chk FROM public._check_week_swap(p_cashing_id_1, p_cashing_id_2);

    IF p_driver_id IS NOT NULL AND chk.o_driver_id IS DISTINCT FROM p_driver_id THEN
        RAISE EXCEPTION 'The driver who asked for this swap no longer drives this vehicle.';
    END IF;

    SELECT * INTO sal FROM public.expected_cashings WHERE id = chk.o_salary_id;
    SELECT * INTO csh FROM public.expected_cashings WHERE id = chk.o_cashing_id;

    SELECT COALESCE(csh.target_amount_zmw, cs.target_amount_zmw, 0) INTO v_target
    FROM public.cashing_schedules cs WHERE cs.id = csh.schedule_id;

    INSERT INTO public.week_swaps (
        workspace_id, vehicle_id, schedule_id, driver_id, request_id, source,
        salary_cashing_id, payback_cashing_id,
        salary_date, salary_week_number, payback_date, payback_week_number,
        payback_target_zmw, reason
    ) VALUES (
        csh.workspace_id, csh.vehicle_id, csh.schedule_id, chk.o_driver_id, p_request_id, p_source,
        csh.id, sal.id,
        csh.expected_date, csh.week_number, sal.expected_date, sal.week_number,
        v_target, NULLIF(trim(p_reason), '')
    ) RETURNING id INTO v_swap;

    UPDATE public.expected_cashings
    SET is_salary_week = true, target_amount_zmw = 0, swap_id = v_swap
    WHERE id = csh.id;

    UPDATE public.expected_cashings
    SET is_salary_week = false, target_amount_zmw = v_target, swap_id = v_swap
    WHERE id = sal.id;

    RETURN v_swap;
END;
$$;

-- Puts both weeks of a swap back to how they were (only weeks still pending
-- and on/after p_from). Internal.
CREATE OR REPLACE FUNCTION public._restore_swap_weeks(p_swap public.week_swaps, p_from date)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    UPDATE public.expected_cashings
    SET is_salary_week = false, target_amount_zmw = p_swap.payback_target_zmw, swap_id = NULL
    WHERE id = p_swap.salary_cashing_id AND status = 'pending' AND transaction_id IS NULL
      AND expected_date >= p_from;

    UPDATE public.expected_cashings
    SET is_salary_week = true, target_amount_zmw = 0, swap_id = NULL
    WHERE id = p_swap.payback_cashing_id AND status = 'pending' AND transaction_id IS NULL
      AND expected_date >= p_from;

    -- Whatever wasn't restored keeps its swapped state but is released, so a
    -- later rebuild of the schedule isn't blocked by a closed swap.
    UPDATE public.expected_cashings SET swap_id = NULL
    WHERE swap_id = p_swap.id;
END;
$$;

-- Closes every open swap on a vehicle that reaches past p_from (a handover or
-- the vehicle being taken off the road). Internal.
CREATE OR REPLACE FUNCTION public._settle_week_swaps(p_vehicle_id uuid, p_from date, p_context text)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s          public.week_swaps%ROWTYPE;
    v_payback  public.expected_cashings%ROWTYPE;
    v_has_payback boolean;
    v_advance  uuid;
    v_note     text;
    v_status   text;
    v_count    int := 0;
BEGIN
    FOR s IN
        SELECT * FROM public.week_swaps
        WHERE vehicle_id = p_vehicle_id AND status = 'active'
          AND (salary_date >= p_from OR payback_date >= p_from)
        FOR UPDATE
    LOOP
        v_advance := NULL;
        SELECT * INTO v_payback FROM public.expected_cashings WHERE id = s.payback_cashing_id;
        v_has_payback := FOUND;

        IF s.salary_date >= p_from AND s.payback_date >= p_from THEN
            -- Neither week has come yet: the swap never took effect.
            v_status := 'cancelled';
            v_note   := format('Cancelled: %s on %s, before either swapped week.', p_context, p_from);
        ELSIF s.salary_date < p_from THEN
            -- Driver took the salary week early and leaves before paying it back.
            v_status := 'settled';
            IF v_has_payback AND v_payback.status = 'pending' AND v_payback.transaction_id IS NULL
               AND s.driver_id IS NOT NULL AND s.payback_target_zmw > 0 THEN
                INSERT INTO public.driver_advances (
                    workspace_id, driver_id, amount_zmw, issued_date, repayment_type,
                    deduction_per_week_zmw, remaining_balance_zmw, status, notes
                ) VALUES (
                    s.workspace_id, s.driver_id, s.payback_target_zmw, s.salary_date, 'cash',
                    0, s.payback_target_zmw, 'active',
                    format('Salary week taken early (Week %s, %s). The payback week (Week %s, %s) falls after %s on %s.',
                           s.salary_week_number, s.salary_date, s.payback_week_number, s.payback_date, p_context, p_from)
                ) RETURNING id INTO v_advance;
                v_note := format('Settled at %s on %s: ZMW %s owed by the driver as a cash advance.',
                                 p_context, p_from, s.payback_target_zmw);
            ELSE
                v_note := format('Settled at %s on %s. The payback week was already dealt with.', p_context, p_from);
            END IF;
        ELSE
            -- Salary was moved later and the driver leaves before reaching it.
            v_status := 'settled';
            v_note   := format('Settled at %s on %s: the driver paid in their original salary week (%s) and leaves before the moved one (%s). Settle their salary with them directly.',
                               p_context, p_from, s.payback_date, s.salary_date);
        END IF;

        PERFORM public._restore_swap_weeks(s, p_from);

        UPDATE public.week_swaps
        SET status = v_status, advance_id = v_advance, closing_note = v_note,
            closed_by = auth.uid(), closed_at = now()
        WHERE id = s.id;

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

-- Workspace write check shared by the admin RPCs. Internal.
CREATE OR REPLACE FUNCTION public._require_transport_write(p_workspace uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF p_workspace IS NULL OR NOT public.has_app_write_access(p_workspace, 'transport') THEN
        RAISE EXCEPTION 'Access denied: you can''t edit cashing schedules in this workspace.';
    END IF;
END;
$$;

-- ─── 3. Public RPCs ──────────────────────────────────────────────────────────

-- Driver: ask to take the salary week in place of p_cashing_id. The server
-- picks the cycle's salary week itself.
CREATE OR REPLACE FUNCTION public.request_week_swap(p_cashing_id uuid, p_reason text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_row     public.expected_cashings%ROWTYPE;
    v_driver  public.drivers%ROWTYPE;
    v_cycle   int;
    v_start   date;
    v_salary  uuid;
    chk       record;
    v_id      uuid;
BEGIN
    SELECT * INTO v_row FROM public.expected_cashings WHERE id = p_cashing_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'That week no longer exists. Refresh and try again.'; END IF;

    SELECT * INTO v_driver FROM public.drivers
    WHERE user_id = auth.uid() AND active = true AND vehicle_id = v_row.vehicle_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Access denied: this week isn''t on your vehicle.';
    END IF;

    -- Serialise this driver's requests so two taps can't create two.
    PERFORM 1 FROM public.drivers WHERE id = v_driver.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.driver_swap_requests
               WHERE driver_id = v_driver.id AND status = 'pending') THEN
        RAISE EXCEPTION 'You already have a swap request waiting for your manager.';
    END IF;

    SELECT cycle_weeks INTO v_cycle FROM public.cashing_schedules WHERE id = v_row.schedule_id;
    v_start := v_row.expected_date - (v_row.week_number - 1) * 7;

    SELECT id INTO v_salary FROM public.expected_cashings
    WHERE schedule_id = v_row.schedule_id AND is_salary_week AND id <> v_row.id
      AND expected_date BETWEEN v_start AND v_start + COALESCE(v_cycle, 0) * 7 - 1
    ORDER BY expected_date
    LIMIT 1;
    IF v_salary IS NULL THEN
        RAISE EXCEPTION 'There is no salary week in this cycle to swap with.';
    END IF;

    -- Run every rule now so the driver hears "no" straight away.
    SELECT * INTO chk FROM public._check_week_swap(p_cashing_id, v_salary);
    IF chk.o_cashing_id <> p_cashing_id THEN
        RAISE EXCEPTION 'Pick a cashing week, not the salary week.';
    END IF;

    INSERT INTO public.driver_swap_requests (workspace_id, driver_id, cashing_id_1, cashing_id_2, reason, status)
    VALUES (v_row.workspace_id, v_driver.id, p_cashing_id, v_salary, NULLIF(trim(p_reason), ''), 'pending')
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

-- Admin: approve a driver's request. Re-checks everything at approval time.
-- (Return type changed from void, so the old version must be dropped.)
DROP FUNCTION IF EXISTS public.approve_swap_request(uuid);
CREATE OR REPLACE FUNCTION public.approve_swap_request(p_request_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_req  public.driver_swap_requests%ROWTYPE;
    v_swap uuid;
BEGIN
    SELECT * INTO v_req FROM public.driver_swap_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Swap request not found.'; END IF;
    PERFORM public._require_transport_write(v_req.workspace_id);
    IF v_req.status <> 'pending' THEN
        RAISE EXCEPTION 'This request has already been %.', v_req.status;
    END IF;

    v_swap := public._apply_week_swap(v_req.cashing_id_1, v_req.cashing_id_2, 'driver',
                                      v_req.reason, v_req.id, v_req.driver_id);

    UPDATE public.driver_swap_requests
    SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(), swap_id = v_swap
    WHERE id = p_request_id;

    UPDATE public.driver_swap_requests
    SET status = 'rejected', rejection_notes = 'Another swap was approved',
        reviewed_by = auth.uid(), reviewed_at = now()
    WHERE driver_id = v_req.driver_id AND status = 'pending' AND id <> p_request_id;

    RETURN v_swap;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_swap_request(p_request_id uuid, p_notes text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_req public.driver_swap_requests%ROWTYPE;
BEGIN
    SELECT * INTO v_req FROM public.driver_swap_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Swap request not found.'; END IF;
    PERFORM public._require_transport_write(v_req.workspace_id);
    IF v_req.status <> 'pending' THEN
        RAISE EXCEPTION 'This request has already been %.', v_req.status;
    END IF;

    UPDATE public.driver_swap_requests
    SET status = 'rejected', rejection_notes = NULLIF(trim(p_notes), ''),
        reviewed_by = auth.uid(), reviewed_at = now()
    WHERE id = p_request_id;
END;
$$;

-- Admin: record a swap on the driver's behalf (e.g. they phoned in).
CREATE OR REPLACE FUNCTION public.admin_swap_weeks(p_cashing_id_1 uuid, p_cashing_id_2 uuid, p_reason text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ws     uuid;
    v_swap   uuid;
    v_driver uuid;
BEGIN
    SELECT workspace_id INTO v_ws FROM public.expected_cashings WHERE id = p_cashing_id_1;
    PERFORM public._require_transport_write(v_ws);
    IF length(trim(COALESCE(p_reason, ''))) < 3 THEN
        RAISE EXCEPTION 'Enter the reason for the swap (for example, how the driver asked for it).';
    END IF;

    v_swap := public._apply_week_swap(p_cashing_id_1, p_cashing_id_2, 'admin', p_reason);

    SELECT driver_id INTO v_driver FROM public.week_swaps WHERE id = v_swap;
    UPDATE public.driver_swap_requests
    SET status = 'rejected', rejection_notes = 'Your manager recorded a swap for you instead',
        reviewed_by = auth.uid(), reviewed_at = now()
    WHERE driver_id = v_driver AND status = 'pending';

    RETURN v_swap;
END;
$$;

-- Admin: undo a swap while both weeks are still open.
CREATE OR REPLACE FUNCTION public.cancel_week_swap(p_swap_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s public.week_swaps%ROWTYPE;
BEGIN
    SELECT * INTO s FROM public.week_swaps WHERE id = p_swap_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Swap not found.'; END IF;
    PERFORM public._require_transport_write(s.workspace_id);
    IF s.status <> 'active' THEN
        RAISE EXCEPTION 'This swap is already %.', s.status;
    END IF;
    IF length(trim(COALESCE(p_reason, ''))) < 3 THEN
        RAISE EXCEPTION 'Enter the reason for cancelling the swap.';
    END IF;

    PERFORM 1 FROM public.expected_cashings
    WHERE id IN (s.salary_cashing_id, s.payback_cashing_id) ORDER BY id FOR UPDATE;

    IF (SELECT count(*) FROM public.expected_cashings
        WHERE id IN (s.salary_cashing_id, s.payback_cashing_id)
          AND status = 'pending' AND transaction_id IS NULL) <> 2 THEN
        RAISE EXCEPTION 'A cashing has already been recorded against one of these weeks, so the swap can''t be undone.';
    END IF;

    PERFORM public._restore_swap_weeks(s, '-infinity'::date);

    UPDATE public.week_swaps
    SET status = 'cancelled', closing_note = trim(p_reason), closed_by = auth.uid(), closed_at = now()
    WHERE id = s.id;
END;
$$;

-- Admin: before a handover, close the outgoing driver's open swaps.
CREATE OR REPLACE FUNCTION public.settle_week_swaps_for_handover(p_vehicle_id uuid, p_handover date)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ws uuid;
BEGIN
    SELECT workspace_id INTO v_ws FROM public.vehicles WHERE id = p_vehicle_id;
    PERFORM public._require_transport_write(v_ws);
    IF p_handover IS NULL THEN RAISE EXCEPTION 'Pick the handover date.'; END IF;
    RETURN public._settle_week_swaps(p_vehicle_id, p_handover, 'driver handover');
END;
$$;

-- The old unguarded swap. Kept so an out-of-date app gets a clear message.
CREATE OR REPLACE FUNCTION public.swap_cashing_weeks(p_cashing_id_1 uuid, p_cashing_id_2 uuid)
RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Swapping weeks now needs a reason. Refresh the app and try again.';
END;
$$;

-- ─── 4. Weeks in an open swap can't be deleted ───────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_protect_swapped_cashings()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF OLD.swap_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.week_swaps WHERE id = OLD.swap_id AND status = 'active'
    ) THEN
        RAISE EXCEPTION 'Week % (%) is part of an open salary-week swap. Settle or cancel the swap before rebuilding or removing these weeks.',
            OLD.week_number, OLD.expected_date;
    END IF;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_swapped_cashings ON public.expected_cashings;
CREATE TRIGGER trg_protect_swapped_cashings
BEFORE DELETE ON public.expected_cashings
FOR EACH ROW EXECUTE FUNCTION public.fn_protect_swapped_cashings();

-- Taking a vehicle off the road settles its open swaps first.
-- Runs as the function owner: the settle helper isn't callable by clients.
CREATE OR REPLACE FUNCTION public.fn_vehicle_deactivate_cashings()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'inactive' AND OLD.status IS DISTINCT FROM 'inactive' THEN
    PERFORM public._settle_week_swaps(NEW.id, CURRENT_DATE, 'vehicle deactivation');

    UPDATE public.cashing_schedules
    SET active = false
    WHERE vehicle_id = NEW.id AND active = true;

    DELETE FROM public.expected_cashings
    WHERE vehicle_id = NEW.id
      AND status = 'pending'
      AND expected_date >= CURRENT_DATE;
  END IF;
  RETURN NEW;
END;
$$;

-- ─── 5. Function permissions ─────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public._check_week_swap(uuid, uuid)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._apply_week_swap(uuid, uuid, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._restore_swap_weeks(public.week_swaps, date)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._settle_week_swaps(uuid, date, text)               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._require_transport_write(uuid)                     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_protect_swapped_cashings()                      FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.request_week_swap(uuid, text)               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.approve_swap_request(uuid)                  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reject_swap_request(uuid, text)             FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_swap_weeks(uuid, uuid, text)          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_week_swap(uuid, text)                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.settle_week_swaps_for_handover(uuid, date)  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_week_swap(uuid, text)              TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_swap_request(uuid)                 TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_swap_request(uuid, text)            TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_swap_weeks(uuid, uuid, text)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_week_swap(uuid, text)               TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_week_swaps_for_handover(uuid, date) TO authenticated;

-- ─── 6. Row-level security ───────────────────────────────────────────────────
-- Swap requests: read inside the workspace or your own; writes only via RPCs.
DROP POLICY IF EXISTS "Authenticated full access — driver_swap_requests" ON public.driver_swap_requests;
DROP POLICY IF EXISTS "Drivers insert own requests"                      ON public.driver_swap_requests;
DROP POLICY IF EXISTS "Workspace members view swap requests"             ON public.driver_swap_requests;
CREATE POLICY "Workspace members view swap requests"
    ON public.driver_swap_requests FOR SELECT
    USING (public.has_app_access(workspace_id, 'transport'));
DROP POLICY IF EXISTS "Drivers view own requests" ON public.driver_swap_requests;
CREATE POLICY "Drivers view own requests"
    ON public.driver_swap_requests FOR SELECT
    USING (driver_id IN (SELECT id FROM public.drivers WHERE user_id = auth.uid()));

ALTER TABLE public.week_swaps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Workspace members view week swaps" ON public.week_swaps;
DROP POLICY IF EXISTS "Drivers view own week swaps"       ON public.week_swaps;
CREATE POLICY "Workspace members view week swaps"
    ON public.week_swaps FOR SELECT
    USING (public.has_app_access(workspace_id, 'transport'));
CREATE POLICY "Drivers view own week swaps"
    ON public.week_swaps FOR SELECT
    USING (driver_id IN (SELECT id FROM public.drivers WHERE user_id = auth.uid()));

-- Driver advances were open to every signed-in user.
DROP POLICY IF EXISTS "Authenticated full access — driver_advances" ON public.driver_advances;
DROP POLICY IF EXISTS "Workspace members view driver advances"      ON public.driver_advances;
DROP POLICY IF EXISTS "Workspace editors add driver advances"       ON public.driver_advances;
DROP POLICY IF EXISTS "Workspace editors update driver advances"    ON public.driver_advances;
DROP POLICY IF EXISTS "Workspace editors delete driver advances"    ON public.driver_advances;
CREATE POLICY "Workspace members view driver advances"
    ON public.driver_advances FOR SELECT
    USING (public.has_app_access(workspace_id, 'transport'));
CREATE POLICY "Workspace editors add driver advances"
    ON public.driver_advances FOR INSERT
    WITH CHECK (public.has_app_write_access(workspace_id, 'transport'));
CREATE POLICY "Workspace editors update driver advances"
    ON public.driver_advances FOR UPDATE
    USING (public.has_app_write_access(workspace_id, 'transport'))
    WITH CHECK (public.has_app_write_access(workspace_id, 'transport'));
CREATE POLICY "Workspace editors delete driver advances"
    ON public.driver_advances FOR DELETE
    USING (public.has_app_write_access(workspace_id, 'transport'));
DROP POLICY IF EXISTS "Drivers view own advances" ON public.driver_advances;
CREATE POLICY "Drivers view own advances"
    ON public.driver_advances FOR SELECT
    USING (driver_id IN (SELECT id FROM public.drivers WHERE user_id = auth.uid()));

GRANT SELECT ON public.week_swaps TO authenticated;

-- ─── 7. Activity log ─────────────────────────────────────────────────────────
DO $$
BEGIN
    IF to_regprocedure('public.capture_activity()') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS capture_activity ON public.week_swaps;
        CREATE TRIGGER capture_activity AFTER INSERT OR UPDATE OR DELETE ON public.week_swaps
        FOR EACH ROW EXECUTE FUNCTION public.capture_activity(
            'transport',
            'vehicle_id,driver_id,source,salary_date,payback_date,payback_target_zmw,status,advance_id,closed_by,closed_at');
    END IF;
END $$;
