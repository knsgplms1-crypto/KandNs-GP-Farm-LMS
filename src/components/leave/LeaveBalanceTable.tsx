import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  collection,
  getDocs,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../../firebase';
import {
  CarryForwardRecord,
  Employee,
  EmployeeQuota,
  EmployeeQuotaSetup,
  Farm,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  LeaveClosure,
  LeaveExtension,
  LeaveRecord,
  LeaveType,
} from '../../types';
import {
  calculateAuthoritativeLeaveUsage,
  getFinancialYearDateRange,
  getFinancialYearFromDate,
} from '../../utils/leaveCalculations';
import { calculateEmployeeMonthlyOffTokens } from '../../utils/monthlyOffUtils';
import { calculateEmployeeGazettedEntitlements, isGazettedCategory } from '../../utils/gazettedLeaveUtils';
import { calculateEmployeeIslamicEntitlements } from '../../utils/islamicLeaveUtils';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import {
  Scale,
  Filter,
  Printer,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  Building2,
  Calendar,
  Layers,
  Info,
  X,
  FileText,
  User,
  Users,
  Check,
  ChevronDown,
  CheckCircle2,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';

export interface AuthoritativeBalanceRow {
  rowId: string;
  employeeId: string;
  employeeName: string;
  farmId: string;
  designation: string;
  financialYearId: string;
  leaveTypeId: string;
  leaveTypeName: string;
  leaveCode: string;
  category: string;
  isUnlimited: boolean;
  currentFYQuota: number;
  carryForwardQuota: number;
  totalEntitlement: number | 'Unlimited';
  currentFYUsed: number;
  carryForwardUsed: number;
  totalUsed: number;
  currentFYAvailable: number | 'Unlimited';
  totalAvailable: number | 'Unlimited';
  activeDays: number;
  restoredDays: number;
}

interface LeaveBalanceTableProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  leaveRecords: LeaveRecord[];
  allExtensions: LeaveExtension[];
  allClosures: LeaveClosure[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
}

export const LeaveBalanceTable: React.FC<LeaveBalanceTableProps> = ({
  employees,
  farms,
  leaveTypes,
  leaveRecords,
  allExtensions,
  allClosures,
  isPM,
  isGuest,
  userFarmId,
}) => {
  // Current FY default
  const defaultFY = getFinancialYearFromDate(new Date().toISOString().split('T')[0]);
  const [selectedFY, setSelectedFY] = useState<string>(defaultFY || 'FY-2026-27');

  // Filter and search states
  // Filter and search states
  // Selected employee state for conditional records display (initially null - empty table)
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Filter states
  const [farmFilter, setFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  // Loading and external states
  const [loading, setLoading] = useState(false);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const [employeeQuotas, setEmployeeQuotas] = useState<EmployeeQuota[]>([]);
  const [quotaSetups, setQuotaSetups] = useState<EmployeeQuotaSetup[]>([]);
  const [carryForwardRecords, setCarryForwardRecords] = useState<CarryForwardRecord[]>([]);
  const [gazettedEvents, setGazettedEvents] = useState<GazettedHolidayEvent[]>([]);
  const [islamicEvents, setIslamicEvents] = useState<IslamicHolidayEvent[]>([]);

  // Sorting
  const [sortField, setSortField] = useState<'employee' | 'leaveType' | 'entitlement' | 'used' | 'available'>('leaveType');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Detail Modal target
  const [selectedRow, setSelectedRow] = useState<AuthoritativeBalanceRow | null>(null);

  // Fetch Firestore supplementary data on mount & FY change
  const fetchSupplementaryData = useCallback(async () => {
    setLoading(true);
    setFirestoreError(null);
    try {
      // 1. Employee Quotas for selected FY
      const qSnap = await getDocs(
        query(collection(db, 'EmployeeQuotas'), where('financialYearId', '==', selectedFY))
      );
      setEmployeeQuotas(qSnap.docs.map((d) => d.data() as EmployeeQuota));

      // 2. Employee Quota Setups for selected FY
      const qsSnap = await getDocs(
        query(collection(db, 'EmployeeQuotaSetup'), where('financialYearId', '==', selectedFY))
      );
      setQuotaSetups(qsSnap.docs.map((d) => d.data() as EmployeeQuotaSetup));

      // 3. Carry Forward records for selected FY
      const cfSnap = await getDocs(
        query(
          collection(db, 'CarryForwardRecords'),
          where('newFinancialYearId', '==', selectedFY),
          where('status', '==', 'Completed')
        )
      );
      setCarryForwardRecords(cfSnap.docs.map((d) => d.data() as CarryForwardRecord));

      // 4. Gazetted events
      const gSnap = await getDocs(collection(db, 'GazettedHolidayEvents'));
      setGazettedEvents(gSnap.docs.map((d) => d.data() as GazettedHolidayEvent));

      // 5. Islamic events
      const iSnap = await getDocs(collection(db, 'IslamicHolidayEvents'));
      setIslamicEvents(iSnap.docs.map((d) => d.data() as IslamicHolidayEvent));
    } catch (err: any) {
      console.error('Failed to load quota/balance dependencies:', err);
      setFirestoreError(err?.message || 'Failed to load authoritative leave balance data from Firestore.');
    } finally {
      setLoading(false);
    }
  }, [selectedFY]);

  useEffect(() => {
    fetchSupplementaryData();
  }, [fetchSupplementaryData]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Accessible employees based on farm scope and authorization rules
  const accessibleEmployees = useMemo(() => {
    return employees.filter((e) => {
      if ((e.employmentStatus as string) === 'Inactive') return false;
      if (!isPM && userFarmId && e.farm !== userFarmId) return false;
      if (farmFilter !== 'ALL' && e.farm !== farmFilter) return false;
      return true;
    });
  }, [employees, isPM, userFarmId, farmFilter]);

  // Authoritative selected employee object
  const selectedEmployee = useMemo(() => {
    if (!selectedEmployeeId) return null;
    return employees.find((e) => e.employeeId === selectedEmployeeId) || null;
  }, [employees, selectedEmployeeId]);

  // Reset selected employee if farmFilter changes and employee is no longer accessible
  useEffect(() => {
    if (selectedEmployeeId && farmFilter !== 'ALL') {
      const isStillAccessible = accessibleEmployees.some((e) => e.employeeId === selectedEmployeeId);
      if (!isStillAccessible) {
        setSelectedEmployeeId(null);
        setSearchQuery('');
      }
    }
  }, [farmFilter, accessibleEmployees, selectedEmployeeId]);

  // Dropdown matching employees
  const isSelectedDisplay = Boolean(
    selectedEmployee && searchQuery === `${selectedEmployee.employeeName} (${selectedEmployee.employeeId})`
  );

  const matchingDropdownEmployees = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term || isSelectedDisplay) {
      return accessibleEmployees;
    }
    return accessibleEmployees.filter((emp) => {
      const idMatch = (emp.employeeId || '').toLowerCase().includes(term);
      const nameMatch = (emp.employeeName || '').toLowerCase().includes(term);
      const desigMatch = (emp.designation || '').toLowerCase().includes(term);
      return idMatch || nameMatch || desigMatch;
    });
  }, [accessibleEmployees, searchQuery, isSelectedDisplay]);

  const handleSelectEmployee = (emp: Employee) => {
    setSelectedEmployeeId(emp.employeeId);
    setSearchQuery(`${emp.employeeName} (${emp.employeeId})`);
    setIsDropdownOpen(false);
    setCurrentPage(1);
  };

  const handleClearSelection = () => {
    setSelectedEmployeeId(null);
    setSearchQuery('');
    setIsDropdownOpen(false);
    setCurrentPage(1);
    if (inputRef.current) {
      inputRef.current.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (matchingDropdownEmployees.length > 0) {
        handleSelectEmployee(matchingDropdownEmployees[0]);
      }
    } else if (e.key === 'Escape') {
      setIsDropdownOpen(false);
    }
  };

  // Determine whether the selected employee has configured leave balances
  const hasConfiguredBalances = useMemo(() => {
    if (!selectedEmployee) return false;
    const hasSetupDoc = quotaSetups.some(
      (s) => s.employeeId === selectedEmployee.employeeId && (s.isCompleted || s.status === 'Completed')
    );
    const hasQuotas = employeeQuotas.some(
      (q) => q.employeeId === selectedEmployee.employeeId
    );
    const hasCf = carryForwardRecords.some(
      (c) => c.employeeId === selectedEmployee.employeeId && (c.actualCarryForward ?? 0) > 0
    );
    return hasSetupDoc || hasQuotas || hasCf;
  }, [selectedEmployee, quotaSetups, employeeQuotas, carryForwardRecords]);

  // Compute authoritative balance rows dynamically ONLY for the selected employee
  const balanceRows = useMemo<AuthoritativeBalanceRow[]>(() => {
    if (!selectedEmployee || !hasConfiguredBalances) {
      return [];
    }

    const rows: AuthoritativeBalanceRow[] = [];
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(selectedFY);
    const emp = selectedEmployee;

    leaveTypes.forEach((lt) => {
      if (lt.status === 'Inactive') return;

      const isUnlimited = lt.quotaType === 'Unlimited';
      const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || lt.accrualType === 'MonthlyRecurring';
      const isGaz = isGazettedCategory(lt);

      // Stored quota doc
      const qDoc = employeeQuotas.find(
        (q) => q.employeeId === emp.employeeId && q.leaveTypeId === lt.leaveTypeId
      );

      // Carry Forward Record
      const cfDoc = carryForwardRecords.find(
        (c) => c.employeeId === emp.employeeId && c.leaveTypeId === lt.leaveTypeId
      );

      // Authoritative leave usage calculation
      const usage = calculateAuthoritativeLeaveUsage({
        employeeId: emp.employeeId,
        leaveTypeId: lt.leaveTypeId,
        financialYearId: selectedFY,
        fyStartDate: fyStart,
        fyEndDate: fyEnd,
        leaveRecords,
        extensions: allExtensions,
        closures: allClosures,
      });

      let currentFYQuota = 0;
      let carryForwardQuota = 0;
      let totalEntitlement: number | 'Unlimited' = 0;
      let totalUsed = usage.netUsedDays;
      let carryForwardUsed = 0;
      let currentFYUsed = 0;
      let currentFYAvailable: number | 'Unlimited' = 0;
      let totalAvailable: number | 'Unlimited' = 0;

      if (isUnlimited) {
        totalEntitlement = 'Unlimited';
        currentFYQuota = 0;
        carryForwardQuota = 0;
        totalUsed = usage.netUsedDays;
        currentFYUsed = usage.netUsedDays;
        carryForwardUsed = 0;
        currentFYAvailable = 'Unlimited';
        totalAvailable = 'Unlimited';
      } else if (isMonthlyOff) {
        const moSchedule = calculateEmployeeMonthlyOffTokens({
          employee: emp,
          financialYearId: selectedFY,
          leaveRecords,
          extensions: allExtensions,
          closures: allClosures,
          minimumServiceDays: lt.minimumServiceDays ?? 1,
        });
        currentFYQuota = moSchedule.totalEarned;
        carryForwardQuota = 0; // Strictly no carry-forward for Monthly Off
        totalEntitlement = moSchedule.totalEarned;
        totalUsed = moSchedule.totalConsumed;
        currentFYUsed = moSchedule.totalConsumed;
        carryForwardUsed = 0;
        currentFYAvailable = moSchedule.totalAvailable;
        totalAvailable = moSchedule.totalAvailable;
      } else if (isGaz) {
        const gazSchedule = calculateEmployeeGazettedEntitlements({
          employee: emp,
          financialYearId: selectedFY,
          leaveRecords,
          extensions: allExtensions,
          closures: allClosures,
          leaveTypes,
          gazettedHolidayEvents: gazettedEvents,
          minimumServiceDays: lt.minimumServiceDays ?? 1,
          employeeQuotas,
          carryForwardRecords,
        });

        const currentFyEnts = gazSchedule.entitlements.filter(
          (e) => e.leaveTypeId === lt.leaveTypeId && !e.isCarriedForward
        );
        const cfEnts = gazSchedule.entitlements.filter(
          (e) => e.leaveTypeId === lt.leaveTypeId && e.isCarriedForward
        );

        currentFYQuota = currentFyEnts.filter((e) => e.state !== 'LOCKED').length;
        carryForwardQuota = cfEnts.length;
        totalEntitlement = currentFYQuota + carryForwardQuota;

        const currentFyConsumed = currentFyEnts.filter((e) => e.state === 'CONSUMED').length;
        const cfConsumed = cfEnts.filter((e) => e.state === 'CONSUMED').length;
        totalUsed = currentFyConsumed + cfConsumed;
        carryForwardUsed = cfConsumed;
        currentFYUsed = currentFyConsumed;

        const currentFyAvail = currentFyEnts.filter((e) => e.state === 'EARNED_AVAILABLE').length;
        const cfAvail = cfEnts.filter((e) => e.state === 'CARRIED_FORWARD' || e.state === 'EARNED_AVAILABLE').length;
        currentFYAvailable = currentFyAvail;
        totalAvailable = currentFyAvail + cfAvail;
      } else {
        // Standard card leaves (AL, CL, SL, etc.)
        currentFYQuota = qDoc ? (qDoc.revisedQuota || qDoc.originalQuota || 0) : 0;
        carryForwardQuota = (qDoc?.carryForward !== undefined && qDoc?.carryForward !== null && qDoc.carryForward > 0)
          ? qDoc.carryForward
          : (cfDoc?.actualCarryForward ?? 0);

        totalEntitlement = currentFYQuota + carryForwardQuota;
        totalUsed = usage.netUsedDays;

        // CF is consumed first before current FY quota
        carryForwardUsed = Math.min(carryForwardQuota, totalUsed);
        currentFYUsed = Math.max(0, totalUsed - carryForwardUsed);

        const cfAvail = Math.max(0, carryForwardQuota - carryForwardUsed);
        const curAvail = Math.max(0, currentFYQuota - currentFYUsed);
        currentFYAvailable = curAvail;
        totalAvailable = cfAvail + curAvail;
      }

      // Active days
      const activeDays = leaveRecords
        .filter(
          (r) =>
            r.employeeId === emp.employeeId &&
            (r.status === 'Active' || r.status === 'Scheduled') &&
            r.selectedLeaveTypes?.some((s) => s.leaveTypeId === lt.leaveTypeId)
        )
        .reduce((sum, r) => {
          const slt = r.selectedLeaveTypes?.find((s) => s.leaveTypeId === lt.leaveTypeId);
          return sum + (slt?.days || 0);
        }, 0);

      rows.push({
        rowId: `${emp.employeeId}_${selectedFY}_${lt.leaveTypeId}`,
        employeeId: emp.employeeId,
        employeeName: emp.employeeName,
        farmId: emp.farm,
        designation: emp.designation,
        financialYearId: selectedFY,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        leaveCode: lt.leaveCode || lt.leaveTypeId,
        category: lt.category || 'Card Leaves',
        isUnlimited,
        currentFYQuota,
        carryForwardQuota,
        totalEntitlement,
        currentFYUsed,
        carryForwardUsed,
        totalUsed,
        currentFYAvailable,
        totalAvailable,
        activeDays,
        restoredDays: usage.restoredDays,
      });
    });

    return rows;
  }, [
    selectedEmployee,
    hasConfiguredBalances,
    leaveTypes,
    selectedFY,
    employeeQuotas,
    carryForwardRecords,
    leaveRecords,
    allExtensions,
    allClosures,
    gazettedEvents,
  ]);

  // Filtered rows for the selected employee
  const filteredRows = useMemo(() => {
    return balanceRows.filter((row) => {
      if (leaveTypeFilter !== 'ALL' && row.leaveTypeId !== leaveTypeFilter) return false;
      if (categoryFilter !== 'ALL' && row.category !== categoryFilter) return false;
      return true;
    });
  }, [balanceRows, leaveTypeFilter, categoryFilter]);

  // Sorted rows
  const sortedRows = useMemo(() => {
    return [...filteredRows].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'employee') {
        cmp = a.employeeName.localeCompare(b.employeeName);
      } else if (sortField === 'leaveType') {
        cmp = a.leaveTypeName.localeCompare(b.leaveTypeName);
      } else if (sortField === 'entitlement') {
        const valA = typeof a.totalEntitlement === 'number' ? a.totalEntitlement : 999999;
        const valB = typeof b.totalEntitlement === 'number' ? b.totalEntitlement : 999999;
        cmp = valA - valB;
      } else if (sortField === 'used') {
        cmp = a.totalUsed - b.totalUsed;
      } else if (sortField === 'available') {
        const valA = typeof a.totalAvailable === 'number' ? a.totalAvailable : 999999;
        const valB = typeof b.totalAvailable === 'number' ? b.totalAvailable : 999999;
        cmp = valA - valB;
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [filteredRows, sortField, sortOrder]);

  // Pagination
  const totalRows = sortedRows.length;
  const totalPages = Math.ceil(totalRows / pageSize) || 1;
  const clampedPage = Math.min(currentPage, totalPages);
  const startIndex = (clampedPage - 1) * pageSize;
  const paginatedRows = sortedRows.slice(startIndex, startIndex + pageSize);

  const toggleSort = (field: 'employee' | 'leaveType' | 'entitlement' | 'used' | 'available') => {
    if (sortField === field) {
      setSortOrder((p) => (p === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  const categoriesList = useMemo(() => {
    const s = new Set<string>();
    leaveTypes.forEach((lt) => {
      if (lt.category) s.add(lt.category);
    });
    return Array.from(s).sort();
  }, [leaveTypes]);

  return (
    <div className="space-y-4">
      {/* Top Card Container */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Scale className="w-4 h-4 text-blue-600" />
              Leave Balance
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                {selectedFY}
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live authoritative balances by employee and leave category with clear Current FY and Carry Forward breakdowns.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchSupplementaryData}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-500' : ''}`} />
              <span>Refresh Balance</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl border border-slate-300 transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Balances</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {/* Search */}
            <div className="relative" ref={dropdownRef}>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Staff</label>
              <div className="relative flex items-center">
                <input
                  ref={inputRef}
                  type="text"
                  data-search-box="true"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsDropdownOpen(true);
                    if (!e.target.value) {
                      setSelectedEmployeeId(null);
                    }
                  }}
                  onFocus={() => setIsDropdownOpen(true)}
                  onKeyDown={handleKeyDown}
                  placeholder="Search by Employee Name or ID..."
                  className="w-full pl-3.5 pr-8 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                    className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Dropdown Menu Options */}
              {isDropdownOpen && (
                <div className="absolute z-50 left-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-2xl min-w-[280px] w-full max-h-64 overflow-y-auto divide-y divide-slate-100">
                  {matchingDropdownEmployees.length === 0 ? (
                    <div className="p-3 text-center text-xs text-slate-500">
                      No matching employees found.
                    </div>
                  ) : (
                    matchingDropdownEmployees.map((emp) => {
                      const isSelected = selectedEmployeeId === emp.employeeId;
                      return (
                        <button
                          key={emp.employeeId}
                          type="button"
                          onClick={() => handleSelectEmployee(emp)}
                          className={`w-full text-left px-3 py-2 transition flex items-center justify-between gap-2 cursor-pointer ${
                            isSelected ? 'bg-blue-50 text-blue-950 font-bold' : 'hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div>
                            <div className="font-semibold">{emp.employeeName}</div>
                            <div className="text-[10px] font-mono text-slate-400">{emp.employeeId} · {emp.designation} · {emp.farm}</div>
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Financial Year */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Financial Year</label>
              <select
                value={selectedFY}
                onChange={(e) => {
                  setSelectedFY(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="FY-2026-27">FY-2026-27 (Current)</option>
                <option value="FY-2025-26">FY-2025-26</option>
                <option value="FY-2024-25">FY-2024-25</option>
              </select>
            </div>

            {/* Farm Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
              <select
                value={farmFilter}
                disabled={!isPM}
                onChange={(e) => {
                  setFarmFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
              >
                {isPM && <option value="ALL">All GP Farms</option>}
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>

            {/* Category Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Category</label>
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="ALL">All Categories</option>
                {categoriesList.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {/* Leave Type Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Leave Type</label>
              <select
                value={leaveTypeFilter}
                onChange={(e) => {
                  setLeaveTypeFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="ALL">All Leave Types</option>
                {leaveTypes.map((lt) => (
                  <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                    {lt.leaveTypeName} ({lt.leaveCode || lt.leaveTypeId})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Data Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-semibold select-none">
                  <th
                    className="px-3.5 py-3 cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('employee')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Employee</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="px-3 py-3">Farm</th>
                  <th
                    className="px-3 py-3 cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('leaveType')}
                  >
                    <div className="flex items-center gap-1">
                      <span>Leave Type</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th
                    className="px-3 py-3 text-right cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('entitlement')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Assigned Entitlement</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="px-3 py-3 text-right">Current FY Quota</th>
                  <th className="px-3 py-3 text-right">Prev FY CF</th>
                  <th
                    className="px-3 py-3 text-right cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('used')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Total Used</span>
                      <ArrowUpDown className="w-3 h-3 text-slate-400" />
                    </div>
                  </th>
                  <th className="px-3 py-3 text-right">Current FY Used</th>
                  <th className="px-3 py-3 text-right">CF Used</th>
                  <th
                    className="px-4 py-3 text-right cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => toggleSort('available')}
                  >
                    <div className="flex items-center justify-end gap-1 text-emerald-800">
                      <span>Total Available</span>
                      <ArrowUpDown className="w-3 h-3 text-emerald-600" />
                    </div>
                  </th>
                  <th className="px-3.5 py-3 text-right">Breakdown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {!selectedEmployeeId ? (
                  <tr>
                    <td colSpan={11} className="py-14 text-center text-slate-500 font-medium italic">
                      Select an employee to view leave balances.
                    </td>
                  </tr>
                ) : paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-14 text-center text-slate-400 italic">
                      No configured leave balances found for selected employee.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((row) => (
                    <tr key={row.rowId} className="hover:bg-slate-50/80 transition">
                      {/* 1. Employee */}
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <div className="font-bold text-slate-900">{row.employeeName}</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {row.employeeId} · {row.designation}
                        </div>
                      </td>

                      {/* 2. Farm */}
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 font-medium">
                        {row.farmId}
                      </td>

                      {/* 3. Leave Type */}
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{row.leaveTypeName}</div>
                        <span className="text-[10px] text-slate-400 font-mono">{row.leaveCode}</span>
                      </td>

                      {/* 4. Total Entitlement */}
                      <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap text-slate-800">
                        {row.isUnlimited ? (
                          <span className="text-emerald-700 font-semibold">Unlimited</span>
                        ) : (
                          `${row.totalEntitlement}d`
                        )}
                      </td>

                      {/* 5. Current FY Quota */}
                      <td className="px-3 py-2.5 font-mono text-right whitespace-nowrap text-slate-600">
                        {row.isUnlimited ? '—' : `${row.currentFYQuota}d`}
                      </td>

                      {/* 6. Prev FY CF */}
                      <td className="px-3 py-2.5 font-mono text-right whitespace-nowrap">
                        {row.isUnlimited ? (
                          '—'
                        ) : row.carryForwardQuota > 0 ? (
                          <span className="text-amber-700 font-bold bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                            +{row.carryForwardQuota}d CF
                          </span>
                        ) : (
                          <span className="text-slate-400">0d</span>
                        )}
                      </td>

                      {/* 7. Total Used */}
                      <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap text-slate-700">
                        {row.totalUsed}d
                      </td>

                      {/* 8. Current FY Used */}
                      <td className="px-3 py-2.5 font-mono text-right whitespace-nowrap text-slate-500">
                        {row.currentFYUsed}d
                      </td>

                      {/* 9. CF Used */}
                      <td className="px-3 py-2.5 font-mono text-right whitespace-nowrap text-slate-500">
                        {row.carryForwardUsed > 0 ? `${row.carryForwardUsed}d` : '0d'}
                      </td>

                      {/* 10. Total Available */}
                      <td className="px-4 py-2.5 font-mono font-extrabold text-right whitespace-nowrap text-sm">
                        {row.isUnlimited ? (
                          <span className="text-emerald-700">Unlimited</span>
                        ) : (
                          <span className={Number(row.totalAvailable) > 0 ? 'text-emerald-700' : 'text-slate-400'}>
                            {row.totalAvailable}d
                          </span>
                        )}
                      </td>

                      {/* 11. Breakdown action */}
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedRow(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition cursor-pointer"
                          title="View Authoritative Balance Breakdown"
                        >
                          <Info className="w-3.5 h-3.5" />
                          <span>Audit</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination bar */}
          <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <span>Showing</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value={10}>10</option>
                <option value={15}>15</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span>per page</span>
              <span className="text-slate-400">|</span>
              <span className="font-mono font-semibold">
                {totalRows === 0
                  ? '0 rows'
                  : `${startIndex + 1}–${Math.min(startIndex + pageSize, totalRows)} of ${totalRows}`}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="p-1.5 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                title="Previous Page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 py-1 font-mono font-semibold text-slate-700">
                Page {clampedPage} of {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                title="Next Page"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Balance Calculation Audit Modal */}
      {selectedRow && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-lg w-full p-6 shadow-xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Scale className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-bold text-slate-900">Authoritative Balance Audit</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              {/* Employee & Leave info */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase font-bold">Staff</span>
                  <strong className="text-slate-900 font-semibold">{selectedRow.employeeName}</strong>
                  <div className="text-[10px] font-mono text-slate-500">{selectedRow.employeeId} · {selectedRow.designation}</div>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase font-bold">Leave Type</span>
                  <strong className="text-blue-900 font-semibold">{selectedRow.leaveTypeName}</strong>
                  <div className="text-[10px] font-mono text-slate-500">{selectedRow.leaveCode} · {selectedRow.category}</div>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase font-bold">Farm</span>
                  <span className="text-slate-700">{selectedRow.farmId}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block uppercase font-bold">Financial Year</span>
                  <span className="font-mono font-bold text-blue-800">{selectedRow.financialYearId}</span>
                </div>
              </div>

              {/* Authoritative Calculation Breakdown */}
              <div className="space-y-2 border border-slate-200 rounded-2xl p-4 bg-white">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                  Authoritative Engine Formula
                </span>
                <div className="space-y-1.5 font-mono text-xs">
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600">Current FY Base Quota:</span>
                    <strong className="text-slate-900">{selectedRow.isUnlimited ? 'Unlimited' : `${selectedRow.currentFYQuota} Days`}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-600">Previous FY Carry Forward:</span>
                    <strong className={selectedRow.carryForwardQuota > 0 ? 'text-amber-800' : 'text-slate-700'}>
                      {selectedRow.isUnlimited ? '—' : `+${selectedRow.carryForwardQuota} Days`}
                    </strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 font-bold bg-slate-50 px-2 rounded">
                    <span className="text-slate-800 font-sans">Total Effective Entitlement:</span>
                    <strong className="text-blue-800">
                      {selectedRow.isUnlimited ? 'Unlimited' : `${selectedRow.totalEntitlement} Days`}
                    </strong>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100 text-rose-700">
                    <span>Net Used Days (Authoritative Ledger):</span>
                    <strong>-{selectedRow.totalUsed} Days</strong>
                  </div>
                  {selectedRow.restoredDays > 0 && (
                    <div className="flex justify-between py-1 border-b border-slate-100 text-emerald-700">
                      <span>Restored via Return Closures:</span>
                      <strong>+{selectedRow.restoredDays} Days</strong>
                    </div>
                  )}
                  <div className="flex justify-between py-1.5 border-t-2 border-slate-300 text-sm font-bold bg-emerald-50 px-2 rounded">
                    <span className="text-emerald-950 font-sans">Total Remaining Available:</span>
                    <strong className="text-emerald-800">
                      {selectedRow.isUnlimited ? 'Unlimited' : `${selectedRow.totalAvailable} Days`}
                    </strong>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold transition cursor-pointer"
              >
                Close Audit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
