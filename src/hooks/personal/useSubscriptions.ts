import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import type { Subscription } from '../../types';

export interface UseSubscriptionsReturn {
    subscriptions: Subscription[];
    loading: boolean;
    error: string | null;
    refetch: () => void;
}

export function useSubscriptions(): UseSubscriptionsReturn {
    const { activeWorkspaceId } = useWorkspace();
    const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchSubscriptions = useCallback(async () => {
        // Only the selected workspace — RLS alone returns every workspace you belong to.
        if (!activeWorkspaceId) { setSubscriptions([]); setLoading(false); return; }
        setLoading(true);
        setError(null);

        const { data, error: supaErr } = await supabase
            .from('subscriptions')
            .select('*')
            .eq('workspace_id', activeWorkspaceId)
            .eq('app_id', 'personal')
            .order('next_billing_date', { ascending: true });

        if (supaErr) {
            setError(supaErr.message);
        } else {
            setSubscriptions((data ?? []) as Subscription[]);
        }
        setLoading(false);
    }, [activeWorkspaceId]);

    useEffect(() => { fetchSubscriptions(); }, [fetchSubscriptions]);

    return {
        subscriptions,
        loading,
        error,
        refetch: fetchSubscriptions,
    };
}
