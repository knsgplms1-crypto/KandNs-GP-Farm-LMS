import React from 'react';
import {
  Calendar,
  Users,
  CheckCircle2,
  AlertTriangle,
  Coins,
  TrendingUp,
  Clock,
  ArrowRight,
  ShieldAlert,
  ArrowUpRight,
  Sparkles,
  PieChart,
} from 'lucide-react';
import { FinancialYear, EmployeeQuota, CarryForwardRecord, QuotaAdjustment } from '../../types';

interface QuotaDashboardTabProps {
  currentFY: FinancialYear | null;
  allFYs: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  totalActiveEmployees: number;
  employeesWithQuotaCount: number;
  employeesWithCompleteQuotaCount: number;
  employeesWithoutQuotaCount: number;
  totalAllocatedQuota: number;
  totalAdjustmentsCount: number;
  totalAdjustmentsNet: number;
  totalUsed: number;
  totalRemaining: number;
  totalCarryForward: number;
  carryForwardPendingCount: number;
  carryForwardCompletedCount: number;
  exceptionsList: {
    employeeId: string;
    employeeName: string;
    farmId: string;
    issue: string;
    severity: 'high' | 'medium';
  }[];
  onNavigateTab: (tab: 'setup' | 'adjustment' | 'balance' | 'carry_forward' | 'fy' | 'reports', filterState?: any) => void;
  isPM: boolean;
}

export const QuotaDashboardTab: React.FC<QuotaDashboardTabProps> = ({
  currentFY,
  allFYs,
  selectedFYId,
  onSelectFY,
  totalActiveEmployees,
  employeesWithQuotaCount,
  employeesWithCompleteQuotaCount,
  employeesWithoutQuotaCount,
  totalAllocatedQuota,
  totalAdjustmentsCount,
  totalAdjustmentsNet,
  totalUsed,
  totalRemaining,
  totalCarryForward,
  carryForwardPendingCount,
  carryForwardCompletedCount,
  exceptionsList,
  onNavigateTab,
}) => {
  const selectedFY = allFYs.find((f) => f.id === selectedFYId) || currentFY;

  return (
    <div className="space-y-6">
      {/* Top FY Selector Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase bg-blue-100 text-blue-700 border border-blue-200">
              {selectedFY?.status || 'Active'} FY
            </span>
            <h2 className="text-lg font-bold text-slate-900">
              {selectedFY?.yearName || 'Financial Year'} Quota Overview
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Period: <span className="font-semibold text-slate-700">{selectedFY?.startDate || '1 July'}</span> to{' '}
            <span className="font-semibold text-slate-700">{selectedFY?.endDate || '30 June'}</span> · Centralized live leave balance & quota metrics.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label className="text-xs font-semibold text-slate-600 whitespace-nowrap">Select Financial Year:</label>
          <select
            value={selectedFYId}
            onChange={(e) => onSelectFY(e.target.value)}
            className="px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
          >
            {allFYs.map((fy) => (
              <option key={fy.id} value={fy.id}>
                {fy.yearName} ({fy.status})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 13 Summary Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Current Financial Year */}
        <div
          onClick={() => onNavigateTab('fy')}
          className="bg-white border border-slate-200 hover:border-blue-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Financial Year</span>
            <div className="w-8 h-8 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600 group-hover:scale-105 transition">
              <Calendar className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-xl font-bold text-slate-900">{selectedFY?.yearName || 'FY 2026–27'}</h3>
            <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
              <span className={`font-semibold ${selectedFY?.status === 'Current' ? 'text-emerald-600' : selectedFY?.status === 'Closed' ? 'text-amber-600' : 'text-blue-600'}`}>
                Status: {selectedFY?.status || 'Current'}
              </span>
              <span className="text-[10px] text-blue-600 flex items-center gap-0.5 group-hover:underline">
                Manage FY <ArrowUpRight className="w-3 h-3" />
              </span>
            </div>
          </div>
        </div>

        {/* Card 2: Total Employees */}
        <div
          onClick={() => onNavigateTab('setup')}
          className="bg-white border border-slate-200 hover:border-blue-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Employees</span>
            <div className="w-8 h-8 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600 group-hover:scale-105 transition">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-slate-900 font-mono">{totalActiveEmployees}</h3>
            <p className="mt-1 text-xs text-slate-500">Active employees applicable to this FY</p>
          </div>
        </div>

        {/* Card 3: Employees with Quota */}
        <div
          onClick={() => onNavigateTab('setup', { filter: 'with_quota' })}
          className="bg-white border border-slate-200 hover:border-emerald-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Employees with Quota</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 group-hover:scale-105 transition">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-emerald-700 font-mono">{employeesWithQuotaCount}</h3>
            <p className="mt-1 text-xs text-slate-500">
              {totalActiveEmployees > 0 ? `${Math.round((employeesWithQuotaCount / totalActiveEmployees) * 100)}% of total active staff` : '0%'}
            </p>
          </div>
        </div>

        {/* Card 4: Employees with Complete Quota */}
        <div
          onClick={() => onNavigateTab('setup', { filter: 'complete_quota' })}
          className="bg-white border border-slate-200 hover:border-emerald-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Complete Quota</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-700 group-hover:scale-105 transition">
              <Sparkles className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-emerald-800 font-mono">{employeesWithCompleteQuotaCount}</h3>
            <p className="mt-1 text-xs text-slate-500">All applicable leave types configured</p>
          </div>
        </div>

        {/* Card 5: Employees without Quota */}
        <div
          onClick={() => onNavigateTab('setup', { filter: 'without_quota' })}
          className="bg-white border border-slate-200 hover:border-rose-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Without Quota</span>
            <div className="w-8 h-8 rounded-xl bg-rose-50 flex items-center justify-center text-rose-600 group-hover:scale-105 transition">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-rose-700 font-mono">{employeesWithoutQuotaCount}</h3>
            <p className="mt-1 text-xs text-rose-600 font-semibold flex items-center gap-1">
              {employeesWithoutQuotaCount > 0 ? 'Requires quota assignment' : 'All employees initialized'}
            </p>
          </div>
        </div>

        {/* Card 6: Total Allocated Quota */}
        <div
          onClick={() => onNavigateTab('reports')}
          className="bg-white border border-slate-200 hover:border-blue-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Allocated Quota</span>
            <div className="w-8 h-8 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600 group-hover:scale-105 transition">
              <Coins className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-blue-700 font-mono">{totalAllocatedQuota} <span className="text-xs font-normal text-slate-500">days</span></h3>
            <p className="mt-1 text-xs text-slate-500">Sum of revised quotas (excl. unlimited LWP)</p>
          </div>
        </div>

        {/* Card 7: Total Quota Adjustments */}
        <div
          onClick={() => onNavigateTab('adjustment')}
          className="bg-white border border-slate-200 hover:border-purple-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Adjustments</span>
            <div className="w-8 h-8 rounded-xl bg-purple-50 flex items-center justify-center text-purple-600 group-hover:scale-105 transition">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-purple-700 font-mono">{totalAdjustmentsCount}</h3>
            <p className="mt-1 text-xs text-slate-500">
              Net: <span className="font-bold text-purple-800 font-mono">{totalAdjustmentsNet > 0 ? `+${totalAdjustmentsNet}` : totalAdjustmentsNet}d</span> across {totalAdjustmentsCount} action(s)
            </p>
          </div>
        </div>

        {/* Card 8: Total Used */}
        <div
          onClick={() => onNavigateTab('reports')}
          className="bg-white border border-slate-200 hover:border-amber-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Used</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600 group-hover:scale-105 transition">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-amber-700 font-mono">{totalUsed} <span className="text-xs font-normal text-slate-500">days</span></h3>
            <p className="mt-1 text-xs text-slate-500">Derived from Leave Management transactions</p>
          </div>
        </div>

        {/* Card 9: Total Remaining */}
        <div
          onClick={() => onNavigateTab('reports')}
          className="bg-white border border-slate-200 hover:border-emerald-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Remaining</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 group-hover:scale-105 transition">
              <PieChart className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-emerald-600 font-mono">{totalRemaining} <span className="text-xs font-normal text-slate-500">days</span></h3>
            <p className="mt-1 text-xs text-slate-500">Quota + Carry Forward − Used</p>
          </div>
        </div>

        {/* Card 10: Total Carry Forward */}
        <div
          onClick={() => onNavigateTab('carry_forward')}
          className="bg-white border border-slate-200 hover:border-teal-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Carry Forward</span>
            <div className="w-8 h-8 rounded-xl bg-teal-50 flex items-center justify-center text-teal-600 group-hover:scale-105 transition">
              <ArrowRight className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-teal-700 font-mono">{totalCarryForward} <span className="text-xs font-normal text-slate-500">days</span></h3>
            <p className="mt-1 text-xs text-slate-500">Brought forward into {selectedFY?.yearName || 'this year'}</p>
          </div>
        </div>

        {/* Card 11: Carry Forward Pending */}
        <div
          onClick={() => onNavigateTab('carry_forward', { status: 'Pending' })}
          className="bg-white border border-slate-200 hover:border-amber-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Carry Forward Pending</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600 group-hover:scale-105 transition">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-amber-700 font-mono">{carryForwardPendingCount}</h3>
            <p className="mt-1 text-xs text-slate-500">Eligible records awaiting review / confirm</p>
          </div>
        </div>

        {/* Card 12: Carry Forward Completed */}
        <div
          onClick={() => onNavigateTab('carry_forward', { status: 'Completed' })}
          className="bg-white border border-slate-200 hover:border-emerald-300 p-4 rounded-2xl shadow-sm transition hover:shadow-md cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Carry Forward Completed</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 group-hover:scale-105 transition">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <h3 className="text-2xl font-black text-emerald-700 font-mono">{carryForwardCompletedCount}</h3>
            <p className="mt-1 text-xs text-slate-500">Transferred and applied to live quota</p>
          </div>
        </div>
      </div>

      {/* Card 13: Quota Exceptions Box */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-rose-50 flex items-center justify-center text-rose-600">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Quota Exceptions & Attention Items ({exceptionsList.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                System integrity monitoring: missing quotas, pending carry forward, and rule discrepancies.
              </p>
            </div>
          </div>
          {exceptionsList.length > 0 && (
            <button
              onClick={() => onNavigateTab('setup', { filter: 'without_quota' })}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer"
            >
              Resolve Missing Quotas <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {exceptionsList.length === 0 ? (
          <div className="p-4 bg-emerald-50/60 border border-emerald-200 rounded-xl flex items-center gap-3 text-xs text-emerald-800">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <span className="font-bold">No Quota Exceptions Detected!</span>
              <p className="text-[11px] text-emerald-700 mt-0.5">
                All applicable active employees have valid leave quotas assigned for {selectedFY?.yearName || 'this year'}.
              </p>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
            {exceptionsList.map((item, idx) => (
              <div
                key={idx}
                className="p-3 flex items-center justify-between text-xs hover:bg-slate-50 transition"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      item.severity === 'high' ? 'bg-rose-500' : 'bg-amber-500'
                    }`}
                  />
                  <div>
                    <span className="font-mono font-bold text-slate-900">{item.employeeId}</span>
                    <span className="text-slate-500 mx-1.5">·</span>
                    <span className="font-semibold text-slate-800">{item.employeeName}</span>
                    <span className="text-slate-400 text-[11px] ml-2">Farm: {item.farmId}</span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      item.severity === 'high'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}
                  >
                    {item.issue}
                  </span>
                  <button
                    onClick={() => onNavigateTab('setup', { empId: item.employeeId })}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg border border-blue-200 transition cursor-pointer"
                  >
                    Setup
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
