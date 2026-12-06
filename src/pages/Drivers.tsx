import { useState } from 'react';
import { Plus, Users, Phone, Car, Banknote, Pencil, KeyRound, ClipboardCheck, Coins, AlertCircle } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { useDrivers } from '../hooks/useDrivers';
import { useVehicles } from '../hooks/useVehicles';
import { useDriverReviewFlags } from '../hooks/useDriverReviewFlags';
import { useDriverAdvances } from '../hooks/useDriverAdvances';
import { useDriverArrears } from '../hooks/useDriverArrears';
import { AddDriverModal } from '../components/AddDriverModal';
import { ProvisionDriverModal } from '../components/ProvisionDriverModal';
import { DriverReviewModal } from '../components/DriverReviewModal';
import { AddLoanModal } from '../components/AddLoanModal';
import { SearchInput } from '../components/SearchInput';
import { Pagination } from '../components/Pagination';
import { usePagination } from '../hooks/usePagination';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useCashingSchedules } from '../hooks/useCashingSchedules';
import { paidBySalaryWeek } from '../lib/vehicleSetup';
import type { Driver } from '../types';

export function Drivers() {
    const [showModal, setShowModal] = useState(false);
    const [editing, setEditing] = useState<Driver | null>(null);
    const [provisioning, setProvisioning] = useState<Driver | null>(null);
    const [reviewing, setReviewing] = useState<Driver | null>(null);
    const [loaningDriver, setLoaningDriver] = useState<Driver | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const { canEditApp } = useWorkspace();
    const { drivers, loading: driversLoading, error: driversError, refetch } = useDrivers();
    const { advances, loading: advancesLoading, error: advancesError, refetch: refetchAdvances } = useDriverAdvances();
    const {
        arrears,
        loading: arrearsLoading,
        refetch: refetchArrears,
        totalCashingArrears,
        totalActiveLoans,
        totalWorkspaceDebt,
        totalMissedCashings,
        totalPartialCashings,
    } = useDriverArrears();
    const { vehicles } = useVehicles();
    const { schedules } = useCashingSchedules();
    const { flagged, refetch: refetchFlags } = useDriverReviewFlags();

    const loading = driversLoading || advancesLoading || arrearsLoading;
    const error = driversError || advancesError;

    const filteredDrivers = drivers.filter((d) => {
        if (!searchQuery) return true;
        const q = searchQuery.toLowerCase();
        return (
            d.name.toLowerCase().includes(q) ||
            (d.phone && d.phone.toLowerCase().includes(q)) ||
            (d.license_number && d.license_number.toLowerCase().includes(q))
        );
    });

    const { currentPage, totalPages, setCurrentPage, paginatedItems } = usePagination(filteredDrivers, 9);

    const fmt = (n: number) =>
        `ZMW ${n.toLocaleString('en-ZM', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const openAdd = () => { setEditing(null); setShowModal(true); };
    const openEdit = (d: Driver) => { setEditing(d); setShowModal(true); };
    const handleClose = () => { setShowModal(false); setEditing(null); };

    return (
        <div>
            <PageHeader
                title="Drivers"
                subtitle="Manage driver profiles, vehicle assignments, and salary information"
                action={canEditApp('transport') && (
                    <button
                        className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium"
                        style={{ background: 'var(--ff-accent)', color: 'white' }}
                        onClick={openAdd}
                    >
                        <Plus size={16} />
                        Add Driver
                    </button>
                )}
            />

            {error && (
                <div className="mb-4 p-4 rounded-lg text-sm"
                    style={{ background: '#ef444420', color: '#ef4444', border: '1px solid #ef444440' }}>
                    {error}
                </div>
            )}

            {loading ? (
                <div className="flex items-center justify-center h-36">
                    <p style={{ color: 'var(--ff-text-muted)' }}>Loading drivers…</p>
                </div>
            ) : (
                <>
                    {/* Arrears & Debt Governance KPI Summary */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
                        <div className="rounded-xl p-4 border" style={{ background: 'var(--ff-surface)', borderColor: 'var(--ff-border)' }}>
                            <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>Cashing Target Arrears</p>
                            <p className="text-lg font-bold mt-0.5" style={{ color: '#f59e0b' }}>{fmt(totalCashingArrears)}</p>
                            <p className="text-[11px] mt-0.5" style={{ color: 'var(--ff-text-muted)' }}>Unpaid past schedules</p>
                        </div>
                        <div className="rounded-xl p-4 border" style={{ background: 'var(--ff-surface)', borderColor: 'var(--ff-border)' }}>
                            <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>Unsettled Cashings</p>
                            <p className="text-lg font-bold mt-0.5 text-orange-500">{totalMissedCashings + totalPartialCashings}</p>
                            <p className="text-[11px] mt-0.5" style={{ color: 'var(--ff-text-muted)' }}>{totalMissedCashings} missed · {totalPartialCashings} partial</p>
                        </div>
                        <div className="rounded-xl p-4 border" style={{ background: 'var(--ff-surface)', borderColor: 'var(--ff-border)' }}>
                            <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>Active Advances / Loans</p>
                            <p className="text-lg font-bold mt-0.5" style={{ color: 'var(--ff-accent)' }}>{fmt(totalActiveLoans)}</p>
                            <p className="text-[11px] mt-0.5" style={{ color: 'var(--ff-text-muted)' }}>Remaining loan balances</p>
                        </div>
                        <div className="rounded-xl p-4 border" style={{ background: 'var(--ff-surface)', borderColor: 'var(--ff-border)' }}>
                            <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>Total Fleet Exposure</p>
                            <p className="text-lg font-bold mt-0.5 text-rose-500">{fmt(totalWorkspaceDebt)}</p>
                            <p className="text-[11px] mt-0.5" style={{ color: 'var(--ff-text-muted)' }}>Net driver receivables</p>
                        </div>
                    </div>

                    <div className="mb-6">
                        <SearchInput
                            value={searchQuery}
                            onChange={(val) => { setSearchQuery(val); setCurrentPage(1); }}
                            placeholder="Search drivers by name, phone, or license..."
                        />
                    </div>
                    {filteredDrivers.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-36 rounded-xl"
                            style={{ background: 'var(--ff-surface)', border: '1px solid var(--ff-border)' }}>
                            <Users size={36} style={{ color: 'var(--ff-border)' }} className="mb-3" />
                            <p className="text-sm" style={{ color: 'var(--ff-text-muted)' }}>
                                No drivers yet. Add your first driver above.
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                            {paginatedItems.map(driver => (
                                <div key={driver.id} className="rounded-xl p-5"
                                    style={{ background: 'var(--ff-surface)', border: '1px solid var(--ff-border)' }}>

                                    {/* Header */}
                                    <div className="flex items-start justify-between mb-3">
                                        <div className="flex items-center gap-3">
                                            <div className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0"
                                                style={{ background: 'var(--ff-accent)20', color: 'var(--ff-accent)' }}>
                                                {driver.name.charAt(0).toUpperCase()}
                                            </div>
                                            <div>
                                                <p className="font-semibold text-sm">{driver.name}</p>
                                                {driver.license_number && (
                                                    <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>
                                                        Lic: {driver.license_number}
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <span
                                                className="text-xs px-2 py-0.5 rounded-full font-medium"
                                                style={{
                                                    background: driver.active ? '#22c55e20' : '#ef444420',
                                                    color: driver.active ? '#22c55e' : '#ef4444',
                                                }}
                                            >
                                                {driver.active ? 'Active' : 'Inactive'}
                                            </span>
                                            {canEditApp('transport') && driver.user_id && (
                                                <button
                                                    onClick={() => setReviewing(driver)}
                                                    data-tooltip="Review documents & edits"
                                                    style={{ position: 'relative', background: 'none', border: 'none', padding: 4, color: 'var(--ff-text-muted)', borderRadius: 6 }}
                                                    onMouseEnter={e => (e.currentTarget.style.color = 'var(--ff-accent)')}
                                                    onMouseLeave={e => (e.currentTarget.style.color = 'var(--ff-text-muted)')}
                                                >
                                                    <ClipboardCheck size={16} />
                                                    {flagged.has(driver.id) && (
                                                        <span style={{ position: 'absolute', top: 2, right: 2, width: 7, height: 7, borderRadius: '50%', background: '#f59e0b' }} />
                                                    )}
                                                </button>
                                            )}
                                            {canEditApp('transport') && (
                                                driver.user_id ? (
                                                    <button
                                                        onClick={() => setProvisioning(driver)}
                                                        data-tooltip="Reset driver password"
                                                        style={{ background: 'none', border: 'none', padding: 4, color: '#22c55e', borderRadius: 6 }}
                                                        onMouseEnter={e => (e.currentTarget.style.color = 'var(--ff-accent)')}
                                                        onMouseLeave={e => (e.currentTarget.style.color = '#22c55e')}
                                                    >
                                                        <KeyRound size={16} />
                                                    </button>
                                                ) : (
                                                    <button
                                                        onClick={() => setProvisioning(driver)}
                                                        data-tooltip="Set up app access"
                                                        style={{ background: 'none', border: 'none', padding: 4, color: 'var(--ff-text-muted)', borderRadius: 6 }}
                                                        onMouseEnter={e => (e.currentTarget.style.color = 'var(--ff-accent)')}
                                                        onMouseLeave={e => (e.currentTarget.style.color = 'var(--ff-text-muted)')}
                                                    >
                                                        <KeyRound size={16} />
                                                    </button>
                                                )
                                            )}
                                            {canEditApp('transport') && (
                                                <button
                                                    onClick={() => setLoaningDriver(driver)}
                                                    data-tooltip="Issue Loan / Advance"
                                                    style={{ background: 'none', border: 'none', padding: 4, color: 'var(--ff-text-muted)', borderRadius: 6 }}
                                                    onMouseEnter={e => (e.currentTarget.style.color = 'var(--ff-accent)')}
                                                    onMouseLeave={e => (e.currentTarget.style.color = 'var(--ff-text-muted)')}
                                                >
                                                    <Coins size={16} />
                                                </button>
                                            )}
                                            {canEditApp('transport') && (
                                                <button
                                                    onClick={() => openEdit(driver)}
                                                    data-tooltip="Edit driver"
                                                    style={{ background: 'none', border: 'none', padding: 4, color: 'var(--ff-text-muted)', borderRadius: 6 }}
                                                    onMouseEnter={e => (e.currentTarget.style.color = 'var(--ff-accent)')}
                                                    onMouseLeave={e => (e.currentTarget.style.color = 'var(--ff-text-muted)')}
                                                >
                                                    <Pencil size={16} />
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Details */}
                                    <div className="space-y-2">
                                        {driver.phone && (
                                            <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ff-text-muted)' }}>
                                                <Phone size={12} />
                                                {driver.phone}
                                            </div>
                                        )}

                                        <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ff-text-muted)' }}>
                                            <Car size={12} />
                                            {driver.vehicle
                                                ? `${driver.vehicle.plate} — ${driver.vehicle.make} ${driver.vehicle.model}`
                                                : 'No vehicle assigned'}
                                        </div>

                                        <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ff-text-muted)' }}>
                                            <Banknote size={12} />
                                            {(() => {
                                                const sch = schedules.find(s => s.vehicle_id === driver.vehicle_id);
                                                return driver.vehicle_id && paidBySalaryWeek(sch?.income_source)
                                                    ? <>Pay: keeps week {sch!.salary_week} takings</>
                                                    : <>Salary: <span style={{ color: 'var(--ff-green)' }}>{fmt(driver.salary_zmw)}/mo</span></>;
                                            })()}
                                        </div>

                                        {(() => {
                                            const activeAdvances = advances.filter(a => a.driver_id === driver.id && a.status === 'active');
                                            if (activeAdvances.length === 0) return null;
                                            const totalBalance = activeAdvances.reduce((acc, curr) => acc + Number(curr.remaining_balance_zmw), 0);
                                            const totalDeduction = activeAdvances.reduce((acc, curr) => acc + (curr.repayment_type === 'salary_deduction' ? Number(curr.deduction_per_week_zmw) : 0), 0);

                                            return (
                                                <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--ff-text-muted)' }}>
                                                    <Coins size={12} style={{ color: '#f59e0b', flexShrink: 0 }} />
                                                    <span>Advance: <strong style={{ color: '#f59e0b' }}>{fmt(totalBalance)}</strong> {totalDeduction > 0 && `(Deduct: ${fmt(totalDeduction)}/wk)`}</span>
                                                </div>
                                            );
                                        })()}

                                        {(() => {
                                            const da = arrears.find(a => a.driver_id === driver.id);
                                            if (!da || da.total_debt_zmw <= 0) return null;
                                            const missedCnt = Number(da.missed_cashings_cnt || 0);
                                            const partialCnt = Number(da.partial_cashings_cnt || 0);
                                            const totalUnsettled = missedCnt + partialCnt;

                                            return (
                                                <div className="mt-2 pt-2 border-t flex flex-col gap-1" style={{ borderColor: 'var(--ff-border)' }}>
                                                    <div className="flex items-center justify-between text-xs">
                                                        <span className="flex items-center gap-1.5 font-medium" style={{ color: '#f59e0b' }}>
                                                            <AlertCircle size={12} />
                                                            Cashing Debt:
                                                        </span>
                                                        <strong style={{ color: '#f59e0b' }}>
                                                            {fmt(da.cashing_arrears_zmw)}
                                                        </strong>
                                                    </div>
                                                    {totalUnsettled > 0 && (
                                                        <p className="text-[10px]" style={{ color: 'var(--ff-text-muted)' }}>
                                                            {totalUnsettled} unsettled cashing{totalUnsettled > 1 ? 's' : ''} ({missedCnt} missed, {partialCnt} partial)
                                                        </p>
                                                    )}
                                                    <div className="flex items-center justify-between text-xs font-semibold mt-0.5">
                                                        <span style={{ color: 'var(--ff-text-primary)' }}>Total Obligation:</span>
                                                        <span className="text-rose-500">{fmt(da.total_debt_zmw)}</span>
                                                    </div>
                                                </div>
                                            );
                                        })()}

                                        {driver.hire_date && (
                                            <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>
                                                Hired: {driver.hire_date}
                                            </p>
                                        )}
                                    </div>

                                    {driver.notes && (
                                        <p className="mt-3 text-xs italic" style={{ color: 'var(--ff-text-muted)' }}>
                                            {driver.notes}
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}

                    {!loading && filteredDrivers.length > 0 && (
                        <Pagination
                            currentPage={currentPage}
                            totalPages={totalPages}
                            onPageChange={setCurrentPage}
                        />
                    )}
                </>
            )}

            <AddDriverModal
                open={showModal}
                onClose={() => { handleClose(); refetchArrears(); }}
                onSuccess={() => { refetch(); refetchArrears(); }}
                vehicles={vehicles}
                drivers={drivers}
                initialData={editing ?? undefined}
            />

            <ProvisionDriverModal
                open={!!provisioning}
                onClose={() => setProvisioning(null)}
                onSuccess={refetch}
                driver={provisioning}
            />

            <DriverReviewModal
                open={!!reviewing}
                onClose={() => setReviewing(null)}
                onChange={() => { refetchFlags(); refetch(); refetchArrears(); }}
                driver={reviewing}
            />

            {loaningDriver && (
                <AddLoanModal
                    open={!!loaningDriver}
                    onClose={() => setLoaningDriver(null)}
                    onSuccess={() => {
                        refetch();
                        refetchAdvances();
                        refetchArrears();
                    }}
                    drivers={drivers}
                    initialDriverId={loaningDriver.id}
                />
            )}
        </div>
    );
}
