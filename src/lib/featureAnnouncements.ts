export type FeatureAudience = 'admin' | 'driver' | 'all';

export interface FeatureAnnouncement {
    id: string;
    title: string;
    tagline: string;
    description: string;
    audience: FeatureAudience;
    category: 'cashing' | 'schedules' | 'reporting' | 'drivers' | 'general';
    route?: string;
    releasedAt: string; // YYYY-MM-DD
    bulletPoints?: string[];
}

export const FEATURE_ANNOUNCEMENTS: FeatureAnnouncement[] = [
    {
        id: 'cashing_mispost_correction',
        title: 'Cashing Mispost Correction & Quick Edit',
        tagline: 'Mistyped an amount or Airtel TID? Fix it without hassle.',
        description:
            'Drivers can now edit amounts or Airtel Money transaction IDs directly within 15 minutes of submission. After 15 minutes, drivers can submit a formal correction request for fleet office verification.',
        audience: 'all',
        category: 'cashing',
        route: '/transport/cashing-schedules',
        releasedAt: '2026-10-18',
        bulletPoints: [
            '15-minute quick edit grace window for immediate typo fixes.',
            'Formal Maker-Checker review against Airtel Money statements after 15 minutes.',
            'Automatic duplicate TID checking prevents accidental or fraudulent double-logging.',
            'Side-by-side diff in Admin Cashing Schedules for 1-click approval or rejection.',
        ],
    },
    {
        id: 'cashing_sms_parser',
        title: 'Airtel Money SMS Parser',
        tagline: 'Batch-reconcile mobile money cashings with zero typing.',
        description:
            'Paste raw Airtel Money SMS messages in Cashing Schedules. The parser extracts the transaction code, amount, and sender, matching them to scheduled vehicles.',
        audience: 'admin',
        category: 'cashing',
        route: '/transport/cashing-schedules',
        releasedAt: '2026-09-15',
        bulletPoints: [
            'Automatic extraction of Airtel Money TID, ZMW amount, and date.',
            'Matches sender name against vehicle driver profiles.',
            'Batch-updates multiple expected cashings in one click.',
        ],
    },
    {
        id: 'driver_week_swap',
        title: 'Driver Salary Week Swaps',
        tagline: 'Formalized salary schedule adjustments.',
        description:
            'Drivers facing cash crunches can request to swap their salary deduction week with an owner remittance week directly from the driver portal.',
        audience: 'all',
        category: 'schedules',
        route: '/transport/cashing-schedules',
        releasedAt: '2026-08-20',
        bulletPoints: [
            'Driver submits request with reason from mobile portal.',
            'Fleet manager reviews and approves with 1 click.',
            'Expected cashing dates swap automatically without messing up cycle math.',
        ],
    },
    {
        id: 'cashing_target_and_arrears',
        title: 'Contracted Targets & Driver Arrears',
        tagline: 'Track weekly cashing targets, partial remittances, and running driver debt in real-time.',
        description:
            'Every vehicle schedule now binds to an agreed weekly target amount. Shortfalls are recorded automatically when a driver pays below target, maintaining transparent running arrears balances across the fleet.',
        audience: 'all',
        category: 'cashing',
        route: '/transport/cashing-schedules',
        releasedAt: '2026-10-19',
        bulletPoints: [
            'Agreed weekly target amount (ZMW) per schedule.',
            'Automatic "Partial" status and shortfall tracking for incomplete remittances.',
            'Workspace-wide driver arrears view showing unpaid cashing debt and loan balances.',
            'Clear target and remaining debt indicators in the driver mobile portal.',
        ],
    },
];
