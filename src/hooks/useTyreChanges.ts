import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useWorkspace } from '../contexts/WorkspaceContext';
import type { TyreChange } from '../types';

interface UseTyreChangesReturn {
    records: TyreChange[];
    loading: boolean;
    error: string | null;
    refetch: () => void;
}

export function useTyreChanges(vehicleId?: string): UseTyreChangesReturn {
    const { activeWorkspaceId } = useWorkspace();
    const [records, setRecords] = useState<TyreChange[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchRecords = useCallback(async () => {
        // Only the selected workspace — RLS alone returns every workspace you belong to.
        if (!activeWorkspaceId) { setRecords([]); setLoading(false); return; }
        setLoading(true);
        setError(null);

        let query = supabase
            .from('tyre_changes')
            .select('*, vehicle:vehicles(id, plate, make, model)')
            .eq('workspace_id', activeWorkspaceId)
            .order('date', { ascending: false });

        if (vehicleId) query = query.eq('vehicle_id', vehicleId);

        const { data, error: supaErr } = await query;

        if (supaErr) {
            setError(supaErr.message);
        } else {
            setRecords(data ?? []);
        }
        setLoading(false);
    }, [vehicleId, activeWorkspaceId]);

    useEffect(() => { fetchRecords(); }, [fetchRecords]);

    return { records, loading, error, refetch: fetchRecords };
}
