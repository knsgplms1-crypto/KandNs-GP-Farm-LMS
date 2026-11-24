import React, { useState, useMemo, useEffect } from 'react';
import { Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import { useAuth } from '../../context/AuthContext';
import {
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../../utils/permissionUtils';
import { formatDate, parseDateToISO, getRecordActualLeaveEndDate, getNextCalendarDay } from '../../utils/dateUtils';
import { isEmployeeActive, calculateOverdueDays } from '../../utils/employeeStatusUtils';
import {
  UserCheck,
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

  // On Duty Fields
  lastReturnDateIso: string;
  daysOnDuty: number | null;

  // On Leave Fields
  totalLeaveDays: number | null;
  leaveStatus: 'Active' | 'Scheduled' | 'Overdue' | null;
  expectedReturnDateIso: string;
  daysValue: number | null; // Remaining days (Green) if Active, Overdue days (Red) if Overdue, null if Scheduled or On Duty

  // Supporting raw leave record reference
  relevantLeaveRecord?: LeaveRecord;
}

type SortField =
  | 'default'
  | 'employee'
  | 'farm'
  | 'designation'
  | 'dutyStatus';

export function getPakistanTodayISO(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Karachi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback to local calendar date if Intl timeZone formatting is unavailable
  }
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function normalizeValidIsoDate(val?: string | null): string {
  if (!val) return '';
  const iso = parseDateToISO(val);
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  return iso;
}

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
  // Current ISO date (Asia/Karachi Pakistan local date standard)
  const todayIso = useMemo(() => getPakistanTodayISO(), []);

  const tomorrowIso = useMemo(() => {
    return getNextCalendarDay(todayIso);
  }, [todayIso]);

  const formatExpectedReturnDate = (isoDate: string) => {
    const validIso = normalizeValidIsoDate(isoDate);
    if (!validIso) return <span className="text-black font-mono">—</span>;
    if (validIso < todayIso) {
      return <span className="text-black font-mono font-medium">{formatDate(validIso)}</span>;
    }
    if (validIso === todayIso) {
      return <span className="text-green-700 font-bold">Today</span>;
    }
    if (validIso === tomorrowIso) {
      return <span className="text-blue-700 font-bold">Tomorrow</span>;
    }
    return <span className="text-black font-mono font-medium">{formatDate(validIso)}</span>;
  };

  const getLeaveStatusColorClass = (status: 'Active' | 'Scheduled' | 'Overdue' | null) => {
    if (status === 'Overdue') return 'text-red-600 font-bold';
    if (status === 'Active') return 'text-green-700 font-bold';
    if (status === 'Scheduled') return 'text-blue-700 font-bold';
    return 'text-slate-700 font-medium';
  };

  const { userProfile, selectedFarmId } = useAuth();
  const effectiveScope = userProfile ? getEffectiveFarmScopeIds(userProfile, selectedFarmId) : (isPM ? 'ALL' : (userFarmId ? [userFarmId] : []));
  const effectiveAllFarms = effectiveScope === 'ALL';
  const assignedFarmIds = effectiveScope === 'ALL' ? [] : effectiveScope;
  const defaultFarmFilter = effectiveAllFarms || assignedFarmIds.length !== 1 ? 'ALL' : assignedFarmIds[0];
  const accessibleFarms = useMemo(
    () => (userProfile ? filterByActiveFarmScope(getAccessibleFarms(userProfile, farms), userProfile, selectedFarmId, (f) => f.farmId) : farms),
    [userProfile, selectedFarmId, farms]
  );

  // 1. Filters state
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(defaultFarmFilter);
  const [designationFilter, setDesignationFilter] = useState('ALL');
  const [dutyStatusFilter, setDutyStatusFilter] = useState<'ALL' | 'On Duty' | 'On Leave'>('ALL');
  const [leaveStatusFilter, setLeaveStatusFilter] = useState<'ALL' | 'Active' | 'Scheduled' | 'Overdue'>('ALL');
  const [minDaysOnDuty, setMinDaysOnDuty] = useState<string>('');

  useEffect(() => {
    setFarmFilter(defaultFarmFilter);
  }, [defaultFarmFilter]);

  // 2. Sorting state (Default sorting: On Leave first by Expected Return Date asc, then On Duty by Last Return Date desc)
  const [sortField, setSortField] = useState<SortField>('default');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  // 3. Pagination state (Fixed page size of 100)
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
    // Filter active employees matching active farm scope
    const scopedEmps = employees.filter((emp) => {
      if (!isEmployeeActive(emp)) return false;
      if (userProfile ? !isInActiveFarmScope(userProfile, selectedFarmId, emp.farm) : (!isPM && userFarmId && emp.farm !== userFarmId)) {
        return false;
      }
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

      // Calculate On Duty values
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

      // Calculate On Leave values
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
          if (endDateIso && endDateIso >= todayIso) {
            const dToday = new Date(todayIso + 'T00:00:00Z');
            const dEnd = new Date(endDateIso + 'T00:00:00Z');
            const diffMs = dEnd.getTime() - dToday.getTime();
            daysValue = Math.max(1, Math.floor(diffMs / (1000 * 3600 * 24)) + 1);
          } else {
            daysValue = 1;
          }
        } else if (leaveStatus === 'Overdue') {
          daysValue = calculateOverdueDays(expectedReturnDateIso || endDateIso, todayIso);
        } else {
          daysValue = null;
        }
      } else if (dutyStatus === 'On Duty' && scheduledRecord) {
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
  }, [employees, leaveRecords, allClosures, userProfile, isPM, userFarmId, todayIso, farmMap, closureMap]);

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

      // Filter 6: Days on Duty (Minimum)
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

  // Apply Sorting across all rows (before pagination)
  const sortedRows = useMemo(() => {
    return [...filteredRows].sort((a, b) => {
      if (sortField === 'default') {
        // 1st Priority — Duty Status: On Leave first, On Duty second
        if (a.dutyStatus !== b.dutyStatus) {
          return a.dutyStatus === 'On Leave' ? -1 : 1;
        }

        // 2nd Priority — On Leave employees: Expected Return Date ascending chronological order
        if (a.dutyStatus === 'On Leave' && b.dutyStatus === 'On Leave') {
          const dateA = normalizeValidIsoDate(a.expectedReturnDateIso);
          const dateB = normalizeValidIsoDate(b.expectedReturnDateIso);
          if (dateA && dateB) {
            const dateCmp = dateA.localeCompare(dateB);
            if (dateCmp !== 0) return dateCmp;
          } else if (dateA && !dateB) {
            return -1;
          } else if (!dateA && dateB) {
            return 1;
          }
        }

        // 3rd Priority — On Duty employees: Last Return Date descending (most recent first)
        if (a.dutyStatus === 'On Duty' && b.dutyStatus === 'On Duty') {
          const retA = normalizeValidIsoDate(a.lastReturnDateIso);
          const retB = normalizeValidIsoDate(b.lastReturnDateIso);
          if (retA && retB) {
            const retCmp = retB.localeCompare(retA);
            if (retCmp !== 0) return retCmp;
          } else if (retA && !retB) {
            return -1;
          } else if (!retA && retB) {
            return 1;
          }
        }

        // Tie-breaker: Employee Name ascending
        return a.employeeName.localeCompare(b.employeeName, undefined, { numeric: true, sensitivity: 'base' });
      }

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
        case 'designation': {
          cmp = a.designation.localeCompare(b.designation, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'dutyStatus': {
          cmp = a.dutyStatus.localeCompare(b.dutyStatus);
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
      setSortOrder('asc');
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

        {/* Six Filters Section (No Numerical Prefixes on Labels) */}
        <div className="bg-slate-50/70 border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 pb-2 border-b border-slate-200">
            <Filter className="w-3.5 h-3.5 text-blue-600" />
            <span>Filter Staff Duty Roster</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
            {/* Filter 1: Search Staff (SVG Icon Removed) */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Search Staff
              </label>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Name or ID..."
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            {/* Filter 2: Farm */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Farm
              </label>
              <select
                value={farmFilter}
                disabled={!effectiveAllFarms && accessibleFarms.length <= 1}
                onChange={(e) => {
                  setFarmFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500 cursor-pointer"
              >
                {(effectiveAllFarms || accessibleFarms.length > 1) && (
                  <option value="ALL">{effectiveAllFarms ? 'All Farms' : 'All Assigned Farms'}</option>
                )}
                {accessibleFarms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>

            {/* Filter 3: Designation */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Designation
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
                Duty Status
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
                Leave Status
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

            {/* Filter 6: Days on Duty (Minimum) */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Days on Duty (Minimum)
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

        {/* Total Records Label Directly Above Table */}
        <div className="flex items-center justify-between pt-1 pb-1">
          <div className="text-xs font-bold text-slate-800 tracking-tight">
            Total Records: <span className="font-mono text-blue-700 font-bold">{totalMatchingCount}</span>
          </div>
        </div>

        {/* Staff Duty Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                {/* Main Column Header Row ONLY (Light Blue Background, Black Text, Bold Font, Grey Top/Bottom Horizontal Borders) */}
                <tr className="border-t border-b border-slate-300 bg-sky-100 text-xs text-black font-bold uppercase tracking-wider select-none">
                  {/* 1. Employee */}
                  <th
                    className="bg-sky-100 text-black font-bold px-3.5 py-2.5 cursor-pointer hover:bg-sky-200/80 transition whitespace-nowrap"
                    onClick={() => handleSort('employee')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Employee</span>
                      {sortField === 'employee' ? (
                        <span className="text-blue-800 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-500" />
                      )}
                    </div>
                  </th>

                  {/* 2. Farm */}
                  <th
                    className="bg-sky-100 text-black font-bold px-3 py-2.5 cursor-pointer hover:bg-sky-200/80 transition whitespace-nowrap"
                    onClick={() => handleSort('farm')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Farm</span>
                      {sortField === 'farm' ? (
                        <span className="text-blue-800 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-500" />
                      )}
                    </div>
                  </th>

                  {/* 3. Designation */}
                  <th
                    className="bg-sky-100 text-black font-bold px-3 py-2.5 cursor-pointer hover:bg-sky-200/80 transition whitespace-nowrap"
                    onClick={() => handleSort('designation')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Designation</span>
                      {sortField === 'designation' ? (
                        <span className="text-blue-800 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-500" />
                      )}
                    </div>
                  </th>

                  {/* 4. Duty Status (Separator 1: Grey vertical line immediately after Duty Status column) */}
                  <th
                    className="bg-sky-100 text-black font-bold px-3 py-2.5 cursor-pointer hover:bg-sky-200/80 transition whitespace-nowrap border-r-2 border-slate-300"
                    onClick={() => handleSort('dutyStatus')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Duty Status</span>
                      {sortField === 'dutyStatus' ? (
                        <span className="text-blue-800 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-500" />
                      )}
                    </div>
                  </th>

                  {/* 5. Details */}
                  <th className="bg-sky-100 text-black font-bold px-3 py-2.5 whitespace-nowrap">
                    Details
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 text-slate-800">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400 italic">
                      No matching employee duty records found. Try adjusting your filters.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((row) => {
                    const isOnDuty = row.dutyStatus === 'On Duty';

                    return (
                      <tr key={row.employeeId} className="hover:bg-slate-50/80 transition">
                        {/* 1. Employee Column */}
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{row.employeeName}</div>
                          <div className="text-[10px] text-blue-800 font-mono">
                            {row.employeeId}
                          </div>
                        </td>

                        {/* 2. Farm Column */}
                        <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-700">
                          {row.farmName}
                        </td>

                        {/* 3. Designation Column */}
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                          {row.designation}
                        </td>

                        {/* 4. Duty Status Column (Separator 1 immediately after) */}
                        <td className="px-3 py-2.5 whitespace-nowrap border-r-2 border-slate-300">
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

                        {/* 5. Details Column */}
                        <td className="px-3 py-2.5 text-xs min-w-[220px]">
                          {isOnDuty ? (
                            <div className="space-y-1">
                              <div className="whitespace-nowrap">
                                <span className="text-slate-500 font-medium">Last Return Date:</span>{' '}
                                <span className="font-mono text-slate-800 font-semibold">
                                  {row.lastReturnDateIso ? formatDate(row.lastReturnDateIso) : '—'}
                                </span>
                              </div>
                              <div className="whitespace-nowrap">
                                <span className="text-slate-500 font-medium">Duty Days:</span>{' '}
                                <span className="font-mono font-bold text-slate-900">
                                  {row.daysOnDuty !== null ? row.daysOnDuty : '—'}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="whitespace-nowrap">
                                <span className="text-slate-500 font-medium">Leave Days:</span>{' '}
                                <span className="font-mono font-bold text-slate-900">
                                  {row.totalLeaveDays !== null ? row.totalLeaveDays : '—'}
                                </span>
                              </div>
                              <div className="whitespace-nowrap">
                                <span className="text-slate-500 font-medium">Leave Status:</span>{' '}
                                <span className={getLeaveStatusColorClass(row.leaveStatus)}>
                                  {row.leaveStatus || '—'}
                                </span>
                              </div>
                              <div className="whitespace-nowrap">
                                <span className="text-slate-500 font-medium">Expected Return Date:</span>{' '}
                                {formatExpectedReturnDate(row.expectedReturnDateIso)}
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer (Fixed Page Size of 100) */}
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
