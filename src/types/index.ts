// ─── Workspace ──────────────────────────────────────────────────────────────

export interface Workspace {
    id: string;
    name: string;
    description?: string;
    created_at: string;
}

export interface WorkspaceUser {
    id: string;
    workspace_id: string;
    user_id: string;
    role: 'owner' | 'admin' | 'member' | 'guest';
    last_active_workspace: boolean;
    expires_at?: string | null;
    authorized_apps?: string[] | null;
    created_at: string;
    workspace?: Workspace;
}

export interface WorkspaceAccessCode {
    id: string;
    code: string;
    workspace_id: string;
    role: 'member' | 'guest';
    authorized_apps?: string[] | null;
    expires_at?: string | null;
    created_by?: string;
    created_at: string;
}

// ─── Vehicle ────────────────────────────────────────────────────────────────

export type VehicleStatus = 'active' | 'inactive' | 'maintenance';

export interface Vehicle {
    id: string;
    plate: string;
    make: string;
    model: string;
    year: number;
    color: string;
    status: VehicleStatus;
    odometer_km: number;
    valid_sms_senders?: string[] | null;
    created_at: string;
    updated_at: string;
}

// ─── Odometer Readings ───────────────────────────────────────────────────────

export interface OdometerReading {
    id: string;
    workspace_id: string;
    vehicle_id: string;
    driver_id: string;
    reading_km: number;
    photo_url?: string | null;
    notes?: string | null;
    iso_week: string;          // e.g. '2026-W32'
    submitted_at: string;
    // Joined for admin view
    vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model'>;
    driver?: Pick<Driver, 'id' | 'name'>;
}

// ─── Drivers ─────────────────────────────────────────────────────────────────

export interface Driver {
    id: string;
    workspace_id: string;
    /** auth.users id once the driver has been provisioned a login (Phase 2) */
    user_id?: string | null;
    name: string;
    phone?: string;
    license_number?: string;
    nrc_number?: string;
    vehicle_id?: string;
    vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model' | 'odometer_km'>;
    salary_zmw: number;
    hire_date?: string;
    active: boolean;
    notes?: string;
    created_at: string;
}

// ─── Driver Documents ────────────────────────────────────────────────────────

export type DriverDocumentType = 'license' | 'nrc' | 'photo' | 'police_clearance';
export type DriverDocumentStatus = 'pending' | 'verified' | 'rejected';

export interface DriverDocument {
    id: string;
    driver_id: string;
    workspace_id: string;
    doc_type: DriverDocumentType;
    storage_path: string;
    status: DriverDocumentStatus;
    uploaded_by?: string | null;
    verified_by?: string | null;
    verified_at?: string | null;
    superseded: boolean;
    notes?: string | null;
    created_at: string;
}

export interface DriverProfileEdit {
    id: string;
    driver_id: string;
    workspace_id: string;
    changed_by?: string | null;
    field: string;
    old_value?: string | null;
    new_value?: string | null;
    reverted: boolean;
    reviewed: boolean;
    reviewed_by?: string | null;
    reviewed_at?: string | null;
    created_at: string;
}

// ─── Cashing Schedules ───────────────────────────────────────────────────────

export type IncomeSource = 'yango' | 'public_transport' | 'rental' | 'other';

export type CashingDayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0=Sun … 6=Sat

export interface CashingSchedule {
    id: string;
    workspace_id: string;
    vehicle_id: string;
    vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model' | 'status'>;
    income_source: IncomeSource;
    cashing_day_of_week?: CashingDayOfWeek | null; // null = no fixed day
    cycle_weeks: number;         // total weeks in cycle (default 4)
    salary_week: number;         // which week is pay week (default 4)
    /** The real-world start of week 1. Defaults to schedule created_at. */
    anchor_date?: string | null;
    target_amount_zmw?: number;
    active: boolean;
    notes?: string;
    created_at: string;
}

// ─── Expected Cashings ────────────────────────────────────────────────────────

export type CashingStatus = 'pending' | 'recorded' | 'late_driver' | 'late_admin' | 'deferred_to_salary' | 'partial';

export interface ExpectedCashing {
    id: string;
    workspace_id: string;
    vehicle_id: string;
    vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model' | 'status'>;
    schedule_id?: string;
    expected_date: string;
    is_salary_week: boolean;
    week_number: number;
    target_amount_zmw?: number;
    shortfall_zmw?: number;
    transaction_id?: string | null;
    status: CashingStatus;
    notes?: string;
    /** Set while the week is part of an open salary-week swap. */
    swap_id?: string | null;
    created_at: string;
}

// ─── Salary-week swaps ────────────────────────────────────────────────────────
// "salary" = the week that became the salary week; "payback" = the original
// salary week, which the driver now cashes instead.

export type WeekSwapStatus = 'active' | 'cancelled' | 'settled';

export interface WeekSwap {
    id: string;
    workspace_id: string;
    vehicle_id: string;
    schedule_id?: string | null;
    driver_id?: string | null;
    request_id?: string | null;
    source: 'driver' | 'admin';
    salary_cashing_id?: string | null;
    payback_cashing_id?: string | null;
    salary_date: string;
    salary_week_number: number;
    payback_date: string;
    payback_week_number: number;
    payback_target_zmw: number;
    reason?: string | null;
    status: WeekSwapStatus;
    advance_id?: string | null;
    closing_note?: string | null;
    created_by?: string | null;
    created_at: string;
    closed_at?: string | null;
}

export interface DriverArrearsSummary {
    driver_id: string;
    driver_name: string;
    vehicle_plate: string;
    cashing_arrears_zmw: number;
    active_loans_zmw: number;
    total_debt_zmw: number;
    missed_cashings_cnt: number;
    partial_cashings_cnt: number;
}

// ─── Driver Cashing Corrections (Mispost Management) ─────────────────────────

export type CorrectionReasonCode = 'wrong_reference' | 'wrong_amount' | 'wrong_cashing' | 'duplicate' | 'quick_edit' | 'other';
export type CorrectionStatus = 'pending' | 'approved' | 'rejected' | 'auto_applied' | 'cancelled';

export interface DriverCashingCorrection {
    id: string;
    workspace_id: string;
    driver_id: string;
    driver?: Pick<Driver, 'id' | 'name' | 'phone'> & { vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model'> };
    expected_cashing_id: string;
    expected_cashing?: ExpectedCashing;
    transaction_id: string;
    original_amount_zmw: number;
    original_reference: string;
    proposed_amount_zmw: number;
    proposed_reference: string;
    reason_code: CorrectionReasonCode;
    driver_notes?: string | null;
    status: CorrectionStatus;
    reviewed_by?: string | null;
    reviewed_at?: string | null;
    rejection_notes?: string | null;
    created_at: string;
}

// ─── Service History ─────────────────────────────────────────────────────────

export interface ServiceRecord {
    id: string;
    vehicle_id: string;
    vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model'>;
    date: string; // ISO date string
    description: string;
    service_provider?: string;
    cost_zmw: number;
    odometer_km?: number;
    notes?: string;
    created_at: string;
}

// ─── Tyre Changes ────────────────────────────────────────────────────────────

export type TyrePosition =
    | 'front_left'
    | 'front_right'
    | 'rear_left'
    | 'rear_right'
    | 'spare';

export interface TyreChange {
    id: string;
    vehicle_id: string;
    vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model'>;
    date: string;
    position: TyrePosition;
    brand?: string;
    tyre_size?: string;
    cost_zmw: number;
    odometer_km?: number;
    notes?: string;
    created_at: string;
}

// ─── Licensing ───────────────────────────────────────────────────────────────

export type LicenseType =
    | 'road_tax'
    | 'fitness_certificate'
    | 'insurance'
    | 'council_permit'
    | 'other';

export interface LicenseRecord {
    id: string;
    vehicle_id: string;
    vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model'>;
    license_type: LicenseType;
    issued_date: string;
    expiry_date: string;
    cost_zmw: number;
    document_url?: string;
    reminder_days_before: number;
    notes?: string;
    created_at: string;
}

// ─── Shared Ledger Transactions ────────────────────────────────────────────────

export interface TransactionRecord {
    id: string;
    workspace_id: string;
    app_id: string;
    type: 'income' | 'expense' | 'transfer';
    amount_zmw: number;
    date: string;
    description?: string;
    linked_transaction_id?: string | null;
    reference_entity_id?: string | null;
    created_by?: string | null;
    created_at: string;
    metadata: Record<string, any>;
    // Joined vehicle for convenience
    vehicle?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model'>;
    driver?: Pick<Driver, 'id' | 'name'>;
}

// ─── Income ──────────────────────────────────────────────────────────────────

export interface IncomeMetadata {
    source: IncomeSource;
    period_start?: string | null;
    period_end?: string | null;
    driver_id?: string | null;
    expected_cashing_id?: string | null;
    reference?: string;
    notes?: string;
}

export interface IncomeRecord extends TransactionRecord {
    type: 'income';
    metadata: IncomeMetadata;
}

// ─── Expenses ────────────────────────────────────────────────────────────────

export type ExpenseCategory =
    | 'fuel'
    | 'service'
    | 'tyre'
    | 'licensing'
    | 'insurance'
    | 'repairs'
    | 'salary'
    | 'wash'
    | 'other';

export interface ExpenseMetadata {
    category: ExpenseCategory;
    source_table?: 'service_history' | 'tyre_changes' | 'licensing' | null;
    source_id?: string | null;
    driver_id?: string | null;
    notes?: string;
}

export interface ExpenseRecord extends TransactionRecord {
    type: 'expense';
    metadata: ExpenseMetadata;
}

// ─── Shared ───────────────────────────────────────────────────────────────────

export interface DateRange {
    from: string;
    to: string;
}

export interface PaginatedResponse<T> {
    data: T[];
    count: number;
    page: number;
    pageSize: number;
}

// ─── Budget Accounts ─────────────────────────────────────────────────────────

export type BudgetAccountType = 'bank' | 'mobile_money' | 'cash' | 'savings';

export interface BudgetAccount {
    id: string;
    workspace_id: string;
    name: string;
    type: BudgetAccountType;
    currency: string;
    color: string;
    notes?: string;
    created_at: string;
}

// ─── Budget Categories ───────────────────────────────────────────────────────

export type BudgetCategoryType = 'income' | 'expense';

export interface BudgetCategory {
    id: string;
    workspace_id: string;
    name: string;
    type: BudgetCategoryType;
    color: string;
    icon?: string;
    created_at: string;
}

// ─── Budget Transactions ─────────────────────────────────────────────────────

export interface BudgetTransactionMetadata {
    category_id?: string | null;
    account_id?: string | null;
    notes?: string;
    // Denormalised for display (avoids extra joins)
    category_name?: string;
    account_name?: string;
}

export interface BudgetIncomeRecord extends TransactionRecord {
    type: 'income';
    metadata: BudgetTransactionMetadata;
}

export interface BudgetExpenseRecord extends TransactionRecord {
    type: 'expense';
    metadata: BudgetTransactionMetadata;
}

// ─── Personal Expenses ───────────────────────────────────────────────────────

export type PersonalExpenseCategory =
    | 'fuel'
    | 'food'
    | 'clothing'
    | 'transport'
    | 'entertainment'
    | 'health'
    | 'education'
    | 'gifts'
    | 'subscriptions'
    | 'property'
    | 'other';

export type PersonalPaymentMethod =
    | 'cash'
    | 'mobile_money'
    | 'card'
    | 'bank_transfer';

export interface PersonalExpenseMetadata {
    category: PersonalExpenseCategory;
    payment_method?: PersonalPaymentMethod | null;
    notes?: string;
}

export interface PersonalExpenseRecord extends TransactionRecord {
    type: 'expense';
    metadata: PersonalExpenseMetadata;
}

// ─── Subscriptions ───────────────────────────────────────────────────────────

export type SubscriptionCycle = 'weekly' | 'monthly' | 'yearly';
export type SubscriptionStatus = 'active' | 'canceled';

export interface Subscription {
    id: string;
    workspace_id: string;
    app_id: string;
    provider: string;
    amount_zmw: number;
    billing_cycle: SubscriptionCycle;
    next_billing_date: string;
    status: SubscriptionStatus;
    notes?: string;
    created_at: string;
    updated_at: string;
}

// ─── Wishlists ────────────────────────────────────────────────────────────────

export type WishlistPriority = 'low' | 'medium' | 'high';
export type WishlistStatus   = 'active' | 'purchased' | 'archived';

export interface WishlistItem {
    id: string;
    workspace_id: string;
    app_id: string;
    name: string;
    description?: string;
    estimated_price_zmw: number;
    priority: WishlistPriority;
    category?: string | null;
    status: WishlistStatus;
    target_date?: string | null;
    purchase_date?: string | null;
    actual_price_zmw?: number | null;
    linked_transaction_id?: string | null;
    notes?: string;
    created_at: string;
    updated_at: string;
}

// Per-app category suggestions (free-text is always allowed via "Other / custom")
export const WISHLIST_CATEGORIES: Record<string, string[]> = {
    transport: ['Vehicle', 'Tool', 'Equipment', 'Safety Gear', 'Spare Parts', 'Other'],
    budget:    ['Appliance', 'Furniture', 'Electronics', 'Home Improvement', 'Savings Goal', 'Other'],
    personal:  ['Clothing', 'Electronics', 'Travel', 'Books', 'Health & Fitness', 'Entertainment', 'Other'],
};

// ─── Budget Sheets ────────────────────────────────────────────

export type BudgetSheetStatus = 'open' | 'closed';

export interface BudgetSheet {
    id: string;
    workspace_id: string;
    name: string;
    description?: string | null;
    month?: string | null;      // YYYY-MM
    status: BudgetSheetStatus;
    notes?: string | null;
    created_at: string;
    updated_at: string;
}

export interface BudgetSheetItem {
    id: string;
    sheet_id: string;
    workspace_id: string;
    name: string;
    category?: string | null;
    estimated_zmw: number;
    actual_zmw?: number | null;  // filled in after purchase
    is_purchased: boolean;
    purchased_at?: string | null;
    notes?: string | null;
    sort_order: number;
    created_at: string;
    updated_at: string;
}

// Computed totals attached to a sheet by the hook
export interface BudgetSheetWithTotals extends BudgetSheet {
    items: BudgetSheetItem[];
    totalItems: number;
    purchasedCount: number;
    totalEstimated: number;
    totalActual: number;         // sum of actual_zmw (falls back to estimated for unpaid)
    totalPaid: number;           // sum of actual_zmw for purchased items only
}
