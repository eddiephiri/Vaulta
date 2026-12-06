import { useState, useRef, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Sparkles, X, Check } from 'lucide-react';
import { useFeatureAnnouncements } from '../hooks/useFeatureAnnouncements';
import { FEATURE_ANNOUNCEMENTS } from '../lib/featureAnnouncements';

interface FeatureTooltipProps {
    featureId: string;
    children?: ReactNode;
    title?: string;
    description?: string;
    bulletPoints?: string[];
    placement?: 'top' | 'bottom' | 'left' | 'right';
    badgePosition?: 'top-right' | 'top-left' | 'inline';
    className?: string;
}

export function FeatureTooltip({
    featureId,
    children,
    title,
    description,
    bulletPoints,
    placement = 'bottom',
    badgePosition = 'top-right',
    className = '',
}: FeatureTooltipProps) {
    const { isNew, markAsSeen } = useFeatureAnnouncements();
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    const feature = FEATURE_ANNOUNCEMENTS.find(f => f.id === featureId);
    const displayTitle = title || feature?.title || 'New Feature';
    const displayDescription = description || feature?.tagline || feature?.description || '';
    const displayBullets = bulletPoints || feature?.bulletPoints;

    const isUnseen = isNew(featureId);

    // Close on click outside
    useEffect(() => {
        if (!open) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [open]);

    const handleDismiss = (e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        markAsSeen(featureId);
        setOpen(false);
    };

    const handleBeaconClick = (e: React.MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
        setOpen(prev => !prev);
    };

    // If children provided, wrap them and position the badge
    return (
        <div ref={containerRef} className={`relative inline-flex items-center ${className}`}>
            {children}

            {/* Pulsing "NEW" indicator badge */}
            {isUnseen && (
                <button
                    type="button"
                    onClick={handleBeaconClick}
                    title="What's new: Click to learn more"
                    className={`z-20 cursor-pointer flex items-center gap-1 font-bold tracking-wider text-[10px] px-1.5 py-0.5 rounded-full transition-transform hover:scale-105 shadow-sm ${
                        badgePosition === 'top-right'
                            ? 'absolute -top-2 -right-2'
                            : badgePosition === 'top-left'
                            ? 'absolute -top-2 -left-2'
                            : 'ml-1.5'
                    }`}
                    style={{
                        background: 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)',
                        color: 'white',
                    }}
                >
                    <span className="relative flex h-1.5 w-1.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-200 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-white"></span>
                    </span>
                    <span>NEW</span>
                </button>
            )}

            {/* Popover Tooltip Box */}
            {open && (
                <div
                    onClick={e => e.stopPropagation()}
                    className={`absolute z-50 w-72 sm:w-80 p-4 rounded-xl shadow-2xl border transition-all ${
                        placement === 'top'
                            ? 'bottom-full mb-3 left-1/2 -translate-x-1/2'
                            : placement === 'bottom'
                            ? 'top-full mt-3 left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0'
                            : placement === 'left'
                            ? 'right-full mr-3 top-1/2 -translate-y-1/2'
                            : 'left-full ml-3 top-1/2 -translate-y-1/2'
                    }`}
                    style={{
                        background: 'var(--ff-surface)',
                        borderColor: 'var(--ff-accent)',
                        boxShadow: '0 12px 36px rgba(0,0,0,0.25)',
                    }}
                >
                    {/* Header */}
                    <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2">
                            <div
                                className="p-1.5 rounded-lg flex-shrink-0"
                                style={{
                                    background: 'color-mix(in srgb, var(--ff-accent) 15%, transparent)',
                                    color: 'var(--ff-accent)',
                                }}
                            >
                                <Sparkles size={16} />
                            </div>
                            <h4 className="text-xs font-bold leading-tight" style={{ color: 'var(--ff-text-primary)' }}>
                                {displayTitle}
                            </h4>
                        </div>
                        <button
                            type="button"
                            onClick={() => setOpen(false)}
                            className="p-1 rounded text-slate-400 hover:text-slate-600 transition-colors"
                            style={{ background: 'none', border: 'none', cursor: 'pointer' }}
                        >
                            <X size={14} />
                        </button>
                    </div>

                    {/* Description */}
                    <p className="text-xs leading-relaxed mb-3" style={{ color: 'var(--ff-text-muted)' }}>
                        {displayDescription}
                    </p>

                    {/* Bullet Points if any */}
                    {displayBullets && displayBullets.length > 0 && (
                        <ul className="space-y-1.5 mb-3 pl-1">
                            {displayBullets.map((b, idx) => (
                                <li key={idx} className="text-[11px] flex items-start gap-1.5 text-slate-600 dark:text-slate-300">
                                    <span className="text-blue-500 font-bold">•</span>
                                    <span>{b}</span>
                                </li>
                            ))}
                        </ul>
                    )}

                    {/* Footer / Got it button */}
                    <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--ff-border)' }}>
                        <span className="text-[10px] text-slate-400 font-medium">Feature Update</span>
                        <button
                            type="button"
                            onClick={handleDismiss}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-white transition-opacity cursor-pointer shadow-sm"
                            style={{ background: 'var(--ff-accent)' }}
                        >
                            <Check size={13} />
                            Got it
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
