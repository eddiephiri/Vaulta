import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useWorkspace } from '../contexts/WorkspaceContext';
import type { DriverArrearsSummary } from '../types';

export function useDriverArrears() {
    const { activeWorkspaceId } = useWorkspace();
    const [arrears, setArrears] = useState<DriverArrearsSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchArrears = useCallback(async () => {
        if (!activeWorkspaceId) {
            setArrears([]);
            setLoading(false);
            return;
        }

        setLoading(true);
        setError(null);

        const { data, error: supaErr } = await supabase.rpc('get_workspace_driver_arrears', {
            p_workspace_id: activeWorkspaceId,
        });

        if (supaErr) {
            setError(supaErr.message);
        } else {
            setArrears(data ?? []);
        }
        setLoading(false);
    }, [activeWorkspaceId]);

    useEffect(() => {
        fetchArrears();
    }, [fetchArrears]);

    const totalCashingArrears = arrears.reduce((acc, a) => acc + Number(a.cashing_arrears_zmw || 0), 0);
    const totalActiveLoans = arrears.reduce((acc, a) => acc + Number(a.active_loans_zmw || 0), 0);
    const totalWorkspaceDebt = arrears.reduce((acc, a) => acc + Number(a.total_debt_zmw || 0), 0);
    const totalMissedCashings = arrears.reduce((acc, a) => acc + Number(a.missed_cashings_cnt || 0), 0);
    const totalPartialCashings = arrears.reduce((acc, a) => acc + Number(a.partial_cashings_cnt || 0), 0);

    return {
        arrears,
        loading,
        error,
        refetch: fetchArrears,
        totalCashingArrears,
        totalActiveLoans,
        totalWorkspaceDebt,
        totalMissedCashings,
        totalPartialCashings,
    };
}
