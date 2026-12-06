-- =============================================================================
-- Migration: Driver Cashing Mispost Correction Architecture (Two-Tier)
-- Date: 2026-10-16
-- 
-- Tier 1: Instant Self-Correction within 15 minutes of submission
-- Tier 2: Maker-Checker Mispost Request & Admin Approval for > 15 minutes
-- =============================================================================

-- ─── 1. Table: driver_cashing_corrections ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.driver_cashing_corrections (
    id                    uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id          uuid         NOT NULL,
    driver_id             uuid         NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
    expected_cashing_id   uuid         NOT NULL REFERENCES public.expected_cashings(id) ON DELETE CASCADE,
    transaction_id        uuid         NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    original_amount_zmw   numeric      NOT NULL,
    original_reference    text         NOT NULL,
    proposed_amount_zmw   numeric      NOT NULL,
    proposed_reference    text         NOT NULL,
    reason_code           text         NOT NULL CHECK (reason_code IN ('wrong_reference', 'wrong_amount', 'wrong_cashing', 'duplicate', 'quick_edit', 'other')),
    driver_notes          text,
    status                text         NOT NULL DEFAULT 'pending' 
                                           CHECK (status IN ('pending', 'approved', 'rejected', 'auto_applied', 'cancelled')),
    reviewed_by           uuid         REFERENCES auth.users(id) ON DELETE SET NULL,
    reviewed_at           timestamptz,
    rejection_notes       text,
    created_at            timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_driver_corrections_workspace_status 
    ON public.driver_cashing_corrections (workspace_id, status);

CREATE INDEX IF NOT EXISTS idx_driver_corrections_cashing 
    ON public.driver_cashing_corrections (expected_cashing_id);

-- Enable RLS
ALTER TABLE public.driver_cashing_corrections ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if any
DROP POLICY IF EXISTS "Authenticated full access — driver_cashing_corrections" ON public.driver_cashing_corrections;
DROP POLICY IF EXISTS "Workspace members view corrections" ON public.driver_cashing_corrections;
DROP POLICY IF EXISTS "Workspace members update corrections" ON public.driver_cashing_corrections;
DROP POLICY IF EXISTS "Drivers view own corrections" ON public.driver_cashing_corrections;
DROP POLICY IF EXISTS "Drivers insert own corrections" ON public.driver_cashing_corrections;

-- Workspace members can view corrections
CREATE POLICY "Workspace members view corrections"
    ON public.driver_cashing_corrections FOR SELECT
    USING (
        auth.role() = 'authenticated' AND (
            workspace_id IN (SELECT workspace_id FROM public.workspace_users WHERE user_id = auth.uid())
            OR driver_id IN (SELECT id FROM public.drivers WHERE user_id = auth.uid())
        )
    );

-- Workspace members (admins/owners) can update corrections
CREATE POLICY "Workspace members update corrections"
    ON public.driver_cashing_corrections FOR UPDATE
    USING (
        auth.role() = 'authenticated' AND (
            workspace_id IN (SELECT workspace_id FROM public.workspace_users WHERE user_id = auth.uid())
            OR driver_id IN (SELECT id FROM public.drivers WHERE user_id = auth.uid())
        )
    );

-- Drivers can insert their own correction requests
CREATE POLICY "Drivers insert own corrections"
    ON public.driver_cashing_corrections FOR INSERT
    WITH CHECK (
        driver_id IN (SELECT id FROM public.drivers WHERE user_id = auth.uid())
    );

-- ─── 2. RPC: Tier 1 - driver_quick_correct_cashing (<= 15 minutes) ───────────
CREATE OR REPLACE FUNCTION public.driver_quick_correct_cashing(
    p_expected_cashing_id uuid,
    p_new_amount_zmw      numeric,
    p_new_reference       text,
    p_notes               text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_cashing        public.expected_cashings%ROWTYPE;
    v_driver         public.drivers%ROWTYPE;
    v_tx             public.transactions%ROWTYPE;
    v_clean_ref      text;
    v_new_notes      text;
BEGIN
    v_clean_ref := trim(p_new_reference);
    v_new_notes := trim(p_notes);

    IF v_clean_ref IS NULL OR v_clean_ref = '' THEN
        RAISE EXCEPTION 'Airtel Money Transaction ID is required.';
    END IF;

    IF p_new_amount_zmw IS NULL OR p_new_amount_zmw <= 0 THEN
        RAISE EXCEPTION 'Enter a valid cashing amount.';
    END IF;

    -- Verify driver identity
    SELECT * INTO v_driver
    FROM public.drivers
    WHERE user_id = auth.uid() AND active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Access Denied: You are not authorized as an active driver.';
    END IF;

    -- Fetch and lock the expected cashing
    SELECT * INTO v_cashing
    FROM public.expected_cashings
    WHERE id = p_expected_cashing_id AND vehicle_id = v_driver.vehicle_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cashing record not found or does not belong to your vehicle.';
    END IF;

    IF v_cashing.transaction_id IS NULL THEN
        RAISE EXCEPTION 'Cannot edit: No transaction is linked to this cashing.';
    END IF;

    -- Fetch transaction and enforce 15-minute grace window
    SELECT * INTO v_tx
    FROM public.transactions
    WHERE id = v_cashing.transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Linked transaction not found.';
    END IF;

    IF now() > (v_tx.created_at + interval '15 minutes') THEN
        RAISE EXCEPTION 'The 15-minute quick edit window has expired. Please submit a mispost correction request for office review.';
    END IF;

    -- Duplicate check across workspace excluding this transaction
    IF EXISTS (
        SELECT 1 FROM public.transactions
        WHERE workspace_id = v_tx.workspace_id
          AND id <> v_tx.id
          AND metadata->>'reference' = v_clean_ref
    ) THEN
        RAISE EXCEPTION 'A transaction with Reference ID % has already been recorded in this workspace.', v_clean_ref;
    END IF;

    -- Log to audit table
    INSERT INTO public.driver_cashing_corrections (
        workspace_id,
        driver_id,
        expected_cashing_id,
        transaction_id,
        original_amount_zmw,
        original_reference,
        proposed_amount_zmw,
        proposed_reference,
        reason_code,
        driver_notes,
        status,
        reviewed_at
    ) VALUES (
        v_tx.workspace_id,
        v_driver.id,
        v_cashing.id,
        v_tx.id,
        v_tx.amount_zmw,
        COALESCE(v_tx.metadata->>'reference', ''),
        p_new_amount_zmw,
        v_clean_ref,
        'quick_edit',
        v_new_notes,
        'auto_applied',
        now()
    );

    -- Update transaction atomically
    UPDATE public.transactions
    SET amount_zmw = p_new_amount_zmw,
        metadata = jsonb_set(
            jsonb_set(
                jsonb_set(metadata, '{reference}', to_jsonb(v_clean_ref)),
                '{quick_edited_at}', to_jsonb(now()::text)
            ),
            '{notes}', to_jsonb(COALESCE(v_new_notes, metadata->>'notes'))
        )
    WHERE id = v_tx.id;

    -- Update expected cashing notes
    IF v_new_notes IS NOT NULL AND v_new_notes <> '' THEN
        UPDATE public.expected_cashings
        SET notes = v_new_notes
        WHERE id = v_cashing.id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'message', 'Cashing updated successfully via quick edit.'
    );
END;
$$;

-- ─── 3. RPC: Tier 2 - driver_request_cashing_correction (> 15 minutes) ─────────
CREATE OR REPLACE FUNCTION public.driver_request_cashing_correction(
    p_expected_cashing_id uuid,
    p_proposed_amount_zmw numeric,
    p_proposed_reference  text,
    p_reason_code         text,
    p_driver_notes        text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_cashing   public.expected_cashings%ROWTYPE;
    v_driver    public.drivers%ROWTYPE;
    v_tx        public.transactions%ROWTYPE;
    v_clean_ref text;
    v_req_id    uuid;
BEGIN
    v_clean_ref := trim(p_proposed_reference);

    IF v_clean_ref IS NULL OR v_clean_ref = '' THEN
        RAISE EXCEPTION 'Correct Airtel Money Transaction ID is required.';
    END IF;

    IF p_proposed_amount_zmw IS NULL OR p_proposed_amount_zmw <= 0 THEN
        RAISE EXCEPTION 'Enter a valid proposed cashing amount.';
    END IF;

    IF p_reason_code NOT IN ('wrong_reference', 'wrong_amount', 'wrong_cashing', 'duplicate', 'other') THEN
        RAISE EXCEPTION 'Invalid reason code.';
    END IF;

    -- Verify driver identity
    SELECT * INTO v_driver
    FROM public.drivers
    WHERE user_id = auth.uid() AND active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Access Denied: You are not authorized as an active driver.';
    END IF;

    -- Fetch expected cashing
    SELECT * INTO v_cashing
    FROM public.expected_cashings
    WHERE id = p_expected_cashing_id AND vehicle_id = v_driver.vehicle_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cashing record not found or does not belong to your vehicle.';
    END IF;

    IF v_cashing.transaction_id IS NULL THEN
        RAISE EXCEPTION 'Cannot submit correction: No transaction has been logged for this cashing.';
    END IF;

    -- Fetch linked transaction
    SELECT * INTO v_tx
    FROM public.transactions
    WHERE id = v_cashing.transaction_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Linked transaction not found.';
    END IF;

    -- Check if a pending correction request already exists
    IF EXISTS (
        SELECT 1 FROM public.driver_cashing_corrections
        WHERE expected_cashing_id = p_expected_cashing_id
          AND status = 'pending'
    ) THEN
        RAISE EXCEPTION 'A correction request for this cashing is already pending office review.';
    END IF;

    -- Check duplicate reference across workspace (excluding current transaction)
    IF EXISTS (
        SELECT 1 FROM public.transactions
        WHERE workspace_id = v_tx.workspace_id
          AND id <> v_tx.id
          AND metadata->>'reference' = v_clean_ref
    ) THEN
        RAISE EXCEPTION 'A transaction with Reference ID % has already been recorded in this workspace.', v_clean_ref;
    END IF;

    -- Insert correction request
    INSERT INTO public.driver_cashing_corrections (
        workspace_id,
        driver_id,
        expected_cashing_id,
        transaction_id,
        original_amount_zmw,
        original_reference,
        proposed_amount_zmw,
        proposed_reference,
        reason_code,
        driver_notes,
        status
    ) VALUES (
        v_tx.workspace_id,
        v_driver.id,
        v_cashing.id,
        v_tx.id,
        v_tx.amount_zmw,
        COALESCE(v_tx.metadata->>'reference', ''),
        p_proposed_amount_zmw,
        v_clean_ref,
        p_reason_code,
        trim(p_driver_notes),
        'pending'
    ) RETURNING id INTO v_req_id;

    RETURN jsonb_build_object(
        'success', true,
        'request_id', v_req_id,
        'message', 'Correction request submitted. Fleet management will review against the Airtel Money statement.'
    );
END;
$$;

-- ─── 4. RPC: driver_cancel_cashing_correction ────────────────────────────────
CREATE OR REPLACE FUNCTION public.driver_cancel_cashing_correction(
    p_correction_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_req public.driver_cashing_corrections%ROWTYPE;
BEGIN
    SELECT * INTO v_req
    FROM public.driver_cashing_corrections
    WHERE id = p_correction_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Correction request not found.';
    END IF;

    -- Verify caller owns the request
    IF NOT EXISTS (
        SELECT 1 FROM public.drivers
        WHERE id = v_req.driver_id AND user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'Access Denied: You cannot cancel this request.';
    END IF;

    IF v_req.status <> 'pending' THEN
        RAISE EXCEPTION 'Only pending correction requests can be cancelled.';
    END IF;

    UPDATE public.driver_cashing_corrections
    SET status = 'cancelled'
    WHERE id = p_correction_id;

    RETURN jsonb_build_object('success', true);
END;
$$;

-- ─── 5. RPC: admin_resolve_cashing_correction ────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_resolve_cashing_correction(
    p_correction_id uuid,
    p_action        text, -- 'approve' or 'reject'
    p_notes         text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_req   public.driver_cashing_corrections%ROWTYPE;
    v_tx    public.transactions%ROWTYPE;
BEGIN
    IF p_action NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'Action must be approve or reject.';
    END IF;

    SELECT * INTO v_req
    FROM public.driver_cashing_corrections
    WHERE id = p_correction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Correction request not found.';
    END IF;

    IF v_req.status <> 'pending' THEN
        RAISE EXCEPTION 'This request has already been processed (status: %).', v_req.status;
    END IF;

    -- Verify caller belongs to workspace
    IF NOT EXISTS (
        SELECT 1 FROM public.workspace_users
        WHERE workspace_id = v_req.workspace_id AND user_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'Access Denied: You are not a member of this workspace.';
    END IF;

    IF p_action = 'approve' THEN
        -- Verify proposed reference is still unique across other transactions
        IF EXISTS (
            SELECT 1 FROM public.transactions
            WHERE workspace_id = v_req.workspace_id
              AND id <> v_req.transaction_id
              AND metadata->>'reference' = v_req.proposed_reference
        ) THEN
            RAISE EXCEPTION 'Approval blocked: A transaction with Reference ID % already exists.', v_req.proposed_reference;
        END IF;

        -- Update the ledger transaction
        UPDATE public.transactions
        SET amount_zmw = v_req.proposed_amount_zmw,
            metadata = jsonb_set(
                jsonb_set(
                    metadata,
                    '{reference}', to_jsonb(v_req.proposed_reference)
                ),
                '{corrected_by_admin}', to_jsonb(now()::text)
            )
        WHERE id = v_req.transaction_id;

        -- Mark correction approved
        UPDATE public.driver_cashing_corrections
        SET status = 'approved',
            reviewed_by = auth.uid(),
            reviewed_at = now()
        WHERE id = p_correction_id;

        RETURN jsonb_build_object(
            'success', true,
            'message', 'Correction approved and ledger updated successfully.'
        );
    ELSE
        -- Mark correction rejected
        UPDATE public.driver_cashing_corrections
        SET status = 'rejected',
            reviewed_by = auth.uid(),
            reviewed_at = now(),
            rejection_notes = trim(p_notes)
        WHERE id = p_correction_id;

        RETURN jsonb_build_object(
            'success', true,
            'message', 'Correction request rejected.'
        );
    END IF;
END;
$$;
