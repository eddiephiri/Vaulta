import { useState, useEffect } from 'react';
import type { FormEvent } from 'react';
import { X, AlertCircle, Clock, CheckCircle2, ShieldAlert, Sparkles, Loader2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { ExpectedCashing, CorrectionReasonCode, DriverCashingCorrection } from '../types';

interface ReportMispostModalProps {
    open: boolean;
    onClose: () => void;
    onSuccess: () => void;
    cashing: ExpectedCashing | null;
}

const INPUT_STYLE = {
    background: 'var(--ff-surface)',
    color: 'var(--ff-text-primary)',
    border: '1px solid var(--ff-border)',
    borderRadius: 8,
    padding: '9px 12px',
    fontSize: 14,
    width: '100%',
    outline: 'none',
    boxSizing: 'border-box',
} as const;

const LABEL_STYLE = {
    display: 'block',
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--ff-text-muted)',
    marginBottom: 5,
} as const;

const REASON_OPTIONS: { value: CorrectionReasonCode; label: string }[] = [
    { value: 'wrong_reference', label: 'Mistyped Airtel Transaction ID (TID)' },
    { value: 'wrong_amount', label: 'Entered Wrong Amount' },
    { value: 'wrong_cashing', label: 'Logged against Wrong Week / Date' },
    { value: 'duplicate', label: 'Duplicate Entry' },
    { value: 'other', label: 'Other Reason' },
];

export function ReportMispostModal({ open, onClose, onSuccess, cashing }: ReportMispostModalProps) {
    const [loadingTx, setLoadingTx] = useState(false);
    const [txData, setTxData] = useState<{ amount: number; reference: string; createdAt: string } | null>(null);
    const [existingCorrection, setExistingCorrection] = useState<DriverCashingCorrection | null>(null);

    // Form inputs
    const [amount, setAmount] = useState('');
    const [reference, setReference] = useState('');
    const [reasonCode, setReasonCode] = useState<CorrectionReasonCode>('wrong_reference');
    const [notes, setNotes] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Tier 1 vs Tier 2 determination
    const [isQuickEditEligible, setIsQuickEditEligible] = useState(false);
    const [minutesRemaining, setMinutesRemaining] = useState<number | null>(null);

    useEffect(() => {
        if (!open || !cashing) return;

        setError(null);
        setSubmitting(false);

        if (!cashing.transaction_id) {
            setTxData(null);
            return;
        }

        let isMounted = true;
        setLoadingTx(true);

        const fetchDetails = async () => {
            // Fetch transaction
            const { data: tx, error: txErr } = await supabase
                .from('transactions')
                .select('amount_zmw, metadata, created_at')
                .eq('id', cashing.transaction_id)
                .single();

            // Fetch any existing correction for this cashing
            const { data: corr } = await supabase
                .from('driver_cashing_corrections')
                .select('*')
                .eq('expected_cashing_id', cashing.id)
                .in('status', ['pending', 'approved'])
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (!isMounted) return;
            setLoadingTx(false);

            if (txErr) {
                setError('Failed to load transaction details: ' + txErr.message);
                return;
            }

            if (tx) {
                const initialAmt = String(tx.amount_zmw);
                const initialRef = (tx.metadata as any)?.reference || '';
                setTxData({
                    amount: tx.amount_zmw,
                    reference: initialRef,
                    createdAt: tx.created_at,
                });
                setAmount(initialAmt);
                setReference(initialRef);

                // Calculate eligibility for 15-minute quick edit
                const createdTime = new Date(tx.created_at).getTime();
                const now = Date.now();
                const diffMs = now - createdTime;
                const windowMs = 15 * 60 * 1000;

                if (diffMs < windowMs) {
                    setIsQuickEditEligible(true);
                    setMinutesRemaining(Math.max(1, Math.ceil((windowMs - diffMs) / 60000)));
                } else {
                    setIsQuickEditEligible(false);
                    setMinutesRemaining(null);
                }
            }

            if (corr) {
                setExistingCorrection(corr as DriverCashingCorrection);
            } else {
                setExistingCorrection(null);
            }
        };

        fetchDetails();

        return () => {
            isMounted = false;
        };
    }, [open, cashing]);

    if (!open || !cashing) return null;

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setError(null);

        const numAmount = Number(amount);
        if (isNaN(numAmount) || numAmount <= 0 || numAmount > 999999.99) {
            setError('Please enter a valid amount (0.01 – 999,999.99).');
            return;
        }

        if (!reference.trim()) {
            setError('Airtel Money Transaction ID is required.');
            return;
        }

        setSubmitting(true);

        try {
            if (isQuickEditEligible) {
                // Tier 1: Quick edit RPC
                const { error: rpcErr } = await supabase.rpc('driver_quick_correct_cashing', {
                    p_expected_cashing_id: cashing.id,
                    p_new_amount_zmw: numAmount,
                    p_new_reference: reference.trim(),
                    p_notes: notes.trim() || null,
                });

                if (rpcErr) throw rpcErr;
            } else {
                // Tier 2: Mispost correction request RPC
                const { error: rpcErr } = await supabase.rpc('driver_request_cashing_correction', {
                    p_expected_cashing_id: cashing.id,
                    p_proposed_amount_zmw: numAmount,
                    p_proposed_reference: reference.trim(),
                    p_reason_code: reasonCode,
                    p_driver_notes: notes.trim() || null,
                });

                if (rpcErr) throw rpcErr;
            }

            onSuccess();
            onClose();
        } catch (err: any) {
            setError(err.message || 'Failed to submit correction.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleCancelRequest = async () => {
        if (!existingCorrection) return;
        if (!window.confirm('Cancel this pending correction request?')) return;

        setSubmitting(true);
        try {
            const { error: cancelErr } = await supabase.rpc('driver_cancel_cashing_correction', {
                p_correction_id: existingCorrection.id,
            });
            if (cancelErr) throw cancelErr;

            setExistingCorrection(null);
            onSuccess();
        } catch (err: any) {
            setError(err.message || 'Failed to cancel request.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div
            onClick={onClose}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ background: 'rgba(0,0,0,0.65)' }}
        >
            <div
                onClick={e => e.stopPropagation()}
                className="w-full max-w-[min(480px,95vw)] rounded-2xl border shadow-2xl overflow-y-auto max-h-[92vh]"
                style={{
                    background: 'var(--ff-surface)',
                    borderColor: 'var(--ff-border)',
                    boxShadow: '0 24px 60px rgba(0,0,0,0.5)',
                }}
            >
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b" style={{ borderColor: 'var(--ff-border)' }}>
                    <div className="flex items-center gap-2.5">
                        <div
                            className="p-2 rounded-xl"
                            style={{
                                background: isQuickEditEligible ? '#22c55e20' : 'color-mix(in srgb, var(--ff-accent) 15%, transparent)',
                                color: isQuickEditEligible ? '#22c55e' : 'var(--ff-accent)',
                            }}
                        >
                            {isQuickEditEligible ? <Sparkles size={18} /> : <ShieldAlert size={18} />}
                        </div>
                        <div>
                            <h2 className="text-base font-bold" style={{ color: 'var(--ff-text-primary)' }}>
                                {isQuickEditEligible ? 'Quick Edit Cashing' : 'Report Mispost / Correction'}
                            </h2>
                            <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>
                                Week {cashing.week_number} • Expected {cashing.expected_date}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-600 transition-colors"
                        style={{ background: 'none', border: 'none', cursor: 'pointer' }}
                    >
                        <X size={18} />
                    </button>
                </div>

                <div className="p-5">
                    {loadingTx ? (
                        <div className="flex flex-col items-center justify-center py-10 gap-2">
                            <Loader2 className="animate-spin text-blue-500" size={24} />
                            <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>Loading record details…</p>
                        </div>
                    ) : existingCorrection && existingCorrection.status === 'pending' ? (
                        /* Existing Pending Request View */
                        <div className="flex flex-col gap-4">
                            <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/20">
                                <div className="flex items-center gap-2 mb-2">
                                    <Clock size={16} className="text-amber-500 flex-shrink-0" />
                                    <p className="text-sm font-bold text-amber-700 dark:text-amber-400">
                                        Correction Request Pending Office Review
                                    </p>
                                </div>
                                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                    You requested to correct this cashing. Fleet management is verifying against the Airtel Money business statement.
                                </p>
                                <div className="mt-3 p-3 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-amber-200 dark:border-amber-900/40 text-xs flex flex-col gap-1.5">
                                    <div className="flex justify-between">
                                        <span className="text-slate-500">Proposed Amount:</span>
                                        <span className="font-semibold text-slate-800 dark:text-slate-200">ZMW {Number(existingCorrection.proposed_amount_zmw).toFixed(2)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-slate-500">Proposed TID:</span>
                                        <span className="font-mono font-medium text-slate-800 dark:text-slate-200">{existingCorrection.proposed_reference}</span>
                                    </div>
                                    {existingCorrection.driver_notes && (
                                        <div className="mt-1 pt-1 border-t border-slate-100 dark:border-slate-800 text-slate-500 italic">
                                            "{existingCorrection.driver_notes}"
                                        </div>
                                    )}
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={handleCancelRequest}
                                disabled={submitting}
                                className="w-full py-2.5 rounded-xl text-xs font-semibold border border-red-200 hover:bg-red-50 text-red-600 dark:border-red-900/30 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                            >
                                {submitting ? 'Cancelling…' : 'Withdraw / Cancel Request'}
                            </button>
                        </div>
                    ) : (
                        /* Submission Form */
                        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                            {/* Grace Window Notice */}
                            {isQuickEditEligible ? (
                                <div className="p-3 rounded-xl border border-green-200 dark:border-green-900/40 bg-green-50/50 dark:bg-green-950/20 text-xs">
                                    <p className="font-semibold text-green-700 dark:text-green-400 flex items-center gap-1.5 mb-1">
                                        <CheckCircle2 size={14} />
                                        15-Minute Grace Window Active ({minutesRemaining}m remaining)
                                    </p>
                                    <p className="text-slate-600 dark:text-slate-300 text-[11px] leading-relaxed">
                                        You submitted this record recently. Corrected details will be applied immediately without requiring manager re-approval.
                                    </p>
                                </div>
                            ) : (
                                <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-900/40 bg-blue-50/50 dark:bg-blue-950/20 text-xs">
                                    <p className="font-semibold text-blue-700 dark:text-blue-400 flex items-center gap-1.5 mb-1">
                                        <Clock size={14} />
                                        Office Review Required
                                    </p>
                                    <p className="text-slate-600 dark:text-slate-300 text-[11px] leading-relaxed">
                                        This cashing was logged more than 15 minutes ago. Your correction will be reviewed by fleet management before updating the ledger.
                                    </p>
                                </div>
                            )}

                            {error && (
                                <div className="p-3 rounded-xl text-xs flex items-center gap-2" style={{ background: '#ef444415', color: '#ef4444', border: '1px solid #ef444430' }}>
                                    <AlertCircle size={14} className="flex-shrink-0" />
                                    <span>{error}</span>
                                </div>
                            )}

                            {/* Current Values Reference */}
                            {txData && (
                                <div className="p-3 rounded-lg border text-xs" style={{ background: 'var(--ff-bg)', borderColor: 'var(--ff-border)' }}>
                                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                                        Current Recorded Entry
                                    </p>
                                    <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                                        <span>Amount: <strong className="text-slate-800 dark:text-slate-200">ZMW {Number(txData.amount).toFixed(2)}</strong></span>
                                        <span>TID: <strong className="font-mono text-slate-800 dark:text-slate-200">{txData.reference || 'None'}</strong></span>
                                    </div>
                                </div>
                            )}

                            {/* Tier 2: Reason Code */}
                            {!isQuickEditEligible && (
                                <div>
                                    <label style={LABEL_STYLE}>Reason for Correction *</label>
                                    <select
                                        value={reasonCode}
                                        onChange={e => setReasonCode(e.target.value as CorrectionReasonCode)}
                                        style={INPUT_STYLE}
                                        required
                                    >
                                        {REASON_OPTIONS.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            {/* Correct Airtel Transaction ID */}
                            <div>
                                <label style={LABEL_STYLE}>
                                    {isQuickEditEligible ? 'Airtel Money Transaction ID (TID) *' : 'Correct Airtel Transaction ID (TID) *'}
                                </label>
                                <input
                                    type="text"
                                    value={reference}
                                    onChange={e => setReference(e.target.value)}
                                    placeholder="e.g. PP260817.1950.D63819"
                                    style={INPUT_STYLE}
                                    required
                                    autoCapitalize="characters"
                                    spellCheck={false}
                                />
                                <span className="text-[10px] text-slate-400 mt-1 block">
                                    Copy and paste directly from your Airtel Money SMS confirmation.
                                </span>
                            </div>

                            {/* Correct Amount */}
                            <div>
                                <label style={LABEL_STYLE}>
                                    {isQuickEditEligible ? 'Cashing Amount (ZMW) *' : 'Correct Amount (ZMW) *'}
                                </label>
                                <input
                                    type="number"
                                    step="0.01"
                                    min="0.01"
                                    max="999999.99"
                                    value={amount}
                                    onChange={e => setAmount(e.target.value)}
                                    placeholder="e.g. 3500.00"
                                    style={INPUT_STYLE}
                                    required
                                />
                            </div>

                            {/* Explanation / Notes */}
                            <div>
                                <label style={LABEL_STYLE}>
                                    {isQuickEditEligible ? 'Notes (Optional)' : 'Explanation for Office Review (Optional)'}
                                </label>
                                <textarea
                                    value={notes}
                                    onChange={e => setNotes(e.target.value)}
                                    placeholder={isQuickEditEligible ? "Add any notes..." : "e.g. Accidentally pasted the previous week's TID"}
                                    rows={2}
                                    style={{ ...INPUT_STYLE, resize: 'none' }}
                                />
                            </div>

                            {/* Action Buttons */}
                            <div className="flex gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="flex-1 py-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer"
                                    style={{
                                        borderColor: 'var(--ff-border)',
                                        color: 'var(--ff-text-primary)',
                                        background: 'transparent',
                                    }}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={submitting}
                                    className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white transition-opacity cursor-pointer shadow-md"
                                    style={{
                                        background: isQuickEditEligible ? 'var(--ff-green, #22c55e)' : 'var(--ff-accent)',
                                        opacity: submitting ? 0.7 : 1,
                                    }}
                                >
                                    {submitting
                                        ? 'Saving…'
                                        : isQuickEditEligible
                                        ? 'Save & Update Now'
                                        : 'Submit for Approval'}
                                </button>
                            </div>
                        </form>
                    )}
                </div>
            </div>
        </div>
    );
}
