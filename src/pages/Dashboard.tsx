import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    TrendingUp, Receipt, Wallet, AlertCircle, ChevronLeft, ChevronRight,
    CheckCircle2, CalendarClock, ShieldAlert, ArrowLeftRight, FileWarning, Bus, Car, Wrench,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { StatCard } from '../components/StatCard';
import { useVehicles } from '../hooks/useVehicles';
import { useIncome } from '../hooks/useIncome';
import { useExpenses } from '../hooks/useExpenses';
import { useLicensing } from '../hooks/useLicensing';
import { useExpectedCashings } from '../hooks/useExpectedCashings';
import { useCashingSchedules } from '../hooks/useCashingSchedules';
import { useDrivers } from '../hooks/useDrivers';
import { useDriverCashingCorrections } from '../hooks/useDriverCashingCorrections';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { supabase } from '../lib/supabase';
import { todayLocal } from '../lib/dates';
import { vehicleOwed, getCurrentCycleCashings, isCollected } from '../lib/cashingMetrics';
import { vehicleSetupGaps } from '../lib/vehicleSetup';
import type { ExpectedCashing, Vehicle } from '../types';

// ─── helpers ────────────────────────────────────────────────────────────────

const SOURCE_LABELS: Record<string, string> = {
    yango: 'Yango',
    public_transport: 'Bus',
    rental: 'Rental',
    other: 'Other',
};

function ymOf(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function shiftMonth(ym: string, delta: number): string {
    const [y, m] = ym.split('-').map(Number);
    return ymOf(new Date(y, m - 1 + delta, 1));
}
function monthLabel(ym: string, style: 'long' | 'short' = 'long'): string {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en', style === 'long'
        ? { month: 'long', year: 'numeric' }
        : { month: 'short', year: '2-digit' });
}
const fmt = (n: number) => n.toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = (n: number) => n.toLocaleString('en-ZM', { maximumFractionDigits: 0 });

/** Colour + label for one week dot in a vehicle's cycle strip. */
function dotMeta(c: ExpectedCashing, today: string): { bg: string; border: string; text: string; title: string } {
    if (c.is_salary_week) {
        return { bg: 'var(--ff-surface)', border: '#a855f7', text: '#a855f7', title: 'Salary week — driver keeps takings' };
    }
    if (isCollected(c)) return { bg: '#22c55e', border: '#22c55e', text: 'white', title: c.status === 'late_driver' ? 'Collected (late)' : 'Collected' };
    if (c.status === 'partial') return { bg: '#f59e0b', border: '#f59e0b', text: 'white', title: `Part-paid — ZMW ${fmt(Number(c.shortfall_zmw ?? 0))} short` };
    if (c.status === 'deferred_to_salary') return { bg: '#a855f7', border: '#a855f7', text: 'white', title: 'Deferred to salary week' };
    if (c.expected_date < today) return { bg: '#ef444420', border: '#ef4444', text: '#ef4444', title: 'Missed' };
    if (c.expected_date === today) return { bg: 'var(--ff-surface)', border: '#3b82f6', text: '#3b82f6', title: 'Due today' };
    return { bg: 'var(--ff-surface)', border: 'var(--ff-border)', text: 'var(--ff-text-muted)', title: 'Upcoming' };
}

const CARD = { background: 'var(--ff-surface)', border: '1px solid var(--ff-border)' } as const;

// ─── page ───────────────────────────────────────────────────────────────────

export function Dashboard() {
    const { activeWorkspaceId } = useWorkspace();
    const { vehicles, loading: vLoading } = useVehicles();
    const { records: incomeRecords, loading: iLoading } = useIncome();
    const { records: expenseRecords, loading: eLoading } = useExpenses();
    const { records: licRecords, expiring } = useLicensing();
    const { cashings, overdue, loading: cLoading } = useExpectedCashings();
    const { schedules } = useCashingSchedules();
    const { drivers } = useDrivers(true);
    const { pendingCount: pendingCorrections } = useDriverCashingCorrections();

    const [month, setMonth] = useState(() => ymOf(new Date()));
    const [pendingSwaps, setPendingSwaps] = useState(0);

    useEffect(() => {
        if (!activeWorkspaceId) return;
        supabase
            .from('driver_swap_requests')
            .select('id', { count: 'exact', head: true })
            .eq('workspace_id', activeWorkspaceId)
            .eq('status', 'pending')
            .then(({ count }) => setPendingSwaps(count ?? 0));
    }, [activeWorkspaceId]);

    const loading = vLoading || iLoading || eLoading || cLoading;
    const today = todayLocal();
    const isCurrentMonth = month === ymOf(new Date());

    // ── per-vehicle figures ───────────────────────────────────────────────
    const vehicleRows = useMemo(() => {
        const inMonth = (d: string) => d.startsWith(month);
        const rows = vehicles.map(v => {
            const vCashings = cashings.filter(c => c.vehicle_id === v.id);
            const schedule = schedules.find(s => s.vehicle_id === v.id);
            const driver = drivers.find(d => d.vehicle_id === v.id);
            const collected = incomeRecords
                .filter(r => r.reference_entity_id === v.id && inMonth(r.date))
                .reduce((a, r) => a + Number(r.amount_zmw), 0);
            const costs = expenseRecords
                .filter(r => r.reference_entity_id === v.id && inMonth(r.date))
                .reduce((a, r) => a + Number(r.amount_zmw), 0);
            const expected = vCashings
                .filter(c => inMonth(c.expected_date) && !c.is_salary_week)
                .reduce((a, c) => a + Number(c.target_amount_zmw ?? 0), 0);
            return {
                vehicle: v,
                schedule,
                driverName: driver?.name ?? null,
                gaps: vehicleSetupGaps(v, schedule, driver),
                collected,
                costs,
                net: collected - costs,
                expected,
                owed: vehicleOwed(vCashings, today),
                cycle: schedule ? getCurrentCycleCashings(vCashings, schedule.cycle_weeks) : [],
            };
        });
        // Show working vehicles, plus any parked one that still had money move this month.
        return rows.filter(r => r.vehicle.status !== 'inactive' || r.collected > 0 || r.costs > 0);
    }, [vehicles, cashings, schedules, drivers, incomeRecords, expenseRecords, month, today]);

    const totals = vehicleRows.reduce(
        (a, r) => ({
            collected: a.collected + r.collected,
            costs: a.costs + r.costs,
            owed: a.owed + r.owed.amount,
        }),
        { collected: 0, costs: 0, owed: 0 },
    );
    // Money not tied to a vehicle still counts toward the business total.
    const unassignedIncome = incomeRecords.filter(r => r.date.startsWith(month) && !vehicleRows.some(v => v.vehicle.id === r.reference_entity_id))
        .reduce((a, r) => a + Number(r.amount_zmw), 0);
    const unassignedCosts = expenseRecords.filter(r => r.date.startsWith(month) && !vehicleRows.some(v => v.vehicle.id === r.reference_entity_id))
        .reduce((a, r) => a + Number(r.amount_zmw), 0);
    const monthCollected = totals.collected + unassignedIncome;
    const monthCosts = totals.costs + unassignedCosts;
    const monthNet = monthCollected - monthCosts;

    // ── needs attention ───────────────────────────────────────────────────
    const attention = useMemo(() => {
        const items: { key: string; icon: typeof AlertCircle; color: string; text: string; to: string }[] = [];

        vehicleRows.forEach(r => {
            if (r.owed.amount <= 0) return;
            const parts = [
                r.owed.missed ? `${r.owed.missed} missed week${r.owed.missed > 1 ? 's' : ''}` : '',
                r.owed.partial ? `${r.owed.partial} part-paid` : '',
            ].filter(Boolean).join(', ');
            items.push({
                key: `owed-${r.vehicle.id}`, icon: AlertCircle, color: '#ef4444',
                text: `${r.vehicle.plate} owes ZMW ${fmt(r.owed.amount)} (${parts})`,
                to: '/transport/cashing-schedules',
            });
        });

        // Half-set-up vehicles silently show nothing owed; flag them.
        vehicleRows.forEach(r => r.gaps.forEach(g => items.push({
            key: `setup-${g.kind}-${r.vehicle.id}`, icon: Wrench, color: '#f59e0b',
            text: `${r.vehicle.plate}: ${g.text}`,
            to: '/transport/vehicles',
        })));

        // Overdue weeks on flexible (no-target) schedules don't show up as money owed.
        const owedVehicleIds = new Set(vehicleRows.filter(r => r.owed.amount > 0).map(r => r.vehicle.id));
        const overdueNoTarget = overdue.filter(c => !owedVehicleIds.has(c.vehicle_id));
        if (overdueNoTarget.length) {
            items.push({
                key: 'overdue-flex', icon: CalendarClock, color: '#ef4444',
                text: `${overdueNoTarget.length} overdue cashing${overdueNoTarget.length > 1 ? 's' : ''} not yet logged (${[...new Set(overdueNoTarget.map(c => c.vehicle?.plate))].join(', ')})`,
                to: '/transport/cashing-schedules',
            });
        }

        const dueToday = cashings.filter(c =>
            c.status === 'pending' && c.expected_date === today && !c.is_salary_week && c.vehicle?.status === 'active');
        if (dueToday.length) {
            items.push({
                key: 'due-today', icon: CalendarClock, color: '#3b82f6',
                text: `Due today: ${dueToday.map(c => c.vehicle?.plate).join(', ')}`,
                to: '/transport/cashing-schedules',
            });
        }
        if (pendingCorrections > 0) {
            items.push({
                key: 'corrections', icon: ShieldAlert, color: '#f59e0b',
                text: `${pendingCorrections} driver correction${pendingCorrections > 1 ? 's' : ''} waiting for approval`,
                to: '/transport/cashing-schedules',
            });
        }
        if (pendingSwaps > 0) {
            items.push({
                key: 'swaps', icon: ArrowLeftRight, color: '#f59e0b',
                text: `${pendingSwaps} week-swap request${pendingSwaps > 1 ? 's' : ''} waiting for approval`,
                to: '/transport/cashing-schedules',
            });
        }
        const expired = licRecords.filter(r => r.expiry_date < today);
        expired.forEach(r => items.push({
            key: `lic-x-${r.id}`, icon: FileWarning, color: '#ef4444',
            text: `${r.vehicle?.plate ?? 'Vehicle'} ${r.license_type.replace(/_/g, ' ')} expired ${r.expiry_date}`,
            to: '/transport/licensing',
        }));
        expiring.forEach(r => items.push({
            key: `lic-e-${r.id}`, icon: FileWarning, color: '#f59e0b',
            text: `${r.vehicle?.plate ?? 'Vehicle'} ${r.license_type.replace(/_/g, ' ')} expires ${r.expiry_date}`,
            to: '/transport/licensing',
        }));
        return items;
    }, [vehicleRows, overdue, cashings, today, pendingCorrections, pendingSwaps, licRecords, expiring]);

    // ── 6-month net profit table ──────────────────────────────────────────
    const tableMonths = useMemo(() => Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5)), [month]);
    const profitTable = useMemo(() => {
        const netFor = (vehicleId: string | null, ym: string) => {
            const match = (ref: string | null | undefined) =>
                vehicleId ? ref === vehicleId : !vehicles.some(v => v.id === ref);
            const inc = incomeRecords.filter(r => r.date.startsWith(ym) && match(r.reference_entity_id)).reduce((a, r) => a + Number(r.amount_zmw), 0);
            const exp = expenseRecords.filter(r => r.date.startsWith(ym) && match(r.reference_entity_id)).reduce((a, r) => a + Number(r.amount_zmw), 0);
            return { inc, exp, net: inc - exp };
        };
        const rows = vehicles
            .map((v: Vehicle) => ({ label: v.plate, cells: tableMonths.map(m => netFor(v.id, m)) }))
            .filter(r => r.cells.some(c => c.inc || c.exp));
        const other = { label: 'Not linked to a vehicle', cells: tableMonths.map(m => netFor(null, m)) };
        if (other.cells.some(c => c.inc || c.exp)) rows.push(other);
        const totalRow = tableMonths.map((_, i) => rows.reduce((a, r) => a + r.cells[i].net, 0));
        return { rows, totalRow };
    }, [vehicles, incomeRecords, expenseRecords, tableMonths]);

    // ── render ────────────────────────────────────────────────────────────
    return (
        <div>
            <PageHeader
                title="Overview"
                subtitle="What each vehicle brought in, what it cost, and what needs your attention"
                action={
                    <div className="flex items-center gap-1">
                        <button onClick={() => setMonth(m => shiftMonth(m, -1))} title="Previous month"
                            className="flex items-center justify-center rounded-lg touch-target"
                            style={{ background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', color: 'var(--ff-text-primary)' }}>
                            <ChevronLeft size={16} />
                        </button>
                        <p className="text-sm font-semibold w-[130px] text-center" style={{ color: 'var(--ff-text-primary)' }}>
                            {monthLabel(month)}
                        </p>
                        <button onClick={() => setMonth(m => shiftMonth(m, 1))} title="Next month" disabled={isCurrentMonth}
                            className="flex items-center justify-center rounded-lg touch-target disabled:opacity-40"
                            style={{ background: 'var(--ff-surface)', border: '1px solid var(--ff-border)', color: 'var(--ff-text-primary)' }}>
                            <ChevronRight size={16} />
                        </button>
                    </div>
                }
            />

            {/* Month headline */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <StatCard label={`Collected · ${monthLabel(month, 'short')}`} value={loading ? '—' : `ZMW ${fmt(monthCollected)}`} icon={TrendingUp} accent="#22c55e" />
                <StatCard label={`Costs · ${monthLabel(month, 'short')}`} value={loading ? '—' : `ZMW ${fmt(monthCosts)}`} icon={Receipt} accent="#ef4444" />
                <StatCard label="Net profit" value={loading ? '—' : `ZMW ${fmt(monthNet)}`} icon={Wallet} accent={monthNet >= 0 ? '#22c55e' : '#ef4444'} />
                <StatCard label="Owed to you now" value={loading ? '—' : `ZMW ${fmt(totals.owed)}`} icon={AlertCircle} accent={totals.owed > 0 ? '#ef4444' : '#22c55e'} />
            </div>

            {/* Needs attention */}
            <div className="rounded-xl p-5 mb-6" style={CARD}>
                <h3 className="font-semibold text-sm mb-3" style={{ color: 'var(--ff-text-primary)' }}>Needs your attention</h3>
                {loading ? (
                    <p className="text-sm" style={{ color: 'var(--ff-text-muted)' }}>Loading…</p>
                ) : attention.length === 0 ? (
                    <p className="text-sm flex items-center gap-2" style={{ color: 'var(--ff-green)' }}>
                        <CheckCircle2 size={16} /> All clear — nothing overdue, nothing waiting on you.
                    </p>
                ) : (
                    <ul className="space-y-1">
                        {attention.map(item => {
                            const Icon = item.icon;
                            return (
                                <li key={item.key}>
                                    <Link to={item.to} className="flex items-start gap-2 text-sm rounded-lg px-2 py-1.5 hover:bg-[var(--ff-bg)]"
                                        style={{ color: 'var(--ff-text-primary)', textDecoration: 'none' }}>
                                        <Icon size={16} style={{ color: item.color, flexShrink: 0, marginTop: 2 }} />
                                        <span>{item.text}</span>
                                    </Link>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>

            {/* Vehicle cards */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
                {vehicleRows.map(r => {
                    const isBus = r.schedule?.income_source === 'public_transport';
                    const Icon = isBus ? Bus : Car;
                    const who = r.driverName ?? (isBus ? 'Run by manager' : 'No driver assigned');
                    const pct = r.expected > 0 ? Math.min(100, (r.collected / r.expected) * 100) : 0;
                    return (
                        <div key={r.vehicle.id} className="rounded-xl p-5 flex flex-col gap-4" style={CARD}>
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="flex items-center justify-center rounded-lg flex-shrink-0"
                                        style={{ width: 40, height: 40, background: '#3b82f620' }}>
                                        <Icon size={18} style={{ color: '#3b82f6' }} />
                                    </div>
                                    <div className="min-w-0">
                                        <p className="font-semibold text-sm truncate" style={{ color: 'var(--ff-text-primary)' }}>{r.vehicle.plate}</p>
                                        <p className="text-xs truncate" style={{ color: 'var(--ff-text-muted)' }}>
                                            {r.schedule ? SOURCE_LABELS[r.schedule.income_source] ?? r.schedule.income_source : 'No schedule'} · {who}
                                        </p>
                                    </div>
                                </div>
                                {r.vehicle.status !== 'active' && (
                                    <span className="text-xs px-2 py-0.5 rounded-full font-medium capitalize"
                                        style={{ background: '#f59e0b20', color: '#f59e0b' }}>{r.vehicle.status}</span>
                                )}
                            </div>

                            {/* Collected vs expected */}
                            <div>
                                <div className="flex items-baseline justify-between text-xs mb-1">
                                    <span style={{ color: 'var(--ff-text-muted)' }}>Collected this month</span>
                                    <span style={{ color: 'var(--ff-text-muted)' }}>
                                        {r.expected > 0 ? <>of ZMW {fmt0(r.expected)} expected</> : 'no fixed target'}
                                    </span>
                                </div>
                                <p className="text-xl font-bold" style={{ color: 'var(--ff-text-primary)' }}>ZMW {fmt(r.collected)}</p>
                                {r.expected > 0 && (
                                    <div className="h-2 rounded-full overflow-hidden mt-2" style={{ background: 'var(--ff-border)' }}>
                                        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: pct >= 100 ? '#22c55e' : '#3b82f6' }} />
                                    </div>
                                )}
                            </div>

                            {/* Costs / net / owed */}
                            <div className="grid grid-cols-3 gap-2 text-center">
                                {[
                                    { label: 'Costs', value: r.costs, color: '#ef4444' },
                                    { label: 'Net', value: r.net, color: r.net >= 0 ? '#22c55e' : '#ef4444' },
                                    { label: 'Owed now', value: r.owed.amount, color: r.owed.amount > 0 ? '#ef4444' : 'var(--ff-text-muted)' },
                                ].map(s => (
                                    <div key={s.label} className="rounded-lg p-2" style={{ background: 'var(--ff-bg)' }}>
                                        <p className="text-[11px]" style={{ color: 'var(--ff-text-muted)' }}>{s.label}</p>
                                        <p className="text-sm font-semibold" style={{ color: s.color }}>{fmt0(s.value)}</p>
                                    </div>
                                ))}
                            </div>

                            {/* Current cycle */}
                            {r.cycle.length > 0 && (
                                <div>
                                    <p className="text-[11px] uppercase tracking-wide font-semibold mb-2" style={{ color: 'var(--ff-text-muted)' }}>Current cycle</p>
                                    <div className="flex items-center gap-2">
                                        {r.cycle.map(c => {
                                            const m = dotMeta(c, today);
                                            return (
                                                <div key={c.id} className="flex flex-col items-center gap-1 flex-1" title={`${c.expected_date} — ${m.title}`}>
                                                    <div className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold border-2"
                                                        style={{ background: m.bg, borderColor: m.border, color: m.text }}>
                                                        {c.is_salary_week ? 'S' : isCollected(c) ? '✓' : c.week_number}
                                                    </div>
                                                    <span className="text-[10px]" style={{ color: 'var(--ff-text-muted)' }}>
                                                        {new Date(c.expected_date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
                {!loading && vehicleRows.length === 0 && (
                    <div className="rounded-xl p-5 text-sm lg:col-span-3" style={{ ...CARD, color: 'var(--ff-text-muted)' }}>
                        No vehicles yet. Add one on the Vehicles page.
                    </div>
                )}
            </div>

            {/* Net profit by month */}
            <div className="rounded-xl overflow-hidden" style={CARD}>
                <div className="px-5 pt-5 pb-3">
                    <h3 className="font-semibold text-sm" style={{ color: 'var(--ff-text-primary)' }}>Net profit by month (ZMW)</h3>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--ff-text-muted)' }}>Money in minus costs. Hover a figure to see both.</p>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr style={{ borderBottom: '1px solid var(--ff-border)' }}>
                                <th className="text-left px-5 py-2 font-medium" style={{ color: 'var(--ff-text-muted)' }}>Vehicle</th>
                                {tableMonths.map(m => (
                                    <th key={m} className="text-right px-3 py-2 font-medium whitespace-nowrap"
                                        style={{ color: m === month ? 'var(--ff-text-primary)' : 'var(--ff-text-muted)' }}>
                                        {monthLabel(m, 'short')}
                                    </th>
                                ))}
                                <th className="text-right px-5 py-2 font-medium" style={{ color: 'var(--ff-text-muted)' }}>6 months</th>
                            </tr>
                        </thead>
                        <tbody>
                            {profitTable.rows.map(row => {
                                const sum = row.cells.reduce((a, c) => a + c.net, 0);
                                return (
                                    <tr key={row.label} style={{ borderBottom: '1px solid var(--ff-border)' }}>
                                        <td className="px-5 py-2 whitespace-nowrap" style={{ color: 'var(--ff-text-primary)' }}>{row.label}</td>
                                        {row.cells.map((c, i) => (
                                            <td key={i} className="text-right px-3 py-2 tabular-nums"
                                                title={`In: ZMW ${fmt(c.inc)} · Costs: ZMW ${fmt(c.exp)}`}
                                                style={{ color: !c.inc && !c.exp ? 'var(--ff-text-muted)' : c.net >= 0 ? '#22c55e' : '#ef4444' }}>
                                                {!c.inc && !c.exp ? '—' : fmt0(c.net)}
                                            </td>
                                        ))}
                                        <td className="text-right px-5 py-2 font-semibold tabular-nums" style={{ color: sum >= 0 ? '#22c55e' : '#ef4444' }}>{fmt0(sum)}</td>
                                    </tr>
                                );
                            })}
                            {profitTable.rows.length > 0 && (
                                <tr>
                                    <td className="px-5 py-2 font-semibold" style={{ color: 'var(--ff-text-primary)' }}>Total</td>
                                    {profitTable.totalRow.map((t, i) => (
                                        <td key={i} className="text-right px-3 py-2 font-semibold tabular-nums" style={{ color: t >= 0 ? '#22c55e' : '#ef4444' }}>{fmt0(t)}</td>
                                    ))}
                                    {(() => {
                                        const all = profitTable.totalRow.reduce((a, t) => a + t, 0);
                                        return <td className="text-right px-5 py-2 font-bold tabular-nums" style={{ color: all >= 0 ? '#22c55e' : '#ef4444' }}>{fmt0(all)}</td>;
                                    })()}
                                </tr>
                            )}
                            {profitTable.rows.length === 0 && (
                                <tr><td colSpan={8} className="px-5 py-4 text-center" style={{ color: 'var(--ff-text-muted)' }}>No income or costs recorded in these months.</td></tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
