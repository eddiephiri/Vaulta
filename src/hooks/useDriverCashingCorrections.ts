import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useWorkspace } from '../contexts/WorkspaceContext';
import type { DriverCashingCorrection, CorrectionReasonCode } from '../types';

interface UseDriverCashingCorrectionsReturn {
    corrections: DriverCashingCorrection[];
    pendingCount: number;
    loading: boolean;
    error: string | null;
    refetch: () => void;
    quickCorrect: (
        expectedCashingId: string,
        newAmount: number,
        newReference: string,
        notes?: string
    ) => Promise<{ success: boolean; error?: string }>;
    requestCorrection: (
        expectedCashingId: string,
        proposedAmount: number,
        proposedReference: string,
        reasonCode: CorrectionReasonCode,
        notes?: string
    ) => Promise<{ success: boolean; error?: string }>;
    cancelCorrection: (correctionId: string) => Promise<{ success: boolean; error?: string }>;
    adminResolve: (
        correctionId: string,
        action: 'approve' | 'reject',
        notes?: string
    ) => Promise<{ success: boolean; error?: string }>;
}

export function useDriverCashingCorrections(driverId?: string): UseDriverCashingCorrectionsReturn {
    const { activeWorkspaceId } = useWorkspace();
    const [corrections, setCorrections] = useState<DriverCashingCorrection[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchCorrections = useCallback(async () => {
        setLoading(true);
        setError(null);

        let query = supabase
            .from('driver_cashing_corrections')
            .select(`
                *,
                driver:drivers(id, name, phone, vehicle:vehicles(id, plate)),
                expected_cashing:expected_cashings(id, expected_date, week_number, is_salary_week)
            `)
            .order('created_at', { ascending: false });

        if (driverId) {
            query = query.eq('driver_id', driverId);
        } else if (activeWorkspaceId) {
            query = query.eq('workspace_id', activeWorkspaceId);
        }

        const { data, error: supaErr } = await query;

        if (supaErr) {
            setError(supaErr.message);
        } else {
            setCorrections(data ?? []);
        }
        setLoading(false);
    }, [activeWorkspaceId, driverId]);

    useEffect(() => {
        fetchCorrections();
    }, [fetchCorrections]);

    // Tier 1: Quick direct edit within 15 mins
    const quickCorrect = async (
        expectedCashingId: string,
        newAmount: number,
        newReference: string,
        notes?: string
    ) => {
        try {
            const { error: rpcErr } = await supabase.rpc('driver_quick_correct_cashing', {
                p_expected_cashing_id: expectedCashingId,
                p_new_amount_zmw: newAmount,
                p_new_reference: newReference.trim(),
                p_notes: notes?.trim() || null,
            });

            if (rpcErr) throw rpcErr;
            await fetchCorrections();
            return { success: true };
        } catch (err: any) {
            return { success: false, error: err.message || 'Quick edit failed.' };
        }
    };

    // Tier 2: Submit formal correction request for admin review
    const requestCorrection = async (
        expectedCashingId: string,
        proposedAmount: number,
        proposedReference: string,
        reasonCode: CorrectionReasonCode,
        notes?: string
    ) => {
        try {
            const { error: rpcErr } = await supabase.rpc('driver_request_cashing_correction', {
                p_expected_cashing_id: expectedCashingId,
                p_proposed_amount_zmw: proposedAmount,
                p_proposed_reference: proposedReference.trim(),
                p_reason_code: reasonCode,
                p_driver_notes: notes?.trim() || null,
            });

            if (rpcErr) throw rpcErr;
            await fetchCorrections();
            return { success: true };
        } catch (err: any) {
            return { success: false, error: err.message || 'Failed to submit correction request.' };
        }
    };

    // Driver cancel pending request
    const cancelCorrection = async (correctionId: string) => {
        try {
            const { error: rpcErr } = await supabase.rpc('driver_cancel_cashing_correction', {
                p_correction_id: correctionId,
            });
            if (rpcErr) throw rpcErr;
            await fetchCorrections();
            return { success: true };
        } catch (err: any) {
            return { success: false, error: err.message || 'Failed to cancel request.' };
        }
    };

    // Admin approve or reject
    const adminResolve = async (
        correctionId: string,
        action: 'approve' | 'reject',
        notes?: string
    ) => {
        try {
            const { error: rpcErr } = await supabase.rpc('admin_resolve_cashing_correction', {
                p_correction_id: correctionId,
                p_action: action,
                p_notes: notes?.trim() || null,
            });
            if (rpcErr) throw rpcErr;
            await fetchCorrections();
            return { success: true };
        } catch (err: any) {
            return { success: false, error: err.message || 'Failed to process correction.' };
        }
    };

    const pendingCount = corrections.filter(c => c.status === 'pending').length;

    return {
        corrections,
        pendingCount,
        loading,
        error,
        refetch: fetchCorrections,
        quickCorrect,
        requestCorrection,
        cancelCorrection,
        adminResolve,
    };
}
