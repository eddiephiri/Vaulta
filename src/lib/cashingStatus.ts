import { supabase } from './supabase';
import type { CashingStatus } from '../types';

type CollectedStatus = Extract<CashingStatus, 'recorded' | 'late_driver' | 'late_admin'>;

/**
 * Re-derive an expected cashing's status and shortfall from the income
 * transactions linked to it, so admin-entered cashings (and top-ups) are
 * judged against the target the same way driver submissions are.
 *
 * - No linked income            → pending, shortfall 0
 * - Total linked < target       → partial, shortfall = target − total
 * - Total linked ≥ target (or no target) → `collectedStatus`, shortfall 0
 *
 * `collectedStatus` is how a fully paid cashing should be marked; when omitted,
 * an existing late_driver / late_admin marking is kept, otherwise 'recorded'.
 */
export async function syncCashingFromLedger(
    expectedCashingId: string,
    collectedStatus?: CollectedStatus,
): Promise<{ error: string | null }> {
    const { data: ec, error: ecErr } = await supabase
        .from('expected_cashings')
        .select('id, status, target_amount_zmw')
        .eq('id', expectedCashingId)
        .single();
    if (ecErr || !ec) return { error: ecErr?.message ?? 'Expected cashing not found' };

    const { data: txs, error: txErr } = await supabase
        .from('transactions')
        .select('id, amount_zmw, date, created_at')
        .eq('type', 'income')
        .eq('metadata->>expected_cashing_id', expectedCashingId)
        .order('date', { ascending: true })
        .order('created_at', { ascending: true });
    if (txErr) return { error: txErr.message };

    const linked = txs ?? [];
    const target = Number(ec.target_amount_zmw ?? 0);
    const total = linked.reduce((acc, t) => acc + Number(t.amount_zmw), 0);

    let status: CashingStatus;
    let shortfall = 0;
    if (linked.length === 0) {
        status = 'pending';
    } else if (target > 0 && total < target) {
        status = 'partial';
        shortfall = Math.round((target - total) * 100) / 100;
    } else {
        const keepLate = ec.status === 'late_driver' || ec.status === 'late_admin';
        status = collectedStatus ?? (keepLate ? ec.status : 'recorded');
    }

    const { error: upErr } = await supabase
        .from('expected_cashings')
        .update({
            status,
            shortfall_zmw: shortfall,
            // Point at the first payment; later top-ups stay linked via metadata.
            transaction_id: linked[0]?.id ?? null,
        })
        .eq('id', expectedCashingId);

    return { error: upErr?.message ?? null };
}
