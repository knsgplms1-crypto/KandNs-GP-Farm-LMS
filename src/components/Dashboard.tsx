import React, { useState, useEffect } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Employee, Farm, LeaveRecord, LeaveClosure, MainNavModule } from '../types';
import { formatDate } from '../utils/dateUtils';
import {
  getAccessibleFarms,
  filterByActiveFarmScope,
  isInActiveFarmScope,
  hasPermission,
  hasAnyModulePermission,
  hasSubModulePermission,
} from '../utils/permissionUtils';
import { queryByActiveFarmScope, queryByFarmScopeWithTransfers } from '../utils/farmQueryUtils';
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
  RotateCcw,
} from 'lucide-react';

interface DashboardProps {
  onNavigate: (module: MainNavModule, subTab?: string) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({ onNavigate }) => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();

  const [farms, setFarms] = useState<Farm[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [allClosures, setAllClosures] = useState<LeaveClosure[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [failedSections, setFailedSections] = useState<{
    farms: boolean;
    employees: boolean;
    leaves: boolean;
    closures: boolean;
  }>({ farms: false, employees: false, leaves: false, closures: false });

  const canViewDashboard = hasPermission(userProfile, 'dashboard', 'view');
  const canNavEmployees =
    hasSubModulePermission(userProfile, 'employees', 'directory', 'view') ||
    hasSubModulePermission(userProfile, 'employees', 'directory', 'add') ||
    hasSubModulePermission(userProfile, 'employees', 'directory', 'edit');
  const canNavLeaves = hasAnyModulePermission(userProfile, 'leaves');

  const fetchData = async () => {
    if (!userProfile || !canViewDashboard) {
      setFarms([]);
      setEmployees([]);
      setLeaveRecords([]);
      setAllClosures([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setFetchError(null);
    const sectionErr = { farms: false, employees: false, leaves: false, closures: false };
    const errorMessages: string[] = [];

    const recordErr = (section: keyof typeof sectionErr, err: any) => {
      sectionErr[section] = true;
      console.warn(`Dashboard ${section} fetch notice:`, err);
      if (err?.code === 'unavailable') {
        errorMessages.push('Cloud Firestore backend was temporarily unreachable.');
      } else if (err?.message) {
        errorMessages.push(`${section}: ${err.message}`);
      } else {
        errorMessages.push(`Unable to load ${section} metrics.`);
      }
    };

    try {
      // 1. Farms & 2. Employees (farm-scoped at query layer + active farm selection filter)
      let fList: Farm[] = [];
      let eList: Employee[] = [];
      const [farmsRes, empsRes] = await Promise.allSettled([
        getDocs(collection(db, 'Farms')),
        queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId),
      ]);

      if (farmsRes.status === 'fulfilled') {
        fList = farmsRes.value.docs.map((d) => {
          const fd = d.data() as Farm;
          return { ...fd, farmId: fd.farmId || d.id };
        });
      } else {
        recordErr('farms', farmsRes.reason);
      }
      setFarms(fList);

      if (empsRes.status === 'fulfilled') {
        eList = filterByActiveFarmScope(empsRes.value, userProfile, selectedFarmId, (e) => e.farm);
      } else {
        recordErr('employees', empsRes.reason);
      }
      setEmployees(eList);

      // 3. Leave Records & 4. Closures (farm-scoped + transferred employee history)
      let rList: LeaveRecord[] = [];
      let cList: LeaveClosure[] = [];
      const scopedEmpIds = new Set(eList.map((e) => (e.employeeId || '').trim().toLowerCase()).filter(Boolean));

      const [leavesRes, closuresRes] = await Promise.allSettled([
        queryByFarmScopeWithTransfers<LeaveRecord>('LeaveRecords', 'farmId', userProfile, selectedFarmId, eList),
        queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures', 'farmId', userProfile, selectedFarmId, eList),
      ]);

      if (leavesRes.status === 'fulfilled') {
        rList = leavesRes.value.filter((r) => {
          if (isInActiveFarmScope(userProfile, selectedFarmId, r.farmId)) return true;
          if (r.employeeId && scopedEmpIds.has(r.employeeId.trim().toLowerCase())) return true;
          return false;
        });
      } else {
        recordErr('leaves', leavesRes.reason);
      }
      setLeaveRecords(rList);

      const scopedLeaveIds = new Set(rList.map((r) => r.leaveId).filter(Boolean));
      if (closuresRes.status === 'fulfilled') {
        cList = closuresRes.value.filter((c) => {
          const directFarm = (c as any).farmId || (c as any).farm;
          if (directFarm && isInActiveFarmScope(userProfile, selectedFarmId, directFarm)) return true;
          if (c.leaveId && scopedLeaveIds.has(c.leaveId)) return true;
          if (c.employeeId && scopedEmpIds.has(c.employeeId.trim().toLowerCase())) return true;
          return false;
        });
        cList.sort(
          (a, b) =>
            new Date(b.closureDate || b.actualReturnDate || 0).getTime() -
            new Date(a.closureDate || a.actualReturnDate || 0).getTime()
        );
      } else {
        recordErr('closures', closuresRes.reason);
      }
      setAllClosures(cList);
      setFailedSections(sectionErr);

      if (errorMessages.length > 0) {
        setFetchError(Array.from(new Set(errorMessages)).join(' | '));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!userProfile) return;
    fetchData();
  }, [userProfile, selectedFarmId, farmContextVersion]);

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

  // Unclosed Overdue Transactions for "Leaves without Closure Overview" section (Section 5)
  const unclosedOverdueItems = getUnclosedOverdueTransactions(leaveRecords, allClosures, employees, todayStr);

  // Calculate Leave End Date for Overview Table
  const getLeaveEndDateDisplay = (rec: LeaveRecord) => {
    if ((rec as any).leaveEndDate) return formatDate((rec as any).leaveEndDate);
    if (rec.expectedReturnDate) {
      const d = new Date(rec.expectedReturnDate);
      d.setDate(d.getDate() - 1);
      return formatDate(d.toISOString().split('T')[0]);
    }
    return formatDate(rec.leaveStartDate);
  };

  // Recently Returned Closures (Top 5)
  const recentClosures = allClosures.slice(0, 5);

  return (
    <div className="bg-white min-h-full -m-4 sm:-m-6 md:-m-8 p-4 sm:p-6 md:p-8 space-y-5 font-sans">
      {/* Dashboard Header - Red background #E52B2B, 3 Left-Aligned Typography Lines */}
      <div className="bg-[#E52B2B] border border-red-800 p-6 sm:p-7 rounded-2xl shadow-lg text-white space-y-1.5">
        {/* LINE 1 — MAIN COMPANY TITLE */}
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight drop-shadow-xs">
          K&N's GP Poultry Farms
        </h1>

        {/* LINE 2 — SYSTEM TITLE */}
        <h2 className="text-lg sm:text-xl font-bold text-[#FFD43B] tracking-tight">
          Leave Management System
        </h2>

        {/* LINE 3 — DESCRIPTION */}
        <p className="text-xs sm:text-sm font-medium text-white max-w-3xl leading-relaxed pt-0.5">
          Real-time oversight across all Grand Parent poultry farms, staff active duty, leaves, and overdue rosters.
        </p>
      </div>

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
          onClick={() => canNavEmployees && onNavigate('Employee Management', 'Present/Active')}
          className={`dashboard-card bg-white p-5 rounded-2xl transition-all space-y-3 ${canNavEmployees ? 'cursor-pointer hover:-translate-y-0.5' : ''}`}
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
          onClick={() => canNavLeaves && onNavigate('Leave Management', 'active_leaves')}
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
          onClick={() => canNavLeaves && onNavigate('Leave Management', 'closure')}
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
            GP Farm-Wise Operational Strength
          </h2>
          <span className="text-xs text-slate-500 font-medium hidden sm:inline">
            Active staff breakdown per breeding farm
          </span>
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
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-900 text-sm tracking-tight">{farm.farmName}</span>
                  <span className="font-mono text-xs text-blue-700 font-extrabold bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200 shadow-2xs">
                    {farm.farmId}
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500 pt-0.5 border-t border-slate-100">
                  <span className="font-medium">Active Roster</span>
                  <span className="font-bold text-slate-700">{farmActiveEmployees.length} Total Staff</span>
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

      {/* Overdue Leaves List Table */}
      <div className="bg-white border border-[#D1D5DB] rounded-2xl p-6 space-y-4 dashboard-section-shadow">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
            <CalendarCheck className="w-5 h-5 text-blue-600" />
            Overdue Leaves List
          </h2>
          <button
            onClick={() => onNavigate('Leave Management', 'active_leaves')}
            className="text-xs text-blue-600 hover:text-blue-700 font-bold cursor-pointer hover:underline"
          >
            View All Leaves Without Closure →
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
          <table className="w-full text-left text-xs border-collapse bg-white">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
                <th className="px-4 py-3">Employee Name</th>
                <th className="px-4 py-3">Farm</th>
                <th className="px-4 py-3">Designation</th>
                <th className="px-4 py-3">Leave Start Date</th>
                <th className="px-4 py-3">Leave End Date</th>
                <th className="px-4 py-3 text-center">Total Leave Days</th>
                <th className="px-4 py-3 text-center text-rose-700 font-extrabold">Overdue Days</th>
                <th className="px-4 py-3 text-center">Leave Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800 bg-white">
              {unclosedOverdueItems.map(({ record: l, overdueDays }) => {
                const emp = employees.find((e) => e.employeeId === l.employeeId);
                const empName = l.employeeName || emp?.employeeName || l.employeeId;
                const farmName = getFarmDisplayName(l.farmId || emp?.farm);
                const desig = l.designation || emp?.designation || '—';

                return (
                  <tr key={l.leaveId} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3 font-bold text-slate-900">{empName}</td>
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

      {/* Recently Return Employees List Table */}
      <div className="bg-white border border-[#D1D5DB] rounded-2xl p-6 space-y-4 dashboard-section-shadow">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
            <RotateCcw className="w-5 h-5 text-emerald-600" />
            Recently Return Employees List
          </h2>
          <button
            onClick={() => onNavigate('Leave Management', 'closure')}
            className="text-xs text-blue-600 hover:text-blue-700 font-bold cursor-pointer hover:underline"
          >
            View Return Closures →
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
          <table className="w-full text-left text-xs border-collapse bg-white">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
                <th className="px-4 py-3">Employee Name</th>
                <th className="px-4 py-3">Farm</th>
                <th className="px-4 py-3">Designation</th>
                <th className="px-4 py-3">Return Date</th>
                <th className="px-4 py-3 text-center">Return Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800 bg-white">
              {recentClosures.map((c) => {
                const emp = employees.find((e) => e.employeeId === c.employeeId);
                const rec = leaveRecords.find((r) => r.leaveId === c.leaveId);
                const empName = (c as any).employeeName || emp?.employeeName || c.employeeId;
                const farmName = getFarmDisplayName((c as any).farmId || rec?.farmId || emp?.farm);
                const desig = (c as any).designation || rec?.designation || emp?.designation || '—';

                const displayReturnStatus =
                  c.returnStatus === 'On Time'
                    ? 'On Time'
                    : c.returnStatus === 'Early'
                    ? 'Early Return'
                    : 'Late / Overdue';

                return (
                  <tr key={c.returnId} className="hover:bg-slate-50/80 transition">
                    <td className="px-4 py-3 font-bold text-slate-900">{empName}</td>
                    <td className="px-4 py-3 font-medium text-slate-700">{farmName}</td>
                    <td className="px-4 py-3 text-slate-600">{desig}</td>
                    <td className="px-4 py-3 font-mono text-slate-800 font-semibold">
                      {formatDate(c.actualReturnDate)}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className={`inline-block px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                          c.returnStatus === 'On Time'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : c.returnStatus === 'Early'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {displayReturnStatus}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {recentClosures.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-400 italic">
                    No return closures logged yet.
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
