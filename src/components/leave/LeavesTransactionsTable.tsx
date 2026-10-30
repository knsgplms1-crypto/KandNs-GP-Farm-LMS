import React, { useState, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import {
  formatDate,
  formatMonthYearDisplay,
  isLeaveOverlappingMonthRange,
  calculateLeaveEndDate,
} from '../../utils/dateUtils';
import { getAuthoritativeLeaveStatus } from '../../utils/leaveCalculations';
import { MonthYearPicker } from '../common/MonthYearPicker';
import {
  History,
  Download,
  Copy,
  Check,
  Eye,
  AlertCircle,
  Trash2,
  CheckSquare,
} from 'lucide-react';

interface LeavesTransactionsTableProps {
  leaveRecords: LeaveRecord[];
  allExtensions: LeaveExtension[];
  allClosures?: LeaveClosure[];
  employees: Employee[];
  farms: Farm[];
  leaveTypes?: LeaveType[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  onView: (record: LeaveRecord) => void;
  onReturn?: (record: LeaveRecord) => void;
  onDelete: (record: LeaveRecord) => void;
}

export const LeavesTransactionsTable: React.FC<LeavesTransactionsTableProps> = ({
  leaveRecords,
  allExtensions,
  allClosures = [],
  employees,
  farms,
  leaveTypes = [],
  isPM,
  isGuest,
  userFarmId,
  onView,
  onReturn,
  onDelete,
}) => {
  // Calculate dynamic Month From (July of current FY)
  const defaultMonthFrom = useMemo(() => {
    const d = new Date();
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const fyStartYear = month >= 7 ? year : year - 1;
    return `${fyStartYear}-07`;
  }, []);

  // Search and filter states - strictly Farms, Month From, Month To (Month To empty by default)
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [monthFrom, setMonthFrom] = useState<string>(defaultMonthFrom);
  const [monthTo, setMonthTo] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Month range validity
  const isInvalidMonthRange = Boolean(monthFrom && monthTo && monthFrom > monthTo);

  // Sorting - Ascending Leave ID order by default
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  // Detail Modal for a single transaction
  const [inspectRecord, setInspectRecord] = useState<LeaveRecord | null>(null);

  const handleCopyId = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleClearFilters = () => {
    setSearchTerm('');
    setFarmFilter(isPM ? 'ALL' : userFarmId || 'ALL');
    setMonthFrom(defaultMonthFrom);
    setMonthTo('');
    setSortOrder('asc');
  };

  // Map of closures keyed by leaveId for quick O(1) lookup
  const closureMap = useMemo(() => {
    const map = new Map<string, LeaveClosure>();
    allClosures.forEach((c) => {
      if (c.leaveId) map.set(c.leaveId, c);
    });
    return map;
  }, [allClosures]);

  // Extensions grouped by leaveId
  const extensionsMap = useMemo(() => {
    const map = new Map<string, LeaveExtension[]>();
    allExtensions.forEach((ext) => {
      if (ext.leaveId) {
        const arr = map.get(ext.leaveId) || [];
        arr.push(ext);
        map.set(ext.leaveId, arr);
      }
    });
    return map;
  }, [allExtensions]);

  // Filtered dataset using only Farms, Month From, and Month To
  const filteredRecords = useMemo(() => {
    return leaveRecords.filter((rec) => {
      // 1. Farm scope & Farm filter
      if (!isPM && userFarmId && rec.farmId !== userFarmId) return false;
      if (farmFilter !== 'ALL' && rec.farmId !== farmFilter) return false;

      // 2. Month Range Filter (Overlap Check)
      if (isInvalidMonthRange) {
        return false;
      }
      if (monthFrom) {
        if (!isLeaveOverlappingMonthRange(rec, monthFrom, monthTo)) {
          return false;
        }
      }

      // 3. Search query
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const closure = closureMap.get(rec.leaveId);
        const matchId = rec.leaveId?.toLowerCase().includes(q);
        const matchEmpId = rec.employeeId?.toLowerCase().includes(q);
        const matchEmpName = rec.employeeName?.toLowerCase().includes(q);
        const matchDesig = rec.designation?.toLowerCase().includes(q);
        const matchFarm = rec.farmId?.toLowerCase().includes(q);
        const matchClosureId = closure?.returnId?.toLowerCase().includes(q);
        if (!matchId && !matchEmpId && !matchEmpName && !matchDesig && !matchFarm && !matchClosureId) {
          return false;
        }
      }

      return true;
    });
  }, [
    leaveRecords,
    closureMap,
    isPM,
    userFarmId,
    farmFilter,
    monthFrom,
    monthTo,
    isInvalidMonthRange,
    searchTerm,
  ]);

  // Sorted dataset - Ascending Leave ID order by default, with natural numeric sorting
  const sortedRecords = useMemo(() => {
    return [...filteredRecords].sort((a, b) => {
      const idA = String(a.leaveId || '').trim();
      const idB = String(b.leaveId || '').trim();
      const cmp = idA.localeCompare(idB, undefined, { numeric: true, sensitivity: 'base' });
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [filteredRecords, sortOrder]);

  // Categorized Excel column interface
  interface CategorizedCol {
    id: string;
    header: string;
    category: 'card' | 'monthly_off' | 'gazetted' | 'islamic';
    subOrder: number;
  }

  // Helper to classify leave items into strict prompt category order
  const classifyLeaveItem = (
    item: { leaveTypeId?: string; leaveTypeName?: string; eventName?: string; category?: string; leaveCode?: string },
    masterLeaveTypes: LeaveType[]
  ): CategorizedCol => {
    const name = (item.eventName || item.leaveTypeName || item.leaveTypeId || '').trim();
    const lower = name.toLowerCase();

    // Find master LeaveType if available
    const master = masterLeaveTypes.find(
      (lt) => lt.leaveTypeId === item.leaveTypeId || lt.leaveTypeName.toLowerCase() === lower
    );

    const rawCat = (item.category || master?.category || '').toLowerCase();

    const itemIdUpper = (item.leaveTypeId || '').toUpperCase().trim();

    // 1. CARD LEAVES
    if (
      itemIdUpper === 'LT-001' ||
      itemIdUpper === 'LT-002' ||
      itemIdUpper === 'LT-003' ||
      itemIdUpper === 'LT-004' ||
      itemIdUpper === 'LT-005' ||
      rawCat === 'card leaves' ||
      lower === 'al' || lower === 'annual leave' ||
      lower === 'cl' || lower === 'casual leave' ||
      lower === 'sl' || lower === 'sick leave' ||
      lower === 'lwp' || lower === 'leave without pay'
    ) {
      let header = name;
      let subOrder = 99;
      if (itemIdUpper === 'LT-001' || lower === 'al' || lower === 'annual leave') { header = 'AL'; subOrder = 1; }
      else if (itemIdUpper === 'LT-002' || lower === 'cl' || lower === 'casual leave') { header = 'CL'; subOrder = 2; }
      else if (itemIdUpper === 'LT-003' || lower === 'sl' || lower === 'sick leave') { header = 'SL'; subOrder = 3; }
      else if (itemIdUpper === 'LT-004' || lower === 'lwp' || lower === 'leave without pay') { header = 'LWP'; subOrder = 4; }
      else { subOrder = master?.displayOrder ?? 10; }

      return { id: header, header, category: 'card', subOrder };
    }

    // 2. MONTHLY OFF LEAVES
    const isMonthlyOff =
      rawCat === 'monthly off leaves' ||
      lower.includes('off') ||
      lower.includes('monthly');

    if (isMonthlyOff) {
      let header = name;
      let subOrder = 99;

      // Standard July-to-June sequence (FY sequence)
      const monthlyOrderMap: Record<string, number> = {
        'jul': 1, 'july': 1, 'jul off': 1, 'july off': 1,
        'aug': 2, 'august': 2, 'aug off': 2, 'august off': 2,
        'sep': 3, 'september': 3, 'sep off': 3, 'september off': 3,
        'oct': 4, 'october': 4, 'oct off': 4, 'october off': 4,
        'nov': 5, 'november': 5, 'nov off': 5, 'november off': 5,
        'dec': 6, 'december': 6, 'dec off': 6, 'december off': 6,
        'jan': 7, 'january': 7, 'jan off': 7, 'january off': 7,
        'feb': 8, 'february': 8, 'feb off': 8, 'february off': 8,
        'mar': 9, 'march': 9, 'mar off': 9, 'march off': 9,
        'apr': 10, 'april': 10, 'apr off': 10, 'april off': 10,
        'may': 11, 'may off': 11,
        'jun': 12, 'june': 12, 'jun off': 12, 'june off': 12,
      };

      for (const [key, order] of Object.entries(monthlyOrderMap)) {
        if (lower === key || lower.startsWith(key)) {
          subOrder = order;
          break;
        }
      }

      if (master?.fyMonthOrder) {
        subOrder = master.fyMonthOrder;
      }

      return { id: header, header, category: 'monthly_off', subOrder };
    }

    // 3. GAZETTED HOLIDAYS
    const isGazetted =
      rawCat === 'gazetted leaves' ||
      lower.includes('14 august') || lower.includes('august') ||
      lower.includes('9 november') || lower.includes('november') ||
      lower.includes('25 december') || lower.includes('december') ||
      lower.includes('5 february') || lower.includes('february') ||
      lower.includes('23 march') || lower.includes('march') ||
      lower.includes('1 may') || lower.includes('28 may') || lower.includes('may');

    if (isGazetted) {
      let header = name;
      let subOrder = 99;

      const gazettedOrderMap: Record<string, number> = {
        '14 august': 1,
        '9 november': 2,
        '25 december': 3,
        '5 february': 4,
        '23 march': 5,
        '1 may': 6,
        '28 may': 7,
      };

      for (const [key, order] of Object.entries(gazettedOrderMap)) {
        if (lower.includes(key)) {
          subOrder = order;
          break;
        }
      }

      if (subOrder === 99 && master?.displayOrder) {
        subOrder = master.displayOrder;
      }

      return { id: header, header, category: 'gazetted', subOrder };
    }

    // 4. ISLAMIC HOLIDAYS
    const isIslamic =
      rawCat === 'islamic holidays' ||
      rawCat === 'eid leaves' ||
      lower.includes('muharram') ||
      lower.includes('rabi') ||
      lower.includes('fitr') ||
      lower.includes('adha') ||
      lower.includes('eid') ||
      lower.includes('ashura');

    if (isIslamic) {
      let header = name;
      let subOrder = 99;

      const islamicOrderMap: Record<string, number> = {
        'muharram': 1,
        '12 rabi-ul-awwal': 2,
        'rabi': 2,
        'eid-ul-fitr': 3,
        'fitr': 3,
        'eid-ul-adha': 4,
        'adha': 4,
      };

      for (const [key, order] of Object.entries(islamicOrderMap)) {
        if (lower.includes(key)) {
          subOrder = order;
          break;
        }
      }

      if (subOrder === 99 && master?.displayOrder) {
        subOrder = master.displayOrder;
      }

      return { id: header, header, category: 'islamic', subOrder };
    }

    // Fallback to Card Leaves
    return { id: name || 'Leave', header: name || 'Leave', category: 'card', subOrder: 99 };
  };

  // Helper to get allocations for a record
  const getAllocationsForRecord = (rec: LeaveRecord) => {
    if (rec.selectedLeaveTypes && rec.selectedLeaveTypes.length > 0) {
      return rec.selectedLeaveTypes;
    }
    const r = rec as any;
    if (r.leaveTypeName || r.leaveTypeId) {
      return [{
        leaveTypeId: r.leaveTypeId || '',
        leaveTypeName: r.leaveTypeName || r.leaveTypeId || 'Leave',
        days: rec.totalLeaveDays || 0,
      }];
    }
    return [];
  };

  // Download Excel Handler with dynamic Leave-Type columns categorized in strict prompt order
  const handleDownloadExcel = () => {
    if (sortedRecords.length === 0) return;

    // 1. Identify all dynamic leave type columns
    const dynamicColsMap = new Map<string, CategorizedCol>();

    // Add active leave types from system config
    leaveTypes.forEach((lt) => {
      const cls = classifyLeaveItem(lt, leaveTypes);
      if (!dynamicColsMap.has(cls.header)) {
        dynamicColsMap.set(cls.header, cls);
      }
    });

    // Add any leave types or specific holiday events from exported transaction records
    sortedRecords.forEach((rec) => {
      const allocs = getAllocationsForRecord(rec);
      allocs.forEach((a) => {
        const cls = classifyLeaveItem(a, leaveTypes);
        if (!dynamicColsMap.has(cls.header)) {
          dynamicColsMap.set(cls.header, cls);
        }
      });
    });

    // 2. Sort dynamic columns into strict category sequence:
    // Card Leaves (1) -> Monthly Off (2) -> Gazetted Holidays (3) -> Islamic Holidays (4)
    const categoryPriority = {
      card: 1,
      monthly_off: 2,
      gazetted: 3,
      islamic: 4,
    };

    const sortedDynamicCols = Array.from(dynamicColsMap.values()).sort((a, b) => {
      const catDiff = categoryPriority[a.category] - categoryPriority[b.category];
      if (catDiff !== 0) return catDiff;
      if (a.subOrder !== b.subOrder) return a.subOrder - b.subOrder;
      return a.header.localeCompare(b.header);
    });

    // 3. Build rows with fixed 8 first columns + dynamic category columns + Leave Status
    const data = sortedRecords.map((rec) => {
      const liveStatus = getAuthoritativeLeaveStatus(rec, allClosures);
      const closure = closureMap.get(rec.leaveId);
      const authoritativeEmployeeId =
        rec.employeeId ||
        employees.find((e) => e.employeeName === rec.employeeName)?.employeeId ||
        '—';

      const actualReturnStr =
        rec.actualReturnDate || closure?.actualReturnDate
          ? formatDate(rec.actualReturnDate || closure?.actualReturnDate)
          : '—';

      const leaveEndDateStr = formatDate(
        rec.leaveEndDate || calculateLeaveEndDate(rec.leaveStartDate, rec.totalLeaveDays)
      );

      // Sum assigned days per dynamic leave type header for this record
      const daysMap: Record<string, number> = {};
      const allocs = getAllocationsForRecord(rec);
      allocs.forEach((a) => {
        const cls = classifyLeaveItem(a, leaveTypes);
        const dayVal = typeof a.days === 'number' ? a.days : 0;
        daysMap[cls.header] = (daysMap[cls.header] || 0) + dayVal;
      });

      // Fixed First 8 Columns in exact order:
      // 1. Leave ID, 2. Employee ID, 3. Employee Name, 4. Farm,
      // 5. Leave Start Date, 6. Leave End Date, 7. Actual Return Date, 8. Total Days
      const rowObj: Record<string, any> = {
        'Leave ID': rec.leaveId || '—',
        'Employee ID': authoritativeEmployeeId,
        'Employee Name': rec.employeeName || '—',
        'Farm': rec.farmId || '—',
        'Leave Start Date': formatDate(rec.leaveStartDate),
        'Leave End Date': leaveEndDateStr,
        'Actual Return Date': actualReturnStr,
        'Total Days': rec.totalLeaveDays ?? 0,
      };

      // Map dynamic category columns: assigned days or blank cell
      sortedDynamicCols.forEach((col) => {
        const days = daysMap[col.header] || 0;
        rowObj[col.header] = days > 0 ? days : '';
      });

      // Final Column: Leave Status
      rowObj['Leave Status'] = liveStatus;

      return rowObj;
    });

    const worksheet = XLSX.utils.json_to_sheet(data);

    // Apply dynamic column widths
    const baseCols = [
      { wch: 18 }, // Leave ID
      { wch: 16 }, // Employee ID
      { wch: 24 }, // Employee Name
      { wch: 14 }, // Farm
      { wch: 16 }, // Leave Start Date
      { wch: 16 }, // Leave End Date
      { wch: 18 }, // Actual Return Date
      { wch: 12 }, // Total Days
    ];

    const dynamicColWidths = sortedDynamicCols.map((col) => ({
      wch: Math.max(col.header.length + 4, 10),
    }));

    worksheet['!cols'] = [...baseCols, ...dynamicColWidths, { wch: 16 }]; // Leave Status

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Leaves Transactions');

    // Dynamic Financial Year string calculation
    const d = new Date();
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const startYear = month >= 7 ? year : year - 1;
    const endYear = startYear + 1;
    const fyStr = `FY-${startYear}-${String(endYear).slice(-2)}`;

    const fileName = `Leaves_Transactions_${fyStr}.xlsx`;

    XLSX.writeFile(workbook, fileName);
  };

  return (
    <div className="space-y-4">
      {/* Container */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-blue-600" />
              Leaves Transactions
              <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200">
                {sortedRecords.length} Historical Records
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Comprehensive audit trail of all persisted leave transactions, extensions, and completed returns.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={sortedRecords.length === 0}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-xs transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Excel</span>
            </button>
          </div>
        </div>

        {/* Filter Controls - Only Farms, Month From, Month To */}
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            {/* Search */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee / Leave ID</label>
              <div className="relative">
                <input
                  type="text"
                  data-search-box="true"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="ID, Name, Leave ID..."
                  className="w-full pl-3 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>

            {/* 1. Farm Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Farm</label>
              <select
                value={farmFilter}
                disabled={!isPM && !!userFarmId}
                onChange={(e) => setFarmFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
              >
                {(isPM || !userFarmId) && <option value="ALL">All Farms</option>}
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Month From */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month From</label>
              <MonthYearPicker
                value={monthFrom}
                onChange={(val) => setMonthFrom(val)}
                data-testid="month-from-picker"
                placeholder="Month From"
              />
            </div>

            {/* 3. Month To & Clear */}
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month To</label>
                <MonthYearPicker
                  value={monthTo}
                  onChange={(val) => setMonthTo(val)}
                  data-testid="month-to-picker"
                  placeholder="Month To"
                />
              </div>

              <button
                type="button"
                onClick={handleClearFilters}
                className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-600 rounded-xl text-xs font-semibold transition shrink-0 cursor-pointer h-[34px]"
                title="Reset all filters"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Validation message if Month From is after Month To */}
          {isInvalidMonthRange && (
            <div className="flex items-center justify-between gap-2 p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 animate-in fade-in">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>
                  <strong>Invalid Month Range:</strong> Month From (
                  <span className="font-semibold">{formatMonthYearDisplay(monthFrom)}</span>) cannot be later than
                  Month To (<span className="font-semibold">{formatMonthYearDisplay(monthTo)}</span>).
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMonthTo(monthFrom)}
                className="text-xs font-semibold underline text-rose-700 hover:text-rose-900 cursor-pointer shrink-0"
              >
                Set Month To to {formatMonthYearDisplay(monthFrom)}
              </button>
            </div>
          )}
        </div>

        {/* Transactions Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-semibold select-none">
                  <th
                    onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                    className="px-3.5 py-3 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Leave ID</span>
                      <span>{sortOrder === 'asc' ? '↑' : '↓'}</span>
                    </div>
                  </th>
                  <th className="px-3 py-3 whitespace-nowrap">Employee ID</th>
                  <th className="px-3 py-3">Employee</th>
                  <th className="px-3 py-3">Farm</th>
                  <th className="px-3 py-3 whitespace-nowrap">Start Date</th>
                  <th className="px-3 py-3 whitespace-nowrap">Leave End Date</th>
                  <th className="px-3 py-3 whitespace-nowrap">Actual Return</th>
                  <th className="px-3 py-3 text-right">Days</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {isInvalidMonthRange ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">
                      <div className="flex flex-col items-center justify-center gap-2">
                        <AlertCircle className="w-8 h-8 text-rose-500" />
                        <p className="text-sm font-semibold text-rose-700">Invalid Month Range</p>
                        <p className="text-xs text-slate-500 max-w-md">
                          Month From ({formatMonthYearDisplay(monthFrom)}) cannot be later than Month To (
                          {formatMonthYearDisplay(monthTo)}). Please adjust the month range to view transactions.
                        </p>
                        <button
                          type="button"
                          onClick={() => setMonthTo(monthFrom)}
                          className="mt-1 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl cursor-pointer transition shadow-xs"
                        >
                          Align Month To with Month From
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : sortedRecords.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-400 italic">
                      No leave transactions found matching current criteria.
                    </td>
                  </tr>
                ) : (
                  sortedRecords.map((rec) => {
                    const closure = closureMap.get(rec.leaveId);
                    const linkedExts = extensionsMap.get(rec.leaveId) || [];
                    const liveStatus = getAuthoritativeLeaveStatus(rec, allClosures);
                    const isClosed = liveStatus === 'Returned' || liveStatus === 'Closed' || !!closure;
                    const isApplicableForReturn =
                      !isGuest &&
                      !isClosed &&
                      liveStatus !== 'Cancelled' &&
                      (isPM || !userFarmId || rec.farmId === userFarmId);

                    const authoritativeEmployeeId =
                      rec.employeeId ||
                      employees.find((e) => e.employeeName === rec.employeeName)?.employeeId ||
                      '—';

                    return (
                      <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                        {/* 1. Leave ID */}
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                              {rec.leaveId}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleCopyId(rec.leaveId, e)}
                              title={`Copy ${rec.leaveId}`}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                                copiedId === rec.leaveId
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200'
                              }`}
                            >
                              {copiedId === rec.leaveId ? (
                                <Check className="w-2.5 h-2.5" />
                              ) : (
                                <Copy className="w-2.5 h-2.5" />
                              )}
                            </button>
                          </div>
                        </td>

                        {/* 2. Employee ID */}
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-700 whitespace-nowrap">
                          {authoritativeEmployeeId}
                        </td>

                        {/* 3. Employee */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{rec.employeeName}</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {rec.designation}
                          </div>
                        </td>

                        {/* 4. Farm */}
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-700 font-medium">
                          {rec.farmId}
                        </td>

                        {/* 5. Start Date */}
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                          {formatDate(rec.leaveStartDate)}
                        </td>

                        {/* 6. Leave End Date */}
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {formatDate(rec.leaveEndDate || calculateLeaveEndDate(rec.leaveStartDate, rec.totalLeaveDays))}
                        </td>

                        {/* 7. Actual Return Date */}
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                          {rec.actualReturnDate || closure?.actualReturnDate ? (
                            <span className="font-bold text-slate-900">
                              {formatDate(rec.actualReturnDate || closure?.actualReturnDate)}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Pending</span>
                          )}
                        </td>

                        {/* 8. Days */}
                        <td className="px-3 py-2.5 font-mono font-bold text-right whitespace-nowrap">
                          <div>{rec.totalLeaveDays}d</div>
                          {linkedExts.length > 0 && (
                            <div className="text-[10px] text-amber-700 font-normal">
                              +{linkedExts.reduce((s, e) => s + (e.extensionDays || e.totalExtensionDays || 0), 0)}d ext
                            </div>
                          )}
                        </td>

                        {/* 9. Status */}
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              liveStatus === 'Returned' || liveStatus === 'Closed'
                                ? 'bg-slate-100 text-slate-700 border-slate-300'
                                : liveStatus === 'Active'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : liveStatus === 'Overdue'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : liveStatus === 'Scheduled'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {liveStatus}
                          </span>
                        </td>

                        {/* 10. Actions */}
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectRecord(rec);
                              onView(rec);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition cursor-pointer"
                            title="Inspect Transaction Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspect</span>
                          </button>

                          {isApplicableForReturn && (
                            <button
                              type="button"
                              onClick={() => onReturn && onReturn(rec)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold transition cursor-pointer"
                              title="Initiate Leave Return Closure"
                            >
                              <CheckSquare className="w-3.5 h-3.5" />
                              <span>Return Closure</span>
                            </button>
                          )}

                          {!isGuest && (
                            <button
                              type="button"
                              onClick={() => onDelete(rec)}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer"
                              title="Delete Transaction & Restore Balance"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Footer bar */}
          <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex items-center justify-between text-xs text-slate-600">
            <span className="font-semibold text-slate-700">
              Total Transactions: <strong className="font-mono text-blue-700">{sortedRecords.length}</strong>
            </span>
            <span className="text-[11px] text-slate-400">
              Showing all matching records in single view
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};


