import * as XLSX from 'xlsx';
import { FinancialYear, EmployeeQuota, LeaveRecord, LeaveType, Employee } from '../../types';
import {
  getFinancialYearFromDate as baseGetFY,
  getFinancialYearChronologicalStatus,
  findOverlappingFinancialYear,
  calculateAuthoritativeLeaveUsage,
} from '../../utils/leaveCalculations';

export const getFinancialYearFromDate = baseGetFY;
export { getFinancialYearChronologicalStatus, findOverlappingFinancialYear };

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
