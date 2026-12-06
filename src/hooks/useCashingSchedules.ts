import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useWorkspace } from '../contexts/WorkspaceContext';
import type { CashingSchedule } from '../types';

interface UseCashingSchedulesReturn {
    schedules: CashingSchedule[];
    loading: boolean;
    error: string | null;
    refetch: () => void;
}

export function useCashingSchedules(vehicleId?: string): UseCashingSchedulesReturn {
    const { activeWorkspaceId } = useWorkspace();
    const [schedules, setSchedules] = useState<CashingSchedule[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchSchedules = useCallback(async () => {
        // Only the selected workspace — RLS alone returns every workspace you belong to.
        if (!activeWorkspaceId) { setSchedules([]); setLoading(false); return; }
        setLoading(true);
        setError(null);

        let query = supabase
            .from('cashing_schedules')
            .select('*, vehicle:vehicles!inner(id, plate, make, model, status)')
            .eq('workspace_id', activeWorkspaceId)
            .eq('active', true)
            .eq('vehicle.status', 'active')
            .order('created_at', { ascending: false });

        if (vehicleId) query = query.eq('vehicle_id', vehicleId);

        const { data, error: supaErr } = await query;

        if (supaErr) {
            setError(supaErr.message);
        } else {
            setSchedules(data ?? []);
        }
        setLoading(false);
    }, [vehicleId, activeWorkspaceId]);

    useEffect(() => { fetchSchedules(); }, [fetchSchedules]);

    return { schedules, loading, error, refetch: fetchSchedules };
}
