import { useState, useEffect, useCallback } from 'react';
import { FEATURE_ANNOUNCEMENTS, type FeatureAudience } from '../lib/featureAnnouncements';

const STORAGE_KEY = 'vaulta_seen_features';

export function useFeatureAnnouncements(audience: FeatureAudience = 'all') {
    const [seenIds, setSeenIds] = useState<string[]>(() => {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    // Sync from localStorage if another tab updates
    useEffect(() => {
        const handler = (e: StorageEvent) => {
            if (e.key === STORAGE_KEY) {
                try {
                    setSeenIds(e.newValue ? JSON.parse(e.newValue) : []);
                } catch {
                    setSeenIds([]);
                }
            }
        };
        window.addEventListener('storage', handler);
        return () => window.removeEventListener('storage', handler);
    }, []);

    const saveSeen = useCallback((newSeen: string[]) => {
        setSeenIds(newSeen);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(newSeen));
        } catch (e) {
            console.warn('Failed to save seen features to localStorage', e);
        }
    }, []);

    const relevantFeatures = FEATURE_ANNOUNCEMENTS.filter(f =>
        audience === 'all' || f.audience === 'all' || f.audience === audience
    );

    const isNew = useCallback((featureId: string) => {
        return !seenIds.includes(featureId);
    }, [seenIds]);

    const markAsSeen = useCallback((featureId: string) => {
        if (!seenIds.includes(featureId)) {
            const updated = [...seenIds, featureId];
            saveSeen(updated);
        }
    }, [seenIds, saveSeen]);

    const markAllAsSeen = useCallback(() => {
        const allIds = FEATURE_ANNOUNCEMENTS.map(f => f.id);
        const merged = Array.from(new Set([...seenIds, ...allIds]));
        saveSeen(merged);
    }, [seenIds, saveSeen]);

    const unseenFeatures = relevantFeatures.filter(f => !seenIds.includes(f.id));
    const unseenCount = unseenFeatures.length;

    return {
        features: relevantFeatures,
        unseenFeatures,
        unseenCount,
        isNew,
        markAsSeen,
        markAllAsSeen,
    };
}
