import React, { useState, useEffect } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Employee, Farm, LeaveRecord, LeaveClosure, MainNavModule } from '../types';
import { getAuthoritativeLeaveStatus } from '../utils/leaveCalculations';
import { formatDate } from '../utils/dateUtils';
import {
  Building2,
  Users,
  CalendarCheck,
  AlertTriangle,
  UserCheck,
  Clock,
  RotateCcw,
  User,
} from 'lucide-react';

interface DashboardProps {
  onNavigate: (module: MainNavModule, subTab?: string) => void;
}

/**
 * Determine the authoritative operational status for an active employee.
 * Rules:
 * 1. Only active employees can be classified into On Duty, On Leave, or Overdue.
 * 2. Overdue: Has an open leave record past expected return date without return closure.
 * 3. On Leave: Has an active open leave assignment without return closure.
 * 4. On Duty: No open active/overdue leave records (or return closure completed).
 */
const getEmployeeOperationalCategory = (
  emp: Employee,
  leaveRecords: LeaveRecord[],
  closures: LeaveClosure[],
  todayStr: string
): 'Overdue' | 'On Leave' | 'On Duty' | 'Inactive' => {
  const isActive =
    (emp.employeeStatus === 'Active' || emp.employmentStatus === 'Active') &&
    emp.employeeStatus !== 'Inactive' &&
    emp.employmentStatus !== 'Inactive';

  if (!isActive) return 'Inactive';

  const empRecords = leaveRecords.filter((r) => r.employeeId === emp.employeeId);
  const openRecords = empRecords.filter((r) => {
    const st = (r.status || '').trim();
    if (st === 'Cancelled' || st === 'Rejected' || st === 'Returned' || st === 'Closed') return false;
    if (closures.some((c) => c.leaveId === r.leaveId)) return false;
    return true;
  });

  const hasOverdue = openRecords.some((r) => getAuthoritativeLeaveStatus(r, closures, todayStr) === 'Overdue');
  if (hasOverdue) return 'Overdue';

  const hasActive = openRecords.some((r) => getAuthoritativeLeaveStatus(r, closures, todayStr) === 'Active');
  if (hasActive) return 'On Leave';

  return 'On Duty';
};

export const Dashboard: React.FC<DashboardProps> = ({ onNavigate }) => {
  const { userProfile, assignedFarm } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const userFarmId = userProfile?.assignedFarmId || '';

  const [farms, setFarms] = useState<Farm[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [allClosures, setAllClosures] = useState<LeaveClosure[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const fetchData = async () => {
    setLoading(true);
    setFetchError(null);
    try {
      // 1. Farms
      const farmSnap = await getDocs(collection(db, 'Farms'));
      const fList = farmSnap.docs.map((d) => d.data() as Farm);
      setFarms(fList);

      // 2. Employees
      const empSnap = await getDocs(collection(db, 'Employees'));
      let eList = empSnap.docs.map((d) => d.data() as Employee);
      if (!isPM && userFarmId) {
        eList = eList.filter((e) => e.farm === userFarmId);
      }
      setEmployees(eList);

      // 3. Leave Records
      const recSnap = await getDocs(collection(db, 'LeaveRecords'));
      let rList = recSnap.docs.map((d) => d.data() as LeaveRecord);
      if (!isPM && userFarmId) {
        rList = rList.filter((r) => r.farmId === userFarmId);
      }
      setLeaveRecords(rList);

      // 4. Closures
      const clsSnap = await getDocs(collection(db, 'LeaveClosures'));
      let cList = clsSnap.docs.map((d) => d.data() as LeaveClosure);
      if (!isPM && userFarmId) {
        cList = cList.filter((c) => (c as any).farmId === userFarmId || (c as any).farm === userFarmId);
      }
      cList.sort(
        (a, b) =>
          new Date(b.closureDate || b.actualReturnDate || 0).getTime() -
          new Date(a.closureDate || a.actualReturnDate || 0).getTime()
      );
      setAllClosures(cList);
    } catch (err: any) {
      console.warn('Dashboard metrics fetch notice:', err);
      if (err?.code === 'unavailable') {
        setFetchError('Cloud Firestore backend was temporarily unreachable. The client is reconnecting...');
      } else {
        setFetchError(err?.message || 'Unable to load all dashboard metrics.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [userProfile]);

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
  const activeEmployees = employees.filter(
    (e) =>
      (e.employeeStatus === 'Active' || e.employmentStatus === 'Active') &&
      e.employeeStatus !== 'Inactive' &&
      e.employmentStatus !== 'Inactive'
  );

  const activeEmployeeCounts = activeEmployees.reduce(
    (acc, emp) => {
      const cat = getEmployeeOperationalCategory(emp, leaveRecords, allClosures, todayStr);
      if (cat === 'On Duty') acc.onDuty++;
      else if (cat === 'On Leave') acc.onLeave++;
      else if (cat === 'Overdue') acc.overdue++;
      return acc;
    },
    { onDuty: 0, onLeave: 0, overdue: 0 }
  );

  const totalEmployees = activeEmployees.length;
  const onDutyCount = activeEmployeeCounts.onDuty;
  const onLeaveCount = activeEmployeeCounts.onLeave;
  const overdueCount = activeEmployeeCounts.overdue;

  const totalFarms = farms.length;
  const activeFarmsCount = farms.filter((f) => f.farmStatus === 'Active').length;
  const inactiveFarmsCount = farms.filter((f) => f.farmStatus === 'Inactive').length;

  // Derive Open Active & Overdue Leave Records
  const openLeaveRecords = leaveRecords
    .filter((r) => {
      const st = (r.status || '').trim();
      if (st === 'Cancelled' || st === 'Rejected' || st === 'Returned' || st === 'Closed') return false;
      if (allClosures.some((c) => c.leaveId === r.leaveId)) return false;
      const emp = employees.find((e) => e.employeeId === r.employeeId);
      if (
        emp &&
        (emp.employeeStatus === 'Inactive' || emp.employmentStatus === 'Inactive')
      ) {
        return false;
      }
      return true;
    })
    .map((r) => {
      const liveSt = getAuthoritativeLeaveStatus(r, allClosures, todayStr);
      return {
        record: r,
        liveStatus: liveSt === 'Overdue' ? 'Overdue' : 'Active',
      };
    })
    .sort((a, b) => {
      if (a.liveStatus === 'Overdue' && b.liveStatus !== 'Overdue') return -1;
      if (a.liveStatus !== 'Overdue' && b.liveStatus === 'Overdue') return 1;
      return (b.record.leaveStartDate || '').localeCompare(a.record.leaveStartDate || '');
    });

  // Calculate Leave End Date for Overview Table (Day before Expected Return or explicit end date)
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
    <div className="space-y-6">
      {/* Banner / Scope Info */}
      <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm text-white">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400">
            {isPM ? 'Company-wide Executive Portal' : `Assigned Scope: ${assignedFarm?.farmName || userFarmId}`}
          </span>
          <h1 className="text-2xl font-extrabold text-white mt-1 tracking-tight">
            K&N's GP Farm Leave Dashboard
          </h1>
          <p className="text-xs text-slate-300 mt-1 max-w-xl">
            {isPM
              ? 'Real-time oversight across all Grand Parent poultry breeding farms, staff active duty, leaves, and overdue rosters.'
              : `Operational dashboard for ${assignedFarm?.farmName || userFarmId} with view-only or managerial staff permissions.`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('Leave Management')}
            className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
          >
            <CalendarCheck className="w-4 h-4" />
            <span>Manage Leaves</span>
          </button>
        </div>
      </div>

      {fetchError && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 flex items-center gap-2 font-medium">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{fetchError}</span>
        </div>
      )}

      {/* Top 4 KPI Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Employees */}
        <div
          onClick={() => onNavigate('Employee Management')}
          className="bg-white border border-slate-200 hover:border-slate-300 hover:shadow-md p-5 rounded-2xl cursor-pointer transition shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-600 uppercase tracking-wider">Active Staff</span>
            <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700">
              <Users className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-slate-900 font-mono">{totalEmployees}</span>
            <span className="text-[11px] text-slate-500 font-medium">Active Staff</span>
          </div>
        </div>

        {/* On Duty */}
        <div
          onClick={() => onNavigate('Employee Management', 'Present/Active')}
          className="bg-white border border-slate-200 hover:border-emerald-300 hover:shadow-md p-5 rounded-2xl cursor-pointer transition shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider">On Duty</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
              <UserCheck className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-emerald-600 font-mono">{onDutyCount}</span>
            <span className="text-[11px] text-emerald-800 font-bold">Present / Active</span>
          </div>
        </div>

        {/* On Leave */}
        <div
          onClick={() => onNavigate('Leave Management', 'active_leaves')}
          className="bg-white border border-slate-200 hover:border-amber-300 hover:shadow-md p-5 rounded-2xl cursor-pointer transition shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-800 uppercase tracking-wider">On Leave</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
              <Clock className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-amber-600 font-mono">{onLeaveCount}</span>
            <span className="text-[11px] text-amber-800 font-bold">Active Leaves</span>
          </div>
        </div>

        {/* Overdue */}
        <div
          onClick={() => onNavigate('Leave Management', 'closure')}
          className="bg-white border border-slate-200 hover:border-rose-300 hover:shadow-md p-5 rounded-2xl cursor-pointer transition shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-rose-800 uppercase tracking-wider">Overdue</span>
            <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-rose-600 font-mono">{overdueCount}</span>
            <span className="text-[11px] text-rose-800 font-bold">Requires Closure</span>
          </div>
        </div>
      </div>

      {/* Production Manager Exclusive Farm Overview */}
      {isPM && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div
            onClick={() => onNavigate('Farm Management')}
            className="bg-white border border-slate-200 p-5 rounded-2xl cursor-pointer hover:border-slate-300 hover:shadow-xs transition"
          >
            <span className="text-xs text-slate-500 block font-semibold">Total GP Farms</span>
            <span className="text-2xl font-bold text-slate-900 font-mono mt-1 block">{totalFarms}</span>
            <span className="text-[11px] text-slate-500">Configured branch farms</span>
          </div>
          <div
            onClick={() => onNavigate('Farm Management')}
            className="bg-white border border-slate-200 p-5 rounded-2xl cursor-pointer hover:border-slate-300 hover:shadow-xs transition"
          >
            <span className="text-xs text-emerald-700 block font-semibold">Active Farms</span>
            <span className="text-2xl font-bold text-emerald-600 font-mono mt-1 block">{activeFarmsCount}</span>
            <span className="text-[11px] text-slate-500">In operational roster</span>
          </div>
          <div
            onClick={() => onNavigate('Farm Management')}
            className="bg-white border border-slate-200 p-5 rounded-2xl cursor-pointer hover:border-slate-300 hover:shadow-xs transition"
          >
            <span className="text-xs text-slate-500 block font-semibold">Inactive Farms</span>
            <span className="text-2xl font-bold text-slate-600 font-mono mt-1 block">{inactiveFarmsCount}</span>
            <span className="text-[11px] text-slate-500">Historical records preserved</span>
          </div>
        </div>
      )}

      {/* Farm-wise Totals Grid */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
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
          {(isPM ? farms : farms.filter((f) => f.farmId === userFarmId)).map((farm) => {
            const farmActiveEmployees = activeEmployees.filter((e) => e.farm === farm.farmId);
            const farmCounts = farmActiveEmployees.reduce(
              (acc, emp) => {
                const cat = getEmployeeOperationalCategory(emp, leaveRecords, allClosures, todayStr);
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
                className="p-5 bg-white border border-slate-200/90 hover:border-slate-300 rounded-2xl shadow-xs space-y-4 transition-all"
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

      {/* Active and Overdue Leaves Overview Table */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
            <CalendarCheck className="w-5 h-5 text-blue-600" />
            Active & Overdue Leaves Overview
          </h2>
          <button
            onClick={() => onNavigate('Leave Management', 'active_leaves')}
            className="text-xs text-blue-600 hover:text-blue-700 font-bold cursor-pointer hover:underline"
          >
            View All Active Leaves →
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
                <th className="px-4 py-3">Employee Name</th>
                <th className="px-4 py-3">Farm</th>
                <th className="px-4 py-3">Designation</th>
                <th className="px-4 py-3">Leave Start Date</th>
                <th className="px-4 py-3">Leave End Date</th>
                <th className="px-4 py-3 text-center">Total Leave Days</th>
                <th className="px-4 py-3 text-center">Leave Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {openLeaveRecords.slice(0, 8).map(({ record: l, liveStatus }) => {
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
                    <td className="px-4 py-3 text-center">
                      <span
                        className={`inline-block px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                          liveStatus === 'Overdue'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {liveStatus}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {openLeaveRecords.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-400 italic">
                    No active or overdue leave records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recently Returned Overview Table */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
            <RotateCcw className="w-5 h-5 text-emerald-600" />
            Recently Returned Overview
          </h2>
          <button
            onClick={() => onNavigate('Leave Management', 'closure')}
            className="text-xs text-blue-600 hover:text-blue-700 font-bold cursor-pointer hover:underline"
          >
            View Return Closures →
          </button>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
                <th className="px-4 py-3">Employee Name</th>
                <th className="px-4 py-3">Farm</th>
                <th className="px-4 py-3">Designation</th>
                <th className="px-4 py-3">Return Date</th>
                <th className="px-4 py-3 text-center">Return Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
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
