import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { AttendanceRecord, Farm } from '../types';
import { parseDateToISO } from './dateUtils';
import {
  FY_MONTHS,
  getCalendarYearForMonth,
  normalizeAttendanceFarmId,
} from './attendanceUtils';

export interface ParsedTransferDateInfo {
  isoDate: string;
  year: number;
  monthNumber: number;
  monthName: string;
  dayOfMonth: number;
  isFirstDayOfMonth: boolean;
}

export type TransferAttendanceValidationReason =
  | 'FIRST_DAY_SKIPPED'
  | 'MATCHING_ATTENDANCE_FOUND'
  | 'ATTENDANCE_MISSING'
  | 'INVALID_DATE';

export interface TransferAttendanceValidationResult {
  allowed: boolean;
  skipped: boolean;
  reason: TransferAttendanceValidationReason;
  period: ParsedTransferDateInfo | null;
  matchingRecord: AttendanceRecord | null;
}

/**
 * Extracts calendar year, month number (1-12), full English month name (matching FY_MONTHS),
 * and day of month directly from the user-selected Transfer Date (never from system clock).
 */
export function extractTransferDatePeriod(
  transferDateInput: string | Date | null | undefined
): ParsedTransferDateInfo | null {
  const isoDate = parseDateToISO(transferDateInput);
  if (!isoDate) return null;

  const parts = isoDate.split('-');
  if (parts.length !== 3) return null;

  const year = parseInt(parts[0], 10);
  const monthNumber = parseInt(parts[1], 10);
  const dayOfMonth = parseInt(parts[2], 10);

  if (
    Number.isNaN(year) ||
    Number.isNaN(monthNumber) ||
    Number.isNaN(dayOfMonth) ||
    monthNumber < 1 ||
    monthNumber > 12 ||
    dayOfMonth < 1 ||
    dayOfMonth > 31
  ) {
    return null;
  }

  // Verify calendar validity (e.g., reject Feb 30 or Apr 31)
  const checkDate = new Date(year, monthNumber - 1, dayOfMonth);
  if (
    checkDate.getFullYear() !== year ||
    checkDate.getMonth() !== monthNumber - 1 ||
    checkDate.getDate() !== dayOfMonth
  ) {
    return null;
  }

  const fyMonth = FY_MONTHS.find((m) => m.monthNumber === monthNumber);
  if (!fyMonth) return null;

  return {
    isoDate,
    year,
    monthNumber,
    monthName: fyMonth.monthName,
    dayOfMonth,
    isFirstDayOfMonth: dayOfMonth === 1,
  };
}

/**
 * Determines whether Monthly Attendance Validation is required for a selected Transfer Date.
 * First-Day Transfer Exception: transfers on the 1st of any month skip attendance validation.
 */
export function shouldRequireMonthlyAttendanceForTransfer(
  transferDateInput: string | Date | null | undefined
): { required: boolean; period: ParsedTransferDateInfo | null } {
  const period = extractTransferDatePeriod(transferDateInput);
  if (!period) {
    return { required: false, period: null };
  }
  return {
    required: !period.isFirstDayOfMonth,
    period,
  };
}

/**
 * Matches an existing AttendanceRecord from the `AttendanceRecords` collection against:
 * - employeeId
 * - employee's current (old) farmId
 * - Transfer Date's month (monthNumber / month)
 * - Transfer Date's calendar year (year / financialYearId)
 */
export function findMatchingMonthlyAttendanceRecord(
  records: AttendanceRecord[],
  params: {
    employeeId: string;
    oldFarmId: string;
    monthNumber: number;
    monthName: string;
    year: number;
    farms?: Array<Pick<Farm, 'farmId'>>;
  }
): AttendanceRecord | null {
  const targetEmpLower = String(params.employeeId || '').trim().toLowerCase();
  const targetOldFarmCanonical = normalizeAttendanceFarmId(params.oldFarmId, params.farms);
  const targetOldFarmLower = targetOldFarmCanonical.toLowerCase();

  if (
    !targetEmpLower ||
    !targetOldFarmLower ||
    !params.monthNumber ||
    !params.year
  ) {
    return null;
  }

  for (const rec of records || []) {
    if (!rec) continue;

    // 1. Match Employee ID
    const recEmpLower = String(rec.employeeId || '').trim().toLowerCase();
    if (!recEmpLower || recEmpLower !== targetEmpLower) continue;

    // 2. Match Employee's Current (Old) Farm ID
    const recFarmLower = normalizeAttendanceFarmId(rec.farmId, params.farms).toLowerCase();
    if (!recFarmLower || recFarmLower !== targetOldFarmLower) continue;

    // 3. Match Attendance Month (supports both `monthNumber` and `month` fields)
    const monthFromName = FY_MONTHS.find(
      (m) => m.monthName.toLowerCase() === String(rec.month || '').trim().toLowerCase()
    )?.monthNumber;
    const recMonthNum =
      typeof rec.monthNumber === 'number' && rec.monthNumber >= 1 && rec.monthNumber <= 12
        ? rec.monthNumber
        : monthFromName;
    if (recMonthNum !== params.monthNumber) continue;

    // 4. Match Attendance Calendar Year (supports explicit `year` or derives from `financialYearId`)
    const recYear =
      typeof rec.year === 'number' && !Number.isNaN(rec.year)
        ? rec.year
        : rec.financialYearId
        ? getCalendarYearForMonth(rec.financialYearId, recMonthNum)
        : undefined;
    if (recYear !== params.year) continue;

    return rec;
  }

  return null;
}

/**
 * Fetches an employee's attendance records from the existing `AttendanceRecords` Firestore
 * collection using the single-field `employeeId` index pattern used by AttendanceManagement.
 */
export async function fetchEmployeeAttendanceRecordsFromFirestore(
  employeeId: string
): Promise<AttendanceRecord[]> {
  const empAttSnap = await getDocs(
    query(collection(db, 'AttendanceRecords'), where('employeeId', '==', employeeId))
  );
  return empAttSnap.docs.map((d) => ({
    ...(d.data() as AttendanceRecord),
    id: (d.data() as AttendanceRecord).id || d.id,
  }));
}

/**
 * Validates whether an employee transfer is permitted under the Monthly Attendance Validation rules:
 * - 1st day of month -> skips validation and returns allowed: true
 * - Any other day of month -> requires matching `AttendanceRecords` document for
 *   (employeeId, oldFarmId, transferDate month, transferDate year).
 */
export async function validateEmployeeTransferMonthlyAttendance(params: {
  employeeId: string;
  oldFarmId: string;
  transferDate: string;
  farms?: Array<Pick<Farm, 'farmId'>>;
  fetchEmployeeAttendanceRecords?: (employeeId: string) => Promise<AttendanceRecord[]>;
}): Promise<TransferAttendanceValidationResult> {
  const { required, period } = shouldRequireMonthlyAttendanceForTransfer(params.transferDate);

  if (!period) {
    return {
      allowed: false,
      skipped: false,
      reason: 'INVALID_DATE',
      period: null,
      matchingRecord: null,
    };
  }

  if (!required) {
    return {
      allowed: true,
      skipped: true,
      reason: 'FIRST_DAY_SKIPPED',
      period,
      matchingRecord: null,
    };
  }

  const fetcher =
    params.fetchEmployeeAttendanceRecords || fetchEmployeeAttendanceRecordsFromFirestore;
  const records = await fetcher(params.employeeId);

  const matchingRecord = findMatchingMonthlyAttendanceRecord(records, {
    employeeId: params.employeeId,
    oldFarmId: params.oldFarmId,
    monthNumber: period.monthNumber,
    monthName: period.monthName,
    year: period.year,
    farms: params.farms,
  });

  if (!matchingRecord) {
    return {
      allowed: false,
      skipped: false,
      reason: 'ATTENDANCE_MISSING',
      period,
      matchingRecord: null,
    };
  }

  return {
    allowed: true,
    skipped: false,
    reason: 'MATCHING_ATTENDANCE_FOUND',
    period,
    matchingRecord,
  };
}
