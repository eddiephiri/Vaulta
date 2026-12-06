import { useEffect, useMemo, useState } from 'react';
import { X, Car, UserRound, Building2, PauseCircle, Check, Copy, KeyRound, AlertTriangle, ChevronLeft } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { todayLocal } from '../lib/dates';
import { SOURCE_DEFAULTS, SOURCE_LABEL, paidBySalaryWeek } from '../lib/vehicleSetup';
import type { EarningMode } from '../lib/vehicleSetup';
import type { Driver, IncomeSource, Vehicle } from '../types';

interface Props {
    open: boolean;
    onClose: () => void;
    /** Called after anything was saved, so lists can refresh. */
    onSaved: () => void;
    /** Finish setting up a vehicle that already exists (skips the vehicle step). */
    existingVehicle?: Vehicle | null;
    /** All drivers in the workspace (active and inactive). */
    drivers: Driver[];
}

type Step = 'vehicle' | 'earning' | 'cashing' | 'review' | 'done';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAKES = ['Toyota', 'Nissan', 'Mazda', 'Mitsubishi', 'Honda', 'Isuzu', 'Ford', 'Volkswagen', 'Hyundai', 'Kia', 'Suzuki', 'Mercedes-Benz'];
const COLORS = ['White', 'Silver', 'Grey', 'Black', 'Blue', 'Red', 'Maroon', 'Green', 'Brown', 'Beige', 'Gold', 'Other'];
const currentYear = new Date().getFullYear();

const INPUT = 'w-full rounded-lg px-3 py-2 text-sm outline-none';
const INPUT_STYLE = { background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', color: 'var(--ff-text-primary)' };
const LABEL = 'block text-xs mb-1';
const MUTED = { color: 'var(--ff-text-muted)' };

const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00`).getDay();

function blank() {
    const today = todayLocal();
    return {
        // vehicle
        plate: '', make: 'Toyota', model: '', year: String(currentYear), color: 'White', odometer_km: '',
        // earning
        mode: 'driver' as EarningMode,
        source: 'yango' as IncomeSource,
        driverChoice: 'new' as 'new' | 'keep' | string, // 'new', 'keep', or an existing driver id
        driverName: '', driverPhone: '', driverLicence: '',
        startDate: today,
        // cashing
        target: '',
        cashingDay: String(weekdayOf(today)),
        cycleWeeks: '4',
        salaryWeek: '4',
        giveAccess: true,
    };
}

interface Outcome {
    saved: string[];
    failed?: string;
    credentials?: { name: string; phone: string; temp_password: string };
}

export function SetupVehicleWizard({ open, onClose, onSaved, existingVehicle, drivers }: Props) {
    const { activeWorkspaceId } = useWorkspace();
    const [f, setF] = useState(blank);
    const [step, setStep] = useState<Step>('vehicle');
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const [copied, setCopied] = useState<string | null>(null);

    const currentDriver = existingVehicle ? drivers.find(d => d.vehicle_id === existingVehicle.id) : undefined;

    useEffect(() => {
        if (!open) return;
        const b = blank();
        if (currentDriver) {
            b.driverChoice = 'keep';
            b.startDate = currentDriver.hire_date ?? b.startDate;
            b.cashingDay = String(weekdayOf(b.startDate));
        }
        setF(b);
        setStep(existingVehicle ? 'earning' : 'vehicle');
        setError(null);
        setOutcome(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, existingVehicle?.id]);

    // Active drivers with no vehicle can be placed on this one.
    const freeDrivers = useMemo(
        () => drivers.filter(d => d.active && !d.vehicle_id),
        [drivers],
    );

    if (!open) return null;

    const set = <K extends keyof ReturnType<typeof blank>>(k: K, v: ReturnType<typeof blank>[K]) =>
        setF(prev => ({ ...prev, [k]: v }));

    const chosenDriver: Driver | undefined =
        f.driverChoice === 'keep' ? currentDriver :
        f.driverChoice !== 'new' ? drivers.find(d => d.id === f.driverChoice) : undefined;
    const driverName = f.mode !== 'driver' ? '' : chosenDriver?.name ?? f.driverName.trim();
    const driverPhone = chosenDriver ? (chosenDriver.phone ?? '') : f.driverPhone.trim();
    const alreadyHasLogin = !!chosenDriver?.user_id;
    const canGiveAccess = f.mode === 'driver' && !alreadyHasLogin && !!driverPhone;
    const plate = existingVehicle?.plate ?? f.plate.trim().toUpperCase();
    const target = parseFloat(f.target) || 0;
    const cycleWeeks = parseInt(f.cycleWeeks);
    const salaryWeek = parseInt(f.salaryWeek);
    const isSalaryWeekPay = f.mode === 'driver' && paidBySalaryWeek(f.source);

    const pickMode = (mode: EarningMode) => {
        const source: IncomeSource = mode === 'manager' ? 'public_transport' : 'yango';
        const d = SOURCE_DEFAULTS[source];
        setF(prev => ({
            ...prev, mode, source,
            cycleWeeks: String(d.cycle_weeks), salaryWeek: String(d.salary_week),
            cashingDay: d.fixedDay ? String(weekdayOf(prev.startDate)) : '',
        }));
    };

    // ── validation per step ──────────────────────────────────────────────
    const next = () => {
        setError(null);
        if (step === 'vehicle') {
            if (!f.plate.trim()) return setError('Plate number is required.');
            if (!f.make.trim() || !f.model.trim()) return setError('Make and model are required.');
            return setStep('earning');
        }
        if (step === 'earning') {
            if (f.mode === 'none') return setStep('review');
            if (f.mode === 'driver' && f.driverChoice === 'new' && !f.driverName.trim()) {
                return setError("Enter the driver's name, or pick an existing driver.");
            }
            if (!f.startDate) return setError('Pick the date week 1 starts.');
            return setStep('cashing');
        }
        if (step === 'cashing') {
            if (salaryWeek > cycleWeeks) return setError('The salary week must fall inside the cycle.');
            return setStep('review');
        }
    };
    const back = () => {
        setError(null);
        if (step === 'earning' && !existingVehicle) setStep('vehicle');
        else if (step === 'cashing') setStep('earning');
        else if (step === 'review') setStep(f.mode === 'none' ? 'earning' : 'cashing');
    };

    // ── create everything ────────────────────────────────────────────────
    const create = async () => {
        if (!activeWorkspaceId) { setError('No active workspace selected.'); return; }
        setSaving(true);
        setError(null);
        const saved: string[] = [];
        const result: Outcome = { saved };

        try {
            // 1. Vehicle
            let vehicleId = existingVehicle?.id;
            if (!vehicleId) {
                const { data, error: e } = await supabase.from('vehicles').insert({
                    workspace_id: activeWorkspaceId,
                    plate, make: f.make.trim(), model: f.model.trim(),
                    year: Number(f.year), color: f.color || 'Unknown', status: 'active',
                    odometer_km: parseInt(f.odometer_km, 10) || 0, valid_sms_senders: [],
                }).select('id').single();
                if (e) throw new Error(`Vehicle: ${e.message}`);
                vehicleId = data.id as string;
                saved.push(`Vehicle ${plate}`);
            }

            // 2. Driver
            let driverId: string | undefined = chosenDriver?.id;
            if (f.mode === 'driver') {
                if (f.driverChoice === 'new') {
                    const { data, error: e } = await supabase.from('drivers').insert({
                        workspace_id: activeWorkspaceId,
                        name: f.driverName.trim(),
                        phone: f.driverPhone.trim() || null,
                        license_number: f.driverLicence.trim() || null,
                        vehicle_id: vehicleId,
                        hire_date: f.startDate,
                        // Paid by keeping the salary week's takings, not a monthly wage.
                        salary_zmw: 0,
                        active: true,
                    }).select('id').single();
                    if (e) throw new Error(`Driver: ${e.message}`);
                    driverId = data.id as string;
                    saved.push(`Driver ${f.driverName.trim()}`);
                } else if (f.driverChoice !== 'keep' && chosenDriver) {
                    const { error: e } = await supabase.from('drivers')
                        .update({ vehicle_id: vehicleId, hire_date: f.startDate })
                        .eq('id', chosenDriver.id);
                    if (e) {
                        throw new Error(e.code === '23505'
                            ? `Driver: ${plate} was just assigned to someone else. Refresh and try again.`
                            : `Driver: ${e.message}`);
                    }
                    saved.push(`${chosenDriver.name} assigned to ${plate}`);
                }
            }

            // 3. Cashing schedule + its upcoming weeks
            if (f.mode !== 'none') {
                const { data, error: e } = await supabase.from('cashing_schedules').insert({
                    workspace_id: activeWorkspaceId,
                    vehicle_id: vehicleId,
                    income_source: f.source,
                    cashing_day_of_week: f.cashingDay !== '' ? parseInt(f.cashingDay) : null,
                    cycle_weeks: cycleWeeks,
                    salary_week: salaryWeek,
                    anchor_date: f.startDate,
                    target_amount_zmw: target,
                }).select('id').single();
                if (e) throw new Error(`Cashing schedule: ${e.message}`);
                const { error: genErr } = await supabase.rpc('generate_expected_cashings', { p_schedule_id: data.id, p_weeks: 12 });
                if (genErr) throw new Error(`Cashing weeks: ${genErr.message}`);
                saved.push('Cashing schedule (next 12 weeks)');
            }

            // 4. Driver app login
            if (canGiveAccess && f.giveAccess && driverId) {
                const { data, error: e } = await supabase.functions.invoke('provision-driver', {
                    body: { driver_id: driverId, phone: driverPhone },
                });
                if (e || data?.error) throw new Error(`App access: ${data?.error ?? e?.message}`);
                result.credentials = { name: driverName, phone: data.phone, temp_password: data.temp_password };
                saved.push('Driver app login');
            }
        } catch (err) {
            result.failed = err instanceof Error ? err.message : String(err);
        }

        setSaving(false);
        setOutcome(result);
        setStep('done');
        if (saved.length) onSaved();
    };

    const copy = (key: string, value: string) => {
        navigator.clipboard.writeText(value);
        setCopied(key);
        setTimeout(() => setCopied(null), 2000);
    };

    // ── UI pieces ────────────────────────────────────────────────────────
    const steps: Step[] = existingVehicle ? ['earning', 'cashing', 'review'] : ['vehicle', 'earning', 'cashing', 'review'];
    const visibleSteps = f.mode === 'none' ? steps.filter(s => s !== 'cashing') : steps;
    const stepLabel: Record<Step, string> = { vehicle: 'Vehicle', earning: 'How it earns', cashing: 'Cashing', review: 'Review', done: 'Done' };

    const ModeCard = ({ mode, icon: Icon, title, body }: { mode: EarningMode; icon: typeof Car; title: string; body: string }) => (
        <button type="button" onClick={() => pickMode(mode)}
            className="w-full text-left rounded-xl p-3 flex gap-3 items-start transition-colors"
            style={{
                background: f.mode === mode ? 'color-mix(in srgb, var(--ff-accent) 12%, transparent)' : 'var(--ff-surface)',
                border: `1px solid ${f.mode === mode ? 'var(--ff-accent)' : 'var(--ff-border)'}`,
            }}>
            <Icon size={18} style={{ color: f.mode === mode ? 'var(--ff-accent)' : 'var(--ff-text-muted)', marginTop: 2, flexShrink: 0 }} />
            <span>
                <span className="block text-sm font-semibold" style={{ color: 'var(--ff-text-primary)' }}>{title}</span>
                <span className="block text-xs mt-0.5" style={MUTED}>{body}</span>
            </span>
        </button>
    );

    const ReviewRow = ({ label, value }: { label: string; value: string }) => (
        <div className="flex justify-between gap-4 py-2 text-sm" style={{ borderBottom: '1px solid var(--ff-border)' }}>
            <span style={MUTED}>{label}</span>
            <span className="text-right font-medium" style={{ color: 'var(--ff-text-primary)' }}>{value}</span>
        </div>
    );

    const cycleSummary = () => {
        if (f.mode === 'none') return 'Not tracked yet';
        const day = f.cashingDay !== '' ? `every ${DAYS[parseInt(f.cashingDay)]}` : 'weekly, no fixed day';
        const amt = target > 0 ? `ZMW ${target.toLocaleString()}` : 'no fixed amount';
        return `${amt}, ${day}; week ${salaryWeek} of ${cycleWeeks} is the salary week`;
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.6)' }}>
            <div className="w-full max-w-[min(520px,95vw)] rounded-2xl relative max-h-[90vh] overflow-y-auto"
                style={{ background: 'var(--ff-surface)', border: '1px solid var(--ff-border)' }}>

                {/* Header */}
                <div className="px-6 pt-5 pb-4" style={{ borderBottom: '1px solid var(--ff-border)' }}>
                    <button onClick={onClose} className="absolute top-4 right-4" style={MUTED} aria-label="Close"><X size={18} /></button>
                    <h2 className="text-lg font-bold" style={{ color: 'var(--ff-text-primary)' }}>
                        {existingVehicle ? `Finish setting up ${existingVehicle.plate}` : 'Set up a vehicle'}
                    </h2>
                    {step !== 'done' && (
                        <div className="flex gap-2 mt-3">
                            {visibleSteps.map((s, i) => {
                                const idx = visibleSteps.indexOf(step);
                                const state = i < idx ? 'done' : i === idx ? 'current' : 'todo';
                                return (
                                    <div key={s} className="flex-1">
                                        <div className="h-1 rounded-full" style={{ background: state === 'todo' ? 'var(--ff-border)' : 'var(--ff-accent)' }} />
                                        <p className="text-[11px] mt-1" style={{ color: state === 'current' ? 'var(--ff-text-primary)' : 'var(--ff-text-muted)' }}>
                                            {stepLabel[s]}
                                        </p>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                <div className="px-6 py-5 space-y-4">
                    {error && (
                        <div className="p-3 rounded-lg text-sm" style={{ background: '#ef444420', color: '#ef4444' }}>{error}</div>
                    )}

                    {/* ── Step: vehicle ── */}
                    {step === 'vehicle' && (
                        <>
                            <div>
                                <label className={LABEL} style={MUTED}>Plate number *</label>
                                <input className={INPUT} style={INPUT_STYLE} value={f.plate} autoFocus
                                    placeholder="e.g. BAZ 8243" onChange={e => set('plate', e.target.value)} />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className={LABEL} style={MUTED}>Make *</label>
                                    <input className={INPUT} style={INPUT_STYLE} list="setup-makes" value={f.make}
                                        onChange={e => set('make', e.target.value)} />
                                    <datalist id="setup-makes">{MAKES.map(m => <option key={m} value={m} />)}</datalist>
                                </div>
                                <div>
                                    <label className={LABEL} style={MUTED}>Model *</label>
                                    <input className={INPUT} style={INPUT_STYLE} value={f.model}
                                        placeholder="e.g. Corolla" onChange={e => set('model', e.target.value)} />
                                </div>
                            </div>
                            <div className="grid grid-cols-3 gap-3">
                                <div>
                                    <label className={LABEL} style={MUTED}>Year</label>
                                    <select className={INPUT} style={INPUT_STYLE} value={f.year} onChange={e => set('year', e.target.value)}>
                                        {Array.from({ length: currentYear - 1989 }, (_, i) => currentYear - i).map(y => <option key={y}>{y}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className={LABEL} style={MUTED}>Colour</label>
                                    <select className={INPUT} style={INPUT_STYLE} value={f.color} onChange={e => set('color', e.target.value)}>
                                        {COLORS.map(c => <option key={c}>{c}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className={LABEL} style={MUTED}>Odometer (km)</label>
                                    <input type="number" min="0" className={INPUT} style={INPUT_STYLE} value={f.odometer_km}
                                        placeholder="0" onChange={e => set('odometer_km', e.target.value)} />
                                </div>
                            </div>
                        </>
                    )}

                    {/* ── Step: earning ── */}
                    {step === 'earning' && (
                        <>
                            <div className="space-y-2">
                                <ModeCard mode="driver" icon={UserRound} title="A driver cashes in"
                                    body="Yango or rental: the driver pays you weekly and keeps one week's takings as pay." />
                                <ModeCard mode="manager" icon={Building2} title="Run by a manager"
                                    body="Like the bus: money comes through someone without the app, and you enter it all." />
                                {!existingVehicle && (
                                    <ModeCard mode="none" icon={PauseCircle} title="Not earning yet"
                                        body="Just add the vehicle. You can set up cashing later from its card." />
                                )}
                            </div>

                            {f.mode === 'driver' && (
                                <>
                                    <div>
                                        <label className={LABEL} style={MUTED}>Platform</label>
                                        <select className={INPUT} style={INPUT_STYLE} value={f.source}
                                            onChange={e => set('source', e.target.value as IncomeSource)}>
                                            {(['yango', 'rental', 'other'] as IncomeSource[]).map(s => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
                                        </select>
                                    </div>
                                    <div>
                                        <label className={LABEL} style={MUTED}>Driver</label>
                                        <select className={INPUT} style={INPUT_STYLE} value={f.driverChoice}
                                            onChange={e => set('driverChoice', e.target.value)}>
                                            {currentDriver && <option value="keep">Keep {currentDriver.name} (current driver)</option>}
                                            <option value="new">+ Add a new driver</option>
                                            {freeDrivers.map(d => <option key={d.id} value={d.id}>{d.name} (no vehicle)</option>)}
                                        </select>
                                    </div>
                                    {f.driverChoice === 'new' && (
                                        <div className="space-y-3 rounded-xl p-3" style={{ border: '1px dashed var(--ff-border)' }}>
                                            <div>
                                                <label className={LABEL} style={MUTED}>Full name *</label>
                                                <input className={INPUT} style={INPUT_STYLE} value={f.driverName}
                                                    placeholder="e.g. John Banda" onChange={e => set('driverName', e.target.value)} />
                                            </div>
                                            <div className="grid grid-cols-2 gap-3">
                                                <div>
                                                    <label className={LABEL} style={MUTED}>Phone</label>
                                                    <input className={INPUT} style={INPUT_STYLE} value={f.driverPhone}
                                                        placeholder="0977 000 000" onChange={e => set('driverPhone', e.target.value)} />
                                                </div>
                                                <div>
                                                    <label className={LABEL} style={MUTED}>Licence number</label>
                                                    <input className={INPUT} style={INPUT_STYLE} value={f.driverLicence}
                                                        onChange={e => set('driverLicence', e.target.value)} />
                                                </div>
                                            </div>
                                            <p className="text-xs" style={MUTED}>The phone number becomes their app login.</p>
                                        </div>
                                    )}
                                </>
                            )}

                            {f.mode !== 'none' && (
                                <div>
                                    <label className={LABEL} style={MUTED}>
                                        {f.mode === 'driver' ? "Driver's start date (week 1 begins)" : 'Cycle start date (week 1 begins)'}
                                    </label>
                                    <input type="date" className={INPUT} style={INPUT_STYLE} value={f.startDate}
                                        onChange={e => {
                                            const v = e.target.value;
                                            setF(prev => ({ ...prev, startDate: v, cashingDay: prev.cashingDay !== '' && v ? String(weekdayOf(v)) : prev.cashingDay }));
                                        }} />
                                    {f.mode === 'driver' && (
                                        <p className="text-xs mt-1" style={MUTED}>Also saved as the driver's hire date. Weeks before it aren't counted against them.</p>
                                    )}
                                </div>
                            )}
                        </>
                    )}

                    {/* ── Step: cashing ── */}
                    {step === 'cashing' && (
                        <>
                            <div>
                                <label className={LABEL} style={MUTED}>Weekly cashing target (ZMW)</label>
                                <input type="number" min="0" step="0.01" className={INPUT} style={INPUT_STYLE} value={f.target} autoFocus
                                    placeholder={f.mode === 'manager' ? 'Leave empty if it varies' : 'e.g. 2800'}
                                    onChange={e => set('target', e.target.value)} />
                                <p className="text-xs mt-1" style={MUTED}>
                                    {f.mode === 'manager'
                                        ? 'With no target, weeks are only checked for being logged, not for the amount.'
                                        : 'Anything paid below this is tracked as owed.'}
                                </p>
                            </div>
                            <div className="grid grid-cols-3 gap-3">
                                <div>
                                    <label className={LABEL} style={MUTED}>Cashing day</label>
                                    <select className={INPUT} style={INPUT_STYLE} value={f.cashingDay} onChange={e => set('cashingDay', e.target.value)}>
                                        <option value="">No fixed day</option>
                                        {DAYS.map((d, i) => <option key={d} value={String(i)}>{d}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className={LABEL} style={MUTED}>Cycle</label>
                                    <select className={INPUT} style={INPUT_STYLE} value={f.cycleWeeks}
                                        onChange={e => setF(prev => ({ ...prev, cycleWeeks: e.target.value, salaryWeek: String(Math.min(parseInt(prev.salaryWeek), parseInt(e.target.value))) }))}>
                                        {[2, 3, 4, 5].map(n => <option key={n} value={String(n)}>{n} weeks</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className={LABEL} style={MUTED}>Salary week</label>
                                    <select className={INPUT} style={INPUT_STYLE} value={f.salaryWeek} onChange={e => set('salaryWeek', e.target.value)}>
                                        {Array.from({ length: cycleWeeks }, (_, i) => i + 1).map(n => <option key={n} value={String(n)}>Week {n}</option>)}
                                    </select>
                                </div>
                            </div>
                            <div className="rounded-xl p-3 text-xs" style={{ background: 'var(--ff-bg)', border: '1px solid var(--ff-border)', color: 'var(--ff-text-muted)' }}>
                                {isSalaryWeekPay ? (
                                    <>Every week except week {salaryWeek}: {driverName || 'the driver'} cashes {target > 0 ? `ZMW ${target.toLocaleString()}` : 'in'}.
                                        Week {salaryWeek}: they keep the takings as their pay, so nothing is owed and you don't log a salary expense.</>
                                ) : (
                                    <>Week {salaryWeek} of each {cycleWeeks}-week cycle is the salary week: nothing is owed to you that week. Log what you pay out as an expense.</>
                                )}
                            </div>

                            {f.mode === 'driver' && (
                                alreadyHasLogin ? (
                                    <p className="text-xs flex items-center gap-1.5" style={{ color: '#22c55e' }}>
                                        <Check size={14} /> {driverName} already has app access.
                                    </p>
                                ) : (
                                    <label className="flex items-start gap-2 text-sm cursor-pointer" style={{ color: driverPhone ? 'var(--ff-text-primary)' : 'var(--ff-text-muted)' }}>
                                        <input type="checkbox" className="mt-0.5" style={{ accentColor: 'var(--ff-accent)' }}
                                            checked={canGiveAccess && f.giveAccess} disabled={!canGiveAccess}
                                            onChange={e => set('giveAccess', e.target.checked)} />
                                        <span>
                                            Give {driverName || 'the driver'} app access
                                            <span className="block text-xs" style={MUTED}>
                                                {driverPhone
                                                    ? `They sign in with ${driverPhone} and get cashing reminders.`
                                                    : 'Add a phone number in the previous step to enable this.'}
                                            </span>
                                        </span>
                                    </label>
                                )
                            )}
                        </>
                    )}

                    {/* ── Step: review ── */}
                    {step === 'review' && (
                        <div>
                            <ReviewRow label="Vehicle" value={existingVehicle
                                ? `${existingVehicle.plate} (already added)`
                                : `${plate} · ${f.year} ${f.make} ${f.model}`} />
                            <ReviewRow label="Earns through" value={
                                f.mode === 'none' ? 'Not earning yet' :
                                f.mode === 'manager' ? 'Run by a manager' : SOURCE_LABEL[f.source]} />
                            {f.mode === 'driver' && (
                                <ReviewRow label="Driver" value={`${driverName}${f.driverChoice === 'new' ? ' (new)' : ''}, from ${f.startDate}`} />
                            )}
                            {f.mode !== 'none' && <ReviewRow label="Cashing" value={cycleSummary()} />}
                            {f.mode === 'driver' && (
                                <ReviewRow label="App access" value={alreadyHasLogin ? 'Already set up' : canGiveAccess && f.giveAccess ? 'Create login' : 'Not now'} />
                            )}
                        </div>
                    )}

                    {/* ── Done ── */}
                    {step === 'done' && outcome && (
                        <div className="space-y-3">
                            {outcome.saved.length > 0 && (
                                <div className="space-y-1">
                                    {outcome.saved.map(s => (
                                        <p key={s} className="text-sm flex items-center gap-2" style={{ color: 'var(--ff-text-primary)' }}>
                                            <Check size={15} style={{ color: '#22c55e' }} /> {s}
                                        </p>
                                    ))}
                                </div>
                            )}
                            {outcome.failed && (
                                <div className="p-3 rounded-lg text-sm" style={{ background: '#ef444420', color: '#ef4444' }}>
                                    Stopped at {outcome.failed}
                                    {outcome.saved.length > 0 && (
                                        <span className="block text-xs mt-1">
                                            What's ticked above is saved. Use "Finish setup" on the vehicle's card to complete the rest.
                                        </span>
                                    )}
                                </div>
                            )}
                            {outcome.credentials && (
                                <div className="rounded-xl p-3 space-y-2" style={{ border: '1px solid var(--ff-border)' }}>
                                    <p className="text-sm flex items-center gap-2 font-semibold" style={{ color: 'var(--ff-text-primary)' }}>
                                        <KeyRound size={15} style={{ color: '#22c55e' }} /> Login for {outcome.credentials.name}
                                    </p>
                                    {([['Phone', outcome.credentials.phone, false], ['Temporary password', outcome.credentials.temp_password, true]] as const).map(([label, value, mono]) => (
                                        <div key={label} className="flex items-center gap-2 p-2 rounded-lg" style={{ background: 'var(--ff-bg)' }}>
                                            <span className="text-xs w-32 shrink-0" style={MUTED}>{label}</span>
                                            <span className={`flex-1 text-sm ${mono ? 'font-mono' : ''}`} style={{ color: 'var(--ff-text-primary)', wordBreak: 'break-all' }}>{value}</span>
                                            <button onClick={() => copy(label, value)} className="p-1" style={{ color: copied === label ? '#22c55e' : 'var(--ff-text-muted)' }}>
                                                {copied === label ? <Check size={15} /> : <Copy size={15} />}
                                            </button>
                                        </div>
                                    ))}
                                    <p className="text-xs flex items-start gap-1.5" style={{ color: '#f59e0b' }}>
                                        <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                                        The password is shown only once. They'll be asked to change it when they first sign in.
                                    </p>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="px-6 pb-5 flex gap-3">
                    {step === 'done' ? (
                        <button onClick={onClose} className="flex-1 py-2 rounded-lg text-sm font-semibold"
                            style={{ background: 'var(--ff-accent)', color: 'white' }}>Done</button>
                    ) : (
                        <>
                            {(step !== 'vehicle' && !(existingVehicle && step === 'earning')) ? (
                                <button onClick={back} disabled={saving}
                                    className="flex items-center justify-center gap-1 flex-1 py-2 rounded-lg text-sm font-medium"
                                    style={{ border: '1px solid var(--ff-border)', color: 'var(--ff-text-muted)' }}>
                                    <ChevronLeft size={15} /> Back
                                </button>
                            ) : (
                                <button onClick={onClose}
                                    className="flex-1 py-2 rounded-lg text-sm font-medium"
                                    style={{ border: '1px solid var(--ff-border)', color: 'var(--ff-text-muted)' }}>Cancel</button>
                            )}
                            {step === 'review' ? (
                                <button onClick={create} disabled={saving}
                                    className="flex-1 py-2 rounded-lg text-sm font-semibold"
                                    style={{ background: 'var(--ff-accent)', color: 'white', opacity: saving ? 0.7 : 1 }}>
                                    {saving ? 'Setting up…' : existingVehicle ? 'Finish setup' : 'Create vehicle'}
                                </button>
                            ) : (
                                <button onClick={next}
                                    className="flex-1 py-2 rounded-lg text-sm font-semibold"
                                    style={{ background: 'var(--ff-accent)', color: 'white' }}>Next</button>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
