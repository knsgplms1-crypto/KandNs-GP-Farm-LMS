import React, { useState } from 'react';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  Farm,
  Designation,
} from '../../types';
import {
  FileSpreadsheet,
  Download,
  Search,
  Filter,
  Building2,
  Calendar,
  Layers,
  Coins,
  CheckCircle2,
  AlertTriangle,
  X,
} from 'lucide-react';
import { exportToExcel } from './quotaUtils';

interface QuotaReportsTabProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  quotas: EmployeeQuota[];
  isPM: boolean;
  userFarmId: string;
}

export const QuotaReportsTab: React.FC<QuotaReportsTabProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  selectedFYId,
  onSelectFY,
  quotas,
  isPM,
  userFarmId,
}) => {
  // Report View Modes
  const [reportType, setReportType] = useState<'employee' | 'farm' | 'leavetype' | 'fy'>('employee');

  // Filters
  const [filterFarm, setFilterFarm] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesig, setFilterDesig] = useState('ALL');
  const [filterLt, setFilterLt] = useState('ALL');
  const [filterCategory, setFilterCategory] = useState('ALL');
  const [filterBalanceStatus, setFilterBalanceStatus] = useState<
    'ALL' | 'has_remaining' | 'exhausted' | 'has_carry_forward' | 'has_adjustments'
  >('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const currentFY = financialYears.find((f) => f.id === selectedFYId);

  const getFarmName = (farmId: string) => {
    const f = farms.find((farm) => farm.farmId === farmId);
    return f ? f.farmName : farmId;
  };

  // Base Quotas for this FY & Farm-scope restricted
  const scopedQuotas = quotas.filter((q) => {
    if (q.financialYearId !== selectedFYId) return false;
    if (!isPM && userFarmId && q.farmId !== userFarmId) return false;
    if (filterFarm !== 'ALL' && q.farmId !== filterFarm) return false;
    if (filterDesig !== 'ALL' && q.designation !== filterDesig) return false;
    if (filterLt !== 'ALL' && q.leaveTypeId !== filterLt) return false;
    if (filterCategory !== 'ALL' && q.category !== filterCategory) return false;

    if (searchQuery.trim()) {
      const term = searchQuery.toLowerCase().trim();
      const matchEmpId = q.employeeId.toLowerCase().includes(term);
      const matchEmpName = q.employeeName.toLowerCase().includes(term);
      if (!matchEmpId && !matchEmpName) return false;
    }

    if (filterBalanceStatus === 'has_remaining') {
      return q.remaining > 0;
    }
    if (filterBalanceStatus === 'exhausted') {
      return q.quotaType !== 'Unlimited' && q.remaining <= 0;
    }
    if (filterBalanceStatus === 'has_carry_forward') {
      return q.carryForward > 0;
    }
    if (filterBalanceStatus === 'has_adjustments') {
      return q.adjustments !== 0;
    }

    return true;
  });

  // Export to Excel
  const handleExportExcel = () => {
    if (scopedQuotas.length === 0) return;

    const dataToExport = scopedQuotas.map((q) => {
      const isUnlimited = q.quotaType === 'Unlimited';
      return {
        'Employee ID': q.employeeId,
        'Employee Name': q.employeeName,
        'Farm ID': q.farmId,
        'Farm Name': getFarmName(q.farmId),
        'Designation': q.designation,
        'Financial Year': q.financialYearName || q.financialYearId,
        'Leave Type': q.leaveTypeName,
        'Category': q.category,
        'Original Quota': isUnlimited ? 'Unlimited' : q.originalQuota,
        'Adjustments': isUnlimited ? 0 : q.adjustments,
        'Revised Quota': isUnlimited ? 'Unlimited' : q.revisedQuota,
        'Carry Forward': isUnlimited ? 0 : q.carryForward,
        'Used Leave Days': q.used,
        'Available Remaining': isUnlimited ? 'Unlimited' : q.remaining,
        'Closing Balance': q.closingBalance ?? (currentFY?.status === 'Closed' ? q.remaining : 'Active'),
      };
    });

    const fileName = `KNS_GP_Quota_Report_${selectedFYId}_${new Date().toISOString().split('T')[0]}`;
    exportToExcel(dataToExport, 'Quota Report', fileName);
  };

  // Grouped Summaries for Farm-wise Report
  const farmWiseSummary = farms
    .filter((f) => isPM || !userFarmId || f.farmId === userFarmId)
    .map((f) => {
      const farmQuotas = scopedQuotas.filter((q) => q.farmId === f.farmId);
      const employeesInFarm = new Set(farmQuotas.map((q) => q.employeeId)).size;
      const totalAllocated = farmQuotas
        .filter((q) => q.quotaType !== 'Unlimited')
        .reduce((sum, q) => sum + q.revisedQuota, 0);
      const totalCF = farmQuotas.reduce((sum, q) => sum + (q.carryForward || 0), 0);
      const totalUsed = farmQuotas.reduce((sum, q) => sum + (q.used || 0), 0);
      const totalRemaining = farmQuotas
        .filter((q) => q.quotaType !== 'Unlimited')
        .reduce((sum, q) => sum + q.remaining, 0);

      return {
        farmId: f.farmId,
        farmName: f.farmName,
        employeesWithQuota: employeesInFarm,
        totalAllocated,
        totalCarryForward: totalCF,
        totalUsed,
        totalRemaining,
      };
    });

  // Grouped Summaries for LeaveType-wise Report
  const leaveTypeWiseSummary = leaveTypes.map((lt) => {
    const ltQuotas = scopedQuotas.filter((q) => q.leaveTypeId === lt.leaveTypeId);
    const isUnlimited = lt.quotaType === 'Unlimited';
    const totalAllocated = isUnlimited ? 'Unlimited' : ltQuotas.reduce((sum, q) => sum + q.revisedQuota, 0);
    const totalCF = ltQuotas.reduce((sum, q) => sum + (q.carryForward || 0), 0);
    const totalUsed = ltQuotas.reduce((sum, q) => sum + (q.used || 0), 0);
    const totalRemaining = isUnlimited ? 'Unlimited' : ltQuotas.reduce((sum, q) => sum + q.remaining, 0);

    return {
      leaveTypeId: lt.leaveTypeId,
      leaveTypeName: lt.leaveTypeName,
      category: lt.category,
      employeeCount: ltQuotas.length,
      totalAllocated,
      totalCarryForward: totalCF,
      totalUsed,
      totalRemaining,
    };
  });

  return (
    <div className="space-y-6">
      {/* Header and Export Action */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
              Quota Reports & Analytical Export
            </h2>
            <p className="text-xs text-slate-500">
              Generate structured reports by Employee, Farm, Leave Type, or Financial Year.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={scopedQuotas.length === 0}
              className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>Export to Excel ({scopedQuotas.length})</span>
            </button>
          </div>
        </div>

        {/* Report Perspective Tabs */}
        <div className="flex flex-wrap items-center gap-2 pb-2">
          <button
            onClick={() => setReportType('employee')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              reportType === 'employee' ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Employee-wise Report
          </button>
          <button
            onClick={() => setReportType('farm')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              reportType === 'farm' ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Farm-wise Report
          </button>
          <button
            onClick={() => setReportType('leavetype')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
              reportType === 'leavetype' ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Leave Type-wise Report
          </button>
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {/* FY */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Financial Year:</label>
            <select
              value={selectedFYId}
              onChange={(e) => onSelectFY(e.target.value)}
              className="w-full py-1.5 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.status})
                </option>
              ))}
            </select>
          </div>

          {/* Farm */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm:</label>
            <select
              value={filterFarm}
              onChange={(e) => setFilterFarm(e.target.value)}
              disabled={!isPM}
              className="w-full py-1.5 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-60"
            >
              {isPM && <option value="ALL">All GP Farms</option>}
              {farms.map((f) => (
                <option key={f.farmId} value={f.farmId}>
                  {f.farmName} ({f.farmId})
                </option>
              ))}
            </select>
          </div>

          {/* Designation */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Designation:</label>
            <select
              value={filterDesig}
              onChange={(e) => setFilterDesig(e.target.value)}
              className="w-full py-1.5 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Designations</option>
              {designations.map((d) => (
                <option key={d.designationId} value={d.designationName}>
                  {d.designationName}
                </option>
              ))}
            </select>
          </div>

          {/* Leave Type */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Type:</label>
            <select
              value={filterLt}
              onChange={(e) => setFilterLt(e.target.value)}
              className="w-full py-1.5 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Leave Types</option>
              {leaveTypes.map((lt) => (
                <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                  {lt.leaveTypeName}
                </option>
              ))}
            </select>
          </div>

          {/* Balance Status */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Balance Status:</label>
            <select
              value={filterBalanceStatus}
              onChange={(e) => setFilterBalanceStatus(e.target.value as any)}
              className="w-full py-1.5 px-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-semibold"
            >
              <option value="ALL">All Records</option>
              <option value="has_remaining">Has Available Remaining</option>
              <option value="exhausted">Exhausted (0 Remaining)</option>
              <option value="has_carry_forward">Has Carry Forward</option>
              <option value="has_adjustments">Has Adjustments</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Table Content Based on Report Perspective */}
      {reportType === 'employee' ? (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="bg-slate-50 px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700 uppercase tracking-wider">
            <span>Employee Quota Records ({scopedQuotas.length})</span>
            <span className="text-[11px] font-normal text-slate-500 lowercase">
              filtered for {currentFY?.yearName}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/50 text-slate-500 uppercase tracking-wider text-[10px] border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3 font-bold">Employee</th>
                  <th className="px-3 py-3 font-bold">Farm</th>
                  <th className="px-3 py-3 font-bold">Leave Type</th>
                  <th className="px-3 py-3 text-right font-bold">Original</th>
                  <th className="px-3 py-3 text-right font-bold">Adjustments</th>
                  <th className="px-3 py-3 text-right font-bold">Revised</th>
                  <th className="px-3 py-3 text-right font-bold">Carry Fwd</th>
                  <th className="px-3 py-3 text-right font-bold">Used</th>
                  <th className="px-4 py-3 text-right font-bold">Remaining</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scopedQuotas.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-xs text-slate-400">
                      No quota records match the selected report criteria.
                    </td>
                  </tr>
                ) : (
                  scopedQuotas.map((q) => {
                    const isUnlimited = q.quotaType === 'Unlimited';
                    return (
                      <tr key={q.id} className="hover:bg-slate-50/60 transition">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-blue-600">{q.employeeId}</span>
                            <span className="font-semibold text-slate-900">{q.employeeName}</span>
                          </div>
                          <span className="text-[10px] text-slate-400">{q.designation}</span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">Farm {q.farmId}</td>
                        <td className="px-3 py-2.5">
                          <span className="font-semibold text-slate-900">{q.leaveTypeName}</span>
                          <span className="text-[10px] text-slate-400 block">{q.category}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-600">
                          {isUnlimited ? 'Unlimited' : q.originalQuota}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-purple-700">
                          {isUnlimited ? '—' : q.adjustments > 0 ? `+${q.adjustments}` : q.adjustments}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-800">
                          {isUnlimited ? 'Unlimited' : q.revisedQuota}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-teal-700">
                          {isUnlimited ? '—' : q.carryForward > 0 ? `+${q.carryForward}` : 0}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-600">
                          {q.used}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-black text-emerald-700 text-sm">
                          {isUnlimited ? 'Unlimited' : q.remaining}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : reportType === 'farm' ? (
        /* Farm Wise Summary */
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="bg-slate-50 px-5 py-3 border-b border-slate-200 text-xs font-bold text-slate-700 uppercase tracking-wider">
            Farm-wise Leave Quota & Balance Rollup
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/50 text-slate-500 uppercase tracking-wider text-[10px] border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3 font-bold">Farm</th>
                  <th className="px-3 py-3 text-right font-bold">Employees with Quota</th>
                  <th className="px-3 py-3 text-right font-bold">Total Allocated (Days)</th>
                  <th className="px-3 py-3 text-right font-bold">Total Carry Forward</th>
                  <th className="px-3 py-3 text-right font-bold">Total Used</th>
                  <th className="px-4 py-3 text-right font-bold">Total Remaining</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {farmWiseSummary.map((f) => (
                  <tr key={f.farmId} className="hover:bg-slate-50/60 transition">
                    <td className="px-4 py-3 font-bold text-slate-900">
                      {f.farmName} <span className="text-[11px] font-normal text-slate-400 font-mono">({f.farmId})</span>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-slate-700 font-semibold">{f.employeesWithQuota}</td>
                    <td className="px-3 py-3 text-right font-mono font-bold text-blue-700">{f.totalAllocated}d</td>
                    <td className="px-3 py-3 text-right font-mono text-teal-700">+{f.totalCarryForward}d</td>
                    <td className="px-3 py-3 text-right font-mono text-amber-600 font-bold">{f.totalUsed}d</td>
                    <td className="px-4 py-3 text-right font-mono font-black text-emerald-700 text-sm">{f.totalRemaining}d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Leave Type Wise Summary */
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="bg-slate-50 px-5 py-3 border-b border-slate-200 text-xs font-bold text-slate-700 uppercase tracking-wider">
            Leave Type-wise Quota & Utilization Summary
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/50 text-slate-500 uppercase tracking-wider text-[10px] border-b border-slate-100">
                <tr>
                  <th className="px-4 py-3 font-bold">Leave Type</th>
                  <th className="px-3 py-3 font-bold">Category</th>
                  <th className="px-3 py-3 text-right font-bold">Allocated Employees</th>
                  <th className="px-3 py-3 text-right font-bold">Total Quota (Days)</th>
                  <th className="px-3 py-3 text-right font-bold">Carry Forward</th>
                  <th className="px-3 py-3 text-right font-bold">Total Used</th>
                  <th className="px-4 py-3 text-right font-bold">Total Remaining</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leaveTypeWiseSummary.map((lt) => (
                  <tr key={lt.leaveTypeId} className="hover:bg-slate-50/60 transition">
                    <td className="px-4 py-3 font-bold text-slate-900">{lt.leaveTypeName}</td>
                    <td className="px-3 py-3 text-slate-500">{lt.category}</td>
                    <td className="px-3 py-3 text-right font-mono text-slate-700 font-semibold">{lt.employeeCount}</td>
                    <td className="px-3 py-3 text-right font-mono font-bold text-blue-700">{lt.totalAllocated}</td>
                    <td className="px-3 py-3 text-right font-mono text-teal-700">+{lt.totalCarryForward}d</td>
                    <td className="px-3 py-3 text-right font-mono text-amber-600 font-bold">{lt.totalUsed}d</td>
                    <td className="px-4 py-3 text-right font-mono font-black text-emerald-700 text-sm">{lt.totalRemaining}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
