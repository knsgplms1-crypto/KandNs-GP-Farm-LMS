import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { Employee, LeaveRecord, LeaveClosure, MainNavModule } from '../types';
import {
  formatDate,
  parseDateToISO,
  getLeavePeriodBoundaries,
  getRecordActualLeaveEndDate,
} from '../utils/dateUtils';
import {
  getAccessibleFarms,
  filterByActiveFarmScope,
  hasPermission,
  hasAnyModulePermission,
  hasSubModulePermission,
} from '../utils/permissionUtils';
import { fetchDashboardOperationalDataOptimized } from '../utils/farmQueryUtils';
import {
  buildDashboardCacheKey,
  getOrFetchDashboardData,
  hasValidDashboardCacheEntry,
} from '../utils/dashboardCache';
import {
  calculateDashboardSummaryCounts,
  getAuthoritativeEmployeeCategory,
  getUnclosedOverdueTransactions,
  isEmployeeActive,
} from '../utils/employeeStatusUtils';
import {
  Building2,
  Users,
  CalendarCheck,
  AlertTriangle,
  UserCheck,
  Clock,
} from 'lucide-react';

interface DashboardProps {
  onNavigate: (module: MainNavModule, subTab?: string, filter?: string) => void;
  isVisible?: boolean;
}

export const Dashboard: React.FC<DashboardProps> = ({ onNavigate, isVisible = true }) => {
  const { userProfile, selectedFarmId, farmContextVersion, accessibleFarms } = useAuth();

  const farms = accessibleFarms;
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [allClosures, setAllClosures] = useState<LeaveClosure[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [failedSections, setFailedSections] = useState<{
    employees: boolean;
    leaves: boolean;
    closures: boolean;
  }>({ employees: false, leaves: false, closures: false });

  const lastAppliedKeyRef = useRef<string>('');

  const canViewDashboard = hasPermission(userProfile, 'dashboard', 'view');
  const canNavEmployees =
    hasSubModulePermission(userProfile, 'employees', 'directory', 'view') ||
    hasSubModulePermission(userProfile, 'employees', 'directory', 'add') ||
    hasSubModulePermission(userProfile, 'employees', 'directory', 'edit');
  const canNavLeaves = hasAnyModulePermission(userProfile, 'leaves');

  const userUid = userProfile?.userId || userProfile?.uid || '';
  const userRole = userProfile?.role || '';

  useEffect(() => {
    if (!userProfile || !canViewDashboard) {
      lastAppliedKeyRef.current = '';
      setEmployees([]);
      setLeaveRecords([]);
      setAllClosures([]);
      setFailedSections({ employees: false, leaves: false, closures: false });
      setFetchError(null);
      setLoading(false);
      return;
    }

    if (!isVisible) {
      return;
    }

    const cacheKey = buildDashboardCacheKey(userProfile, selectedFarmId);
    if (lastAppliedKeyRef.current === cacheKey && hasValidDashboardCacheEntry(cacheKey)) {
      return;
    }

    let cancelled = false;
    const isCacheHit = hasValidDashboardCacheEntry(cacheKey);
    if (!isCacheHit) {
      setLoading(true);
    }
    setFetchError(null);

    getOrFetchDashboardData(cacheKey, () =>
      fetchDashboardOperationalDataOptimized({
        userProfile,
        selectedFarmId,
        recentClosuresLimit: 5,
      })
    )
      .then((result) => {
        if (cancelled) return;
        lastAppliedKeyRef.current = cacheKey;
        setEmployees(result.employees);
        setLeaveRecords(result.leaveRecords);
        setAllClosures(result.closures);
        setFailedSections(result.failedSections);
        setFetchError(result.errorMessages.length > 0 ? result.errorMessages.join(' | ') : null);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userUid, userRole, selectedFarmId, farmContextVersion, canViewDashboard, isVisible]);

  const todayStr = new Date().toISOString().split('T')[0];

  // Helper to resolve Farm display name
  const getFarmDisplayName = (farmIdOrName?: string) => {
    if (!farmIdOrName) return '—';
    const found = farms.find(
      (f) =>
        f.farmId?.toLowerCase() === farmIdOrName.toLowerCase() ||
        f.farmName?.toLowerCase() === farmIdOrName.toLowerCase()
    );
    return found ? found.farmName : farmIdOrName;
  };

  // Filter ONLY Active employees for On Duty, On Leave, and Overdue classification
  const activeEmployees = employees.filter(isEmployeeActive);

  // Authoritative Summary Counts calculated from complete dataset (Section 6)
  const summaryCounts = calculateDashboardSummaryCounts(employees, leaveRecords, allClosures, todayStr);
  const employeesUnavailable = failedSections.employees || loading;
  const leaveStatusUnavailable = failedSections.employees || failedSections.leaves || loading;

  const totalEmployeesDisplay: string | number = failedSections.employees ? '—' : summaryCounts.activeStaff;
  const onDutyDisplay: string | number =
    failedSections.employees || failedSections.leaves ? '—' : summaryCounts.onDuty;
  const onLeaveDisplay: string | number =
    failedSections.employees || failedSections.leaves ? '—' : summaryCounts.onLeave;
  const overdueDisplay: string | number =
    failedSections.employees || failedSections.leaves ? '—' : summaryCounts.overdue;
  void employeesUnavailable;
  void leaveStatusUnavailable;

  // Unclosed Overdue Transactions for "Overdue Leaves" section (Section 5)
  const unclosedOverdueItems = getUnclosedOverdueTransactions(leaveRecords, allClosures, employees, todayStr);

  // Expected Return Today Transactions (unclosed, active employees whose expectedReturnDate === todayStr)
  const expectedReturnTodayItems = React.useMemo(() => {
    const empMap = new Map<string, Employee>();
    employees.forEach((e) => empMap.set(e.employeeId, e));

    const seenLeaveIds = new Set<string>();
    const items: LeaveRecord[] = [];

    leaveRecords.forEach((r) => {
      if (!r) return;
      if (r.leaveId && seenLeaveIds.has(r.leaveId)) return;

      const st = (r.status || '').trim();
      if (
        st === 'Cancelled' ||
        st === 'Rejected' ||
        st === 'Returned' ||
        st === 'Closed' ||
        st === 'Deleted' ||
        st === 'Voided'
      ) {
        return;
      }

      const hasClosure = allClosures.some(
        (c) => c && (c.leaveId === r.leaveId || (c as any).recordId === r.leaveId)
      );
      if (hasClosure) return;

      const emp = empMap.get(r.employeeId);
      if (emp && !isEmployeeActive(emp)) {
        return;
      }

      const startIso = parseDateToISO(r.leaveStartDate);
      if (!startIso || startIso > todayStr) {
        return;
      }

      let expIso = r.expectedReturnDate ? parseDateToISO(r.expectedReturnDate) : '';
      if (!expIso) {
        const boundaries = getLeavePeriodBoundaries(r);
        expIso = boundaries?.returnDate || '';
      }

      if (expIso === todayStr) {
        if (r.leaveId) seenLeaveIds.add(r.leaveId);
        items.push(r);
      }
    });

    items.sort((a, b) => {
      const nameA = (a.employeeName || empMap.get(a.employeeId)?.employeeName || a.employeeId || '').trim();
      const nameB = (b.employeeName || empMap.get(b.employeeId)?.employeeName || b.employeeId || '').trim();
      return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
    });

    return items;
  }, [leaveRecords, allClosures, employees, todayStr]);

  // Calculate Leave End Date for Overview Tables
  const getLeaveEndDateDisplay = (rec: LeaveRecord) => {
    const actualEnd = getRecordActualLeaveEndDate(rec);
    if (actualEnd) return formatDate(actualEnd);
    if ((rec as any).leaveEndDate) return formatDate((rec as any).leaveEndDate);
    if (rec.expectedReturnDate) {
      const d = new Date(rec.expectedReturnDate);
      d.setDate(d.getDate() - 1);
      return formatDate(d.toISOString().split('T')[0]);
    }
    return formatDate(rec.leaveStartDate);
  };

  return (
    <div className="bg-white min-h-full -m-4 sm:-m-6 md:-m-8 p-4 sm:p-6 md:p-8 space-y-5 font-sans">

      {fetchError && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 flex items-center gap-2 font-medium dashboard-section-shadow">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{fetchError}</span>
        </div>
      )}

      {/* Top 4 KPI Summary Cards — Light Grey Borders (#D1D5DB) & Strong Elevation Shadows */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Employees */}
        <div
          onClick={() => canNavEmployees && onNavigate('Employee Management')}
          className={`dashboard-card bg-white p-5 rounded-2xl transition-all space-y-3 ${canNavEmployees ? 'cursor-pointer hover:-translate-y-0.5' : ''}`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">Active Staff</span>
            <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700 border border-slate-200">
              <Users className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 font-mono tracking-tight">{totalEmployeesDisplay}</span>
            <span className="text-[11px] text-slate-500 font-medium">Active Staff</span>
          </div>
        </div>

        {/* On Duty */}
        <div
          onClick={() => canNavLeaves && onNavigate('Leave Management', 'duty_status')}
          className={`dashboard-card bg-white p-5 rounded-2xl transition-all space-y-3 ${canNavLeaves ? 'cursor-pointer hover:-translate-y-0.5' : ''}`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider">On Duty</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
              <UserCheck className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-emerald-600 font-mono tracking-tight">{onDutyDisplay}</span>
            <span className="text-[11px] text-emerald-800 font-bold">Present / Active</span>
          </div>
        </div>

        {/* On Leave */}
        <div
          onClick={() => canNavLeaves && onNavigate('Leave Management', 'duty_status')}
          className={`dashboard-card bg-white p-5 rounded-2xl transition-all space-y-3 ${canNavLeaves ? 'cursor-pointer hover:-translate-y-0.5' : ''}`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-800 uppercase tracking-wider">On Leave</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
              <Clock className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-amber-600 font-mono tracking-tight">{onLeaveDisplay}</span>
            <span className="text-[11px] text-amber-800 font-bold">Active Leaves</span>
          </div>
        </div>

        {/* Overdue */}
        <div
          onClick={() => canNavLeaves && onNavigate('Leave Management', 'active_leaves', 'Overdue')}
          className={`dashboard-card bg-white p-5 rounded-2xl transition-all space-y-3 ${canNavLeaves ? 'cursor-pointer hover:-translate-y-0.5' : ''}`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-rose-800 uppercase tracking-wider">Overdue</span>
            <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-rose-600 font-mono tracking-tight">{overdueDisplay}</span>
            <span className="text-[11px] text-rose-800 font-bold">Requires Closure</span>
          </div>
        </div>
      </div>

      {/* Farm-wise Totals Grid — Pure White Background, Light Grey Border (#D1D5DB) & Strong Elevation Shadow */}
      <div className="bg-white border border-[#D1D5DB] rounded-2xl p-6 space-y-4 dashboard-section-shadow">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
            <Building2 className="w-5 h-5 text-blue-600" />
            Farm Wise Operational Strength
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filterByActiveFarmScope(
            getAccessibleFarms(userProfile, farms),
            userProfile,
            selectedFarmId,
            (f) => f.farmId
          ).map((farm) => {
            const farmActiveEmployees = activeEmployees.filter((e) => e.farm === farm.farmId);
            const farmCounts = farmActiveEmployees.reduce(
              (acc, emp) => {
                const cat = getAuthoritativeEmployeeCategory(emp, leaveRecords, allClosures, todayStr);
                if (cat === 'On Duty') acc.onDuty++;
                else if (cat === 'On Leave') acc.onLeave++;
                else if (cat === 'Overdue') acc.overdue++;
                return acc;
              },
              { onDuty: 0, onLeave: 0, overdue: 0 }
            );

            return (
              <div
                key={farm.farmId}
                className="dashboard-card bg-white p-5 rounded-2xl space-y-4 transition-all"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-slate-900 text-sm tracking-tight">{farm.farmName}</span>
                  <span className="text-xs font-bold text-slate-700 shrink-0">{farmActiveEmployees.length} Total Staff</span>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  {/* On Duty */}
                  <div className="p-3 bg-emerald-50/90 border border-emerald-200 rounded-xl text-center space-y-1">
                    <span className="text-[11px] font-extrabold text-emerald-800 uppercase tracking-wider block">
                      On Duty
                    </span>
                    <span className="text-2xl font-black text-emerald-600 font-mono block">
                      {farmCounts.onDuty}
                    </span>
                  </div>

                  {/* On Leave */}
                  <div className="p-3 bg-amber-50/90 border border-amber-200 rounded-xl text-center space-y-1">
                    <span className="text-[11px] font-extrabold text-amber-800 uppercase tracking-wider block">
                      Leaves
                    </span>
                    <span className="text-2xl font-black text-amber-600 font-mono block">
                      {farmCounts.onLeave}
                    </span>
                  </div>

                  {/* Overdue */}
                  <div className="p-3 bg-rose-50/90 border border-rose-200 rounded-xl text-center space-y-1">
                    <span className="text-[11px] font-extrabold text-rose-800 uppercase tracking-wider block">
                      Overdue
                    </span>
                    <span className="text-2xl font-black text-rose-600 font-mono block">
                      {farmCounts.overdue}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Overdue Leaves Table */}
      <div className="bg-white border border-[#D1D5DB] rounded-2xl p-6 space-y-4 dashboard-section-shadow">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
            <CalendarCheck className="w-5 h-5 text-blue-600" />
            Overdue Leaves
          </h2>
          <button
            type="button"
            onClick={() => canNavLeaves && onNavigate('Leave Management', 'active_leaves', 'Overdue')}
            className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition cursor-pointer shrink-0"
          >
            View Details
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
          <table className="w-full text-left text-xs border-collapse bg-white">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
                <th className="px-4 py-3 text-center">Employee Name</th>
                <th className="px-4 py-3 text-center">Farm</th>
                <th className="px-4 py-3 text-center">Designation</th>
                <th className="px-4 py-3 text-center">Start Date</th>
                <th className="px-4 py-3 text-center">End Date</th>
                <th className="px-4 py-3 text-center">Total Leaves</th>
                <th className="px-4 py-3 text-center text-rose-700 font-extrabold">Overdue Days</th>
                <th className="px-4 py-3 text-center">Leave Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800 bg-white">
              {unclosedOverdueItems.map(({ record: l, overdueDays }) => {
                const emp = employees.find((e) => e.employeeId === l.employeeId);
                const empName = l.employeeName || emp?.employeeName || l.employeeId;
                const empId = l.employeeId || emp?.employeeId || '';
                const farmName = getFarmDisplayName(l.farmId || emp?.farm);
                const desig = l.designation || emp?.designation || '—';

                return (
                  <tr key={l.leaveId} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{empName}</div>
                      {empId && (
                        <div className="text-[11px] font-bold text-blue-900 font-mono tracking-wide mt-0.5">
                          {empId}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700">{farmName}</td>
                    <td className="px-4 py-3 text-slate-600">{desig}</td>
                    <td className="px-4 py-3 font-mono text-slate-700">{formatDate(l.leaveStartDate)}</td>
                    <td className="px-4 py-3 font-mono text-slate-700">{getLeaveEndDateDisplay(l)}</td>
                    <td className="px-4 py-3 font-mono font-bold text-center text-slate-900">
                      {l.totalLeaveDays} Days
                    </td>
                    <td className="px-4 py-3 font-mono font-extrabold text-center text-rose-600">
                      {overdueDays} {overdueDays === 1 ? 'Day' : 'Days'}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-block px-2.5 py-1 rounded-md text-[11px] font-bold border bg-rose-50 text-rose-700 border-rose-200">
                        Overdue
                      </span>
                    </td>
                  </tr>
                );
              })}
              {unclosedOverdueItems.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-xs text-slate-400 italic">
                    No overdue leave records without closure found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Expected Return Table */}
      <div className="bg-white border border-[#D1D5DB] rounded-2xl p-6 space-y-4 dashboard-section-shadow">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
            <CalendarCheck className="w-5 h-5 text-blue-600" />
            Expected Return
          </h2>
          <button
            type="button"
            onClick={() => canNavLeaves && onNavigate('Leave Management', 'active_leaves')}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition cursor-pointer shrink-0"
          >
            View Details
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
          <table className="w-full text-left text-xs border-collapse bg-white">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
                <th className="px-4 py-3 text-center">EMPLOYEE NAME</th>
                <th className="px-4 py-3 text-center">FARM</th>
                <th className="px-4 py-3 text-center">DESIGNATION</th>
                <th className="px-4 py-3 text-center">START DATE</th>
                <th className="px-4 py-3 text-center">END DATE</th>
                <th className="px-4 py-3 text-center">TOTAL LEAVES</th>
                <th className="px-4 py-3 text-center">RETURN STATUS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800 bg-white">
              {expectedReturnTodayItems.map((l) => {
                const emp = employees.find((e) => e.employeeId === l.employeeId);
                const empName = l.employeeName || emp?.employeeName || l.employeeId;
                const empId = l.employeeId || emp?.employeeId || '';
                const farmName = getFarmDisplayName(l.farmId || emp?.farm);
                const desig = l.designation || emp?.designation || '—';

                return (
                  <tr key={l.leaveId} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{empName}</div>
                      {empId && (
                        <div className="text-[11px] font-bold text-blue-900 font-mono tracking-wide mt-0.5">
                          {empId}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700">{farmName}</td>
                    <td className="px-4 py-3 text-slate-600">{desig}</td>
                    <td className="px-4 py-3 font-mono text-slate-700">{formatDate(l.leaveStartDate)}</td>
                    <td className="px-4 py-3 font-mono text-slate-700">{getLeaveEndDateDisplay(l)}</td>
                    <td className="px-4 py-3 font-mono font-bold text-center text-slate-900">
                      {l.totalLeaveDays} Days
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-block px-2.5 py-1 rounded-md text-[11px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200">
                        TODAY
                      </span>
                    </td>
                  </tr>
                );
              })}
              {expectedReturnTodayItems.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-400 italic">
                    No employees expected to return from leave today.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
