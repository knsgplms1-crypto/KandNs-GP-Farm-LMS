import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../../../firebase';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  CarryForwardRecord,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
} from '../../../types';
import {
  calculateAuthoritativeLeaveUsage,
  calculateEmployeeMonthlyOffTokens,
} from '../../../utils/leaveCalculations';
import {
  calculateEmployeeGazettedEntitlements,
  isGazettedCategory,
} from '../../../utils/gazettedLeaveUtils';
import { GazettedHolidayEvent } from '../../../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../../constants';
import { exportReportToExcel } from '../leaveReportUtils';
import { EmployeeSearchSelect } from '../EmployeeSearchSelect';
import {
  Layers,
  UserCheck,
  Download,
  RotateCcw,
  Filter,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Coins,
  Calendar,
} from 'lucide-react';

interface LeaveBalanceReportProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  isPM: boolean;
  userFarmId: string;
}

export interface CalculatedBalanceRow {
  id: string;
  employeeId: string;
  employeeName: string;
  farmId: string;
  designation: string;
  financialYearId: string;
  leaveTypeId: string;
  leaveTypeName: string;
  category: string;
  quotaType: 'Standard' | 'Unlimited';
  originalQuota: number;
  carryForward: number;
  adjustments: number;
  assigned: number | string;
  used: number;
  active: number;
  restored: number;
  remaining: number | string;
}

export const LeaveBalanceReport: React.FC<LeaveBalanceReportProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  isPM,
  userFarmId,
}) => {
  // Single selected employee state
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);

  // Scoped employee transaction and quota data (loaded ON-DEMAND ONLY after employee selection)
  const [employeeQuotas, setEmployeeQuotas] = useState<EmployeeQuota[]>([]);
  const [employeeCarryForwardRecords, setEmployeeCarryForwardRecords] = useState<CarryForwardRecord[]>([]);
  const [employeeLeaveRecords, setEmployeeLeaveRecords] = useState<LeaveRecord[]>([]);
  const [employeeExtensions, setEmployeeExtensions] = useState<LeaveExtension[]>([]);
  const [employeeClosures, setEmployeeClosures] = useState<LeaveClosure[]>([]);
  const [gazettedHolidayEvents, setGazettedHolidayEvents] = useState<GazettedHolidayEvent[]>([]);
  const [loadingEmployeeData, setLoadingEmployeeData] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Filters
  const [filterFY, setFilterFY] = useState<string>('FY-2026-27');
  const [filterLeaveType, setFilterLeaveType] = useState<string>('ALL');
  const [filterCategory, setFilterCategory] = useState<string>('ALL');
  const [filterBalanceStatus, setFilterBalanceStatus] = useState<string>('ALL');

  // Fetch data specifically for the selected employee
  const fetchSelectedEmployeeData = useCallback(async (empId: string) => {
    setLoadingEmployeeData(true);
    setFetchError(null);

    try {
      // 1. Quotas for this specific employee
      const quotaQuery = query(collection(db, 'EmployeeQuotas'), where('employeeId', '==', empId));
      const quotaSnap = await getDocs(quotaQuery);
      const qList = quotaSnap.docs.map((d) => d.data() as EmployeeQuota);

      // 2. Leave Records for this specific employee
      const recQuery = query(collection(db, 'LeaveRecords'), where('employeeId', '==', empId));
      const recSnap = await getDocs(recQuery);
      const rList = recSnap.docs.map((d) => d.data() as LeaveRecord);

      // 3. Leave Extensions for this specific employee
      const extQuery = query(collection(db, 'LeaveExtensions'), where('employeeId', '==', empId));
      const extSnap = await getDocs(extQuery);
      const eList = extSnap.docs.map((d) => d.data() as LeaveExtension);

      // 4. Leave Closures for this specific employee
      const clQuery = query(collection(db, 'LeaveClosures'), where('employeeId', '==', empId));
      const clSnap = await getDocs(clQuery);
      const cList = clSnap.docs.map((d) => d.data() as LeaveClosure);

      // 4b. Carry Forward Records for this specific employee
      const cfQuery = query(
        collection(db, 'CarryForwardRecords'),
        where('employeeId', '==', empId),
        where('status', '==', 'Completed')
      );
      const cfSnap = await getDocs(cfQuery);
      const cfList = cfSnap.docs.map((d) => d.data() as CarryForwardRecord);

      // 5. Gazetted Holiday Events
      const gazSnap = await getDocs(collection(db, 'GazettedHolidayEvents'));
      const gList = gazSnap.docs.map((d) => d.data() as GazettedHolidayEvent);

      setEmployeeQuotas(qList);
      setEmployeeCarryForwardRecords(cfList);
      setEmployeeLeaveRecords(rList);
      setEmployeeExtensions(eList);
      setEmployeeClosures(cList);
      setGazettedHolidayEvents(gList);
    } catch (err) {
      console.error('Failed to fetch employee leave balance data:', err);
      setFetchError('Failed to load leave records for the selected employee. Please try again.');
    } finally {
      setLoadingEmployeeData(false);
    }
  }, []);

  // When selected employee changes, fetch or clear data
  useEffect(() => {
    if (selectedEmployee?.employeeId) {
      fetchSelectedEmployeeData(selectedEmployee.employeeId);
    } else {
      // Clear data immediately when employee is cleared
      setEmployeeQuotas([]);
      setEmployeeCarryForwardRecords([]);
      setEmployeeLeaveRecords([]);
      setEmployeeExtensions([]);
      setEmployeeClosures([]);
      setFetchError(null);
    }
  }, [selectedEmployee, fetchSelectedEmployeeData]);

  const handleResetFilters = () => {
    setFilterFY('FY-2026-27');
    setFilterLeaveType('ALL');
    setFilterCategory('ALL');
    setFilterBalanceStatus('ALL');
  };

  // Build active leaves map for selected employee in this FY
  const activeLeaveMap = useMemo(() => {
    const map = new Map<string, number>();
    employeeLeaveRecords.forEach((rec) => {
      if (rec.status === 'Active' || rec.status === 'Scheduled') {
        rec.selectedLeaveTypes?.forEach((slt) => {
          const key = slt.leaveTypeId;
          map.set(key, (map.get(key) || 0) + (slt.days || 0));
        });
      }
    });
    return map;
  }, [employeeLeaveRecords]);

  // Build restored days map for selected employee in this FY
  const restoredDaysMap = useMemo(() => {
    const map = new Map<string, number>();
    employeeClosures.forEach((c) => {
      if (c.unusedDaysRestored > 0) {
        const rec = employeeLeaveRecords.find((r) => r.leaveId === c.leaveId);
        if (rec && rec.selectedLeaveTypes?.length === 1) {
          const ltId = rec.selectedLeaveTypes[0].leaveTypeId;
          map.set(ltId, (map.get(ltId) || 0) + c.unusedDaysRestored);
        }
      }
    });
    return map;
  }, [employeeClosures, employeeLeaveRecords]);

  // Dynamically calculate authoritative balance for ALL leave types for the selected employee in the selected FY
  const calculatedRows = useMemo<CalculatedBalanceRow[]>(() => {
    if (!selectedEmployee) return [];

    const rows: CalculatedBalanceRow[] = [];
    const processedLeaveTypeIds = new Set<string>();

    // 1. Process all configured Leave Types in system
    leaveTypes.forEach((lt) => {
      processedLeaveTypeIds.add(lt.leaveTypeId);

      // Find if employee has a stored quota for this FY and leave type
      const storedQ = employeeQuotas.find(
        (q) => q.financialYearId === filterFY && q.leaveTypeId === lt.leaveTypeId
      );

      const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || lt.accrualType === 'MonthlyRecurring';
      const isGaz = isGazettedCategory(lt);
      const isUnlimited = !isMonthlyOff && !isGaz && (lt.quotaType === 'Unlimited' || storedQ?.quotaType === 'Unlimited');

      // Authoritative leave usage calculation
      const usage = calculateAuthoritativeLeaveUsage({
        employeeId: selectedEmployee.employeeId,
        leaveTypeId: lt.leaveTypeId,
        financialYearId: filterFY,
        leaveRecords: employeeLeaveRecords,
        extensions: employeeExtensions,
        closures: employeeClosures,
      });

      let originalQuota: number;
      let carryForward: number;
      let adjustments: number;
      let totalEffectiveQuota: number;
      let remainingDays: number | 'Unlimited';

      if (isMonthlyOff) {
        const moSchedule = calculateEmployeeMonthlyOffTokens({
          employee: selectedEmployee,
          financialYearId: filterFY,
          leaveRecords: employeeLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
          minimumServiceDays: lt.minimumServiceDays ?? 1,
        });
        originalQuota = moSchedule.totalEarned;
        carryForward = storedQ?.carryForward ?? 0;
        adjustments = 0;
        totalEffectiveQuota = originalQuota + carryForward;
        remainingDays = Math.max(0, moSchedule.totalAvailable + carryForward);
      } else if (isGaz) {
        const gazSchedule = calculateEmployeeGazettedEntitlements({
          employee: selectedEmployee,
          financialYearId: filterFY,
          leaveRecords: employeeLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
          leaveTypes,
          gazettedHolidayEvents,
          minimumServiceDays: lt.minimumServiceDays ?? 1,
          employeeQuotas,
          carryForwardRecords: employeeCarryForwardRecords,
        });
        const ent = gazSchedule.entitlements.find((e) => e.leaveTypeId === lt.leaveTypeId && !e.isCarriedForward);
        const earned = ent && (ent.state === 'EARNED_AVAILABLE' || ent.state === 'CONSUMED') ? 1 : 0;
        const matchedCF = employeeCarryForwardRecords.find(
          (r) => r.newFinancialYearId === filterFY && r.leaveTypeId === lt.leaveTypeId && r.status === 'Completed'
        );
        const cf = (storedQ?.carryForward !== undefined && storedQ?.carryForward !== null && storedQ.carryForward > 0)
          ? storedQ.carryForward
          : (matchedCF?.actualCarryForward ?? 0);
        originalQuota = earned;
        carryForward = cf;
        adjustments = 0;
        totalEffectiveQuota = originalQuota + carryForward;
        remainingDays = Math.max(0, totalEffectiveQuota - usage.netUsedDays);
      } else {
        originalQuota = isUnlimited ? 0 : (storedQ?.originalQuota ?? 0);
        carryForward = isUnlimited ? 0 : (storedQ?.carryForward ?? 0);
        adjustments = isUnlimited ? 0 : (storedQ?.adjustments ?? 0);
        totalEffectiveQuota = isUnlimited ? 999999 : originalQuota + carryForward + adjustments;
        remainingDays = isUnlimited
          ? 'Unlimited'
          : Math.max(0, totalEffectiveQuota - usage.netUsedDays);
      }

      const activeDays = activeLeaveMap.get(lt.leaveTypeId) || 0;
      const restoredDays = usage.restoredDays || restoredDaysMap.get(lt.leaveTypeId) || 0;

      rows.push({
        id: `${selectedEmployee.employeeId}_${filterFY}_${lt.leaveTypeId}`,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        financialYearId: filterFY,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        category: lt.category || 'Card Leaves',
        quotaType: isUnlimited ? 'Unlimited' : 'Standard',
        originalQuota,
        carryForward,
        adjustments,
        assigned: isUnlimited ? 'Unlimited' : originalQuota + carryForward + adjustments,
        used: usage.netUsedDays,
        active: activeDays,
        restored: restoredDays,
        remaining: remainingDays,
      });
    });

    // 2. Include any custom employee quotas for this FY not in standard leaveTypes list
    employeeQuotas
      .filter((q) => q.financialYearId === filterFY && !processedLeaveTypeIds.has(q.leaveTypeId))
      .forEach((q) => {
        const isUnlimited = q.quotaType === 'Unlimited';
        const originalQuota = isUnlimited ? 0 : (q.originalQuota || 0);
        const carryForward = isUnlimited ? 0 : (q.carryForward || 0);
        const adjustments = isUnlimited ? 0 : (q.adjustments || 0);
        const totalEffectiveQuota = isUnlimited ? 999999 : originalQuota + carryForward + adjustments;

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: q.leaveTypeId,
          financialYearId: filterFY,
          leaveRecords: employeeLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
        });

        const activeDays = activeLeaveMap.get(q.leaveTypeId) || 0;
        const remainingDays = isUnlimited
          ? 'Unlimited'
          : Math.max(0, totalEffectiveQuota - usage.netUsedDays);

        rows.push({
          id: `${selectedEmployee.employeeId}_${filterFY}_${q.leaveTypeId}`,
          employeeId: selectedEmployee.employeeId,
          employeeName: selectedEmployee.employeeName,
          farmId: selectedEmployee.farm,
          designation: selectedEmployee.designation,
          financialYearId: filterFY,
          leaveTypeId: q.leaveTypeId,
          leaveTypeName: q.leaveTypeName || q.leaveTypeId,
          category: q.category || 'Card Leaves',
          quotaType: isUnlimited ? 'Unlimited' : 'Standard',
          originalQuota,
          carryForward,
          adjustments,
          assigned: isUnlimited ? 'Unlimited' : originalQuota + carryForward + adjustments,
          used: usage.netUsedDays,
          active: activeDays,
          restored: usage.restoredDays,
          remaining: remainingDays,
        });
      });

    return rows;
  }, [
    selectedEmployee,
    filterFY,
    leaveTypes,
    employeeQuotas,
    employeeLeaveRecords,
    employeeExtensions,
    employeeClosures,
    activeLeaveMap,
    restoredDaysMap,
  ]);

  // Apply UI Filters to the calculated employee quota rows
  const filteredData = useMemo(() => {
    return calculatedRows.filter((r) => {
      // 1. Leave Type Filter
      if (filterLeaveType !== 'ALL' && r.leaveTypeId !== filterLeaveType) return false;

      // 2. Category Filter
      if (filterCategory !== 'ALL' && r.category !== filterCategory) return false;

      // 3. Balance Status Filter
      if (filterBalanceStatus === 'has_balance') {
        if (r.quotaType === 'Unlimited') return true;
        if (typeof r.remaining === 'number' && r.remaining <= 0) return false;
      } else if (filterBalanceStatus === 'exhausted') {
        if (r.quotaType === 'Unlimited') return false;
        if (typeof r.remaining === 'number' && r.remaining > 0) return false;
      } else if (filterBalanceStatus === 'has_carry_forward') {
        if ((r.carryForward || 0) <= 0) return false;
      }

      return true;
    });
  }, [calculatedRows, filterLeaveType, filterCategory, filterBalanceStatus]);

  // Numeric totals for the selected employee in this FY
  const totals = useMemo(() => {
    let openingTotal = 0;
    let carryForwardTotal = 0;
    let adjustmentsTotal = 0;
    let assignedTotal = 0;
    let usedTotal = 0;
    let activeTotal = 0;
    let restoredTotal = 0;
    let remainingTotal = 0;

    filteredData.forEach((q) => {
      if (q.quotaType !== 'Unlimited') {
        openingTotal += q.originalQuota || 0;
        carryForwardTotal += q.carryForward || 0;
        adjustmentsTotal += q.adjustments || 0;
        assignedTotal += (q.originalQuota || 0) + (q.carryForward || 0) + (q.adjustments || 0);
        if (typeof q.remaining === 'number') {
          remainingTotal += q.remaining;
        }
      }
      usedTotal += q.used || 0;
      activeTotal += q.active || 0;
      restoredTotal += q.restored || 0;
    });

    return {
      recordCount: filteredData.length,
      openingTotal,
      carryForwardTotal,
      adjustmentsTotal,
      assignedTotal,
      usedTotal,
      activeTotal,
      restoredTotal,
      remainingTotal,
    };
  }, [filteredData]);

  // Export to Excel for the selected employee
  const handleExportExcel = () => {
    if (!selectedEmployee) return;

    const columns = [
      { header: 'Employee ID', key: 'employeeId', width: 14 },
      { header: 'Employee Name', key: 'employeeName', width: 22 },
      { header: 'Farm', key: 'farm', width: 12 },
      { header: 'Designation', key: 'designation', width: 18 },
      { header: 'Financial Year', key: 'financialYear', width: 14 },
      { header: 'Leave Type', key: 'leaveTypeName', width: 18 },
      { header: 'Category', key: 'category', width: 18 },
      { header: 'Opening Quota', key: 'originalQuota', width: 14, align: 'right' as const },
      { header: 'Carry Forward', key: 'carryForward', width: 14, align: 'right' as const },
      { header: 'Adjustments', key: 'adjustments', width: 14, align: 'right' as const },
      { header: 'Entitled/Assigned', key: 'assigned', width: 16, align: 'right' as const },
      { header: 'Used (Days)', key: 'used', width: 14, align: 'right' as const },
      { header: 'Active (Days)', key: 'active', width: 14, align: 'right' as const },
      { header: 'Restored (Days)', key: 'restored', width: 14, align: 'right' as const },
      { header: 'Closing Balance', key: 'remaining', width: 16, align: 'right' as const },
    ];

    const rows = filteredData.map((q) => {
      return {
        employeeId: q.employeeId,
        employeeName: q.employeeName,
        farm: q.farmId,
        designation: q.designation,
        financialYear: q.financialYearId,
        leaveTypeName: q.leaveTypeName,
        category: q.category,
        originalQuota: q.quotaType === 'Unlimited' ? 'Unlimited' : q.originalQuota || 0,
        carryForward: q.quotaType === 'Unlimited' ? 0 : q.carryForward || 0,
        adjustments: q.quotaType === 'Unlimited' ? 0 : q.adjustments || 0,
        assigned: q.assigned,
        used: q.used || 0,
        active: q.active || 0,
        restored: q.restored || 0,
        remaining: q.remaining,
      };
    });

    const totalsRow: Record<string, any> = {
      employeeId: 'TOTAL',
      employeeName: `${selectedEmployee.employeeName} (${totals.recordCount} Leave Types)`,
      farm: selectedEmployee.farm,
      designation: selectedEmployee.designation,
      financialYear: filterFY,
      leaveTypeName: '',
      category: '',
      originalQuota: totals.openingTotal,
      carryForward: totals.carryForwardTotal,
      adjustments: totals.adjustmentsTotal,
      assigned: totals.assignedTotal,
      used: totals.usedTotal,
      active: totals.activeTotal,
      restored: totals.restoredTotal,
      remaining: totals.remainingTotal,
    };

    exportReportToExcel({
      reportTitle: `Leave Balance Report - ${selectedEmployee.employeeName} (${selectedEmployee.employeeId})`,
      subTitle: `Farm: ${selectedEmployee.farm} · Designation: ${selectedEmployee.designation} · Financial Year: ${filterFY}`,
      appliedFilters: [
        { label: 'Employee', value: `${selectedEmployee.employeeName} (${selectedEmployee.employeeId})` },
        { label: 'Financial Year', value: filterFY },
        {
          label: 'Leave Type',
          value:
            filterLeaveType !== 'ALL'
              ? leaveTypes.find((lt) => lt.leaveTypeId === filterLeaveType)?.leaveTypeName || filterLeaveType
              : 'ALL',
        },
        { label: 'Category', value: filterCategory },
        { label: 'Balance Status', value: filterBalanceStatus },
      ],
      columns,
      rows,
      totalsRow,
      fileName: `Leave_Balance_${selectedEmployee.employeeId}_${filterFY}`,
    });
  };

  return (
    <div className="space-y-5">
      {/* Title & Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center font-bold">
              <Layers className="w-4 h-4 text-blue-600" />
            </span>
            <h2 className="text-base font-bold text-slate-900">3. Leave Balance Report</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Detailed financial-year quota ledger for ONE employee: opening balance, entitled quota, carry forward, adjustments, utilized days, and closing balance.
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
            disabled={!selectedEmployee || filteredData.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-sm transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Excel</span>
          </button>
        </div>
      </div>

      {/* 1. EMPLOYEE SEARCH-FIRST COMPONENT (Single Select) */}
      <EmployeeSearchSelect
        employees={employees}
        selectedEmployee={selectedEmployee}
        onSelectEmployee={setSelectedEmployee}
        isPM={isPM}
        userFarmId={userFarmId}
        placeholder="Search employee by Name or ID (e.g. 'Ali', 'EMP-102')..."
        reportName="Leave Balance"
      />

      {/* Fetch Error Display */}
      {fetchError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{fetchError}</span>
        </div>
      )}

      {/* Loading State for Selected Employee */}
      {loadingEmployeeData ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 flex flex-col items-center justify-center text-slate-500 shadow-sm">
          <Loader2 className="w-8 h-8 text-blue-600 animate-spin mb-3" />
          <p className="text-xs uppercase tracking-widest font-bold text-slate-700">
            Querying Leave Ledger for {selectedEmployee?.employeeName}...
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            Loading employee quotas, leave records, and closures directly from Firestore.
          </p>
        </div>
      ) : selectedEmployee ? (
        /* Report View for Selected Employee */
        <div className="space-y-5">
          {/* Summary KPI Cards for Selected Employee */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <span className="text-[11px] font-medium text-slate-500 block">Leave Types Mapped</span>
              <span className="text-lg font-mono font-bold text-slate-900 mt-0.5 block">{totals.recordCount}</span>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <span className="text-[11px] font-medium text-slate-500 block">Total Assigned (Days)</span>
              <span className="text-lg font-mono font-bold text-blue-600 mt-0.5 block">
                {totals.assignedTotal}d
              </span>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <span className="text-[11px] font-medium text-slate-500 block">Total Used (Days)</span>
              <span className="text-lg font-mono font-bold text-amber-600 mt-0.5 block">{totals.usedTotal}d</span>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <span className="text-[11px] font-medium text-slate-500 block">Total Remaining (Days)</span>
              <span className="text-lg font-mono font-bold text-emerald-600 mt-0.5 block">
                {totals.remainingTotal}d
              </span>
            </div>
          </div>

          {/* Filters Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800 pb-2 border-b border-slate-100">
              <Filter className="w-3.5 h-3.5 text-blue-600" />
              <span>Filters & Scope for {selectedEmployee.employeeName}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {/* 1. FY */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Financial Year</label>
                <select
                  value={filterFY}
                  onChange={(e) => setFilterFY(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 font-bold text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  {financialYears.map((fy) => (
                    <option key={fy.id} value={fy.id}>
                      {fy.yearName} ({fy.status})
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Leave Type */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Type</label>
                <select
                  value={filterLeaveType}
                  onChange={(e) => setFilterLeaveType(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="ALL">All Leave Types ({leaveTypes.length})</option>
                  {leaveTypes.map((lt) => (
                    <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                      {lt.leaveTypeName} ({lt.category})
                    </option>
                  ))}
                </select>
              </div>

              {/* 3. Leave Category */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Category</label>
                <select
                  value={filterCategory}
                  onChange={(e) => setFilterCategory(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="ALL">All Categories</option>
                  <option value="Card Leaves">Card Leaves</option>
                  <option value="Monthly Off Leaves">Monthly Off Leaves</option>
                  <option value="Gazetted Leaves">Gazetted Leaves</option>
                  <option value="Islamic Holidays">Islamic Holidays</option>
                  <option value="Eid Leaves">Eid Leaves</option>
                </select>
              </div>

              {/* 4. Balance Status */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Balance Status</label>
                <select
                  value={filterBalanceStatus}
                  onChange={(e) => setFilterBalanceStatus(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="ALL">All Balance Statuses</option>
                  <option value="has_balance">Available Balance &gt; 0</option>
                  <option value="exhausted">Quota Exhausted (= 0)</option>
                  <option value="has_carry_forward">Has Carry Forward &gt; 0</option>
                </select>
              </div>
            </div>
          </div>

          {/* Main Table */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                    <th className="px-3.5 py-3 whitespace-nowrap">Emp ID</th>
                    <th className="px-3 py-3 whitespace-nowrap">Employee Name</th>
                    <th className="px-3 py-3 whitespace-nowrap">Farm</th>
                    <th className="px-3 py-3 whitespace-nowrap">Designation</th>
                    <th className="px-3 py-3 whitespace-nowrap">Financial Year</th>
                    <th className="px-3 py-3 whitespace-nowrap">Leave Type</th>
                    <th className="px-3 py-3 whitespace-nowrap">Category</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Opening</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Carry Fwd</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Adjust</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap text-blue-700 font-bold">Assigned</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap text-amber-700 font-bold">Used</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap text-rose-600">Active</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-600">Restored</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap text-emerald-700 font-bold">
                      Closing Balance
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {filteredData.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="py-12 text-center text-slate-400">
                        No leave balance records match the selected filters for {selectedEmployee.employeeName}.
                      </td>
                    </tr>
                  ) : (
                    filteredData.map((q) => {
                      const isUnlimited = q.quotaType === 'Unlimited';

                      return (
                        <tr key={q.id} className="hover:bg-slate-50/80 transition">
                          <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600 whitespace-nowrap">
                            {q.employeeId}
                          </td>
                          <td className="px-3 py-2.5 font-bold text-slate-900 whitespace-nowrap">
                            {q.employeeName}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{q.farmId}</td>
                          <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{q.designation}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">{q.financialYearId}</td>
                          <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap">
                            {q.leaveTypeName}
                          </td>
                          <td className="px-3 py-2.5 text-slate-500 text-[11px] whitespace-nowrap">{q.category}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                            {isUnlimited ? '∞' : q.originalQuota}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                            {isUnlimited ? '0' : q.carryForward || 0}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-slate-700 whitespace-nowrap">
                            {isUnlimited ? '0' : q.adjustments || 0}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-blue-700 whitespace-nowrap">
                            {isUnlimited ? '∞' : q.assigned}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-amber-700 whitespace-nowrap">
                            {q.used || 0}d
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-medium text-rose-600 whitespace-nowrap">
                            {q.active > 0 ? `${q.active}d` : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-medium text-emerald-600 whitespace-nowrap">
                            {q.restored > 0 ? `+${q.restored}d` : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                            {isUnlimited ? '∞' : `${q.remaining}d`}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {/* TOTALS FOOTER */}
                {filteredData.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-900 text-white font-bold text-xs border-t-2 border-slate-800">
                      <td className="px-3.5 py-3 uppercase tracking-wider" colSpan={7}>
                        TOTAL FOR {selectedEmployee.employeeName} ({totals.recordCount} Leave Types in {filterFY})
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-slate-300">
                        {totals.openingTotal}d
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-slate-300">
                        {totals.carryForwardTotal}d
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-slate-300">
                        {totals.adjustmentsTotal}d
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-blue-300">
                        {totals.assignedTotal}d
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-amber-300">
                        {totals.usedTotal}d
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-rose-300">
                        {totals.activeTotal}d
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-emerald-300">
                        {totals.restoredTotal}d
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-emerald-400">
                        {totals.remainingTotal}d
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* Empty State when no employee is selected */
        <div className="bg-white border border-slate-200 rounded-2xl p-16 text-center text-slate-400 shadow-sm space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto border border-blue-100">
            <UserCheck className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-800">
              Please search and select an employee to view the leave balance report.
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              This report provides a single-employee leave balance ledger. Use the search bar above to select an employee by name or employee ID.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
