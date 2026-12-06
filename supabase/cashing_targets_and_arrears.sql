-- =============================================================================
-- Vaulta — Contracted Cashing Targets & Running Driver Arrears (Debt)
-- Run in Supabase SQL Editor AFTER driver_mispost_correction.sql
-- =============================================================================

-- ─── 1. Schema Enhancements ──────────────────────────────────────────────────

-- Add target_amount_zmw to cashing_schedules
ALTER TABLE public.cashing_schedules
    ADD COLUMN IF NOT EXISTS target_amount_zmw numeric NOT NULL DEFAULT 0;

-- Add target_amount_zmw and shortfall_zmw to expected_cashings
ALTER TABLE public.expected_cashings
    ADD COLUMN IF NOT EXISTS target_amount_zmw numeric NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS shortfall_zmw numeric NOT NULL DEFAULT 0;

-- Update status check constraint on expected_cashings to support 'partial'
ALTER TABLE public.expected_cashings
    DROP CONSTRAINT IF EXISTS expected_cashings_status_check;

ALTER TABLE public.expected_cashings
    ADD CONSTRAINT expected_cashings_status_check
    CHECK (status IN ('pending', 'recorded', 'late_driver', 'late_admin', 'deferred_to_salary', 'partial'));

-- ─── 2. Update generate_expected_cashings() to carry target amounts ──────────
CREATE OR REPLACE FUNCTION public.generate_expected_cashings(
    p_schedule_id uuid,
    p_weeks       int DEFAULT 12
)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_schedule        public.cashing_schedules%ROWTYPE;
    v_anchor          date;
    v_base            date;
    v_candidate       date;
    v_days_since      int;
    v_week_in_cycle   int;
    v_is_salary       boolean;
    v_target          numeric;
    i                 int;
BEGIN
    SELECT * INTO v_schedule FROM public.cashing_schedules WHERE id = p_schedule_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Schedule % not found', p_schedule_id;
    END IF;

    -- Determine anchor date (explicit anchor_date -> schedule created_at)
    v_anchor := COALESCE(v_schedule.anchor_date, v_schedule.created_at::date);

    -- Delete any existing PENDING future rows for this schedule
    DELETE FROM public.expected_cashings
    WHERE schedule_id = p_schedule_id
      AND status = 'pending'
      AND expected_date >= CURRENT_DATE;

    -- Generate p_weeks upcoming cashing dates
    FOR i IN 1..p_weeks LOOP
        v_base := CURRENT_DATE + ((i - 1) * 7);

        IF v_schedule.cashing_day_of_week IS NOT NULL THEN
            v_candidate := v_base + (
                (v_schedule.cashing_day_of_week
                 - EXTRACT(DOW FROM v_base)::int + 7) % 7
            )::int;
        ELSE
            v_candidate := v_base;
        END IF;

        -- Week-in-cycle derived from anchor
        v_days_since := v_candidate - v_anchor;
        IF v_days_since < 0 THEN
            v_days_since := v_days_since
                + ((ABS(v_days_since) / (v_schedule.cycle_weeks * 7) + 1)
                   * v_schedule.cycle_weeks * 7);
        END IF;

        v_week_in_cycle := (FLOOR(v_days_since::numeric / 7)::int
                            % v_schedule.cycle_weeks) + 1;
        v_is_salary := (v_week_in_cycle = v_schedule.salary_week);

        -- Salary week has 0 owner cashing target; otherwise use schedule target
        v_target := CASE WHEN v_is_salary THEN 0 ELSE COALESCE(v_schedule.target_amount_zmw, 0) END;

        INSERT INTO public.expected_cashings
            (vehicle_id, schedule_id, expected_date, is_salary_week, week_number, workspace_id, target_amount_zmw, shortfall_zmw)
        VALUES (
            v_schedule.vehicle_id,
            v_schedule.id,
            v_candidate,
            v_is_salary,
            v_week_in_cycle,
            v_schedule.workspace_id,
            v_target,
            0
        )
        ON CONFLICT DO NOTHING;
    END LOOP;
END;
$$;

-- ─── 3. Harden driver_log_cashing with Target & Shortfall Detection ──────────
CREATE OR REPLACE FUNCTION public.driver_log_cashing(
  p_expected_cashing_id uuid,
  p_amount_zmw          numeric,
  p_reference           text, -- Required: Airtel Money Transaction ID
  p_notes               text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_expected_date      date;
  v_vehicle_id         uuid;
  v_transaction_id     uuid;
  v_current_status     text;
  v_week_number        int;
  v_income_source      text;
  v_workspace_id       uuid;
  v_driver_id          uuid;
  v_target_amount      numeric;
  v_new_transaction_id uuid;
  v_status             text;
  v_shortfall          numeric := 0;
  v_txn_date           date;
  v_clean_ref          text;
BEGIN
  -- 1. Validate inputs
  v_clean_ref := trim(p_reference);
  IF v_clean_ref IS NULL OR v_clean_ref = '' THEN
    RAISE EXCEPTION 'Airtel Money Transaction ID is required.';
  END IF;

  IF p_amount_zmw IS NULL OR p_amount_zmw <= 0 THEN
    RAISE EXCEPTION 'Enter a valid cashing amount.';
  END IF;

  -- 2. Fetch expected cashing with row-level lock (FOR UPDATE)
  SELECT 
    ec.expected_date,
    ec.vehicle_id,
    ec.transaction_id,
    ec.status,
    ec.week_number,
    COALESCE(ec.target_amount_zmw, 0),
    cs.income_source,
    cs.workspace_id,
    d.id
  INTO 
    v_expected_date,
    v_vehicle_id,
    v_transaction_id,
    v_current_status,
    v_week_number,
    v_target_amount,
    v_income_source,
    v_workspace_id,
    v_driver_id
  FROM public.expected_cashings ec
  JOIN public.cashing_schedules cs ON cs.id = ec.schedule_id
  JOIN public.drivers d ON d.vehicle_id = ec.vehicle_id
  WHERE ec.id = p_expected_cashing_id
    AND d.user_id = auth.uid()
    AND d.active = true
  FOR UPDATE OF ec;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Access Denied: Cashing schedule not found or you are not authorized.';
  END IF;

  -- 3. Verify it is not already resolved
  IF v_transaction_id IS NOT NULL OR v_current_status NOT IN ('pending') THEN
    RAISE EXCEPTION 'This cashing reminder has already been resolved.';
  END IF;

  -- 4. Check for duplicate reference ID across this workspace
  IF EXISTS (
    SELECT 1 FROM public.transactions
    WHERE workspace_id = v_workspace_id
      AND metadata->>'reference' = v_clean_ref
  ) THEN
    RAISE EXCEPTION 'A transaction with this Reference ID has already been recorded.';
  END IF;

  -- 5. Determine on-time date
  IF CURRENT_DATE <= (v_expected_date + 1) THEN
    v_txn_date := v_expected_date;
  ELSE
    v_txn_date := CURRENT_DATE;
  END IF;

  -- 6. Shortfall & Status Calculation
  IF v_target_amount > 0 AND p_amount_zmw < v_target_amount THEN
    v_shortfall := v_target_amount - p_amount_zmw;
    v_status := 'partial';
  ELSE
    v_shortfall := 0;
    IF CURRENT_DATE <= (v_expected_date + 1) THEN
      v_status := 'recorded';
    ELSE
      v_status := 'late_driver';
    END IF;
  END IF;

  -- 7. Create unified ledger transaction
  INSERT INTO public.transactions (
    workspace_id,
    app_id,
    type,
    amount_zmw,
    date,
    description,
    reference_entity_id,
    created_by,
    metadata
  ) VALUES (
    v_workspace_id,
    'transport',
    'income',
    p_amount_zmw,
    v_txn_date,
    CASE 
      WHEN v_status = 'partial' THEN 'Driver-submitted cashing (Partial Remittance)'
      ELSE 'Driver-submitted cashing'
    END,
    v_vehicle_id,
    auth.uid(),
    jsonb_build_object(
      'source', v_income_source,
      'period_start', (v_expected_date - 6)::text,
      'period_end', v_expected_date::text,
      'driver_id', v_driver_id,
      'reference', v_clean_ref,
      'notes', trim(p_notes),
      'expected_cashing_id', p_expected_cashing_id,
      'target_amount_zmw', v_target_amount,
      'shortfall_zmw', v_shortfall
    )
  ) RETURNING id INTO v_new_transaction_id;

  -- 8. Update the expected cashing record
  UPDATE public.expected_cashings
  SET status = v_status,
      transaction_id = v_new_transaction_id,
      shortfall_zmw = v_shortfall,
      notes = COALESCE(trim(p_notes), notes)
  WHERE id = p_expected_cashing_id;
END;
$$;

-- ─── 4. RPC: get_workspace_driver_arrears ────────────────────────────────────
-- Computes the running arrears summary for all drivers in a workspace.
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
    RETURN QUERY
    WITH driver_cashings AS (
        SELECT
            d.id AS d_id,
            d.name AS d_name,
            v.plate AS v_plate,
            -- Sum of unpaid past targets for pending rows past expected_date
            COALESCE(SUM(CASE 
                WHEN ec.status = 'pending' AND ec.expected_date <= CURRENT_DATE AND ec.is_salary_week = false 
                THEN ec.target_amount_zmw 
                ELSE 0 
            END), 0) AS pending_missed_target,
            -- Sum of recorded shortfalls for partial payments
            COALESCE(SUM(CASE 
                WHEN ec.status = 'partial' AND ec.is_salary_week = false 
                THEN ec.shortfall_zmw 
                ELSE 0 
            END), 0) AS recorded_shortfall,
            -- Counts
            COUNT(CASE WHEN ec.status = 'pending' AND ec.expected_date <= CURRENT_DATE AND ec.is_salary_week = false AND ec.target_amount_zmw > 0 THEN 1 END)::int AS missed_cnt,
            COUNT(CASE WHEN ec.status = 'partial' THEN 1 END)::int AS partial_cnt
        FROM public.drivers d
        LEFT JOIN public.vehicles v ON v.id = d.vehicle_id
        LEFT JOIN public.expected_cashings ec ON ec.vehicle_id = d.vehicle_id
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
