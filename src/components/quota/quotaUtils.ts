import * as XLSX from 'xlsx';
import { FinancialYear, EmployeeQuota, LeaveRecord, LeaveType, Employee } from '../../types';

export const getFinancialYearFromDate = (dateStr: string): string => {
  if (!dateStr) return 'FY-2026-27';
  const d = new Date(dateStr);
  const year = d.getFullYear();
  const month = d.getMonth() + 1; // 1-12
  if (month >= 7) {
    const nextYearShort = String(year + 1).slice(-2);
    return `FY-${year}-${nextYearShort}`;
  } else {
    const yearShort = String(year).slice(-2);
    return `FY-${year - 1}-${yearShort}`;
  }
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
  leaveRecords: LeaveRecord[]
): number => {
  let usedDays = 0;
  const start = fyStartDate || '2026-07-01';
  const end = fyEndDate || '2027-06-30';

  for (const rec of leaveRecords) {
    if (rec.employeeId !== employeeId) continue;
    // Exclude cancelled/deleted records
    const status = rec.status as string;
    if (status === 'Cancelled' || status === 'Rejected') continue;

    // Check if leave starts in this FY
    if (rec.leaveStartDate >= start && rec.leaveStartDate <= end) {
      if (rec.selectedLeaveTypes) {
        for (const slt of rec.selectedLeaveTypes) {
          if (slt.leaveTypeId === leaveTypeId && slt.days > 0) {
            usedDays += Number(slt.days || 0);
          }
        }
      }
    }
  }

  return usedDays;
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
