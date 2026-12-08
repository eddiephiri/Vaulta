import { useState, useEffect, useMemo, useCallback } from 'react';
import type { FormEvent } from 'react';
import { X, ArrowLeftRight, Loader2, AlertTriangle, Undo2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { todayLocal } from '../lib/dates';
import type { ExpectedCashing, WeekSwap } from '../types';

interface SwapWeeksModalProps {
    open: boolean;
    onClose: () => void;
    onSuccess: () => void;
    vehicleId: string;
    vehiclePlate: string;
}

const INPUT = 'w-full rounded-lg px-3 py-2 text-sm outline-none';
const INPUT_STYLE = { background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', color: 'var(--ff-text-primary)' };
const MUTED = { color: 'var(--ff-text-muted)' };

const fmtDate = (d: string) =>
    new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const zmw = (n: number) => `ZMW ${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** Days between two yyyy-mm-dd dates. */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Record a salary-week swap on the driver's behalf (e.g. they phoned in), or
 * undo an open one. Every rule is enforced by the admin_swap_weeks RPC; this
 * screen only narrows the choices and explains the effect.
 */
export function SwapWeeksModal({ open, onClose, onSuccess, vehicleId, vehiclePlate }: SwapWeeksModalProps) {
    const [weeks, setWeeks] = useState<ExpectedCashing[]>([]);
    const [activeSwaps, setActiveSwaps] = useState<WeekSwap[]>([]);
    const [driverName, setDriverName] = useState<string | null>(null);
    const [cycleWeeks, setCycleWeeks] = useState(4);
    const [loading, setLoading] = useState(true);
    const [cashingId, setCashingId] = useState('');
    const [salaryId, setSalaryId] = useState('');
    const [reason, setReason] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        // A cashing week can be swapped up to a week after it was due.
        const from = new Date(Date.parse(todayLocal()) - 7 * 86_400_000).toISOString().slice(0, 10);

        const [wkRes, swapRes, drvRes, schedRes] = await Promise.all([
            supabase.from('expected_cashings').select('*')
                .eq('vehicle_id', vehicleId).eq('status', 'pending')
                .gte('expected_date', from)
                .order('expected_date', { ascending: true }).limit(12),
            supabase.from('week_swaps').select('*')
                .eq('vehicle_id', vehicleId).eq('status', 'active')
                .order('created_at', { ascending: false }),
            supabase.from('drivers').select('name')
                .eq('vehicle_id', vehicleId).eq('active', true).maybeSingle(),
            supabase.from('cashing_schedules').select('cycle_weeks')
                .eq('vehicle_id', vehicleId).eq('active', true)
                .order('created_at', { ascending: false }).limit(1).maybeSingle(),
        ]);

        const err = wkRes.error ?? swapRes.error ?? drvRes.error ?? schedRes.error;
        if (err) setError(err.message);
        const rows = (wkRes.data ?? []) as ExpectedCashing[];
        setWeeks(rows);
        setActiveSwaps((swapRes.data ?? []) as WeekSwap[]);
        setDriverName(drvRes.data?.name ?? null);
        setCycleWeeks(schedRes.data?.cycle_weeks ?? 4);

        // Pre-select the earliest open cashing week and the salary week of its cycle.
        const free = rows.filter(c => !c.swap_id);
        const firstCashing = free.find(c => !c.is_salary_week);
        const sameCycleSalary = firstCashing && free.find(c => c.is_salary_week
            && Math.abs(daysBetween(firstCashing.expected_date, c.expected_date)) < (schedRes.data?.cycle_weeks ?? 4) * 7);
        setCashingId(firstCashing?.id ?? '');
        setSalaryId(sameCycleSalary?.id ?? free.find(c => c.is_salary_week)?.id ?? '');
        setLoading(false);
    }, [vehicleId]);

    useEffect(() => {
        if (!open || !vehicleId) return;
        setReason('');
        load();
    }, [open, vehicleId, load]);

    useEffect(() => {
        const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [onClose]);

    const cashingOptions = useMemo(() => weeks.filter(c => !c.is_salary_week && !c.swap_id), [weeks]);
    const salaryOptions = useMemo(() => weeks.filter(c => c.is_salary_week && !c.swap_id && c.expected_date >= todayLocal()), [weeks]);
    const cashing = weeks.find(c => c.id === cashingId);
    const salary = weeks.find(c => c.id === salaryId);

    if (!open) return null;

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setError(null);
        if (!cashing || !salary) return setError('Pick the week the driver takes as salary and the salary week it replaces.');
        if (reason.trim().length < 3) return setError('Enter the reason for the swap, e.g. how the driver asked for it.');

        setSubmitting(true);
        const { error: rpcErr } = await supabase.rpc('admin_swap_weeks', {
            p_cashing_id_1: cashing.id,
            p_cashing_id_2: salary.id,
            p_reason: reason.trim(),
        });
        setSubmitting(false);
        if (rpcErr) return setError(rpcErr.message);

        onSuccess();
        onClose();
    };

    const handleUndo = async (s: WeekSwap) => {
        const why = window.prompt(`Undo the swap of Week ${s.salary_week_number} and Week ${s.payback_week_number}? Enter the reason:`);
        if (why === null) return;
        if (why.trim().length < 3) { setError('Enter the reason for undoing the swap.'); return; }
        const { error: rpcErr } = await supabase.rpc('cancel_week_swap', { p_swap_id: s.id, p_reason: why.trim() });
        if (rpcErr) { setError(rpcErr.message); return; }
        onSuccess();
        load();
    };

    const fmtOption = (c: ExpectedCashing) => `Week ${c.week_number} — ${fmtDate(c.expected_date)}${c.expected_date < todayLocal() ? ' (overdue)' : ''}`;
    const early = cashing && salary && cashing.expected_date < salary.expected_date;
    const target = Number(cashing?.target_amount_zmw ?? 0);

    return (
        <div onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}>
            <div onClick={e => e.stopPropagation()} className="w-full max-w-[min(460px,95vw)] rounded-2xl p-6 relative max-h-[90vh] overflow-y-auto"
                style={{ background: 'var(--ff-surface)', border: '1px solid var(--ff-border)' }}>
                <button onClick={onClose} className="absolute top-4 right-4" style={MUTED} aria-label="Close"><X size={18} /></button>
                <h2 className="text-lg font-bold mb-1 flex items-center gap-2" style={{ color: 'var(--ff-text-primary)' }}>
                    <ArrowLeftRight size={18} /> Swap salary week
                </h2>
                <p className="text-xs mb-4" style={MUTED}>
                    {vehiclePlate}{driverName ? ` · recorded for ${driverName}` : ''}
                </p>

                {error && <div className="mb-4 p-3 rounded-lg text-sm" style={{ background: '#ef444420', color: '#ef4444' }}>{error}</div>}

                {loading ? (
                    <div className="flex flex-col items-center justify-center py-10 gap-2">
                        <Loader2 className="animate-spin" size={24} style={{ color: 'var(--ff-accent)' }} />
                        <p className="text-xs" style={MUTED}>Loading weeks…</p>
                    </div>
                ) : (
                    <div className="space-y-4">
                        {activeSwaps.length > 0 && (
                            <div className="space-y-2">
                                <p className="text-xs font-bold uppercase tracking-wide" style={MUTED}>Open swap</p>
                                {activeSwaps.map(s => (
                                    <div key={s.id} className="p-3 rounded-lg text-xs flex items-start justify-between gap-3"
                                        style={{ background: '#a855f710', border: '1px solid #a855f740', color: 'var(--ff-text-primary)' }}>
                                        <div>
                                            <p>
                                                <strong>Week {s.salary_week_number}</strong> ({fmtDate(s.salary_date)}) is the salary week in place
                                                of <strong>Week {s.payback_week_number}</strong> ({fmtDate(s.payback_date)}), which is cashed
                                                at {zmw(s.payback_target_zmw)}.
                                            </p>
                                            <p className="mt-1" style={MUTED}>
                                                {s.source === 'admin' ? 'Recorded by the office' : 'Requested by the driver'}
                                                {s.reason ? ` · "${s.reason}"` : ''}
                                            </p>
                                        </div>
                                        <button type="button" onClick={() => handleUndo(s)} title="Undo this swap"
                                            className="shrink-0 flex items-center gap-1 px-2 py-1 rounded border text-xs cursor-pointer"
                                            style={{ borderColor: 'var(--ff-border)', color: 'var(--ff-text-primary)' }}>
                                            <Undo2 size={12} /> Undo
                                        </button>
                                    </div>
                                ))}
                                <p className="text-xs" style={MUTED}>Only one swap is allowed per {cycleWeeks}-week cycle.</p>
                            </div>
                        )}

                        {!driverName ? (
                            <p className="text-sm" style={MUTED}>Assign a driver to {vehiclePlate} before recording a swap.</p>
                        ) : cashingOptions.length === 0 || salaryOptions.length === 0 ? (
                            <p className="text-sm" style={MUTED}>There are no open weeks left to swap in the coming cycle.</p>
                        ) : (
                            <form onSubmit={handleSubmit} className="space-y-4">
                                <div>
                                    <label className="block text-xs mb-1" style={MUTED}>Driver takes salary in</label>
                                    <select className={INPUT} style={INPUT_STYLE} value={cashingId} onChange={e => setCashingId(e.target.value)}>
                                        <option value="">— Pick a cashing week —</option>
                                        {cashingOptions.map(c => <option key={c.id} value={c.id}>{fmtOption(c)}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs mb-1" style={MUTED}>Instead of salary week</label>
                                    <select className={INPUT} style={INPUT_STYLE} value={salaryId} onChange={e => setSalaryId(e.target.value)}>
                                        <option value="">— Pick the salary week —</option>
                                        {salaryOptions.map(c => <option key={c.id} value={c.id}>{fmtOption(c)}</option>)}
                                    </select>
                                </div>

                                {cashing && salary && (
                                    <div className="flex items-start gap-2 p-3 rounded-lg text-xs"
                                        style={{ background: early ? '#f59e0b15' : 'var(--ff-bg)', border: `1px solid ${early ? '#f59e0b40' : 'var(--ff-border)'}`, color: early ? '#f59e0b' : 'var(--ff-text-muted)' }}>
                                        {early && <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
                                        <span>
                                            {early ? 'Early salary: ' : 'Later salary: '}
                                            {driverName} keeps the takings for Week {cashing.week_number} ({fmtDate(cashing.expected_date)}) and
                                            cashes Week {salary.week_number} ({fmtDate(salary.expected_date)}) instead
                                            {target > 0 ? `, target ${zmw(target)}` : ''}.
                                            {early && ' If they leave before then, that amount is recorded as money they owe.'}
                                        </span>
                                    </div>
                                )}

                                <div>
                                    <label className="block text-xs mb-1" style={MUTED}>Reason *</label>
                                    <textarea rows={2} className={INPUT} style={{ ...INPUT_STYLE, resize: 'none' }}
                                        placeholder="e.g. Driver phoned on Monday: Airtel Money account blocked"
                                        value={reason} onChange={e => setReason(e.target.value)} />
                                </div>

                                <div className="flex gap-3 pt-1">
                                    <button type="button" onClick={onClose} className="flex-1 py-2 rounded-lg text-sm font-medium"
                                        style={{ border: '1px solid var(--ff-border)', color: 'var(--ff-text-muted)' }}>Cancel</button>
                                    <button type="submit" disabled={submitting} className="flex-1 py-2 rounded-lg text-sm font-semibold"
                                        style={{ background: 'var(--ff-accent)', color: 'white', opacity: submitting ? 0.7 : 1 }}>
                                        {submitting ? 'Recording…' : 'Record swap'}
                                    </button>
                                </div>
                            </form>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
