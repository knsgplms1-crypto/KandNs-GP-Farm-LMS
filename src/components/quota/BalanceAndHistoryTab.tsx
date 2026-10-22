import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  EmployeeQuotaSetup,
  LeaveRecord,
  Farm,
  Designation,
} from '../../types';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import {
  Calendar,
  Layers,
  Building2,
  RefreshCw,
  Coins,
  CheckCircle2,
  Clock,
  Filter,
  Search,
  User,
  Edit2,
  Sparkles,
  X,
  Check,
  ChevronDown,
  AlertCircle,
  Users,
} from 'lucide-react';
import { EmployeeQuotaSetupTab } from './EmployeeQuotaSetupTab';

interface BalanceAndHistoryTabProps {
  employees: Employee[];
  farms: Farm[];
  designations?: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  quotas: EmployeeQuota[];
  quotaSetups: EmployeeQuotaSetup[];
  leaveRecords: LeaveRecord[];
  isPM: boolean;
  userFarmId: string;
  onRefreshData?: () => Promise<void> | void;
  userName?: string;
}

export const BalanceAndHistoryTab: React.FC<BalanceAndHistoryTabProps> = ({
  employees,
  farms,
  designations = [],
  leaveTypes,
  financialYears,
  selectedFYId,
  onSelectFY,
  quotas,
  quotaSetups,
  leaveRecords,
  isPM,
  userFarmId,
  onRefreshData,
  userName = 'Production Manager',
}) => {
  // Dropdown & Search state
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Filters state
  const [selectedFarm, setSelectedFarm] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [selectedLtId, setSelectedLtId] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Configured' | 'Pending'>('ALL');

  // Quota Wizard Modal state
  const [wizardEmployee, setWizardEmployee] = useState<Employee | null>(null);

  // Setups map for quick status lookup for the selected Financial Year
  const setupsMap = useMemo(() => {
    const map = new Map<string, EmployeeQuotaSetup>();
    quotaSetups.forEach((s) => {
      if (s.financialYearId === selectedFYId && s.isCompleted) {
        map.set(s.employeeId, s);
      }
    });
    return map;
  }, [quotaSetups, selectedFYId]);

  // Quotas for selected FY map: employeeId -> EmployeeQuota[]
  const empQuotasMap = useMemo(() => {
    const map = new Map<string, EmployeeQuota[]>();
    quotas.forEach((q) => {
      if (q.financialYearId === selectedFYId) {
        const list = map.get(q.employeeId) || [];
        list.push(q);
        map.set(q.employeeId, list);
      }
    });
    return map;
  }, [quotas, selectedFYId]);

  // Base scoped active employees (respecting farm permissions and farm selector)
  const baseScopedEmployees = useMemo(() => {
    return employees.filter((e) => {
      if ((e.employmentStatus as string) === 'Inactive') return false;
      if (!isPM && userFarmId && e.farm !== userFarmId) return false;
      if (selectedFarm !== 'ALL' && e.farm !== selectedFarm) return false;
      return true;
    });
  }, [employees, isPM, userFarmId, selectedFarm]);

  // Employees filtered by Quota Setup Status (CHANGE 1 Requirement 4, 5, 6)
  const statusFilteredEmployees = useMemo(() => {
    return baseScopedEmployees.filter((e) => {
      const isConfigured = setupsMap.has(e.employeeId);
      if (statusFilter === 'Configured') return isConfigured;
      if (statusFilter === 'Pending') return !isConfigured;
      return true; // 'ALL'
    });
  }, [baseScopedEmployees, setupsMap, statusFilter]);

  // Matching employees for the searchable dropdown list (CHANGE 1 Requirement 1, 2)
  const matchingDropdownEmployees = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) {
      return statusFilteredEmployees;
    }
    return statusFilteredEmployees.filter((e) => {
      const idMatch = (e.employeeId || '').toLowerCase().includes(term);
      const nameMatch = (e.employeeName || '').toLowerCase().includes(term);
      const desigMatch = (e.designation || '').toLowerCase().includes(term);
      return idMatch || nameMatch || desigMatch;
    });
  }, [statusFilteredEmployees, searchQuery]);

  // Handle outside click to close dropdown menu
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Update selection if status filter changes and selected employee no longer matches (CHANGE 1 Requirement 6)
  const handleStatusFilterChange = (newStatus: 'ALL' | 'Configured' | 'Pending') => {
    setStatusFilter(newStatus);
    if (selectedEmployeeId) {
      const isConfigured = setupsMap.has(selectedEmployeeId);
      if (newStatus === 'Configured' && !isConfigured) {
        setSelectedEmployeeId(null);
        setSearchQuery('');
      } else if (newStatus === 'Pending' && isConfigured) {
        setSelectedEmployeeId(null);
        setSearchQuery('');
      }
    }
  };

  // Update selection if farm filter changes and selected employee no longer matches
  const handleFarmFilterChange = (newFarm: string) => {
    setSelectedFarm(newFarm);
    if (selectedEmployeeId && newFarm !== 'ALL') {
      const emp = employees.find((e) => e.employeeId === selectedEmployeeId);
      if (emp && emp.farm !== newFarm) {
        setSelectedEmployeeId(null);
        setSearchQuery('');
      }
    }
  };

  // Select employee from dropdown (CHANGE 1 Requirement 3, 7)
  const handleSelectEmployee = (emp: Employee | null) => {
    if (emp) {
      setSelectedEmployeeId(emp.employeeId);
      setSearchQuery(`${emp.employeeName} (${emp.employeeId})`);
      setIsDropdownOpen(false);
    } else {
      setSelectedEmployeeId(null);
      setSearchQuery('');
      setIsDropdownOpen(false);
    }
  };

  // Clear selected employee
  const handleClearSelection = () => {
    setSelectedEmployeeId(null);
    setSearchQuery('');
    setIsDropdownOpen(false);
    inputRef.current?.focus();
  };

  // Active employees for the Quota Balance table
  const activeEmployees = useMemo(() => {
    if (!selectedEmployeeId) return [];

    const emp = employees.find((e) => e.employeeId === selectedEmployeeId);
    if (emp) {
      if (selectedFarm !== 'ALL' && emp.farm !== selectedFarm) return [];
      const isConfigured = setupsMap.has(emp.employeeId);
      if (statusFilter === 'Configured' && !isConfigured) return [];
      if (statusFilter === 'Pending' && isConfigured) return [];
      return [emp];
    }
    return [];
  }, [selectedEmployeeId, employees, selectedFarm, statusFilter, setupsMap]);

  // Currently selected Employee object (if any)
  const selectedEmployeeObj = useMemo(() => {
    if (!selectedEmployeeId) return null;
    return employees.find((e) => e.employeeId === selectedEmployeeId) || null;
  }, [selectedEmployeeId, employees]);

  // Authorization check helper
  const isAuthorizedForEmp = (empFarm: string) => {
    return isPM || (userFarmId && empFarm === userFarmId);
  };

  // Card Leave Types strictly for Annual Leave (AL), Casual Leave (CL), and Sick Leave (SL)
  const cardLeaveTypes = useMemo(() => {
    return leaveTypes.filter((lt) => {
      if (lt.status !== 'Active') return false;
      if (lt.quotaType === 'Unlimited') return false; // Exclude LWP
      const name = (lt.leaveTypeName || '').toUpperCase();
      const code = (lt.leaveCode || '').toUpperCase();
      const isAL = name.includes('ANNUAL') || code === 'AL' || name === 'AL';
      const isCL = name.includes('CASUAL') || code === 'CL' || name === 'CL';
      const isSL = name.includes('SICK') || code === 'SL' || name === 'SL';
      return isAL || isCL || isSL;
    });
  }, [leaveTypes]);

  // Flatten table rows: For each active employee, show their card leave types (AL, CL, SL only)
  const balanceRows = useMemo(() => {
    const rows: {
      employeeId: string;
      employeeName: string;
      farm: string;
      designation: string;
      leaveTypeId: string;
      leaveTypeName: string;
      category: string;
      quotaType: string;
      openingCarryForward: number;
      assignedEntitled: number;
      used: number;
      availableBalance: number | 'Unlimited';
      isConfigured: boolean;
    }[] = [];

    activeEmployees.forEach((emp) => {
      const hasSetup = setupsMap.has(emp.employeeId);
      const empQuotasList = empQuotasMap.get(emp.employeeId) || [];

      if (statusFilter === 'Configured' && !hasSetup) return;
      if (statusFilter === 'Pending' && hasSetup) return;

      if (!hasSetup) {
        // Employee has not completed Employee Quota Setup
        // Show row showing Pending / Not Configured
        rows.push({
          employeeId: emp.employeeId,
          employeeName: emp.employeeName,
          farm: emp.farm,
          designation: emp.designation,
          leaveTypeId: '-',
          leaveTypeName: 'Card Leaves (AL, CL, SL)',
          category: '-',
          quotaType: 'Standard',
          openingCarryForward: 0,
          assignedEntitled: 0,
          used: 0,
          availableBalance: 0,
          isConfigured: false,
        });
        return;
      }

      // Display configured card leave types (AL, CL, SL only)
      cardLeaveTypes.forEach((lt) => {
        if (selectedLtId !== 'ALL' && lt.leaveTypeId !== selectedLtId) return;

        const q = empQuotasList.find((item) => item.leaveTypeId === lt.leaveTypeId);
        const isUnlimited = lt.quotaType === 'Unlimited';

        const openingCarryForward = q?.carryForward || 0;
        const assignedEntitled = isUnlimited ? 0 : (q?.revisedQuota ?? q?.originalQuota ?? 0);
        const used = q?.used || 0;
        const availableBalance = isUnlimited ? 'Unlimited' : (q?.remaining ?? Math.max(0, assignedEntitled + openingCarryForward - used));

        rows.push({
          employeeId: emp.employeeId,
          employeeName: emp.employeeName,
          farm: emp.farm,
          designation: emp.designation,
          leaveTypeId: lt.leaveTypeId,
          leaveTypeName: lt.leaveTypeName,
          category: lt.category,
          quotaType: lt.quotaType,
          openingCarryForward,
          assignedEntitled,
          used,
          availableBalance,
          isConfigured: true,
        });
      });
    });

    return rows;
  }, [activeEmployees, setupsMap, empQuotasMap, cardLeaveTypes, selectedLtId, statusFilter]);

  return (
    <div className="space-y-6">
      {/* Top Banner and Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Coins className="w-5 h-5 text-blue-600" />
              <span>Live Quota Balance Ledger</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Authoritative view of active employee entitlements, carry-forward, consumption, and real-time available balances.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-600">Financial Year:</label>
            <select
              value={selectedFYId}
              onChange={(e) => onSelectFY(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 cursor-pointer"
            >
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.id})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Filter Controls Row: CHANGE 1 Searchable Dropdown + Farm + Leave Type + Setup Status Filter */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          {/* CHANGE 1: Searchable Employee Dropdown */}
          <div className="relative" ref={dropdownRef}>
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
                placeholder="Search employee name or ID..."
                className="w-full pl-3.5 pr-8 py-2 bg-slate-50 hover:bg-white focus:bg-white border border-slate-200 focus:border-blue-500 rounded-xl text-xs text-slate-800 font-medium transition focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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
              <div className="absolute z-50 left-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-2xl min-w-[320px] sm:min-w-[380px] w-full sm:w-[420px] max-w-[92vw] max-h-72 overflow-y-auto divide-y divide-slate-100">
                {/* Option to clear filter and show all matching employees */}
                <button
                  type="button"
                  onClick={() => handleSelectEmployee(null)}
                  className={`w-full text-left px-3.5 py-2.5 text-xs transition flex items-center justify-between cursor-pointer ${
                    !selectedEmployeeId ? 'bg-blue-50/70 text-blue-900 font-bold' : 'hover:bg-slate-50 text-slate-700 font-semibold'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Users className="w-3.5 h-3.5 text-blue-600" />
                    <span>All Employees ({statusFilteredEmployees.length})</span>
                  </span>
                  {!selectedEmployeeId && <Check className="w-3.5 h-3.5 text-blue-600" />}
                </button>

                {matchingDropdownEmployees.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    <AlertCircle className="w-4 h-4 text-amber-500 mx-auto mb-1" />
                    No employees matching &ldquo;{searchQuery}&rdquo;
                    {statusFilter !== 'ALL' ? ` with ${statusFilter} status` : ''}.
                  </div>
                ) : (
                  matchingDropdownEmployees.map((emp) => {
                    const isConfigured = setupsMap.has(emp.employeeId);
                    const isSelected = selectedEmployeeId === emp.employeeId;
                    return (
                      <button
                        key={emp.employeeId}
                        type="button"
                        onClick={() => handleSelectEmployee(emp)}
                        className={`w-full text-left px-3.5 py-2.5 transition flex items-center justify-between gap-3 cursor-pointer group ${
                          isSelected ? 'bg-blue-50/90 text-blue-950' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-[11px] shrink-0 ${
                              isSelected
                                ? 'bg-blue-600 text-white'
                                : 'bg-slate-100 text-slate-700 group-hover:bg-blue-100 group-hover:text-blue-700'
                            }`}
                          >
                            {(emp.employeeName || 'EM').slice(0, 2).toUpperCase()}
                          </div>
                          <div className="truncate">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-bold text-slate-900 group-hover:text-blue-700 truncate">
                                {emp.employeeName}
                              </span>
                              <span className="font-mono text-[10px] font-bold px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                {emp.employeeId}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                              {emp.farm} · {emp.designation || 'Staff'}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-bold border ${
                              isConfigured
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            {isConfigured ? 'Configured' : 'Pending'}
                          </span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-blue-600" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Farm Filter */}
          {isPM ? (
            <div>
              <select
                value={selectedFarm}
                onChange={(e) => handleFarmFilterChange(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 cursor-pointer"
              >
                <option value="ALL">All Farms</option>
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700">
              Farm: {userFarmId}
            </div>
          )}

          {/* Leave Type Filter (AL, CL, SL Only) */}
          <div>
            <select
              value={selectedLtId}
              onChange={(e) => setSelectedLtId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 cursor-pointer"
            >
              <option value="ALL">All Quota Leave Types (AL, CL, SL)</option>
              {cardLeaveTypes.map((lt) => (
                <option key={lt.leaveTypeId} value={lt.leaveTypeId}>
                  {lt.leaveTypeName} ({lt.leaveTypeId})
                </option>
              ))}
            </select>
          </div>

          {/* CHANGE 1 Requirement 4, 5, 6: Setup Status Filter (Preserved exactly 3 options) */}
          <div>
            <select
              value={statusFilter}
              onChange={(e) => handleStatusFilterChange(e.target.value as any)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 cursor-pointer"
            >
              <option value="ALL">All Setup Statuses</option>
              <option value="Configured">Configured Only</option>
              <option value="Pending">Pending Setup Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Selected Employee Card (Displays when an employee is selected from the dropdown) */}
      {selectedEmployeeObj && (
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-blue-950 text-white rounded-2xl p-4 sm:p-5 shadow-xs border border-slate-700/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-blue-600 border border-blue-400/30 flex items-center justify-center text-white font-extrabold text-sm shadow-xs shrink-0">
                {(selectedEmployeeObj.employeeName || 'EM').slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] uppercase tracking-wider font-semibold text-blue-300">
                    Selected Employee
                  </span>
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-900/80 text-blue-200 border border-blue-700">
                    {selectedEmployeeObj.employeeId}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      setupsMap.has(selectedEmployeeObj.employeeId)
                        ? 'bg-emerald-950 text-emerald-300 border-emerald-700'
                        : 'bg-amber-950 text-amber-300 border-amber-700'
                    }`}
                  >
                    {setupsMap.has(selectedEmployeeObj.employeeId) ? 'Configured' : 'Pending Quota Setup'}
                  </span>
                </div>
                <h3 className="text-base font-bold text-white tracking-tight mt-0.5">
                  {selectedEmployeeObj.employeeName}
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  {selectedEmployeeObj.farm} · {selectedEmployeeObj.designation || 'Staff'}
                </p>
              </div>
            </div>

            {/* Status-Based Action Button for Selected Employee (CHANGE 2) */}
            <div className="flex items-center gap-2 flex-wrap self-start sm:self-center">
              {setupsMap.has(selectedEmployeeObj.employeeId) ? (
                <button
                  type="button"
                  onClick={() => setWizardEmployee(selectedEmployeeObj)}
                  disabled={!isAuthorizedForEmp(selectedEmployeeObj.farm)}
                  title={
                    isAuthorizedForEmp(selectedEmployeeObj.farm)
                      ? `Change Quota Configuration for ${selectedEmployeeObj.employeeName}`
                      : 'Unauthorized to configure quotas for this farm'
                  }
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl transition shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>Change Quota Configuration</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setWizardEmployee(selectedEmployeeObj)}
                  disabled={!isAuthorizedForEmp(selectedEmployeeObj.farm)}
                  title={
                    isAuthorizedForEmp(selectedEmployeeObj.farm)
                      ? `Setup Quota for ${selectedEmployeeObj.employeeName}`
                      : 'Unauthorized to configure quotas for this farm'
                  }
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl transition shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Setup Quota</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleClearSelection}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold rounded-xl border border-slate-600 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Show All Staff</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Authoritative Live Balance Table */}
      {selectedEmployeeId ? (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[900px]">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Farm & Designation</th>
                <th className="py-3 px-4">Leave Type</th>
                <th className="py-3 px-4 text-center">Carry Forward</th>
                <th className="py-3 px-4 text-center">Assigned / Entitled</th>
                <th className="py-3 px-4 text-center">Used</th>
                <th className="py-3 px-4 text-center">Available Balance</th>
                <th className="py-3 px-4 text-center">Setup Status</th>
                <th className="py-3 px-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {balanceRows.map((row, idx) => {
                const key = `${row.employeeId}_${row.leaveTypeId}_${idx}`;
                const canConfigure = isAuthorizedForEmp(row.farm);
                const empObj = employees.find((e) => e.employeeId === row.employeeId);

                return (
                  <tr key={key} className="hover:bg-slate-50/80 transition">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{row.employeeName}</div>
                      <span className="font-mono text-[10px] text-slate-400">{row.employeeId}</span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-800 font-semibold">{row.farm}</div>
                      <div className="text-[10px] text-slate-500">{row.designation}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{row.leaveTypeName}</div>
                      <span className="text-[10px] text-slate-400">{row.category}</span>
                    </td>
                    <td className="py-3 px-4 text-center font-semibold text-slate-600">
                      {row.isConfigured ? `${row.openingCarryForward}d` : '-'}
                    </td>
                    <td className="py-3 px-4 text-center font-bold text-slate-800">
                      {row.isConfigured
                        ? row.quotaType === 'Unlimited'
                          ? 'Unlimited'
                          : `${row.assignedEntitled}d`
                        : '-'}
                    </td>
                    <td className="py-3 px-4 text-center font-semibold text-amber-700">
                      {row.isConfigured ? `${row.used}d` : '-'}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {row.isConfigured ? (
                        row.availableBalance === 'Unlimited' ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800">
                            Unlimited
                          </span>
                        ) : (
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              (row.availableBalance as number) > 0
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-rose-50 text-rose-800 border border-rose-200'
                            }`}
                          >
                            {row.availableBalance} days
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {row.isConfigured ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Configured
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          Pending / Not Configured
                        </span>
                      )}
                    </td>
                    {/* CHANGE 2: Status-Based Quota Actions (Reset/Rest removed completely) */}
                    <td className="py-3 px-4 text-center">
                      {row.isConfigured ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (empObj) setWizardEmployee(empObj);
                          }}
                          disabled={!canConfigure}
                          title={
                            canConfigure
                              ? `Change Quota Configuration for ${row.employeeName}`
                              : 'Unauthorized to configure quotas for this farm'
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-[11px] font-bold transition shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Edit2 className="w-3.5 h-3.5 text-blue-600" />
                          <span>Change Quota Configuration</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (empObj) setWizardEmployee(empObj);
                          }}
                          disabled={!canConfigure}
                          title={
                            canConfigure
                              ? `Setup Quota for ${row.employeeName}`
                              : 'Unauthorized to configure quotas for this farm'
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[11px] font-bold transition shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-white" />
                          <span>Setup Quota</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}

              {balanceRows.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    No quota balance records found for the selected criteria in {selectedFYId}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-slate-500 shadow-xs">
          <Users className="w-12 h-12 mx-auto mb-4 text-blue-200" />
          <p className="text-sm font-semibold text-slate-700">Please select an employee to view quota balance records.</p>
        </div>
      )}

      {/* CHANGE 2: Existing Employee Quota Setup Wizard Modal */}
      {wizardEmployee && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 bg-slate-50 border-b border-slate-200 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-xs shrink-0">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Employee Quota Setup Wizard — {wizardEmployee.employeeName} ({wizardEmployee.employeeId})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {setupsMap.has(wizardEmployee.employeeId)
                      ? `Review & Change Quota Configuration for ${selectedFYId}`
                      : `Setup Annual Quota Package for ${selectedFYId}`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWizardEmployee(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl transition cursor-pointer"
                title="Close Wizard"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body: Reuse the existing Employee Quota Setup Wizard */}
            <div className="overflow-y-auto p-4 sm:p-6 flex-1">
              <EmployeeQuotaSetupTab
                employees={employees}
                farms={farms}
                designations={designations}
                leaveTypes={leaveTypes}
                financialYears={financialYears}
                selectedFYId={selectedFYId}
                onSelectFY={onSelectFY}
                quotas={quotas}
                quotaSetups={quotaSetups}
                leaveRecords={leaveRecords}
                isPM={isPM}
                isGuest={false}
                userFarmId={userFarmId}
                userName={userName}
                onRefreshData={async () => {
                  if (onRefreshData) {
                    await onRefreshData();
                  }
                }}
                preselectedEmpId={wizardEmployee.employeeId}
                initialStep={2}
                onClose={() => setWizardEmployee(null)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
