import { useEffect, useMemo, useState } from 'react';
import { X, AlertTriangle, Check } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { todayLocal } from '../lib/dates';
import type { CashingSchedule, Driver, Vehicle, WeekSwap } from '../types';

interface Props {
    open: boolean;
    onClose: () => void;
    onSaved: () => void;
    vehicle: Vehicle | null;
    /** All drivers in the workspace (active and inactive). */
    drivers: Driver[];
    schedule?: CashingSchedule;
    /** What the vehicle still owes from earlier weeks, shown as a warning. */
    owedAmount?: number;
    /** Opens the app-access dialog for the driver who now has the vehicle. */
    onGiveAccess?: (driver: Driver) => void;
}

const INPUT = 'w-full rounded-lg px-3 py-2 text-sm outline-none';
const INPUT_STYLE = { background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', color: 'var(--ff-text-primary)' };
const MUTED = { color: 'var(--ff-text-muted)' };

/**
 * Hand a vehicle to a different driver in one step: release the old driver,
 * assign the new one from a handover date, and restart the cashing cycle so
 * week 1 is the new driver's first week.
 */
export function ReplaceDriverModal({ open, onClose, onSaved, vehicle, drivers, schedule, owedAmount = 0, onGiveAccess }: Props) {
    const { activeWorkspaceId } = useWorkspace();
    const current = vehicle ? drivers.find(d => d.vehicle_id === vehicle.id) : undefined;

    const [choice, setChoice] = useState<'new' | string>('new');
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [handover, setHandover] = useState(todayLocal());
    const [deactivateOld, setDeactivateOld] = useState(true);
    const [restartCycle, setRestartCycle] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [doneDriver, setDoneDriver] = useState<Driver | null>(null);
    const [openSwaps, setOpenSwaps] = useState<WeekSwap[]>([]);
    const [settledCount, setSettledCount] = useState(0);

    const freeDrivers = useMemo(() => drivers.filter(d => d.active && !d.vehicle_id), [drivers]);

    useEffect(() => {
        if (!open) return;
        setChoice(freeDrivers.length ? freeDrivers[0].id : 'new');
        setName(''); setPhone('');
        setHandover(todayLocal());
        setDeactivateOld(true);
        setRestartCycle(true);
        setError(null);
        setDoneDriver(null);
        setSettledCount(0);
        setOpenSwaps([]);
        if (vehicle) {
            supabase.from('week_swaps').select('*')
                .eq('vehicle_id', vehicle.id).eq('status', 'active')
                .then(({ data }) => setOpenSwaps((data ?? []) as WeekSwap[]));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, vehicle?.id]);

    // Swaps still open on/after the handover date are settled when saving.
    const swapsAtHandover = openSwaps.filter(s => s.salary_date >= handover || s.payback_date >= handover);

    if (!open || !vehicle) return null;

    const save = async () => {
        if (!activeWorkspaceId) return setError('No active workspace selected.');
        if (choice === 'new' && !name.trim()) return setError("Enter the new driver's name, or pick an existing driver.");
        if (!handover) return setError('Pick the handover date.');
        setSaving(true);
        setError(null);

        try {
            // 0. Close open salary-week swaps first: weeks after the handover go back to
            //    the normal pattern, and a salary week taken early but not yet paid back
            //    is recorded as money the outgoing driver owes. Rebuilding the weeks
            //    below is refused while a swap is open.
            if (swapsAtHandover.length > 0) {
                const { data: n, error: e } = await supabase.rpc('settle_week_swaps_for_handover', {
                    p_vehicle_id: vehicle.id, p_handover: handover,
                });
                if (e) throw new Error(`Settling the open salary-week swap: ${e.message}`);
                setSettledCount(Number(n ?? 0));
            }

            // 1. Release the vehicle (one driver per vehicle is enforced in the database).
            if (current) {
                const { error: e } = await supabase.from('drivers')
                    .update({ vehicle_id: null, ...(deactivateOld ? { active: false } : {}) })
                    .eq('id', current.id);
                if (e) throw new Error(`Releasing ${current.name}: ${e.message}`);
            }

            // 2. Assign the new driver. The handover date becomes their hire date,
            //    so earlier weeks are never counted against them.
            let newDriver: Driver;
            if (choice === 'new') {
                const { data, error: e } = await supabase.from('drivers').insert({
                    workspace_id: activeWorkspaceId,
                    name: name.trim(),
                    phone: phone.trim() || null,
                    vehicle_id: vehicle.id,
                    hire_date: handover,
                    salary_zmw: 0,
                    active: true,
                }).select('*').single();
                if (e) throw new Error(`Adding ${name.trim()}: ${e.message}`);
                newDriver = data as Driver;
            } else {
                const { data, error: e } = await supabase.from('drivers')
                    .update({ vehicle_id: vehicle.id, hire_date: handover, active: true })
                    .eq('id', choice).select('*').single();
                if (e) throw new Error(`Assigning driver: ${e.message}`);
                newDriver = data as Driver;
            }

            // 3. Restart the cycle from the handover date and rebuild upcoming weeks.
            if (schedule && restartCycle) {
                const { error: e } = await supabase.from('cashing_schedules')
                    .update({ anchor_date: handover }).eq('id', schedule.id);
                if (e) throw new Error(`Restarting the cycle: ${e.message}`);
                const { error: genErr } = await supabase.rpc('generate_expected_cashings', { p_schedule_id: schedule.id, p_weeks: 12 });
                if (genErr) throw new Error(`Rebuilding cashing weeks: ${genErr.message}`);
            }

            onSaved();
            setDoneDriver(newDriver);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            onSaved(); // part of it may have been saved; refresh so the screen is honest
        } finally {
            setSaving(false);
        }
    };

    const title = current ? `Replace driver on ${vehicle.plate}` : `Assign a driver to ${vehicle.plate}`;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}>
            <div className="w-full max-w-[min(460px,95vw)] rounded-2xl p-6 relative max-h-[90vh] overflow-y-auto"
                style={{ background: 'var(--ff-surface)', border: '1px solid var(--ff-border)' }}>
                <button onClick={onClose} className="absolute top-4 right-4" style={MUTED} aria-label="Close"><X size={18} /></button>
                <h2 className="text-lg font-bold mb-1" style={{ color: 'var(--ff-text-primary)' }}>{title}</h2>

                {doneDriver ? (
                    <div className="space-y-4 mt-4">
                        <p className="text-sm flex items-center gap-2" style={{ color: 'var(--ff-text-primary)' }}>
                            <Check size={16} style={{ color: '#22c55e' }} />
                            {doneDriver.name} now drives {vehicle.plate} from {handover}.
                        </p>
                        {settledCount > 0 && (
                            <p className="text-sm flex items-center gap-2" style={{ color: 'var(--ff-text-primary)' }}>
                                <Check size={16} style={{ color: '#22c55e' }} />
                                Open salary-week swap settled. Any amount still owed is under the driver's loans and advances.
                            </p>
                        )}
                        {schedule && restartCycle && (
                            <p className="text-sm flex items-center gap-2" style={{ color: 'var(--ff-text-primary)' }}>
                                <Check size={16} style={{ color: '#22c55e' }} /> Cycle restarted: week 1 begins {handover}.
                            </p>
                        )}
                        <div className="flex gap-3">
                            {!doneDriver.user_id && onGiveAccess && schedule?.income_source !== 'public_transport' && (
                                <button onClick={() => { onClose(); onGiveAccess(doneDriver); }}
                                    className="flex-1 py-2 rounded-lg text-sm font-semibold"
                                    style={{ background: 'var(--ff-accent)', color: 'white' }}>
                                    Give app access
                                </button>
                            )}
                            <button onClick={onClose} className="flex-1 py-2 rounded-lg text-sm font-medium"
                                style={{ border: '1px solid var(--ff-border)', color: 'var(--ff-text-muted)' }}>Done</button>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-4 mt-4">
                        {error && <div className="p-3 rounded-lg text-sm" style={{ background: '#ef444420', color: '#ef4444' }}>{error}</div>}

                        {current && owedAmount > 0 && (
                            <div className="flex items-start gap-2 p-3 rounded-lg text-xs" style={{ background: '#f59e0b15', border: '1px solid #f59e0b40', color: '#f59e0b' }}>
                                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                                <span>
                                    {vehicle.plate} still owes ZMW {owedAmount.toLocaleString()} from earlier weeks. It stays on the vehicle's
                                    Owed figure, but won't show under {current.name}'s debt once they're released. Settle it first if you can.
                                </span>
                            </div>
                        )}

                        {swapsAtHandover.map(s => {
                            const early = s.salary_date < handover && s.payback_date >= handover;
                            const notStarted = s.salary_date >= handover && s.payback_date >= handover;
                            return (
                                <div key={s.id} className="flex items-start gap-2 p-3 rounded-lg text-xs" style={{ background: '#a855f715', border: '1px solid #a855f740', color: '#a855f7' }}>
                                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                                    <span>
                                        Open salary-week swap: Week {s.salary_week_number} ({s.salary_date}) became the salary week in place of
                                        Week {s.payback_week_number} ({s.payback_date}).{' '}
                                        {notStarted && 'Neither week has started, so the swap will be cancelled.'}
                                        {early && <>
                                            {current?.name ?? 'The driver'} took the salary early and leaves before cashing Week {s.payback_week_number}.
                                            ZMW {Number(s.payback_target_zmw).toLocaleString()} will be recorded as money they owe.
                                        </>}
                                        {!notStarted && !early && <>
                                            The salary was moved to after the handover, so {current?.name ?? 'the driver'} won't reach it.
                                            Settle their salary with them directly.
                                        </>}
                                    </span>
                                </div>
                            );
                        })}

                        {current && (
                            <div className="rounded-xl p-3 space-y-2" style={{ border: '1px solid var(--ff-border)' }}>
                                <p className="text-xs" style={MUTED}>Current driver</p>
                                <p className="text-sm font-semibold" style={{ color: 'var(--ff-text-primary)' }}>{current.name}</p>
                                <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--ff-text-primary)' }}>
                                    <input type="checkbox" checked={deactivateOld} onChange={e => setDeactivateOld(e.target.checked)}
                                        style={{ accentColor: 'var(--ff-accent)' }} />
                                    Mark {current.name} as no longer driving for you
                                </label>
                                {current.user_id && deactivateOld && (
                                    <p className="text-xs" style={MUTED}>Their app login stays, but they'll see no vehicle.</p>
                                )}
                            </div>
                        )}

                        <div>
                            <label className="block text-xs mb-1" style={MUTED}>New driver</label>
                            <select className={INPUT} style={INPUT_STYLE} value={choice} onChange={e => setChoice(e.target.value)}>
                                {freeDrivers.map(d => <option key={d.id} value={d.id}>{d.name} (no vehicle)</option>)}
                                <option value="new">+ Add a new driver</option>
                            </select>
                        </div>
                        {choice === 'new' && (
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs mb-1" style={MUTED}>Full name *</label>
                                    <input className={INPUT} style={INPUT_STYLE} value={name} onChange={e => setName(e.target.value)} />
                                </div>
                                <div>
                                    <label className="block text-xs mb-1" style={MUTED}>Phone</label>
                                    <input className={INPUT} style={INPUT_STYLE} value={phone} placeholder="0977 000 000" onChange={e => setPhone(e.target.value)} />
                                </div>
                            </div>
                        )}

                        <div>
                            <label className="block text-xs mb-1" style={MUTED}>Handover date</label>
                            <input type="date" className={INPUT} style={INPUT_STYLE} value={handover} onChange={e => setHandover(e.target.value)} />
                            <p className="text-xs mt-1" style={MUTED}>Saved as the new driver's hire date. Weeks before it aren't counted against them.</p>
                        </div>

                        {schedule && (
                            <label className="flex items-start gap-2 text-sm cursor-pointer" style={{ color: 'var(--ff-text-primary)' }}>
                                <input type="checkbox" className="mt-0.5" checked={restartCycle} onChange={e => setRestartCycle(e.target.checked)}
                                    style={{ accentColor: 'var(--ff-accent)' }} />
                                <span>
                                    Restart the cashing cycle on this date
                                    <span className="block text-xs" style={MUTED}>
                                        Week 1 starts at handover, so the salary week falls in week {schedule.salary_week} of the new driver's time.
                                        Past weeks aren't changed.
                                    </span>
                                </span>
                            </label>
                        )}

                        <div className="flex gap-3 pt-1">
                            <button onClick={onClose} className="flex-1 py-2 rounded-lg text-sm font-medium"
                                style={{ border: '1px solid var(--ff-border)', color: 'var(--ff-text-muted)' }}>Cancel</button>
                            <button onClick={save} disabled={saving} className="flex-1 py-2 rounded-lg text-sm font-semibold"
                                style={{ background: 'var(--ff-accent)', color: 'white', opacity: saving ? 0.7 : 1 }}>
                                {saving ? 'Saving…' : current ? 'Replace driver' : 'Assign driver'}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
