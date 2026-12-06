import { todayLocal } from '../lib/dates';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useWorkspace } from '../contexts/WorkspaceContext';
import type { ExpectedCashing } from '../types';

interface UseExpectedCashingsReturn {
    cashings: ExpectedCashing[];
    overdue: ExpectedCashing[];   // pending and past expected_date
    loading: boolean;
    error: string | null;
    refetch: () => void;
}

export function useExpectedCashings(vehicleId?: string): UseExpectedCashingsReturn {
    const { activeWorkspaceId } = useWorkspace();
    const [cashings, setCashings] = useState<ExpectedCashing[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchCashings = useCallback(async () => {
        // Only the selected workspace — RLS alone returns every workspace you belong to.
        if (!activeWorkspaceId) { setCashings([]); setLoading(false); return; }
        setLoading(true);
        setError(null);

        let query = supabase
            .from('expected_cashings')
            .select('*, vehicle:vehicles(id, plate, make, model, status)')
            .eq('workspace_id', activeWorkspaceId)
            .order('expected_date', { ascending: true });

        if (vehicleId) query = query.eq('vehicle_id', vehicleId);

        const { data, error: supaErr } = await query;

        if (supaErr) {
            setError(supaErr.message);
        } else {
            setCashings(data ?? []);
        }
        setLoading(false);
    }, [vehicleId, activeWorkspaceId]);

    useEffect(() => { fetchCashings(); }, [fetchCashings]);

    const today = todayLocal();
    const overdue = cashings.filter(
        c => c.status === 'pending'
          && c.expected_date < today   // due today is not overdue yet
          && !c.is_salary_week
          && c.vehicle?.status === 'active'   // suppress overdue alerts for inactive vehicles
    );

    return { cashings, overdue, loading, error, refetch: fetchCashings };
}
