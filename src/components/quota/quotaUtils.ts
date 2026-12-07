import * as XLSX from 'xlsx';
import { FinancialYear, EmployeeQuota, LeaveRecord, LeaveType, Employee } from '../../types';
import {
  getFinancialYearFromDate as baseGetFY,
  getFinancialYearDateRange,
  getFinancialYearChronologicalStatus,
  findOverlappingFinancialYear,
  calculateAuthoritativeLeaveUsage,
} from '../../utils/leaveCalculations';
import { parseDateToISO, MONTH_NAMES_FULL } from '../../utils/dateUtils';

export const getFinancialYearFromDate = baseGetFY;
export { getFinancialYearChronologicalStatus, findOverlappingFinancialYear };

export interface JoiningDateFYValidationDetails {
  joiningDateDisplay: string;
  selectedFYLabel: string;
  eligibleFromFYLabel: string;
  reason: string;
  instruction: string;
}

export interface JoiningDateFYValidationResult {
  allowed: boolean;
  joiningFYId: string;
  selectedFYLabel: string;
  eligibleFromFYLabel: string;
  joiningDateDisplay: string;
  warningTitle?: string;
  warningMessage?: string;
  joiningDetails?: JoiningDateFYValidationDetails;
}

export const formatFYDisplayLabel = (
  fyId: string,
  financialYears: FinancialYear[] = []
): string => {
  const matched = financialYears.find((f) => f.id === fyId);
  if (matched?.yearName) {
    return matched.yearName;
  }
  return fyId.replace(/^FY-(\d{4})-(\d{2})$/, 'FY $1-$2');
};

export const formatJoiningDateLong = (dateStr: string): string => {
  const iso = parseDateToISO(dateStr);
  if (!iso) return dateStr;
  const [year, monthStr, day] = iso.split('-');
  const monthIdx = parseInt(monthStr, 10) - 1;
  const monthName = MONTH_NAMES_FULL[monthIdx] || monthStr;
  return `${day} ${monthName} ${year}`;
};

export const validateEmployeeJoiningDateForFY = (
  joiningDateStr: string,
  selectedFYId: string,
  financialYears: FinancialYear[] = []
): JoiningDateFYValidationResult => {
  const joiningIso = parseDateToISO(joiningDateStr);
  const selectedFYObj = financialYears.find((f) => f.id === selectedFYId);
  const selectedFYRange = getFinancialYearDateRange(selectedFYObj || selectedFYId);
  const selectedFYLabel = formatFYDisplayLabel(selectedFYId, financialYears);

  if (!joiningIso) {
    return {
      allowed: false,
      joiningFYId: '',
      selectedFYLabel,
      eligibleFromFYLabel: '',
      joiningDateDisplay: joiningDateStr,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage:
        "Quota setup cannot be performed because the employee's Date of Joining is missing or invalid.",
    };
  }

  // 1. Identify the Financial Year in which the employee's actual Date of Joining falls.
  const matchedJoiningFY = financialYears.find(
    (fy) => fy.startDate && fy.endDate && joiningIso >= fy.startDate && joiningIso <= fy.endDate
  );
  const joiningFYId = matchedJoiningFY?.id || baseGetFY(joiningIso);
  const joiningFYRange = getFinancialYearDateRange(matchedJoiningFY || joiningFYId);

  const eligibleFromFYLabel = formatFYDisplayLabel(joiningFYId, financialYears);
  const joiningDateDisplay = formatJoiningDateLong(joiningIso);

  // 2. Allow quota setup for the joining Financial Year and every subsequent Financial Year.
  // 3. Block quota setup only if the selected Financial Year is strictly earlier than the joining Financial Year.
  if (selectedFYRange.startDate < joiningFYRange.startDate) {
    const reason = `The employee's Date of Joining falls within ${eligibleFromFYLabel}. Therefore, quota setup is permitted from ${eligibleFromFYLabel} onwards but is not permitted for any earlier Financial Year.`;
    const instruction = `Please select ${eligibleFromFYLabel} or a subsequent eligible Financial Year to continue.`;

    return {
      allowed: false,
      joiningFYId,
      selectedFYLabel,
      eligibleFromFYLabel,
      joiningDateDisplay,
      warningTitle: 'Quota Setup Not Allowed',
      warningMessage: `${reason} ${instruction}`,
      joiningDetails: {
        joiningDateDisplay,
        selectedFYLabel,
        eligibleFromFYLabel,
        reason,
        instruction,
      },
    };
  }

  return {
    allowed: true,
    joiningFYId,
    selectedFYLabel,
    eligibleFromFYLabel,
    joiningDateDisplay,
  };
};

export const INITIAL_DEFAULT_FINANCIAL_YEARS: FinancialYear[] = [
  {
    id: 'FY-2025-26',
    yearName: 'FY 2025–26',
    startDate: '2025-07-01',
    endDate: '2026-06-30',
    status: 'Closed',
    notes: 'Prior Financial Year (Historical)',
    createdBy: 'System Default',
    createdDate: '2025-07-01T00:00:00.000Z',
    closedDate: '2026-06-30T23:59:59.000Z',
    closedBy: 'Production Manager',
  },
  {
    id: 'FY-2026-27',
    yearName: 'FY 2026–27',
    startDate: '2026-07-01',
    endDate: '2027-06-30',
    status: 'Current',
    isDefault: true,
    notes: 'Current Active Financial Year for K&N GP Poultry Farms',
    createdBy: 'System Default',
    createdDate: '2026-07-01T00:00:00.000Z',
  },
  {
    id: 'FY-2027-28',
    yearName: 'FY 2027–28',
    startDate: '2027-07-01',
    endDate: '2028-06-30',
    status: 'Upcoming',
    notes: 'Next Upcoming Financial Year',
    createdBy: 'System Default',
    createdDate: '2026-07-01T00:00:00.000Z',
  },
];

export const calculateUsedLeaveInYear = (
  employeeId: string,
  leaveTypeId: string,
  fyStartDate: string,
  fyEndDate: string,
  leaveRecords: LeaveRecord[],
  extensions: any[] = [],
  closures: any[] = []
): number => {
  const usage = calculateAuthoritativeLeaveUsage({
    employeeId,
    leaveTypeId,
    fyStartDate,
    fyEndDate,
    leaveRecords,
    extensions,
    closures,
  });
  return usage.netUsedDays;
};

export const exportToExcel = (data: Record<string, any>[], sheetName: string, fileName: string) => {
  if (data.length === 0) return;
  const worksheet = XLSX.utils.json_to_sheet(data);
  const max_widths = Object.keys(data[0] || {}).map((key) => {
    let max = key.length;
    data.forEach((row: any) => {
      const val = String(row[key] ?? '');
      if (val.length > max) max = val.length;
    });
    return { wch: Math.min(Math.max(max + 2, 10), 45) };
  });
  worksheet['!cols'] = max_widths;

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  XLSX.writeFile(workbook, `${fileName}.xlsx`);
};
