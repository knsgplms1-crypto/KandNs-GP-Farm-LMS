import React, { useState, useMemo } from 'react';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  LeaveRecord,
  CombinedLeaveTransaction,
  LeaveClosure,
} from '../../../types';
import { exportReportToExcel, getFinancialYearFromDate } from '../leaveReportUtils';
import { calculateTotalService } from '../../../utils/serviceCalculator';
import { formatDate } from '../../../utils/dateUtils';
import {
  History,
  Download,
  RotateCcw,
  Filter,
  User,
  Building2,
  Calendar,
  Layers,
  Coins,
  CheckCircle2,
  Clock,
  AlertCircle,
} from 'lucide-react';

interface EmployeeLeaveHistoryReportProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  quotas: EmployeeQuota[];
  transactions: CombinedLeaveTransaction[];
  leaveClosures: LeaveClosure[];
  isPM: boolean;
  userFarmId: string;
}

export const EmployeeLeaveHistoryReport: React.FC<EmployeeLeaveHistoryReportProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  quotas,
  transactions,
  leaveClosures,
  isPM,
  userFarmId,
}) => {
  // Select employee
  const [selectedEmpId, setSelectedEmpId] = useState<string>('');
  const [filterFY, setFilterFY] = useState<string>('ALL');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  const handleResetFilters = () => {
    setFilterFY('ALL');
    setFilterLeaveType('ALL');
    setFilterStatus('ALL');
  };

  // Scoped employees list for dropdown
  const scopedEmployees = useMemo(() => {
    if (!isPM && userFarmId) {
      return employees.filter((e) => e.farm === userFarmId);
    }
    return employees;
  }, [employees, isPM, userFarmId]);

  // Selected employee object
  const employeeData = useMemo(() => {
    return employees.find((e) => e.employeeId === selectedEmpId) || null;
  }, [employees, selectedEmpId]);

  // Employee Quotas (for selected FY or all)
  const employeeQuotas = useMemo(() => {
    if (!selectedEmpId) return [];
    return quotas.filter((q) => {
      if (q.employeeId !== selectedEmpId) return false;
      if (filterFY !== 'ALL' && q.financialYearId !== filterFY) return false;
      return true;
    });
  }, [quotas, selectedEmpId, filterFY]);

  // Employee chronological transactions
  const employeeTransactions = useMemo(() => {
    if (!selectedEmpId) return [];

    return transactions
      .filter((txn) => {
        if (txn.employeeId !== selectedEmpId) return false;

        // FY filter
        const fy = getFinancialYearFromDate(txn.leaveStartDate);
        if (filterFY !== 'ALL' && fy !== filterFY) return false;

        // Leave type filter
        if (filterLeaveType !== 'ALL') {
          const hasLt = txn.leaveTypes?.some((lt) => lt.leaveTypeId === filterLeaveType);
          if (!hasLt) return false;
        }

        // Status filter
        if (filterStatus !== 'ALL' && txn.status !== filterStatus) return false;

        return true;
      })
      .sort((a, b) => b.leaveStartDate.localeCompare(a.leaveStartDate));
  }, [transactions, selectedEmpId, filterFY, filterLeaveType, filterStatus]);

  // Totals for employee history
  const totals = useMemo(() => {
    let sumLeaveDays = 0;
    const typeDaysMap: Record<string, number> = {};

    leaveTypes.forEach((lt) => {
      typeDaysMap[lt.leaveTypeId] = 0;
    });

    employeeTransactions.forEach((txn) => {
      sumLeaveDays += txn.totalLeaveDays || 0;
      txn.leaveTypes?.forEach((lt) => {
        if (typeDaysMap[lt.leaveTypeId] !== undefined) {
          typeDaysMap[lt.leaveTypeId] += lt.days || 0;
        }
      });
    });

    return {
      txnCounts: employeeTransactions.length,
      sumLeaveDays,
      typeDaysMap,
    };
  }, [employeeTransactions, leaveTypes]);

  // Export to Excel
  const handleExportExcel = () => {
    if (!employeeData) return;

    const columns = [
      { header: 'Leave ID', key: 'leaveId', width: 14 },
      { header: 'Financial Year', key: 'financialYear', width: 14 },
      { header: 'Start Date', key: 'leaveStartDate', width: 14 },
      { header: 'End Date', key: 'leaveEndDate', width: 14 },
      { header: 'Expected Return', key: 'expectedReturnDate', width: 14 },
      { header: 'Actual Return', key: 'actualReturnDate', width: 14 },
      { header: 'Leave Types Breakdown', key: 'leaveTypesBreakdown', width: 28 },
      { header: 'Total Leave Days', key: 'totalLeaveDays', width: 16, align: 'right' as const },
      { header: 'Relief Status', key: 'relief', width: 14 },
      { header: 'Sanction Status', key: 'sanctioned', width: 14 },
      { header: 'Leave Status', key: 'status', width: 14 },
      { header: 'Return Status', key: 'returnStatus', width: 14 },
      { header: 'Assigned By', key: 'assignedBy', width: 16 },
      { header: 'Remarks', key: 'remarks', width: 25 },
    ];

    const rows = employeeTransactions.map((txn) => {
      const typesStr = txn.leaveTypes?.map((c) => `${c.leaveTypeName}: ${c.days}d`).join(', ') || 'Standard';
      return {
        leaveId: txn.leaveId,
        financialYear: getFinancialYearFromDate(txn.leaveStartDate),
        leaveStartDate: txn.leaveStartDate,
        leaveEndDate: txn.leaveEndDate || txn.expectedReturnDate,
        expectedReturnDate: txn.expectedReturnDate,
        actualReturnDate: txn.actualReturnDate || txn.returnDetails?.actualReturnDate || '—',
        leaveTypesBreakdown: typesStr,
        totalLeaveDays: txn.totalLeaveDays,
        relief: txn.relief || 'Not Required',
        sanctioned: txn.sanctioned || 'Sanctioned',
        status: txn.status,
        returnStatus: txn.returnDetails?.returnStatus || (txn.status === 'Returned' ? 'Closed' : 'Active'),
        assignedBy: txn.assignedBy || 'Staff',
        remarks: txn.remarks || '',
      };
    });

    const totalsRow: Record<string, any> = {
      leaveId: 'TOTAL',
      financialYear: '',
      leaveStartDate: '',
      leaveEndDate: '',
      expectedReturnDate: '',
      actualReturnDate: '',
      leaveTypesBreakdown: `Count: ${totals.txnCounts} Combined Transactions`,
      totalLeaveDays: totals.sumLeaveDays,
      relief: '',
      sanctioned: '',
      status: '',
      returnStatus: '',
      assignedBy: '',
      remarks: '',
    };

    exportReportToExcel({
      reportTitle: `Employee Leave History - ${employeeData.employeeName} (${employeeData.employeeId})`,
      subTitle: `Farm: ${employeeData.farm} · Designation: ${employeeData.designation} · Joining: ${formatDate(employeeData.joiningDate)}`,
      appliedFilters: [
        { label: 'Employee', value: `${employeeData.employeeName} (${employeeData.employeeId})` },
        { label: 'Financial Year', value: filterFY },
        { label: 'Leave Type', value: filterLeaveType !== 'ALL' ? (leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType) : 'ALL' },
        { label: 'Status', value: filterStatus },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Leave_History_${employeeData.employeeId}_${employeeData.employeeName.replace(/\s+/g, '_')}`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <History className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">11. Employee Leave History Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Complete chronological leave dossier for an individual employee, tracing leaves taken across financial years with quotas and returns.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetFilters}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
            <span>Reset Filters</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!employeeData || employeeTransactions.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-sm transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Excel</span>
          </button>
        </div>
      </div>

      {/* Employee Selector Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Select Employee to View Dossier <span className="text-rose-500">*</span>
            </label>
            <select
              value={selectedEmpId}
              onChange={(e) => setSelectedEmpId(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="">-- Choose Employee --</option>
              {scopedEmployees.map((e) => (
                <option key={e.employeeId} value={e.employeeId}>
                  {e.employeeId} — {e.employeeName} ({e.farm} · {e.designation})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Filter Financial Year</label>
            <select
              value={filterFY}
              onChange={(e) => setFilterFY(e.target.value)}
              className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Financial Years (Complete Career)</option>
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.status})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Filter Leave Type</label>
            <select
              value={filterLeaveType}
              onChange={(e) => setFilterLeaveType(e.target.value)}
              className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="ALL">All Leave Types</option>
              {leaveTypes.map((lt) => (
                <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                  {lt.leaveTypeName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Employee Dossier Header Card */}
      {employeeData ? (
        <div className="space-y-4">
          <div className="bg-gradient-to-r from-slate-900 to-slate-800 text-white rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center text-white font-extrabold text-base shadow-sm">
                  {employeeData.employeeName.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-white">{employeeData.employeeName}</h3>
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800">
                      {employeeData.employeeId}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 mt-0.5">
                    {employeeData.designation} · {employeeData.farm}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="px-3 py-1 bg-slate-800 border border-slate-700 rounded-xl text-slate-300">
                  Duty Status:{' '}
                  <strong className={(employeeData.dutyStatus || (employeeData.employeeStatus as string)) === 'Present / On Duty' || (employeeData.dutyStatus || (employeeData.employeeStatus as string)) === 'Present/Active' ? 'text-emerald-400' : 'text-amber-400'}>
                    {employeeData.dutyStatus || (employeeData.employeeStatus as string) || 'Present / On Duty'}
                  </strong>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-700/60 text-xs">
              <div>
                <span className="text-slate-400 text-[10px] block">Joining Date</span>
                <span className="font-mono text-slate-200">{formatDate(employeeData.joiningDate)}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[10px] block">Total Service</span>
                <span className="font-semibold text-slate-200">{calculateTotalService(employeeData.joiningDate)}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[10px] block">Date of Birth</span>
                <span className="text-slate-200">{formatDate(employeeData.dateOfBirth, '—')}</span>
              </div>
              <div>
                <span className="text-slate-400 text-[10px] block">Total Leave Days Taken</span>
                <span className="font-mono font-bold text-emerald-400">{totals.sumLeaveDays} Days</span>
              </div>
            </div>
          </div>

          {/* Quota Balances Snapshot for Employee */}
          {employeeQuotas.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-2">
              <span className="text-xs font-bold text-slate-700 block">
                Quota Balances Snapshot ({filterFY === 'ALL' ? 'All Mapped FYs' : filterFY})
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                {employeeQuotas.map((q) => {
                  const isUnlimited = q.quotaType === 'Unlimited';
                  return (
                    <div key={q.id || `${q.financialYearId}_${q.leaveTypeId}`} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-slate-800 truncate text-[11px]">{q.leaveTypeName}</span>
                        <span className="text-[10px] font-mono text-slate-500">{q.financialYearId}</span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono mt-1.5">
                        <span className="text-slate-500">T:{isUnlimited ? '∞' : (q.originalQuota || 0) + (q.adjustments || 0) + (q.carryForward || 0)}</span>
                        <span className="text-amber-600 font-semibold">U:{q.used || 0}</span>
                        <span className="text-emerald-600 font-bold">R:{isUnlimited ? '∞' : q.remaining || 0}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Chronological Table */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                    <th className="px-3.5 py-3 whitespace-nowrap">Leave ID</th>
                    <th className="px-3 py-3 whitespace-nowrap">FY</th>
                    <th className="px-3 py-3 whitespace-nowrap">Start Date</th>
                    <th className="px-3 py-3 whitespace-nowrap">Expected Return</th>
                    <th className="px-3 py-3 whitespace-nowrap">Actual Return</th>
                    <th className="px-3 py-3 whitespace-nowrap">Leave Type(s) & Days</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap font-bold text-slate-900">Total Days</th>
                    <th className="px-3 py-3 whitespace-nowrap">Status</th>
                    <th className="px-3 py-3 whitespace-nowrap">Return Status</th>
                    <th className="px-3 py-3 whitespace-nowrap">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {employeeTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400">
                        No leave records found for this employee in the selected timeframe.
                      </td>
                    </tr>
                  ) : (
                    employeeTransactions.map((txn) => {
                      const fy = getFinancialYearFromDate(txn.leaveStartDate);
                      const typesStr = txn.leaveTypes?.map((c) => `${c.leaveTypeName}: ${c.days}d`).join(', ') || 'Standard';
                      return (
                        <tr key={txn.leaveId} className="hover:bg-slate-50/80 transition">
                          <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">
                            {txn.leaveId}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">{fy}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">{formatDate(txn.leaveStartDate)}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">{formatDate(txn.expectedReturnDate)}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                            {txn.actualReturnDate || txn.returnDetails?.actualReturnDate ? formatDate(txn.actualReturnDate || txn.returnDetails?.actualReturnDate) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-800 font-medium whitespace-nowrap">{typesStr}</td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                            {txn.totalLeaveDays}d
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                txn.status === 'Active'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : txn.status === 'Returned'
                                  ? 'bg-slate-100 text-slate-700 border-slate-300'
                                  : 'bg-blue-50 text-blue-700 border-blue-200'
                              }`}
                            >
                              {txn.status}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-[11px] font-medium text-slate-600">
                            {txn.returnDetails?.returnStatus ? (
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                  txn.returnDetails.returnStatus === 'On Time'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                                }`}
                              >
                                {txn.returnDetails.returnStatus}
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-500 text-[11px] max-w-xs truncate">
                            {txn.remarks || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {/* TOTALS */}
                {employeeTransactions.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                      <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={6}>
                        TOTAL ({totals.txnCounts} Leave Records Taken)
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-emerald-400 text-sm">
                        {totals.sumLeaveDays} Days
                      </td>
                      <td className="px-3 py-3" colSpan={3}></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-400 shadow-sm">
          <History className="w-10 h-10 mx-auto mb-3 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">Please select an employee from the dropdown above</p>
          <p className="text-xs text-slate-400 mt-1">
            The full career leave history and financial year quota dossier will automatically be generated.
          </p>
        </div>
      )}
    </div>
  );
};
