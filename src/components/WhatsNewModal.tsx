import { useState } from 'react';
import { Sparkles, X, CheckCheck, ExternalLink, Calendar, Check } from 'lucide-react';
import { useFeatureAnnouncements } from '../hooks/useFeatureAnnouncements';
import { type FeatureAudience } from '../lib/featureAnnouncements';
import { useNavigate } from 'react-router-dom';

interface WhatsNewModalProps {
    audience?: FeatureAudience;
    className?: string;
    showLabel?: boolean;
}

export function WhatsNewButton({ audience = 'all', className = '', showLabel = false }: WhatsNewModalProps) {
    const [open, setOpen] = useState(false);
    const { features, unseenCount, isNew, markAsSeen, markAllAsSeen } = useFeatureAnnouncements(audience);
    const navigate = useNavigate();

    return (
        <>
            {/* Trigger Button */}
            <button
                type="button"
                onClick={() => setOpen(true)}
                title="What's New in Vaulta"
                className={`relative flex items-center gap-1.5 p-2 rounded-lg transition-colors cursor-pointer text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 ${className}`}
                style={{ background: 'none', border: 'none' }}
            >
                <Sparkles size={18} className={unseenCount > 0 ? 'text-amber-500 animate-pulse' : ''} />
                {showLabel && <span className="text-xs font-semibold">What's New</span>}

                {/* Unread badge count */}
                {unseenCount > 0 && (
                    <span
                        className="absolute -top-1 -right-1 flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-extrabold rounded-full text-white shadow-sm"
                        style={{ background: 'linear-gradient(135deg, #ef4444, #f59e0b)' }}
                    >
                        {unseenCount}
                    </span>
                )}
            </button>

            {/* Modal Dialog */}
            {open && (
                <div
                    onClick={() => setOpen(false)}
                    className="fixed inset-0 z-50 flex items-center justify-center p-4"
                    style={{ background: 'rgba(0,0,0,0.65)' }}
                >
                    <div
                        onClick={e => e.stopPropagation()}
                        className="w-full max-w-[min(560px,95vw)] rounded-2xl border shadow-2xl flex flex-col max-h-[85vh] overflow-hidden"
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
                                        background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.15), rgba(139, 92, 246, 0.15))',
                                        color: 'var(--ff-accent)',
                                    }}
                                >
                                    <Sparkles size={20} />
                                </div>
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h2 className="text-base font-bold" style={{ color: 'var(--ff-text-primary)' }}>
                                            What's New in Vaulta
                                        </h2>
                                        {unseenCount > 0 && (
                                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-500">
                                                {unseenCount} new
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs" style={{ color: 'var(--ff-text-muted)' }}>
                                        Recently introduced features and system improvements
                                    </p>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 transition-colors"
                                style={{ background: 'none', border: 'none', cursor: 'pointer' }}
                            >
                                <X size={20} />
                            </button>
                        </div>

                        {/* Feature List */}
                        <div className="p-5 overflow-y-auto space-y-4 flex-1" style={{ scrollbarWidth: 'thin' }}>
                            {features.map(feat => {
                                const isUnread = isNew(feat.id);
                                return (
                                    <div
                                        key={feat.id}
                                        className="p-4 rounded-xl border transition-all"
                                        style={{
                                            background: isUnread
                                                ? 'color-mix(in srgb, var(--ff-accent) 4%, var(--ff-surface))'
                                                : 'var(--ff-surface)',
                                            borderColor: isUnread ? 'var(--ff-accent)' : 'var(--ff-border)',
                                        }}
                                    >
                                        <div className="flex items-start justify-between gap-3 mb-1.5">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <h3 className="text-sm font-bold" style={{ color: 'var(--ff-text-primary)' }}>
                                                    {feat.title}
                                                </h3>
                                                {isUnread && (
                                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-500 text-white">
                                                        NEW
                                                    </span>
                                                )}
                                                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">
                                                    {feat.category}
                                                </span>
                                            </div>

                                            {isUnread ? (
                                                <button
                                                    type="button"
                                                    onClick={() => markAsSeen(feat.id)}
                                                    className="text-[11px] font-semibold text-blue-500 hover:text-blue-600 cursor-pointer flex items-center gap-1"
                                                >
                                                    <Check size={12} /> Mark read
                                                </button>
                                            ) : (
                                                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                                                    <Calendar size={12} /> {feat.releasedAt}
                                                </span>
                                            )}
                                        </div>

                                        <p className="text-xs font-semibold mb-2" style={{ color: 'var(--ff-accent)' }}>
                                            {feat.tagline}
                                        </p>

                                        <p className="text-xs leading-relaxed mb-3" style={{ color: 'var(--ff-text-muted)' }}>
                                            {feat.description}
                                        </p>

                                        {feat.bulletPoints && (
                                            <ul className="space-y-1 mb-3">
                                                {feat.bulletPoints.map((point, i) => (
                                                    <li key={i} className="text-[11px] flex items-start gap-1.5 text-slate-600 dark:text-slate-300">
                                                        <span className="text-blue-500 font-bold">•</span>
                                                        <span>{point}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}

                                        {feat.route && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    markAsSeen(feat.id);
                                                    setOpen(false);
                                                    navigate(feat.route!);
                                                }}
                                                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                                            >
                                                Go to feature <ExternalLink size={12} />
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        {/* Footer */}
                        <div className="flex items-center justify-between p-4 border-t" style={{ borderColor: 'var(--ff-border)' }}>
                            <button
                                type="button"
                                onClick={markAllAsSeen}
                                className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                            >
                                <CheckCheck size={15} />
                                Mark all as read
                            </button>

                            <button
                                type="button"
                                onClick={() => setOpen(false)}
                                className="px-4 py-2 rounded-xl text-xs font-bold text-white transition-opacity cursor-pointer shadow-sm"
                                style={{ background: 'var(--ff-accent)' }}
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
