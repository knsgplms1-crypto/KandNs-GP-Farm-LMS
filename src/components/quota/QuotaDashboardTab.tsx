import React, { useMemo } from 'react';
import {
  FinancialYear,
  Employee,
  CarryForwardRecord,
  EmployeeQuotaSetup,
} from '../../types';
import {
  Users,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Calendar,
  Sparkles,
  Clock,
} from 'lucide-react';

interface QuotaDashboardTabProps {
  currentFY: FinancialYear | null;
  allFYs: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  employees: Employee[];
  quotaSetups: EmployeeQuotaSetup[];
  carryForwardRecords: CarryForwardRecord[];
  onNavigateTab: (tab: 'dashboard' | 'setup' | 'carry_forward' | 'fy', filterState?: any) => void;
  isPM: boolean;
}

export const QuotaDashboardTab: React.FC<QuotaDashboardTabProps> = ({
  currentFY,
  allFYs,
  selectedFYId,
  onSelectFY,
  employees,
  quotaSetups,
  carryForwardRecords,
  onNavigateTab,
  isPM,
}) => {
  // Active employees for this scope
  const activeEmployees = useMemo(() => {
    return employees.filter((e) => (e.employmentStatus as string) !== 'Inactive');
  }, [employees]);

  // Setups for selected Financial Year
  const setupsInSelectedFY = useMemo(() => {
    return quotaSetups.filter((s) => s.financialYearId === selectedFYId && s.isCompleted);
  }, [quotaSetups, selectedFYId]);

  const completedEmpIds = useMemo(() => {
    return new Set(setupsInSelectedFY.map((s) => s.employeeId));
  }, [setupsInSelectedFY]);

  // Employees Pending Quota Setup
  const pendingEmployees = useMemo(() => {
    return activeEmployees.filter((e) => !completedEmpIds.has(e.employeeId));
  }, [activeEmployees, completedEmpIds]);

  // Employees With Completed Quota Setup
  const completedEmployees = useMemo(() => {
    return activeEmployees.filter((e) => completedEmpIds.has(e.employeeId));
  }, [activeEmployees, completedEmpIds]);

  // Carry Forward Status for this FY
  const cfInFY = useMemo(() => {
    return carryForwardRecords.filter((cf) => cf.newFinancialYearId === selectedFYId);
  }, [carryForwardRecords, selectedFYId]);

  const cfCompletedCount = cfInFY.filter((cf) => cf.status === 'Completed').length;
  const cfPendingCount = cfInFY.filter((cf) => cf.status === 'Pending').length;

  return (
    <div className="space-y-6">
      {/* Financial Year Selector & Quick Summary Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900">Quota Operations Dashboard</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Overview of quota readiness, pending employee setups, and carry-forward status for the selected Financial Year.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <label className="text-xs font-semibold text-slate-600 whitespace-nowrap">
            Financial Year:
          </label>
          <select
            value={selectedFYId}
            onChange={(e) => onSelectFY(e.target.value)}
            className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
          >
            {allFYs.map((fy) => (
              <option key={fy.id} value={fy.id}>
                {fy.yearName} ({fy.id}) {fy.status === 'Current' ? '• Active' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 4 Core Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card A: Pending Quota Setup */}
        <div className="bg-white border border-amber-200 rounded-2xl p-5 shadow-xs flex flex-col justify-between relative overflow-hidden">
          <div className="absolute top-0 right-0 w-24 h-24 bg-amber-50 rounded-full blur-xl -mr-6 -mt-6 pointer-events-none" />
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                A. Pending Quota Setup
              </span>
              <span className="p-2 bg-amber-50 text-amber-600 rounded-xl">
                <Users className="w-4 h-4" />
              </span>
            </div>
            <div className="text-3xl font-extrabold text-amber-900">{pendingEmployees.length}</div>
            <p className="text-xs text-slate-500 mt-1">
              Active employees without completed quota setup in {selectedFYId}.
            </p>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => onNavigateTab('setup', { filter: 'pending' })}
              className="w-full flex items-center justify-center gap-1.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <span>Setup Quotas</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Card B: Completed Quota Setup */}
        <div className="bg-white border border-emerald-200 rounded-2xl p-5 shadow-xs flex flex-col justify-between relative overflow-hidden">
          <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-50 rounded-full blur-xl -mr-6 -mt-6 pointer-events-none" />
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                B. Completed Setup
              </span>
              <span className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                <CheckCircle2 className="w-4 h-4" />
              </span>
            </div>
            <div className="text-3xl font-extrabold text-emerald-900">{completedEmployees.length}</div>
            <p className="text-xs text-slate-500 mt-1">
              Active employees with complete yearly entitlement package configured.
            </p>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => onNavigateTab('setup', { filter: 'configured' })}
              className="w-full flex items-center justify-center gap-1.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
            >
              <span>View Completed Setups</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Card C: Carry Forward Status */}
        <div className="bg-white border border-blue-200 rounded-2xl p-5 shadow-xs flex flex-col justify-between relative overflow-hidden">
          <div className="absolute top-0 right-0 w-24 h-24 bg-blue-50 rounded-full blur-xl -mr-6 -mt-6 pointer-events-none" />
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                C. Carry Forward Status
              </span>
              <span className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                <Sparkles className="w-4 h-4" />
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <div className="text-3xl font-extrabold text-blue-900">{cfCompletedCount}</div>
              <span className="text-xs font-semibold text-slate-500">processed</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {cfPendingCount > 0 ? (
                <span className="text-amber-700 font-semibold">{cfPendingCount} pending records</span>
              ) : (
                'All eligible carry-forwards up-to-date.'
              )}
            </p>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => onNavigateTab('carry_forward')}
              className="w-full flex items-center justify-center gap-1.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <span>Carry Forward Wizard</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Card D: Important Alerts */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                D. System Alerts
              </span>
              <span className="p-2 bg-slate-100 text-slate-600 rounded-xl">
                <AlertTriangle className="w-4 h-4" />
              </span>
            </div>

            <div className="space-y-2">
              {pendingEmployees.length > 0 ? (
                <div className="flex items-start gap-2 p-2 bg-amber-50 rounded-xl border border-amber-200 text-amber-800 text-[11px]">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>{pendingEmployees.length} staff member(s) require quota initialization for {selectedFYId}.</span>
                </div>
              ) : (
                <div className="flex items-start gap-2 p-2 bg-emerald-50 rounded-xl border border-emerald-200 text-emerald-800 text-[11px]">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>All active employees have complete quota setup in {selectedFYId}.</span>
                </div>
              )}

              {cfPendingCount > 0 && (
                <div className="flex items-start gap-2 p-2 bg-blue-50 rounded-xl border border-blue-200 text-blue-800 text-[11px]">
                  <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                  <span>{cfPendingCount} carry-forward transaction(s) pending review.</span>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => onNavigateTab('fy')}
              className="w-full flex items-center justify-center gap-1.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
            >
              <span>Manage Financial Years</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
