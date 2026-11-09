import React, { useState, useMemo } from 'react';
import { Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import { formatDate, parseDateToISO, getRecordActualLeaveEndDate, getNextCalendarDay } from '../../utils/dateUtils';
import { isEmployeeActive, calculateOverdueDays } from '../../utils/employeeStatusUtils';
import {
  UserCheck,
  Search,
  Filter,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

interface DutyStatusSubmoduleProps {
  employees: Employee[];
  farms: Farm[];
  leaveRecords: LeaveRecord[];
  allClosures: LeaveClosure[];
  allExtensions?: LeaveExtension[];
  leaveTypes: LeaveType[];
  isPM: boolean;
  isGuest?: boolean;
  userFarmId: string;
}

export interface EmployeeDutyRow {
  employee: Employee;
  employeeId: string;
  employeeName: string;
  designation: string;
  farmId: string;
  farmName: string;

  // Duty Status: 'On Duty' | 'On Leave'
  dutyStatus: 'On Duty' | 'On Leave';

  // On Duty Fields (Columns 4 & 5)
  lastReturnDateIso: string;
  daysOnDuty: number | null;

  // On Leave Fields (Columns 6, 7, 8, 9)
  totalLeaveDays: number | null;
  leaveStatus: 'Active' | 'Scheduled' | 'Overdue' | null;
  expectedReturnDateIso: string;
  daysValue: number | null; // Remaining days (Green) if Active, Overdue days (Red) if Overdue, null if Scheduled or On Duty

  // Supporting raw leave record reference
  relevantLeaveRecord?: LeaveRecord;
}

type SortField =
  | 'employee'
  | 'farm'
  | 'dutyStatus'
  | 'lastReturnDate'
  | 'daysOnDuty'
  | 'totalLeaveDays'
  | 'leaveStatus'
  | 'expectedReturnDate'
  | 'days';

export const DutyStatusSubmodule: React.FC<DutyStatusSubmoduleProps> = ({
  employees,
  farms,
  leaveRecords,
  allClosures,
  allExtensions = [],
  leaveTypes,
  isPM,
  isGuest,
  userFarmId,
}) => {
  // Current ISO date (Asia/Karachi local date standard in system)
  const todayIso = useMemo(() => {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }, []);

  // 1. Filters state
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [designationFilter, setDesignationFilter] = useState('ALL');
  const [dutyStatusFilter, setDutyStatusFilter] = useState<'ALL' | 'On Duty' | 'On Leave'>('ALL');
  const [leaveStatusFilter, setLeaveStatusFilter] = useState<'ALL' | 'Active' | 'Scheduled' | 'Overdue'>('ALL');
  const [minDaysOnDuty, setMinDaysOnDuty] = useState<string>('');

  // 2. Sorting state (Default sorting: expectedReturnDate with nearest date first)
  const [sortField, setSortField] = useState<SortField>('expectedReturnDate');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  // 3. Pagination state
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 100;

  // Farm Map for quick lookup
  const farmMap = useMemo(() => {
    const map = new Map<string, string>();
    farms.forEach((f) => map.set(f.farmId, f.farmName));
    return map;
  }, [farms]);

  // Distinct Designations for filter dropdown
  const designationOptions = useMemo(() => {
    const set = new Set<string>();
    employees.forEach((e) => {
      if (e.designation && e.designation.trim()) {
        set.add(e.designation.trim());
      }
    });
    return Array.from(set).sort();
  }, [employees]);

  // Closures Map for fast lookup by leaveId
  const closureMap = useMemo(() => {
    const map = new Map<string, LeaveClosure>();
    allClosures.forEach((c) => {
      if (c && c.leaveId) {
        map.set(c.leaveId, c);
      }
    });
    return map;
  }, [allClosures]);

  // Process all employees into consolidated EmployeeDutyRow records
  const allEmployeeDutyRows = useMemo<EmployeeDutyRow[]>(() => {
    // Filter active employees matching farm scope
    const scopedEmps = employees.filter((emp) => {
      if (!isEmployeeActive(emp)) return false;
      if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
      return true;
    });

    return scopedEmps.map((emp) => {
      const normEmpId = emp.employeeId.trim().toLowerCase();

      // Find non-cancelled, non-rejected leave records for this employee
      const empRecords = leaveRecords.filter((r) => {
        if (!r || !r.employeeId) return false;
        if (r.employeeId.trim().toLowerCase() !== normEmpId) return false;
        const st = (r.status || '').trim();
        if (st === 'Cancelled' || st === 'Rejected' || st === 'Deleted' || st === 'Voided') return false;
        return true;
      });

      // Find return closures / actual return dates for this employee
      const returnDates: string[] = [];
      allClosures.forEach((c) => {
        if (c && c.employeeId && c.employeeId.trim().toLowerCase() === normEmpId && c.actualReturnDate) {
          const iso = parseDateToISO(c.actualReturnDate) || c.actualReturnDate;
          if (iso) returnDates.push(iso);
        }
      });
      empRecords.forEach((r) => {
        if (r && r.actualReturnDate) {
          const st = (r.status || '').trim();
          if (st === 'Returned' || st === 'Closed') {
            const iso = parseDateToISO(r.actualReturnDate) || r.actualReturnDate;
            if (iso) returnDates.push(iso);
          }
        }
      });

      // Latest actual return date from closures
      returnDates.sort((a, b) => b.localeCompare(a));
      const latestActualReturnIso = returnDates.length > 0 ? returnDates[0] : '';

      // Identify open (unclosed) leave records
      const openRecords = empRecords.filter((r) => {
        const st = (r.status || '').trim();
        if (st === 'Returned' || st === 'Closed') return false;
        if (r.actualReturnDate) return false;
        if (closureMap.has(r.leaveId)) return false;
        return true;
      });

      // Categorize open records into Active, Overdue, Scheduled
      let activeRecord: LeaveRecord | undefined = undefined;
      let overdueRecord: LeaveRecord | undefined = undefined;
      let scheduledRecord: LeaveRecord | undefined = undefined;

      // Sort open records by start date descending
      openRecords.sort((a, b) => {
        const startA = parseDateToISO(a.leaveStartDate) || '';
        const startB = parseDateToISO(b.leaveStartDate) || '';
        return startB.localeCompare(startA);
      });

      for (const rec of openRecords) {
        const startIso = parseDateToISO(rec.leaveStartDate);
        if (!startIso) continue;

        // Resolve leave end date and expected return date
        const endDateIso = getRecordActualLeaveEndDate(rec) || startIso;
        let expReturnIso = rec.expectedReturnDate ? parseDateToISO(rec.expectedReturnDate) : '';
        if (!expReturnIso) {
          expReturnIso = getNextCalendarDay(endDateIso);
        }

        if (startIso <= todayIso) {
          if (todayIso <= expReturnIso && todayIso <= getNextCalendarDay(endDateIso)) {
            // Leave is currently in progress
            if (!activeRecord) activeRecord = rec;
          } else if (todayIso > expReturnIso || todayIso > endDateIso) {
            // Expected return date passed, no closure recorded -> Overdue
            if (!overdueRecord) overdueRecord = rec;
          }
        } else {
          // Leave is in the future -> Scheduled
          if (!scheduledRecord) scheduledRecord = rec;
        }
      }

      // Determine overall Duty Status & Relevant Leave Record
      let dutyStatus: 'On Duty' | 'On Leave' = 'On Duty';
      let leaveStatus: 'Active' | 'Scheduled' | 'Overdue' | null = null;
      let relevantRecord: LeaveRecord | undefined = undefined;

      if (activeRecord) {
        dutyStatus = 'On Leave';
        leaveStatus = 'Active';
        relevantRecord = activeRecord;
      } else if (overdueRecord) {
        dutyStatus = 'On Leave';
        leaveStatus = 'Overdue';
        relevantRecord = overdueRecord;
      } else if (scheduledRecord) {
        // Scheduled leave in future does NOT make employee On Leave currently
        dutyStatus = 'On Duty';
        leaveStatus = 'Scheduled'; // Preserved for scheduled filtering
        relevantRecord = scheduledRecord;
      } else {
        dutyStatus = 'On Duty';
        leaveStatus = null;
        relevantRecord = undefined;
      }

      // Calculate On Duty values (Cols 4 & 5)
      let lastReturnDateIso = '';
      let daysOnDuty: number | null = null;

      if (dutyStatus === 'On Duty') {
        lastReturnDateIso = latestActualReturnIso;
        if (latestActualReturnIso && latestActualReturnIso <= todayIso) {
          const dRet = new Date(latestActualReturnIso + 'T00:00:00Z');
          const dToday = new Date(todayIso + 'T00:00:00Z');
          const diffMs = dToday.getTime() - dRet.getTime();
          const diffDays = Math.floor(diffMs / (1000 * 3600 * 24));
          daysOnDuty = Math.max(0, diffDays + 1); // Inclusive formula: Current Date - Last Return Date + 1
        } else if (emp.joiningDate) {
          const joinIso = parseDateToISO(emp.joiningDate);
          if (joinIso && joinIso <= todayIso) {
            const dJoin = new Date(joinIso + 'T00:00:00Z');
            const dToday = new Date(todayIso + 'T00:00:00Z');
            const diffMs = dToday.getTime() - dJoin.getTime();
            const diffDays = Math.floor(diffMs / (1000 * 3600 * 24));
            daysOnDuty = Math.max(0, diffDays + 1);
          } else {
            daysOnDuty = 0;
          }
        } else {
          daysOnDuty = 0;
        }
      }

      // Calculate On Leave values (Cols 6, 7, 8, 9)
      let totalLeaveDays: number | null = null;
      let expectedReturnDateIso = '';
      let daysValue: number | null = null;

      if (dutyStatus === 'On Leave' && relevantRecord) {
        const startIso = parseDateToISO(relevantRecord.leaveStartDate) || '';
        const endDateIso = getRecordActualLeaveEndDate(relevantRecord) || startIso;
        expectedReturnDateIso = relevantRecord.expectedReturnDate
          ? parseDateToISO(relevantRecord.expectedReturnDate)
          : getNextCalendarDay(endDateIso);

        // Total Leave Days = Leave End Date - Leave Start Date + 1
        if (startIso && endDateIso) {
          const dStart = new Date(startIso + 'T00:00:00Z');
          const dEnd = new Date(endDateIso + 'T00:00:00Z');
          const diffMs = dEnd.getTime() - dStart.getTime();
          totalLeaveDays = Math.max(1, Math.floor(diffMs / (1000 * 3600 * 24)) + 1);
        } else {
          totalLeaveDays = relevantRecord.totalLeaveDays || 1;
        }

        if (leaveStatus === 'Active') {
          // Remaining Leave Days = Leave End Date - Current Date + 1
          if (endDateIso && endDateIso >= todayIso) {
            const dToday = new Date(todayIso + 'T00:00:00Z');
            const dEnd = new Date(endDateIso + 'T00:00:00Z');
            const diffMs = dEnd.getTime() - dToday.getTime();
            daysValue = Math.max(1, Math.floor(diffMs / (1000 * 3600 * 24)) + 1);
          } else {
            daysValue = 1;
          }
        } else if (leaveStatus === 'Overdue') {
          // Overdue Days = Current Date - Expected Return Date
          daysValue = calculateOverdueDays(expectedReturnDateIso || endDateIso, todayIso);
        } else {
          // Scheduled leave
          daysValue = null;
        }
      } else if (dutyStatus === 'On Duty' && scheduledRecord) {
        // Scheduled leave record reference for expected return date sorting/filtering
        expectedReturnDateIso = scheduledRecord.expectedReturnDate
          ? parseDateToISO(scheduledRecord.expectedReturnDate)
          : getNextCalendarDay(getRecordActualLeaveEndDate(scheduledRecord));
      }

      return {
        employee: emp,
        employeeId: emp.employeeId,
        employeeName: emp.employeeName,
        designation: emp.designation || 'Staff',
        farmId: emp.farm,
        farmName: farmMap.get(emp.farm) || emp.farm,
        dutyStatus,
        lastReturnDateIso,
        daysOnDuty,
        totalLeaveDays,
        leaveStatus,
        expectedReturnDateIso,
        daysValue,
        relevantLeaveRecord: relevantRecord,
      };
    });
  }, [employees, leaveRecords, allClosures, isPM, userFarmId, todayIso, farmMap, closureMap]);

  // Apply all 6 Filters
  const filteredRows = useMemo(() => {
    return allEmployeeDutyRows.filter((row) => {
      // Filter 1: Search Staff (Name or ID)
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        const matchName = row.employeeName.toLowerCase().includes(q);
        const matchId = row.employeeId.toLowerCase().includes(q);
        const matchDesig = row.designation.toLowerCase().includes(q);
        if (!matchName && !matchId && !matchDesig) return false;
      }

      // Filter 2: Farm
      if (farmFilter !== 'ALL' && row.farmId !== farmFilter) {
        return false;
      }

      // Filter 3: Designation
      if (designationFilter !== 'ALL' && row.designation !== designationFilter) {
        return false;
      }

      // Filter 4: Duty Status (All, On Duty, On Leave)
      if (dutyStatusFilter !== 'ALL' && row.dutyStatus !== dutyStatusFilter) {
        return false;
      }

      // Filter 5: Leave Status (All, Active, Scheduled, Overdue)
      if (leaveStatusFilter !== 'ALL' && row.leaveStatus !== leaveStatusFilter) {
        return false;
      }

      // Filter 6: Days on Duty (MIN)
      if (minDaysOnDuty !== '') {
        const minVal = parseInt(minDaysOnDuty, 10);
        if (!isNaN(minVal)) {
          if (row.daysOnDuty === null || row.daysOnDuty < minVal) {
            return false;
          }
        }
      }

      return true;
    });
  }, [allEmployeeDutyRows, searchTerm, farmFilter, designationFilter, dutyStatusFilter, leaveStatusFilter, minDaysOnDuty]);

  // Apply Sorting across all 9 columns
  const sortedRows = useMemo(() => {
    return [...filteredRows].sort((a, b) => {
      let cmp = 0;

      switch (sortField) {
        case 'employee': {
          cmp = a.employeeName.localeCompare(b.employeeName, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'farm': {
          cmp = a.farmName.localeCompare(b.farmName, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'dutyStatus': {
          cmp = a.dutyStatus.localeCompare(b.dutyStatus);
          break;
        }
        case 'lastReturnDate': {
          const valA = a.lastReturnDateIso;
          const valB = b.lastReturnDateIso;
          if (valA && valB) cmp = valA.localeCompare(valB);
          else if (valA) cmp = -1;
          else if (valB) cmp = 1;
          else cmp = 0;
          break;
        }
        case 'daysOnDuty': {
          const valA = a.daysOnDuty ?? -1;
          const valB = b.daysOnDuty ?? -1;
          cmp = valA - valB;
          break;
        }
        case 'totalLeaveDays': {
          const valA = a.totalLeaveDays ?? -1;
          const valB = b.totalLeaveDays ?? -1;
          cmp = valA - valB;
          break;
        }
        case 'leaveStatus': {
          const valA = a.leaveStatus || '';
          const valB = b.leaveStatus || '';
          cmp = valA.localeCompare(valB);
          break;
        }
        case 'expectedReturnDate': {
          // Rule 13 & 17: Valid Expected Return Dates first (nearest upcoming first), blank dates last
          const dateA = a.expectedReturnDateIso;
          const dateB = b.expectedReturnDateIso;
          if (dateA && dateB) {
            cmp = dateA.localeCompare(dateB);
          } else if (dateA && !dateB) {
            cmp = -1; // dateA comes first
          } else if (!dateA && dateB) {
            cmp = 1; // dateB comes first
          } else {
            cmp = 0;
          }
          break;
        }
        case 'days': {
          const valA = a.daysValue ?? -1;
          const valB = b.daysValue ?? -1;
          cmp = valA - valB;
          break;
        }
        default:
          cmp = 0;
      }

      if (cmp !== 0) {
        return sortOrder === 'asc' ? cmp : -cmp;
      }

      // Tie-breaker: Employee Name ascending
      return a.employeeName.localeCompare(b.employeeName, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [filteredRows, sortField, sortOrder]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(field === 'expectedReturnDate' ? 'asc' : 'asc');
    }
    setCurrentPage(1);
  };

  const totalMatchingCount = sortedRows.length;
  const totalPages = Math.ceil(totalMatchingCount / pageSize) || 1;
  const validCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedRows = useMemo(() => {
    const start = (validCurrentPage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, validCurrentPage, pageSize]);

  return (
    <div className="space-y-4">
      {/* Top Card Container */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        {/* Header & Title */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-blue-600" />
              Duty Status
              <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                {totalMatchingCount} Employees
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Consolidated real-time operational roster showing active employee duty status, last return dates, days on duty, and active leave records.
            </p>
          </div>
        </div>

        {/* Six Filters Section */}
        <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 pb-2 border-b border-slate-200">
            <Filter className="w-3.5 h-3.5 text-blue-600" />
            <span>Filter Staff Duty Roster</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            {/* Filter 1: Search Staff */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                1. Search Staff
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Name or ID..."
                  className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              </div>
            </div>

            {/* Filter 2: Farm */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                2. Farm
              </label>
              <select
                value={farmFilter}
                disabled={!isPM}
                onChange={(e) => {
                  setFarmFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500 cursor-pointer"
              >
                {isPM && <option value="ALL">All Farms</option>}
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>

            {/* Filter 3: Designation */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                3. Designation
              </label>
              <select
                value={designationFilter}
                onChange={(e) => {
                  setDesignationFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
              >
                <option value="ALL">All Designations</option>
                {designationOptions.map((desig) => (
                  <option key={desig} value={desig}>
                    {desig}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter 4: Duty Status */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                4. Duty Status
              </label>
              <select
                value={dutyStatusFilter}
                onChange={(e) => {
                  setDutyStatusFilter(e.target.value as any);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer font-medium"
              >
                <option value="ALL">All (On Duty & Leave)</option>
                <option value="On Duty">On Duty</option>
                <option value="On Leave">On Leave</option>
              </select>
            </div>

            {/* Filter 5: Leave Status */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                5. Leave Status
              </label>
              <select
                value={leaveStatusFilter}
                onChange={(e) => {
                  setLeaveStatusFilter(e.target.value as any);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer font-medium"
              >
                <option value="ALL">All Leave Statuses</option>
                <option value="Active">Active</option>
                <option value="Scheduled">Scheduled</option>
                <option value="Overdue">Overdue</option>
              </select>
            </div>

            {/* Filter 6: Days on Duty (MIN) */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                6. Days on Duty (MIN)
              </label>
              <input
                type="number"
                min="0"
                value={minDaysOnDuty}
                onChange={(e) => {
                  setMinDaysOnDuty(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Min days..."
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Staff Duty Table with Excel-Style Grouped Headers */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                {/* Level 1: Excel-Style Grouped Table Headers */}
                <tr className="select-none text-[11px] font-bold tracking-wide">
                  {/* Group 1: Employee Information (Cols 1, 2, 3) */}
                  <th
                    colSpan={3}
                    className="bg-sky-100/90 text-sky-950 border-b border-r border-sky-200 text-center py-2.5 px-3 uppercase shadow-2xs"
                  >
                    Employee Information
                  </th>

                  {/* Group 2: On Duty Status (Cols 4, 5) */}
                  <th
                    colSpan={2}
                    className="bg-emerald-100/90 text-emerald-950 border-b border-r border-emerald-200 text-center py-2.5 px-3 uppercase shadow-2xs"
                  >
                    On Duty Status
                  </th>

                  {/* Group 3: On Leave Status (Cols 6, 7, 8, 9) */}
                  <th
                    colSpan={4}
                    className="bg-purple-100/90 text-purple-950 border-b border-purple-200 text-center py-2.5 px-3 uppercase shadow-2xs"
                  >
                    On Leave Status
                  </th>
                </tr>

                {/* Level 2: Individual Column Headers */}
                <tr className="border-b border-slate-200 text-[10px] tracking-wider uppercase font-semibold select-none">
                  {/* Group 1 Sub-headers */}
                  {/* 1. Employee */}
                  <th
                    className="bg-sky-50/90 text-sky-900 px-3.5 py-2.5 cursor-pointer hover:bg-sky-100 transition whitespace-nowrap border-r border-sky-100"
                    onClick={() => handleSort('employee')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Employee</span>
                      {sortField === 'employee' ? (
                        <span className="text-blue-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 2. Farm */}
                  <th
                    className="bg-sky-50/90 text-sky-900 px-3 py-2.5 cursor-pointer hover:bg-sky-100 transition whitespace-nowrap border-r border-sky-100"
                    onClick={() => handleSort('farm')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Farm</span>
                      {sortField === 'farm' ? (
                        <span className="text-blue-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 3. Duty Status */}
                  <th
                    className="bg-sky-50/90 text-sky-900 px-3 py-2.5 cursor-pointer hover:bg-sky-100 transition whitespace-nowrap border-r border-slate-200"
                    onClick={() => handleSort('dutyStatus')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Duty Status</span>
                      {sortField === 'dutyStatus' ? (
                        <span className="text-blue-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* Group 2 Sub-headers */}
                  {/* 4. Last Return Date */}
                  <th
                    className="bg-emerald-50/90 text-emerald-900 px-3 py-2.5 cursor-pointer hover:bg-emerald-100 transition whitespace-nowrap border-r border-emerald-100"
                    onClick={() => handleSort('lastReturnDate')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Last Return Date</span>
                      {sortField === 'lastReturnDate' ? (
                        <span className="text-emerald-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 5. Days on Duty */}
                  <th
                    className="bg-emerald-50/90 text-emerald-900 px-3 py-2.5 text-right cursor-pointer hover:bg-emerald-100 transition whitespace-nowrap border-r border-slate-200"
                    onClick={() => handleSort('daysOnDuty')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Days on Duty</span>
                      {sortField === 'daysOnDuty' ? (
                        <span className="text-emerald-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* Group 3 Sub-headers */}
                  {/* 6. Total Leave Days */}
                  <th
                    className="bg-purple-50/90 text-purple-900 px-3 py-2.5 text-right cursor-pointer hover:bg-purple-100 transition whitespace-nowrap border-r border-purple-100"
                    onClick={() => handleSort('totalLeaveDays')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Total Leave Days</span>
                      {sortField === 'totalLeaveDays' ? (
                        <span className="text-purple-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 7. Leave Status */}
                  <th
                    className="bg-purple-50/90 text-purple-900 px-3 py-2.5 cursor-pointer hover:bg-purple-100 transition whitespace-nowrap border-r border-purple-100"
                    onClick={() => handleSort('leaveStatus')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Leave Status</span>
                      {sortField === 'leaveStatus' ? (
                        <span className="text-purple-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 8. Expected Return Date */}
                  <th
                    className="bg-purple-50/90 text-purple-900 px-3 py-2.5 cursor-pointer hover:bg-purple-100 transition whitespace-nowrap border-r border-purple-100"
                    onClick={() => handleSort('expectedReturnDate')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Expected Return Date</span>
                      {sortField === 'expectedReturnDate' ? (
                        <span className="text-purple-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 9. Days */}
                  <th
                    className="bg-purple-50/90 text-purple-900 px-3 py-2.5 text-right cursor-pointer hover:bg-purple-100 transition whitespace-nowrap"
                    onClick={() => handleSort('days')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Days</span>
                      {sortField === 'days' ? (
                        <span className="text-purple-700 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 text-slate-800">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400 italic">
                      No matching employee duty records found. Try adjusting your filters.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((row) => {
                    const isOnDuty = row.dutyStatus === 'On Duty';
                    const isOnLeave = row.dutyStatus === 'On Leave';

                    return (
                      <tr key={row.employeeId} className="hover:bg-slate-50/80 transition">
                        {/* 1. Employee Column (Compact 2 Lines) */}
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{row.employeeName}</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {row.employeeId} · {row.designation}
                          </div>
                        </td>

                        {/* 2. Farm Column */}
                        <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-700">
                          {row.farmName}
                        </td>

                        {/* 3. Duty Status Column */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                              isOnDuty
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}
                          >
                            {row.dutyStatus}
                          </span>
                        </td>

                        {/* 4. Last Return Date Column (Shown only if On Duty) */}
                        <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {isOnDuty ? (row.lastReturnDateIso ? formatDate(row.lastReturnDateIso) : '—') : ''}
                        </td>

                        {/* 5. Days on Duty Column (Shown only if On Duty) */}
                        <td className="px-3 py-2.5 font-mono text-right font-bold text-slate-900 whitespace-nowrap">
                          {isOnDuty ? (row.daysOnDuty !== null ? row.daysOnDuty : '—') : ''}
                        </td>

                        {/* 6. Total Leave Days Column (Shown only if On Leave) */}
                        <td className="px-3 py-2.5 font-mono text-right font-bold text-slate-900 whitespace-nowrap">
                          {isOnLeave ? (row.totalLeaveDays !== null ? row.totalLeaveDays : '—') : ''}
                        </td>

                        {/* 7. Leave Status Column (Shown only if On Leave) */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {isOnLeave && row.leaveStatus ? (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                row.leaveStatus === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : row.leaveStatus === 'Overdue'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-blue-50 text-blue-700 border-blue-200'
                              }`}
                            >
                              {row.leaveStatus}
                            </span>
                          ) : (
                            ''
                          )}
                        </td>

                        {/* 8. Expected Return Date Column (Shown only if On Leave) */}
                        <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {isOnLeave ? (row.expectedReturnDateIso ? formatDate(row.expectedReturnDateIso) : '—') : ''}
                        </td>

                        {/* 9. Days Column (Dynamic value depending on Leave Status) */}
                        <td className="px-3 py-2.5 font-mono text-right font-bold whitespace-nowrap">
                          {isOnLeave && row.daysValue !== null ? (
                            <span
                              className={
                                row.leaveStatus === 'Active'
                                  ? 'text-emerald-600 font-bold'
                                  : row.leaveStatus === 'Overdue'
                                  ? 'text-rose-600 font-bold'
                                  : 'text-slate-700'
                              }
                            >
                              {row.daysValue}
                            </span>
                          ) : (
                            ''
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">
                Total Matching Records: <strong className="font-mono text-blue-700">{totalMatchingCount}</strong>
              </span>
              {totalMatchingCount > 0 && (
                <span className="text-[11px] text-slate-400">
                  (Showing {(validCurrentPage - 1) * pageSize + 1} - {Math.min(validCurrentPage * pageSize, totalMatchingCount)} of {totalMatchingCount})
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={validCurrentPage <= 1}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 text-[11px] font-semibold text-slate-700 cursor-pointer shadow-2xs"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>

              <span className="font-mono font-bold text-slate-800 text-[11px] px-2.5 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
                Page {validCurrentPage} of {totalPages}
              </span>

              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={validCurrentPage >= totalPages}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 text-[11px] font-semibold text-slate-700 cursor-pointer shadow-2xs"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
