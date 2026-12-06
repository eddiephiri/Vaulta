import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useWorkspace } from '../contexts/WorkspaceContext';
import type { Vehicle } from '../types';

interface UseVehiclesReturn {
    vehicles: Vehicle[];
    loading: boolean;
    error: string | null;
    refetch: () => void;
}

export function useVehicles(): UseVehiclesReturn {
    const { activeWorkspaceId } = useWorkspace();
    const [vehicles, setVehicles] = useState<Vehicle[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchVehicles = useCallback(async () => {
        // Only the selected workspace — RLS alone returns every workspace you belong to.
        if (!activeWorkspaceId) { setVehicles([]); setLoading(false); return; }
        setLoading(true);
        setError(null);

        const { data, error: supaErr } = await supabase
            .from('vehicles')
            .select('*')
            .eq('workspace_id', activeWorkspaceId)
            .order('plate', { ascending: true });

        if (supaErr) {
            setError(supaErr.message);
        } else {
            setVehicles(data ?? []);
        }
        setLoading(false);
    }, [activeWorkspaceId]);

    useEffect(() => {
        fetchVehicles();
    }, [fetchVehicles]);

    return { vehicles, loading, error, refetch: fetchVehicles };
}
