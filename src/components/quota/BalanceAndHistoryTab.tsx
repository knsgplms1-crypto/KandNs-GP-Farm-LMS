import React, { useState, useEffect, useMemo } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  QuotaAdjustment,
  CarryForwardRecord,
  LeaveRecord,
  Farm,
  GazettedHolidayEvent,
} from '../../types';
import { calculateEmployeeGazettedEntitlements } from '../../utils/gazettedLeaveUtils';
import {
  FileText,
  Search,
  Calendar,
  Layers,
  ArrowRight,
  TrendingUp,
  History,
  CheckCircle2,
  AlertTriangle,
  Building2,
  Clock,
  Coins,
  Lock,
  Sparkles,
  Check,
} from 'lucide-react';

interface BalanceAndHistoryTabProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  quotas: EmployeeQuota[];
  adjustments: QuotaAdjustment[];
  carryForwardRecords: CarryForwardRecord[];
  leaveRecords: LeaveRecord[];
  isPM: boolean;
  userFarmId: string;
}

export const BalanceAndHistoryTab: React.FC<BalanceAndHistoryTabProps> = ({
  employees,
  farms,
  leaveTypes,
  financialYears,
  selectedFYId,
  onSelectFY,
  quotas,
  adjustments,
  carryForwardRecords,
  leaveRecords,
  isPM,
  userFarmId,
}) => {
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedLtId, setSelectedLtId] = useState('ALL');
  const [viewMode, setViewMode] = useState<'single_fy' | 'multi_year'>('single_fy');
  const [gazettedHolidayEvents, setGazettedHolidayEvents] = useState<GazettedHolidayEvent[]>([]);

  useEffect(() => {
    getDocs(collection(db, 'GazettedHolidayEvents'))
      .then((snap) => {
        setGazettedHolidayEvents(snap.docs.map((d) => d.data() as GazettedHolidayEvent));
      })
      .catch((err) => console.warn('Non-blocking gazetted holiday events fetch:', err));
  }, []);

  const selectedEmployee = employees.find((e) => e.employeeId === selectedEmpId);
  const currentFY = financialYears.find((f) => f.id === selectedFYId);

  // Compute live Gazetted Holiday Entitlements schedule for the selected employee
  const gazettedSchedule = useMemo(() => {
    if (!selectedEmployee) return null;
    return calculateEmployeeGazettedEntitlements({
      employee: selectedEmployee,
      financialYearId: selectedFYId,
      leaveRecords,
      leaveTypes,
      gazettedHolidayEvents,
    });
  }, [selectedEmployee, selectedFYId, leaveRecords, leaveTypes, gazettedHolidayEvents]);

  // Quotas for selected employee in selected FY
  const empQuotasInFY = quotas.filter(
    (q) => q.employeeId === selectedEmpId && q.financialYearId === selectedFYId
  );

  // Filtered by leave type if selected
  const displayedQuotas = empQuotasInFY.filter(
    (q) => selectedLtId === 'ALL' || q.leaveTypeId === selectedLtId
  );

  // Adjustments for selected employee and leave type
  const empAdjustments = adjustments.filter(
    (a) => a.employeeId === selectedEmpId && a.financialYearId === selectedFYId && (selectedLtId === 'ALL' || a.leaveTypeId === selectedLtId)
  );

  // Carry Forward records for selected employee
  const empCarryForwards = carryForwardRecords.filter(
    (cf) => cf.employeeId === selectedEmpId && (cf.newFinancialYearId === selectedFYId || cf.previousFinancialYearId === selectedFYId)
  );

  // Actual leave records taken by this employee in this FY
  const empLeavesInFY = leaveRecords.filter((rec) => {
    if (rec.employeeId !== selectedEmpId) return false;
    const fy = currentFY;
    if (fy?.startDate && fy?.endDate) {
      return rec.leaveStartDate >= fy.startDate && rec.leaveStartDate <= fy.endDate;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" />
              Balance & Detailed Quota Ledger
            </h2>
            <p className="text-xs text-slate-500">
              Inspect original allocations, adjustments, carry forward, usage, and multi-year balances.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setViewMode('single_fy')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                viewMode === 'single_fy'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Single FY Breakdown
            </button>
            <button
              onClick={() => setViewMode('multi_year')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                viewMode === 'multi_year'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Multi-Year Comparison
            </button>
          </div>
        </div>

        {/* Selection Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          {/* Select Employee */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Select Employee:</label>
            <select
              value={selectedEmpId}
              onChange={(e) => setSelectedEmpId(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer font-semibold"
            >
              <option value="">-- Choose Employee --</option>
              {employees
                .filter((e) => isPM || !userFarmId || e.farm === userFarmId)
                .map((e) => (
                  <option key={e.employeeId} value={e.employeeId}>
                    {e.employeeId} — {e.employeeName} ({e.designation})
                  </option>
                ))}
            </select>
          </div>

          {/* Select Financial Year */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Financial Year:</label>
            <select
              value={selectedFYId}
              onChange={(e) => onSelectFY(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
            >
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.status})
                </option>
              ))}
            </select>
          </div>

          {/* Select Leave Type */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Leave Type Filter:</label>
            <select
              value={selectedLtId}
              onChange={(e) => setSelectedLtId(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
            >
              <option value="ALL">All Active Leave Types</option>
              {leaveTypes.map((lt) => (
                <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                  {lt.leaveTypeName} ({lt.category})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {!selectedEmployee ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-400 space-y-2">
          <FileText className="w-10 h-10 text-slate-300 mx-auto" />
          <h4 className="text-sm font-semibold text-slate-600">Please Select an Employee</h4>
          <p className="text-xs">
            Choose an employee above to examine their detailed leave quota ledger, usage history, and carry forward records.
          </p>
        </div>
      ) : viewMode === 'single_fy' ? (
        <div className="space-y-6">
          {/* Employee Summary Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-blue-600 text-sm">{selectedEmployee.employeeId}</span>
                <h3 className="text-base font-bold text-slate-900">{selectedEmployee.employeeName}</h3>
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  {selectedEmployee.employeeStatus}
                </span>
              </div>
              <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                <span>Designation: <strong className="text-slate-700">{selectedEmployee.designation}</strong></span>
                <span>Farm: <strong className="text-slate-700">Farm {selectedEmployee.farm}</strong></span>
                <span>Joined: <strong className="text-slate-700">{selectedEmployee.joiningDate}</strong></span>
              </div>
            </div>

            <div className="text-right">
              <span className="text-[10px] text-slate-400 uppercase font-semibold">Active Ledger Year</span>
              <div className="text-sm font-bold text-blue-700">{currentFY?.yearName}</div>
              <span className="text-[11px] text-slate-500">Status: {currentFY?.status}</span>
            </div>
          </div>

          {/* Detailed Ledger Cards / Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="bg-slate-50 px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700 uppercase tracking-wider">
              <span>Quota Balance Breakdown</span>
              <span className="text-[11px] font-normal text-slate-500 lowercase">
                revised = original + adjustments · available = revised + carry forward − used
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/50 text-slate-500 uppercase tracking-wider text-[10px] border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3 font-bold">Leave Type</th>
                    <th className="px-3 py-3 font-bold">Category</th>
                    <th className="px-3 py-3 text-right font-bold">Original</th>
                    <th className="px-3 py-3 text-right font-bold">Adjustments</th>
                    <th className="px-3 py-3 text-right font-bold">Revised</th>
                    <th className="px-3 py-3 text-right font-bold">Carry Fwd</th>
                    <th className="px-3 py-3 text-right font-bold">Used</th>
                    <th className="px-4 py-3 text-right font-bold">Available</th>
                    <th className="px-4 py-3 text-right font-bold">Closing Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayedQuotas.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-xs text-slate-400">
                        No quota records found for this employee in {currentFY?.yearName}. Go to Employee Quota Setup to initialize quotas.
                      </td>
                    </tr>
                  ) : (
                    displayedQuotas.map((q) => {
                      const isUnlimited = q.quotaType === 'Unlimited';
                      return (
                        <tr key={q.id} className="hover:bg-slate-50/60 transition">
                          <td className="px-4 py-3 font-bold text-slate-900">{q.leaveTypeName}</td>
                          <td className="px-3 py-3 text-slate-500">{q.category}</td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-slate-700">
                            {isUnlimited ? 'Unlimited' : q.originalQuota}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-purple-700">
                            {isUnlimited ? '—' : q.adjustments > 0 ? `+${q.adjustments}` : q.adjustments}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-bold text-slate-900">
                            {isUnlimited ? 'Unlimited' : q.revisedQuota}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-teal-700">
                            {isUnlimited ? '—' : q.carryForward > 0 ? `+${q.carryForward}` : 0}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-bold text-amber-600">
                            {q.used}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-black text-emerald-700 text-sm">
                            {isUnlimited ? 'Unlimited' : q.remaining}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-600">
                            {currentFY?.status === 'Closed' ? (q.closingBalance ?? q.remaining) : '— (Active)'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Two Columns: Adjustment History + Leave Usage Log */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Adjustment History */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <History className="w-4 h-4 text-purple-600" />
                Adjustment History ({empAdjustments.length})
              </h4>

              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto border border-slate-100 rounded-xl">
                {empAdjustments.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-400">No quota adjustments on record for this year.</p>
                ) : (
                  empAdjustments.map((a) => (
                    <div key={a.adjustmentId} className="p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">{a.leaveTypeName}</span>
                        <span className="font-mono font-bold text-purple-700">
                          {a.adjustmentQuantity > 0 ? `+${a.adjustmentQuantity}` : a.adjustmentQuantity}d
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 italic">"{a.reason}"</p>
                      <div className="text-[10px] text-slate-400 flex justify-between">
                        <span>By: {a.changedBy}</span>
                        <span>{new Date(a.adjustmentDate).toLocaleDateString()}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Actual Leave Usage Log */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-amber-600" />
                Leave Transactions in {currentFY?.yearName} ({empLeavesInFY.length})
              </h4>

              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto border border-slate-100 rounded-xl">
                {empLeavesInFY.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-400">No leave transactions taken in this period.</p>
                ) : (
                  empLeavesInFY.map((rec) => (
                    <div key={rec.leaveId} className="p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-blue-600">{rec.leaveId}</span>
                        <span className="font-mono font-bold text-amber-700">{rec.totalLeaveDays} days</span>
                      </div>
                      <div className="text-[11px] text-slate-600 flex justify-between">
                        <span>{rec.leaveStartDate} to {rec.expectedReturnDate}</span>
                        <span className="font-semibold text-slate-700">{rec.status}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
          {/* Gazetted Holiday Entitlements Lifecycle Ledger */}
          {gazettedSchedule && gazettedSchedule.entitlements.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  Gazetted Holiday Entitlements ({currentFY?.yearName})
                </h4>
                <div className="flex items-center gap-3 text-[11px] font-mono">
                  <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200 font-bold">
                    Available: {gazettedSchedule.totalAvailable}
                  </span>
                  <span className="text-slate-600 bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200">
                    Locked (Future): {gazettedSchedule.totalLocked}
                  </span>
                  <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">
                    Consumed: {gazettedSchedule.totalConsumed}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                {gazettedSchedule.entitlements.map((ent) => {
                  const isAvail = ent.state === 'EARNED_AVAILABLE';
                  const isConsumed = ent.state === 'CONSUMED';
                  const isCF = ent.state === 'CARRIED_FORWARD';
                  const isLocked = ent.state === 'LOCKED';

                  return (
                    <div
                      key={ent.token}
                      className={`p-3 rounded-xl border transition flex flex-col justify-between gap-2 ${
                        isAvail
                          ? 'bg-emerald-50/50 border-emerald-200 text-emerald-950'
                          : isConsumed
                          ? 'bg-amber-50/40 border-amber-200 text-amber-950'
                          : isCF
                          ? 'bg-teal-50/40 border-teal-200 text-teal-950'
                          : 'bg-slate-50/70 border-slate-200 text-slate-500 opacity-80'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <span className="font-bold text-xs truncate text-slate-900">{ent.leaveTypeName}</span>
                          <span
                            className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded font-bold ${
                              isAvail
                                ? 'bg-emerald-100 text-emerald-800'
                                : isConsumed
                                ? 'bg-amber-100 text-amber-800'
                                : isCF
                                ? 'bg-teal-100 text-teal-800'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {isAvail ? 'Available' : isConsumed ? 'Consumed' : isCF ? 'Carried Fwd' : 'Locked'}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-600 flex items-center justify-between">
                          <span>{ent.eventDate}</span>
                          <span className="text-[10px] text-slate-400">{ent.token}</span>
                        </div>
                      </div>

                      {ent.consumedInLeaveId && (
                        <div className="text-[10px] text-amber-800 bg-amber-100/60 px-2 py-0.5 rounded font-mono truncate">
                          Used in {ent.consumedInLeaveId}
                        </div>
                      )}

                      {!ent.isServiceEligible && (
                        <div className="text-[10px] text-rose-700 bg-rose-50 px-2 py-0.5 rounded truncate">
                          {ent.lockReason || 'Tenure required'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Multi-Year Comparison View */
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Multi-Year Quota Comparison for {selectedEmployee.employeeName} ({selectedEmployee.employeeId})
            </h3>
            <p className="text-xs text-slate-500">
              Compare quota allocations, usage, and carry forwards across all available Financial Years.
            </p>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[10px] border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-bold">Financial Year</th>
                  <th className="px-3 py-3 font-bold">Status</th>
                  <th className="px-3 py-3 font-bold">Leave Type</th>
                  <th className="px-3 py-3 text-right font-bold">Original</th>
                  <th className="px-3 py-3 text-right font-bold">Adjustments</th>
                  <th className="px-3 py-3 text-right font-bold">Revised</th>
                  <th className="px-3 py-3 text-right font-bold">Carry Fwd</th>
                  <th className="px-3 py-3 text-right font-bold">Used</th>
                  <th className="px-4 py-3 text-right font-bold">Remaining / Closed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {financialYears.map((fy) => {
                  const fyQuotas = quotas.filter(
                    (q) => q.employeeId === selectedEmpId && q.financialYearId === fy.id
                  );

                  if (fyQuotas.length === 0) {
                    return (
                      <tr key={fy.id} className="bg-slate-50/30">
                        <td className="px-4 py-2.5 font-bold text-slate-800">{fy.yearName}</td>
                        <td className="px-3 py-2.5">
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">
                            {fy.status}
                          </span>
                        </td>
                        <td colSpan={7} className="px-3 py-2.5 text-slate-400 italic">
                          No quotas configured for this year.
                        </td>
                      </tr>
                    );
                  }

                  return fyQuotas.map((q, idx) => (
                    <tr key={`${fy.id}_${q.leaveTypeId}`} className="hover:bg-slate-50 transition">
                      {idx === 0 ? (
                        <>
                          <td rowSpan={fyQuotas.length} className="px-4 py-2.5 font-bold text-slate-900 border-r border-slate-100 align-top">
                            {fy.yearName}
                          </td>
                          <td rowSpan={fyQuotas.length} className="px-3 py-2.5 border-r border-slate-100 align-top">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              fy.status === 'Current' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                            }`}>
                              {fy.status}
                            </span>
                          </td>
                        </>
                      ) : null}
                      <td className="px-3 py-2 font-semibold text-slate-800">{q.leaveTypeName}</td>
                      <td className="px-3 py-2 text-right font-mono text-slate-600">{q.originalQuota}</td>
                      <td className="px-3 py-2 text-right font-mono text-purple-700">{q.adjustments}</td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-slate-800">{q.revisedQuota}</td>
                      <td className="px-3 py-2 text-right font-mono text-teal-700">{q.carryForward}</td>
                      <td className="px-3 py-2 text-right font-mono text-amber-600">{q.used}</td>
                      <td className="px-4 py-2 text-right font-mono font-black text-emerald-700">
                        {fy.status === 'Closed' ? (q.closingBalance ?? q.remaining) : q.remaining}
                      </td>
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
