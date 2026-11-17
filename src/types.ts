export type SystemRole = 'Production Manager' | 'Administrator' | 'Farm Manager' | 'Office Clerk';

export type EmployeeStatus = 'Active' | 'Inactive';

export type DutyStatus = 'Present on Duty' | 'Present / On Duty' | 'On Leave';

export type LeaveRecordStatus = 'Scheduled' | 'Active' | 'Overdue' | 'Returned';

export type ReturnStatus = 'On Time' | 'Early' | 'Late';

/**
 * Granular Action types supported by the permission architecture.
 * Extensible for current and future modules.
 */
export type StandardPermissionAction =
  | 'view'
  | 'add'
  | 'create'
  | 'edit'
  | 'delete'
  | 'export'
  | 'import'
  | 'approve'
  | 'manage'
  | 'transfer'
  | 'assign'
  | 'close'
  | 'extend'
  | 'adjust'
  | 'setup'
  | 'finalize'
  | 'settings'
  | 'manage_fy'
  | 'carry_forward'
  | 'manage_islamic_holidays'
  | 'manage_monthly_off'
  | 'manage_permissions'
  | 'reset_password'
  | 'toggle_status'
  | 'change_password'
  | 'change_login_id'
  | 'process'
  | 'restore';

export type PermissionDenialReason =
  | 'UNAUTHENTICATED'
  | 'INACTIVE_ACCOUNT'
  | 'INVALID_ROLE'
  | 'PM_EXCLUSIVE'
  | 'FARM_SCOPE_DENIED'
  | 'MODULE_DENIED'
  | 'SUBMODULE_DENIED'
  | 'ACTION_DENIED';

export interface PermissionEvaluationResult {
  allowed: boolean;
  reason?: PermissionDenialReason;
  detail?: string;
}

/**
 * Granular permissions per module / sub-module.
 * Supports flat boolean action flags, nested `actions`, and explicit `subModules` map.
 */
export interface GranularModulePermission {
  actions?: Record<string, boolean>;
  subModules?: Record<string, Record<string, boolean>>;
  farmScope?: 'ALL' | 'ASSIGNED_FARMS' | 'NONE';
  allowedFarmIds?: string[];
  [actionOrMeta: string]:
    | boolean
    | Record<string, boolean>
    | Record<string, Record<string, boolean>>
    | string
    | string[]
    | undefined;
}

export type UserPermissionsMap = Record<
  string,
  GranularModulePermission | Record<string, boolean>
>;

export interface UserProfile {
  docId?: string; // Actual Firestore document ID in Users collection
  userId: string; // Immutable technical primary key: Firebase Auth UID
  uid?: string; // Backward compatibility alias
  fullName: string;
  name?: string; // Backward compatibility alias
  email: string;
  loginId?: string;
  recoveryEmail?: string; // Secure Account Recovery Email for Production Manager
  role: SystemRole;
  farmScope?: 'ALL' | 'SELECTED'; // Explicit farm assignment scope ('ALL' company-wide or 'SELECTED' specific farms)
  assignedFarmId: string; // Primary farm ID, 'ALL', or '' for legacy All Farms
  assignedFarmIds?: string[]; // Multi-farm access support
  farmId?: string; // Backward compatibility alias
  farmName?: string;
  designation?: string;
  accountStatus: 'Active' | 'Inactive';
  status?: 'Active' | 'Inactive'; // Backward compatibility alias
  permissions?: UserPermissionsMap; // Explicit permission grants (Default Deny baseline for non-PM roles)
  permissionVersion?: number; // Version 2 = Strict Default Deny + Submodule Matrix
  permissionUpdatedAt?: string;
  permissionUpdatedBy?: string;
  createdBy?: string;
  createdDate: string;
  createdAt?: string; // Backward compatibility alias
  lastUpdated?: string;
  lastLogin?: string;
}

export interface Farm {
  farmId: string; // Immutable, unique
  farmName: string;
  farmLocation: string;
  farmProfileImage?: string;
  farmStatus: 'Active' | 'Inactive';
  createdBy: string;
  createdDate: string;
  lastUpdated?: string;
}

export interface Designation {
  designationId: string;
  designationName: string;
  status: 'Active' | 'Inactive';
  createdBy?: string;
  createdDate: string;
  lastUpdated?: string;
}

export interface DesignationMonthlyOffConfig {
  id: string; // Document ID: matches designationId
  designationId: string;
  designationName: string;
  maxMonthlyOffPerMonth: number;
  status: 'Active' | 'Inactive';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}


export type LeaveCategory = 'Card Leaves' | 'Monthly Off Leaves' | 'Gazetted Leaves' | 'Islamic Holidays' | 'Eid Leaves' | 'Custom';

export type QuotaType = 'Fixed Quota' | 'Unlimited' | 'Periodic Quota' | 'Event-Based' | 'Standard';

export interface LeaveType {
  leaveTypeId: string; // Unique, permanent, immutable ID (e.g. LT-001)
  leaveTypeName: string;
  leaveCode?: string;
  category: LeaveCategory;
  quotaType: QuotaType;
  quotaPeriod?: 'Monthly' | 'Quarterly' | 'Annual' | string; // Configured period for Periodic Quota (e.g. Monthly)
  allowedOccurrences?: number; // Configured allowed occurrences per period (e.g. 1)
  maximumQuota: number; // Configured maximum allowed quota (validation limit for Fixed Quota)
  totalQuota?: number; // Legacy alias preserved for backwards compatibility
  defaultQuota?: number; // Deprecated legacy alias
  maxAllowedPerRequest?: number;
  allowCombinedLeave?: boolean;
  allowCarryForward?: boolean;
  maximumCarryForward?: number; // Configured maximum carry forward limit per Leave Type (e.g. AL max 10)
  minimumServiceDays?: number; // Minimum employee service days required from Joining Date to be eligible
  expiryRule?: string;
  status: 'Active' | 'Inactive';
  displayOrder: number;
  isProtected?: boolean; // Protected / System-managed Leave Type
  accrualType?: 'Annual' | 'MonthlyRecurring' | 'Unlimited'; // Unified accrual model
  monthNumber?: number; // Calendar month: 1 = Jan, 2 = Feb, ..., 7 = Jul, ..., 12 = Dec
  monthToken?: string; // Two-digit string: '01', '02', ..., '07', ..., '12'
  fyMonthOrder?: number; // Financial Year order: 1 = July (1st), ..., 6 = December (6th), 7 = January (7th), ..., 12 = June (12th)
  createdBy?: string;
  createdDate: string;
  lastUpdated?: string;
  lastUpdatedBy?: string;
}

export type PayrollStatus = 'Permanent' | 'Casual' | 'Daily Wager';

export interface Employee {
  docId?: string; // Actual Firestore document ID when distinct from employeeId
  employeeId: string; // Required, immutable, unique
  employeeName: string;
  fatherName?: string; // Optional Father Name
  designation: string;
  farm: string; // Farm ID
  farmId?: string; // Legacy compatibility alias
  joiningDate: string; // YYYY-MM-DD
  dateOfBirth?: string; // Optional YYYY-MM-DD
  dailyWagesHireDate?: string; // Optional YYYY-MM-DD
  payrollStatus?: PayrollStatus; // Authoritative Payroll Status: Permanent | Casual | Daily Wager
  transferDate?: string; // Optional YYYY-MM-DD (Official effective date of farm transfer, NULL for new employees)
  onSiteAttendanceDate?: string; // Optional YYYY-MM-DD (Date from which attendance becomes effective at farm)
  lastTransferDate?: string; // Optional YYYY-MM-DD (Preserved for backward compatibility)
  cnicNumber?: string; // Optional CNIC Number (Field 9)
  cnicExpiryDate?: string; // Optional CNIC Expiry Date (Field 10)
  location?: string; // Optional Location (Field 11)
  mobileNumber?: string; // Optional Mobile Number (Field 12)
  province?: string; // Optional Province (Historical field preserved)
  provinceRegion?: string; // Optional Province/Region (Preserved for backward compatibility)
  district?: string; // Optional District (Historical field preserved)
  cityArea?: string; // Optional City/Area (Historical field preserved)
  employmentType?: string; // Historical field preserved for backward compatibility
  employmentStatus?: EmployeeStatus; // Preserved for backward compatibility, synchronized with employeeStatus
  employeeStatus: EmployeeStatus; // Authoritative employment status: Active | Inactive
  dutyStatus?: DutyStatus; // Authoritative duty/leave status: Present / On Duty | On Leave | Overdue
  createdDate: string;
  lastUpdated?: string;
  // Centralized Employee Leave / Quota Setup eligibility fields
  monthlyOffEligible?: boolean;
  monthlyOffEffectiveDate?: string;
  monthlyOffNotes?: string;
  gazettedEligible?: boolean;
  gazettedNotes?: string;
  islamicEligible?: boolean;
  islamicNotes?: string;
}

export interface LeaveBalance {
  id?: string; // employeeId_leaveTypeId
  employeeId: string;
  leaveTypeId: string;
  totalQuota: number;
  used: number;
  remaining: number;
}

export type ReliefStatus = 'Relief Required' | 'Relief Arranged' | 'Relief Not Required';
export type SanctionStatus = 'Sanctioned' | 'Pending' | 'Rejected' | 'Cancelled';

export interface ChildLeaveDetail {
  leaveTypeId: string;
  leaveTypeName: string;
  days: number;
  previousBalance: number | string;
  deductedDays: number;
  remainingBalance?: number | string;
  consumedEntitlements?: string[];
  category?: string;
  financialYearId?: string;
  monthYearLabel?: string;
  eventName?: string;
  eventId?: string;
  hijriYear?: string;
  holidayKey?: string;
  eventDate?: string;
  hijriDate?: string;
  gregorianDate?: string;
  isCarriedForward?: boolean;
  sourceFinancialYearId?: string;
}

export interface SelectedLeaveTypeAllocation {
  leaveTypeId: string;
  leaveTypeName: string;
  days: number;
  previousBalance?: number | string;
  deductedDays?: number;
  remainingBalance?: number | string;
  consumedEntitlements?: string[]; // e.g. ["2026-07", "2026-08"] for Monthly Off
  category?: string;
  financialYearId?: string;
  monthYearLabel?: string;
  eventName?: string;
  eventId?: string;
  hijriYear?: string;
  holidayKey?: string;
  eventDate?: string;
  hijriDate?: string;
  gregorianDate?: string;
  isCarriedForward?: boolean;
  sourceFinancialYearId?: string;
}

export interface LeaveForfeitureRecord {
  id: string; // `${employeeId}_${opportunityId}`
  employeeId: string;
  employeeName: string;
  farmId: string;
  category: 'Monthly Off Leaves' | 'Gazetted Leaves' | 'Islamic Holidays';
  opportunityId: string; // e.g. '2026-07', 'FY-2026-27_LT-019', 'FY-2026-27_EID_UL_FITR'
  leaveTypeId?: string;
  leaveTypeName: string;
  financialYearId: string;
  eventDateOrMonth?: string;
  forfeitedDate: string;
  forfeitedBy: string;
  status: 'Forfeited';
  remarks?: string;
}

export interface LeaveEncashmentRecord {
  id: string; // `${employeeId}_${financialYearId}` or legacy `${employeeId}_${financialYearId}_${leaveTypeId}`
  recordId?: string;
  employeeId: string;
  employeeName: string;
  employeeRecordCreatedDate?: string;
  farm?: string;
  farmId: string;
  designation?: string;
  leaveTypeId: string;
  leaveTypeCode?: string;
  leaveTypeName: string;
  financialYearId: string;
  financialYearName?: string;
  encashedDays?: number;
  annualLeaveEncash?: number;
  status: 'Encashed' | 'Cancelled';
  encashedDate: string;
  encashedBy: string;
  cancelledDate?: string;
  cancelledBy?: string;
  remarks?: string;
  lastUpdated?: string;
  createdDate?: string;
  createdBy?: string;
  createdById?: string;
}

export type AnnualLeaveEncashmentRecord = LeaveEncashmentRecord;


export interface LeaveRecord {
  leaveId: string;
  employeeId: string;
  employeeName: string;
  farmId: string;
  designation: string;
  leaveStartDate: string; // YYYY-MM-DD
  leaveEndDate?: string; // YYYY-MM-DD
  expectedReturnDate: string; // YYYY-MM-DD
  actualReturnDate?: string;
  returnFromLastLeaveDate?: string; // Date of return from the previous leave
  bookNo?: string;
  serialNo?: string;
  totalLeaveDays: number;
  selectedLeaveTypes: SelectedLeaveTypeAllocation[];
  relief?: ReliefStatus;
  sanctioned?: SanctionStatus;
  status: LeaveRecordStatus;
  remarks?: string;
  createdBy: string;
  createdDate: string;
  transactionTime?: string;
}

export interface LeaveExtension {
  extensionId: string;
  leaveId: string;
  employeeId: string;
  employeeName: string;
  farmId?: string;
  extensionStartDate: string;
  extensionLeaveTypes: SelectedLeaveTypeAllocation[];
  extensionDays: number;
  totalExtensionDays: number;
  previousExpectedReturnDate: string;
  newExpectedReturnDate: string;
  extensionRemarks?: string;
  createdBy: string;
  createdDate: string;
}

export interface LeaveClosure {
  returnId: string;
  leaveId: string;
  employeeId: string;
  farmId?: string;
  leaveStartDate: string;
  expectedReturnDate: string;
  actualReturnDate: string;
  returnStatus: ReturnStatus;
  overdueDays: number;
  unusedDaysRestored: number;
  restoredEntitlements?: string[]; // e.g. ["2026-08"] for restored Monthly Off tokens
  closedBy: string;
  closureDate: string;
  remarks?: string;
}

export interface CombinedLeaveTransaction {
  leaveId: string; // e.g. LV-2026-000125 (ONE Leave ID per combined transaction)
  employeeId: string;
  employeeName: string;
  farm: string;
  designation: string;
  leaveStartDate: string;
  leaveEndDate: string;
  expectedReturnDate: string;
  actualReturnDate?: string;
  returnFromLastLeaveDate?: string;
  bookNo?: string;
  serialNo?: string;
  totalLeaveDays: number;
  leaveTypes: ChildLeaveDetail[];
  relief?: ReliefStatus;
  sanctioned?: SanctionStatus;
  status: LeaveRecordStatus | 'Extended' | 'Cancelled';
  assignedBy: string;
  transactionDate: string; // YYYY-MM-DD
  transactionTime: string; // HH:mm:ss
  createdDate: string;
  remarks?: string;
  extensionDetails?: {
    extensionId: string;
    extensionDays: number;
    newEndDate: string;
    remarks?: string;
    extendedDate?: string;
  }[];
  returnDetails?: {
    returnId: string;
    actualReturnDate: string;
    returnStatus: string;
    restoredDays: number;
    overdueDays?: number;
    remarks?: string;
    closedDate?: string;
  };
}

export interface FarmTransferRecord {
  transferId: string;
  employeeId: string;
  employeeName: string;
  previousFarmId: string;
  newFarmId: string;
  previousDesignation: string;
  newDesignation: string;
  transferDate: string; // Official Transfer Date
  onSiteAttendanceDate?: string; // Effective On-site Attendance Date
  transferRemarks?: string;
  transferredBy: string;
  createdDate: string;
}

export interface GazettedHolidayEvent {
  eventId: string;
  leaveTypeId: string;
  eventName: string;
  year: number;
  eventDate: string;
  category: string;
  status: 'Active' | 'Inactive';
  financialYearId?: string;
  createdBy?: string;
  createdDate: string;
  lastUpdated?: string;
}

export type IslamicHolidayKey = 'MUHARRAM' | 'RABI_UL_AWWAL' | 'EID_UL_FITR' | 'EID_UL_ADHA' | string;

export interface IslamicHolidayEvent {
  eventId: string; // ${financialYearId}_${holidayKey}
  financialYearId: string;
  hijriYear?: string; // e.g. "1448 AH" or "1447 AH"
  holidayKey: IslamicHolidayKey;
  eventName: string;
  category: 'Islamic Holidays';
  declaredDays: number;
  approvedDays?: number; // Configured approved days for this Financial Year
  eventDates: string[]; // Individual dates matching approved days
  hijriDates?: string[]; // Corresponding Hijri date descriptions
  gregorianDates?: string[]; // Corresponding Gregorian YYYY-MM-DD dates
  startDate: string;
  endDate: string;
  status: 'Active' | 'Inactive';
  relatedLeaveTypeId?: string;
  createdBy?: string;
  createdDate: string;
  lastUpdated?: string;
  lastUpdatedBy?: string;
}

export interface WebsiteSystemSettings {
  companyName: string;
  websiteTitle: string;
  companyLogo?: string;
  mainPageImages?: string[];
  mainPageInformation?: string;
  developerName: string;
  developerWhatsApp?: string;
  developerEmail?: string;
  lastUpdatedBy?: string;
  lastUpdated?: string;
  comFormula?: string;
}

export type FinancialYearStatus = 'Upcoming' | 'Current' | 'Closed';

export type FinancialYearChronologicalStatus = 'Previous' | 'Current' | 'Upcoming';

export interface FinancialYear {
  id: string; // e.g. FY-2026-27
  yearName: string; // e.g. FY 2026–27
  startDate: string; // YYYY-MM-DD e.g. 2026-07-01
  endDate: string; // YYYY-MM-DD e.g. 2027-06-30
  status: FinancialYearStatus;
  isDefault?: boolean;
  notes?: string;
  createdBy: string;
  createdDate: string;
  closedDate?: string;
  closedBy?: string;
  lastUpdated?: string;
}

export interface EmployeeQuotaSetup {
  id: string; // ${employeeId}_${financialYearId}
  employeeId: string;
  employeeName: string;
  farmId: string;
  designation: string;
  financialYearId: string;
  isCompleted: boolean;
  basicQuotas: Record<string, number>; // leaveTypeId -> quota days
  monthlyOffMonths: string[]; // e.g. ['2026-07', '2026-08', ...]
  monthlyOffLeaveTypeIds?: string[]; // Authoritative LeaveType IDs e.g. ['LT-MO-JUL', 'LT-MO-AUG']
  gazettedHolidayIds: string[]; // leaveTypeIds
  islamicHolidays: Record<string, { selected: boolean; days: number }>; // leaveTypeId -> { selected: boolean, days: number }
  totalEntitlementDays: number;
  status: 'Completed' | 'Pending';
  createdDate: string;
  createdBy: string;
  lastUpdated: string;
  lastUpdatedBy?: string;
}

export interface EmployeeQuota {
  id: string; // ${employeeId}_${financialYearId}_${leaveTypeId}
  employeeId: string;
  employeeName: string;
  farmId: string;
  designation: string;
  financialYearId: string;
  financialYearName: string;
  leaveTypeId: string;
  leaveTypeName: string;
  category: LeaveCategory;
  quotaType: QuotaType;
  originalQuota: number;
  adjustments: number;
  revisedQuota: number; // originalQuota + adjustments
  carryForward: number;
  used: number; // actual used days from leave records
  encashed?: number; // actual encashed AL days
  remaining: number; // revisedQuota + carryForward - used (- encashed)
  closingBalance?: number;
  expiredAmount?: number;
  isClosed?: boolean;
  createdDate: string;
  createdBy: string;
  lastUpdated?: string;
  lastUpdatedBy?: string;
}

export interface QuotaAdjustment {
  adjustmentId: string;
  employeeId: string;
  employeeName: string;
  farmId: string;
  financialYearId: string;
  financialYearName?: string;
  leaveTypeId: string;
  leaveTypeName: string;
  previousQuota: number;
  adjustmentQuantity: number; // +/- number
  newQuota: number;
  reason: string;
  adjustmentDate: string;
  changedBy: string;
  createdDate: string;
}

export interface CarryForwardRecord {
  id: string; // ${employeeId}_${leaveTypeId}_${prevFinancialYearId}_${newFinancialYearId}
  employeeId: string;
  employeeName: string;
  farmId: string;
  designation?: string;
  leaveTypeId: string;
  leaveTypeName: string;
  previousFinancialYearId: string;
  newFinancialYearId: string;
  closingBalance: number;
  carryForwardAllowed: boolean;
  maximumCarryForward: number;
  eligibleCarryForward: number;
  actualCarryForward: number;
  nonCarriedExpired: number;
  processingDate: string;
  processedBy: string;
  status: 'Pending' | 'Completed' | 'Rejected';
  remarks?: string;
}

export type MainNavModule =
  | 'Dashboard'
  | 'Leave Management'
  | 'Quota Management'
  | 'Annual Leave Encashment'
  | 'Leave Types'
  | 'Employee Management'
  | 'Employee Transfer'
  | 'Designations'
  | 'Attendance Management'
  | 'Farm Management'
  | 'User Management'
  | 'User Settings'
  | 'Calculators'
  | 'Website Settings'
  | 'Backup & Restore';


export type ManualAttendanceStatus = 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT';

export type DailyAttendanceStatus =
  | 'P' // Present (Dark Green)
  | 'A' // Absent (Red)
  | 'OD' // Out Duty (Light Green)
  | 'TRF' // Transferred (Teal)
  | 'RES' // Resigned (Deep Orange)
  | 'LFT' // Left (Deep Grey)
  | 'AL' // Annual Leave (Yellow)
  | 'CL' // Casual Leave (Orange)
  | 'SL' // Sick Leave (Sky Blue)
  | 'LWP' // Leave Without Pay (Gray)
  | 'MO' // Monthly Off (Pink)
  | 'GL' // Gazetted Leave (Brown) or Islamic Holiday (Purple)
  | 'Before Joining' // Dates before employee joining date
  | ''; // Blank / Unrecorded

export type AttendanceFinalizeStatus = 'Pending Finalization' | 'Finalized' | 'Unfinalized';

export interface MonthlyAttendanceSummary {
  absent: number;
  p: number;
  od: number;
  al: number;
  cl: number;
  sl: number;
  mo: number;
  gl: number;
  lwp: number;
  workingDays: number;
  daysWorked: number;
  com: number;
}

export interface AttendanceRecord {
  id: string; // ${employeeId}_${financialYearId}_${month}
  employeeId: string;
  employeeName: string;
  farmId: string;
  designation: string;
  financialYearId: string;
  month: string; // e.g. "October"
  monthNumber: number; // 1-12 (e.g. 10 for October)
  year: number; // calendar year (e.g. 2026)
  status: AttendanceFinalizeStatus;
  // Manual attendance marking for dates (YYYY-MM-DD): 'P' | 'A' | 'OD' | 'TRF' | 'RES' | 'LFT'
  manualAttendance: Record<string, ManualAttendanceStatus | string>;
  monthlySummary?: MonthlyAttendanceSummary;
  createdDate: string;
  createdBy: string;
  lastModified: string;
  lastModifiedBy?: string;
  finalizedDate?: string;
  finalizedBy?: string;
}

export interface CalendarCardColorConfig {
  key: string; // e.g. 'P', 'A', 'OD', 'TRF', 'RES', 'LFT', 'AL', 'CL', 'SL', 'LWP', 'MO', 'GL_GAZETTED', 'GL_ISLAMIC'
  code: string; // Attendance code: 'P', 'A', 'OD', 'TRF', 'RES', 'LFT', 'AL', 'CL', 'SL', 'LWP', 'MO', 'GL'
  description: string; // Full description: 'Present', 'Absent', 'Out Duty', 'Transferred', 'Resigned', 'Left', 'Annual Leave', 'Casual Leave', 'Sick Leave', 'Leave Without Pay', 'Monthly', 'Gazetted', 'Islamic'
  bgColor: string; // Background hex color
  textColor: string; // Text hex color
  borderColor: string; // Border hex color
}

export type AttendanceCalendarColors = Record<string, CalendarCardColorConfig>;

export interface AttendanceSettingsConfig {
  id?: string;
  compensatoryOffRules?: Record<string, any>; // Reserved / empty for now
  monthlyOffRules?: Record<string, any>; // Reserved / empty for now
  calendarCardColors: AttendanceCalendarColors;
  lastUpdated?: string;
  lastUpdatedBy?: string;
}

