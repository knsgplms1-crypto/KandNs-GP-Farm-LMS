import React, { useState, useEffect } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Employee, Farm, LeaveRecord, LeaveClosure, MainNavModule } from '../types';
import { NAV_CARD_GROUPS } from './AppLayout';
import { hasPermission } from '../utils/permissionUtils';
import {
  Building2,
  Users,
  CalendarCheck,
  AlertTriangle,
  UserCheck,
  Clock,
  RotateCcw,
  ArrowRight,
  TrendingUp,
  Layers,
} from 'lucide-react';

interface DashboardProps {
  onNavigate: (module: MainNavModule) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({ onNavigate }) => {
  const { userProfile, assignedFarm } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const userFarmId = userProfile?.assignedFarmId || '';

  const [farms, setFarms] = useState<Farm[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [recentClosures, setRecentClosures] = useState<LeaveClosure[]>([]);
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
      const cList = clsSnap.docs.map((d) => d.data() as LeaveClosure);
      setRecentClosures(cList.slice(0, 5));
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

  // Key metrics
  const totalEmployees = employees.length;
  const onDutyCount = employees.filter((e) => e.employeeStatus === 'Present/Active').length;
  const onLeaveCount = employees.filter((e) => e.employeeStatus === 'On Leave').length;
  const overdueCount = employees.filter((e) => e.employeeStatus === 'Overdue').length;

  const totalFarms = farms.length;
  const activeFarmsCount = farms.filter((f) => f.farmStatus === 'Active').length;
  const inactiveFarmsCount = farms.filter((f) => f.farmStatus === 'Inactive').length;

  const scheduledLeaves = leaveRecords.filter((r) => r.status === 'Scheduled');
  const activeLeaves = leaveRecords.filter((r) => r.status === 'Active');
  const overdueLeaves = leaveRecords.filter((r) => r.status === 'Overdue');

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

      {/* Top 4 KPI Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Employees */}
        <div
          onClick={() => onNavigate('Employee Management')}
          className="bg-white border border-slate-200 hover:border-slate-300 hover:shadow-md p-5 rounded-2xl cursor-pointer transition shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Total Staff</span>
            <div className="w-8 h-8 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-extrabold text-slate-900 font-mono">{totalEmployees}</span>
            <span className="text-[11px] text-slate-500 font-medium">Registered Staff</span>
          </div>
        </div>

        {/* On Duty */}
        <div
          onClick={() => onNavigate('Leave Reports')}
          className="bg-white border border-slate-200 hover:border-slate-300 hover:shadow-md p-5 rounded-2xl cursor-pointer transition shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-700">On Duty</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
              <UserCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-extrabold text-emerald-600 font-mono">{onDutyCount}</span>
            <span className="text-[11px] text-slate-500 font-medium">Present / Active</span>
          </div>
        </div>

        {/* On Leave */}
        <div
          onClick={() => onNavigate('Leave Management')}
          className="bg-white border border-slate-200 hover:border-slate-300 hover:shadow-md p-5 rounded-2xl cursor-pointer transition shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-700">On Leave</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-extrabold text-amber-600 font-mono">{onLeaveCount}</span>
            <span className="text-[11px] text-slate-500 font-medium">Active Leaves</span>
          </div>
        </div>

        {/* Overdue */}
        <div
          onClick={() => onNavigate('Leave Reports')}
          className="bg-white border border-slate-200 hover:border-slate-300 hover:shadow-md p-5 rounded-2xl cursor-pointer transition shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-700">Overdue Return</span>
            <div className="w-8 h-8 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-extrabold text-rose-600 font-mono">{overdueCount}</span>
            <span className="text-[11px] text-slate-500 font-medium">Requires Closure</span>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 5 VISUAL NAVIGATION CARDS */}
      {/* ========================================================================= */}
      <div className="pt-1">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {NAV_CARD_GROUPS.map((group) => {
            const visibleItems = group.items.filter((item) =>
              hasPermission(userProfile, item.moduleId, item.action)
            );
            if (visibleItems.length === 0) return null;

            return (
              <div
                key={group.id}
                className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-2xs hover:shadow-md transition-all flex flex-col justify-between"
              >
                {/* Navigation Links inside Card — Card begins directly with links */}
                <div className="space-y-1.5">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.label}
                        onClick={() => onNavigate(item.label)}
                        className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-50/90 hover:bg-blue-50/90 hover:border-blue-200 border border-slate-200/70 text-slate-800 hover:text-blue-700 transition group cursor-pointer text-left"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-7 h-7 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-600 group-hover:text-blue-600 group-hover:border-blue-200 shrink-0 transition shadow-2xs">
                            <Icon className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-bold block truncate">{item.label}</span>
                            <span className="text-[10px] text-slate-400 group-hover:text-slate-500 block truncate">{item.description}</span>
                          </div>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition shrink-0 ml-1" />
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Production Manager Exclusive Farm Overview */}
      {isPM && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div
            onClick={() => onNavigate('Farm Management')}
            className="bg-white border border-slate-200 p-5 rounded-2xl cursor-pointer hover:border-slate-300 hover:shadow-sm transition"
          >
            <span className="text-xs text-slate-500 block font-semibold">Total GP Farms</span>
            <span className="text-2xl font-bold text-slate-900 font-mono mt-1 block">{totalFarms}</span>
            <span className="text-[11px] text-slate-500">Configured branch farms</span>
          </div>
          <div
            onClick={() => onNavigate('Farm Management')}
            className="bg-white border border-slate-200 p-5 rounded-2xl cursor-pointer hover:border-slate-300 hover:shadow-sm transition"
          >
            <span className="text-xs text-emerald-700 block font-semibold">Active Farms</span>
            <span className="text-2xl font-bold text-emerald-600 font-mono mt-1 block">{activeFarmsCount}</span>
            <span className="text-[11px] text-slate-500">In operational roster</span>
          </div>
          <div
            onClick={() => onNavigate('Farm Management')}
            className="bg-white border border-slate-200 p-5 rounded-2xl cursor-pointer hover:border-slate-300 hover:shadow-sm transition"
          >
            <span className="text-xs text-slate-500 block font-semibold">Inactive Farms</span>
            <span className="text-2xl font-bold text-slate-600 font-mono mt-1 block">{inactiveFarmsCount}</span>
            <span className="text-[11px] text-slate-500">Historical records preserved</span>
          </div>
        </div>
      )}

      {/* Farm-wise Totals Grid */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" />
            GP Farm-Wise Operational Strength
          </h2>
          <button
            onClick={() => onNavigate('Leave Reports')}
            className="text-xs text-blue-600 hover:text-blue-700 font-semibold flex items-center gap-1"
          >
            Detailed Quantity Report <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {(isPM ? farms : farms.filter((f) => f.farmId === userFarmId)).map((farm) => {
            const farmEmployees = employees.filter((e) => e.farm === farm.farmId);
            const farmOnDuty = farmEmployees.filter((e) => e.employeeStatus === 'Present/Active').length;
            const farmOnLeave = farmEmployees.filter((e) => e.employeeStatus === 'On Leave').length;
            const farmOverdue = farmEmployees.filter((e) => e.employeeStatus === 'Overdue').length;

            return (
              <div key={farm.farmId} className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 text-xs">{farm.farmName}</span>
                  <span className="font-mono text-[10px] text-blue-700 font-bold bg-blue-50 px-2 py-0.5 rounded border border-blue-200">{farm.farmId}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs pt-1 border-t border-slate-200">
                  <div className="p-1.5 bg-white border border-slate-200 rounded-lg">
                    <span className="text-[10px] text-slate-500 block">Duty</span>
                    <span className="font-bold text-emerald-600">{farmOnDuty}</span>
                  </div>
                  <div className="p-1.5 bg-white border border-slate-200 rounded-lg">
                    <span className="text-[10px] text-slate-500 block">Leave</span>
                    <span className="font-bold text-amber-600">{farmOnLeave}</span>
                  </div>
                  <div className="p-1.5 bg-white border border-slate-200 rounded-lg">
                    <span className="text-[10px] text-slate-500 block">Overdue</span>
                    <span className="font-bold text-rose-600">{farmOverdue}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Two Columns: Active/Overdue Leaves & Recently Returned Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Active & Overdue Leaves Overview */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarCheck className="w-4 h-4 text-blue-600" />
              Active & Overdue Leaves Overview
            </h2>
            <button
              onClick={() => onNavigate('Leave Management')}
              className="text-xs text-blue-600 hover:text-blue-700 font-semibold"
            >
              View All
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {[...overdueLeaves, ...activeLeaves, ...scheduledLeaves].slice(0, 5).map((l) => (
              <div key={l.leaveId} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-slate-900 block">{l.employeeName}</span>
                  <span className="text-[11px] text-slate-500">
                    {l.leaveStartDate} → {l.expectedReturnDate} ({l.totalLeaveDays}d)
                  </span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                    l.status === 'Overdue'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : l.status === 'Active'
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {l.status}
                </span>
              </div>
            ))}
            {leaveRecords.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-400">No active leave records.</p>
            )}
          </div>
        </div>

        {/* Recently Returned Overview */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-emerald-600" />
              Recently Returned Overview
            </h2>
            <button
              onClick={() => onNavigate('Leave Reports')}
              className="text-xs text-blue-600 hover:text-blue-700 font-semibold"
            >
              View Reports
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {recentClosures.map((c) => (
              <div key={c.returnId} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-mono text-slate-900 font-bold block">{c.employeeId}</span>
                  <span className="text-[11px] text-slate-500">
                    Returned on: <strong className="text-slate-800">{c.actualReturnDate}</strong>
                  </span>
                </div>
                <div className="text-right">
                  <span
                    className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold border ${
                      c.returnStatus === 'On Time'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : c.returnStatus === 'Early'
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    {c.returnStatus}
                  </span>
                  {c.overdueDays > 0 && (
                    <span className="text-[10px] text-rose-600 block mt-0.5">+{c.overdueDays}d Late</span>
                  )}
                  {c.unusedDaysRestored > 0 && (
                    <span className="text-[10px] text-emerald-600 block mt-0.5">+{c.unusedDaysRestored}d Restored</span>
                  )}
                </div>
              </div>
            ))}
            {recentClosures.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-400">No return closures logged yet.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
