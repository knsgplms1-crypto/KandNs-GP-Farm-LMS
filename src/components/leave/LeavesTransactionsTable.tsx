import React, { useState, useMemo, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { Employee, Farm, LeaveClosure, LeaveExtension, LeaveRecord, LeaveType } from '../../types';
import { useAuth } from '../../context/AuthContext';
import {
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
  hasSubModulePermission,
} from '../../utils/permissionUtils';
import {
  formatDate,
  formatMonthYearDisplay,
  isLeaveOverlappingMonthRange,
  calculateLeaveEndDate,
} from '../../utils/dateUtils';
import {
  getAuthoritativeLeaveStatus,
  getFinancialYearFromDate,
  getFinancialYearDateRange,
} from '../../utils/leaveCalculations';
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
  ArrowUpDown,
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
  const { userProfile, selectedFarmId } = useAuth();
  const effectiveScope = userProfile ? getEffectiveFarmScopeIds(userProfile, selectedFarmId) : (isPM ? 'ALL' : (userFarmId ? [userFarmId] : []));
  const effectiveAllFarms = effectiveScope === 'ALL';
  const assignedFarmIds = effectiveScope === 'ALL' ? [] : effectiveScope;
  const defaultFarmFilter = effectiveAllFarms || assignedFarmIds.length !== 1 ? 'ALL' : assignedFarmIds[0];
  const accessibleFarms = useMemo(
    () => (userProfile ? filterByActiveFarmScope(getAccessibleFarms(userProfile, farms), userProfile, selectedFarmId, (f) => f.farmId) : farms),
    [userProfile, selectedFarmId, farms]
  );
  const canCloseLeaves =
    hasSubModulePermission(userProfile, 'leaves', 'leave_transactions', 'close') ||
    hasSubModulePermission(userProfile, 'leaves', 'leave_closure', 'close');
  const canDeleteLeaves = hasSubModulePermission(userProfile, 'leaves', 'leave_transactions', 'delete');

  // Calculate dynamic Month From (July of the currently active Financial Year)
  const defaultMonthFrom = useMemo(() => {
    const todayIso = new Date().toISOString().split('T')[0];
    const fyId = getFinancialYearFromDate(todayIso);
    const { startDate } = getFinancialYearDateRange(fyId);
    return startDate.slice(0, 7);
  }, []);

  // Search and filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [farmFilter, setFarmFilter] = useState(defaultFarmFilter);
  const [leaveStatusFilter, setLeaveStatusFilter] = useState<string>('All');
  const [monthFrom, setMonthFrom] = useState<string>(defaultMonthFrom);
  const [monthTo, setMonthTo] = useState<string>('');

  useEffect(() => {
    setFarmFilter(defaultFarmFilter);
  }, [defaultFarmFilter]);

  // Month range validity
  const isInvalidMonthRange = Boolean(monthFrom && monthTo && monthFrom > monthTo);

  // Sorting
  type TransSortField =
    | 'leaveId'
    | 'employeeId'
    | 'employeeName'
    | 'farmId'
    | 'leaveStartDate'
    | 'leaveEndDate'
    | 'totalLeaveDays'
    | 'status';

  const [sortField, setSortField] = useState<TransSortField>('leaveId');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // Detail Modal for a single transaction
  const [inspectRecord, setInspectRecord] = useState<LeaveRecord | null>(null);

  const handleClearFilters = () => {
    setSearchTerm('');
    setFilterOrFarmReset();
    setLeaveStatusFilter('All');
    setMonthFrom(defaultMonthFrom);
    setMonthTo('');
    setSortField('leaveId');
    setSortOrder('desc');
  };

  function setFilterOrFarmReset() {
    setFarmFilter(defaultFarmFilter);
  }

  const handleSort = (field: TransSortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(field === 'leaveId' ? 'desc' : 'asc');
    }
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

  const empFarmMap = useMemo(() => {
    const map = new Map<string, string>();
    employees.forEach((e) => {
      if (e.employeeId) map.set(e.employeeId.trim().toLowerCase(), e.farm || '');
    });
    return map;
  }, [employees]);

  // Filtered dataset using Farms, Leave Status, Month From, Month To, and Search
  const filteredRecords = useMemo(() => {
    return leaveRecords.filter((rec) => {
      // 1. Farm scope & Farm filter (includes historical records of transferred employees)
      const ownerFarm = empFarmMap.get((rec.employeeId || '').trim().toLowerCase()) || '';
      const inScope = userProfile
        ? isInActiveFarmScope(userProfile, selectedFarmId, rec.farmId) ||
          Boolean(ownerFarm && isInActiveFarmScope(userProfile, selectedFarmId, ownerFarm))
        : !(!isPM && userFarmId && rec.farmId !== userFarmId && ownerFarm !== userFarmId);
      if (!inScope) return false;
      if (
        farmFilter !== 'ALL' &&
        (rec.farmId || '').toLowerCase() !== farmFilter.toLowerCase() &&
        ownerFarm.toLowerCase() !== farmFilter.toLowerCase()
      ) {
        return false;
      }

      // 2. Leave Status Filter
      const liveStatus = getAuthoritativeLeaveStatus(rec, allClosures);
      const hasClosure = Boolean(
        closureMap.get(rec.leaveId) ||
        (allClosures && allClosures.some((c) => c.leaveId === rec.leaveId)) ||
        rec.status === 'Returned' ||
        (rec.status as string) === 'Closed'
      );

      if (leaveStatusFilter !== 'All' && leaveStatusFilter !== 'ALL') {
        if (leaveStatusFilter === 'Without Closure') {
          if (hasClosure) return false;
        } else if (leaveStatusFilter === 'Scheduled') {
          if (liveStatus !== 'Scheduled') return false;
        } else if (leaveStatusFilter === 'Active') {
          if (liveStatus !== 'Active') return false;
        } else if (leaveStatusFilter === 'Overdue') {
          if (liveStatus !== 'Overdue') return false;
        } else if (leaveStatusFilter === 'Return' || leaveStatusFilter === 'Returned') {
          if (!hasClosure) return false;
        }
      }

      // 3. Month Range Filter (Overlap Check)
      if (isInvalidMonthRange) {
        return false;
      }
      if (monthFrom) {
        if (!isLeaveOverlappingMonthRange(rec, monthFrom, monthTo)) {
          return false;
        }
      }

      // 4. Search query
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const closure = closureMap.get(rec.leaveId);
        const matchId = rec.leaveId?.toLowerCase().includes(q);
        const matchEmpId = rec.employeeId?.toLowerCase().includes(q);
        const matchEmpName = rec.employeeName?.toLowerCase().includes(q);
        const matchDesig = rec.designation?.toLowerCase().includes(q);
        const matchFarm = rec.farmId?.toLowerCase().includes(q);
        const matchClosureId = closure?.returnId?.toLowerCase().includes(q);
        if (
          !matchId &&
          !matchEmpId &&
          !matchEmpName &&
          !matchDesig &&
          !matchFarm &&
          !matchClosureId
        ) {
          return false;
        }
      }

      return true;
    });
  }, [
    leaveRecords,
    allClosures,
    closureMap,
    userProfile,
    isPM,
    userFarmId,
    farmFilter,
    leaveStatusFilter,
    monthFrom,
    monthTo,
    isInvalidMonthRange,
    searchTerm,
    selectedFarmId,
    empFarmMap,
  ]);

  // Sorted dataset - Default is Leave ID Descending
  const sortedRecords = useMemo(() => {
    return [...filteredRecords].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'leaveId': {
          const idA = String(a.leaveId || '').trim();
          const idB = String(b.leaveId || '').trim();
          cmp = idA.localeCompare(idB, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'employeeId': {
          const idA = String(a.employeeId || employees.find((e) => e.employeeName === a.employeeName)?.employeeId || '').trim();
          const idB = String(b.employeeId || employees.find((e) => e.employeeName === b.employeeName)?.employeeId || '').trim();
          cmp = idA.localeCompare(idB, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'employeeName': {
          const nameA = String(a.employeeName || '').trim();
          const nameB = String(b.employeeName || '').trim();
          cmp = nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'farmId': {
          const farmA = String(a.farmId || '').trim();
          const farmB = String(b.farmId || '').trim();
          cmp = farmA.localeCompare(farmB, undefined, { numeric: true, sensitivity: 'base' });
          break;
        }
        case 'leaveStartDate': {
          const dateA = String(a.leaveStartDate || '').trim();
          const dateB = String(b.leaveStartDate || '').trim();
          cmp = dateA.localeCompare(dateB);
          break;
        }
        case 'leaveEndDate': {
          const dateA = String(a.leaveEndDate || calculateLeaveEndDate(a.leaveStartDate, a.totalLeaveDays) || '').trim();
          const dateB = String(b.leaveEndDate || calculateLeaveEndDate(b.leaveStartDate, b.totalLeaveDays) || '').trim();
          cmp = dateA.localeCompare(dateB);
          break;
        }
        case 'totalLeaveDays': {
          const daysA = Number(a.totalLeaveDays) || 0;
          const daysB = Number(b.totalLeaveDays) || 0;
          cmp = daysA - daysB;
          break;
        }
        case 'status': {
          const stA = getAuthoritativeLeaveStatus(a, allClosures);
          const stB = getAuthoritativeLeaveStatus(b, allClosures);
          cmp = stA.localeCompare(stB);
          break;
        }
        default:
          cmp = 0;
      }

      if (cmp !== 0) {
        return sortOrder === 'asc' ? cmp : -cmp;
      }

      // Tie breaker: Leave ID descending
      const idA = String(a.leaveId || '').trim();
      const idB = String(b.leaveId || '').trim();
      return idB.localeCompare(idA, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [filteredRecords, sortField, sortOrder, employees, allClosures]);

  // Categorized Excel column interface
  interface CategorizedCol {
    leaveTypeId: string; // Unique, stable Leave Type ID
    header: string;      // Header label in Excel sheet
    category: 'card' | 'monthly_off' | 'gazetted' | 'islamic';
    subOrder: number;
  }

  // Helper to classify leave items into strict prompt category order and resolve unique Leave Type ID:
  // CATEGORY 1: CARD LEAVES (AL, CL, SL, LWP)
  // CATEGORY 2: MONTHLY OFF (JUL Off, AUG Off, SEP Off... exact original configured names)
  // CATEGORY 3: GAZETTED LEAVES (14 August... exact configured names)
  // CATEGORY 4: ISLAMIC HOLIDAYS (Exact configured names from Leave Types module)
  const classifyLeaveItem = (
    item: { leaveTypeId?: string; leaveTypeName?: string; eventName?: string; category?: string; leaveCode?: string },
    masterLeaveTypes: LeaveType[]
  ): CategorizedCol => {
    const rawName = (item.eventName || item.leaveTypeName || item.leaveTypeId || '').trim();
    const lowerName = rawName.toLowerCase();
    const itemIdUpper = (item.leaveTypeId || '').toUpperCase().trim();

    // 1. Try to find matching master LeaveType from system config by ID or Name
    let master = masterLeaveTypes.find(
      (lt) => lt.leaveTypeId && itemIdUpper && lt.leaveTypeId.trim().toUpperCase() === itemIdUpper
    );

    if (!master) {
      master = masterLeaveTypes.find(
        (lt) =>
          lt.leaveTypeName.trim().toLowerCase() === lowerName ||
          (lt.leaveCode && item.leaveCode && lt.leaveCode.toLowerCase() === item.leaveCode.toLowerCase())
      );
    }

    const rawCat = (item.category || master?.category || '').toLowerCase();

    // Helper to obtain the original configured Leave Type name
    const getHeaderName = (defaultFallback: string) => {
      if (item.leaveTypeName && item.leaveTypeName.trim()) return item.leaveTypeName.trim();
      if (master?.leaveTypeName && master.leaveTypeName.trim()) return master.leaveTypeName.trim();
      return defaultFallback;
    };

    // 1. CARD LEAVES (AL, CL, SL, LWP)
    if (
      itemIdUpper === 'LT-001' ||
      itemIdUpper === 'LT-002' ||
      itemIdUpper === 'LT-003' ||
      itemIdUpper === 'LT-004' ||
      itemIdUpper === 'LT-005' ||
      rawCat === 'card leaves' ||
      rawCat === 'card' ||
      lowerName === 'al' || lowerName === 'annual leave' ||
      lowerName === 'cl' || lowerName === 'casual leave' ||
      lowerName === 'sl' || lowerName === 'sick leave' ||
      lowerName === 'lwp' || lowerName === 'leave without pay'
    ) {
      let uniqueId = master?.leaveTypeId || itemIdUpper;
      let header = getHeaderName(rawName);
      let subOrder = 99;

      if (itemIdUpper === 'LT-001' || lowerName === 'al' || lowerName === 'annual leave') {
        uniqueId = 'LT-001';
        header = getHeaderName('AL');
        subOrder = 1;
      } else if (itemIdUpper === 'LT-002' || lowerName === 'cl' || lowerName === 'casual leave') {
        uniqueId = 'LT-002';
        header = getHeaderName('CL');
        subOrder = 2;
      } else if (itemIdUpper === 'LT-003' || lowerName === 'sl' || lowerName === 'sick leave') {
        uniqueId = 'LT-003';
        header = getHeaderName('SL');
        subOrder = 3;
      } else if (itemIdUpper === 'LT-004' || lowerName === 'lwp' || lowerName === 'leave without pay') {
        uniqueId = 'LT-004';
        header = getHeaderName('LWP');
        subOrder = 4;
      } else {
        uniqueId = uniqueId || `LT-CARD-${lowerName}`;
        subOrder = master?.displayOrder ?? 10;
      }

      return { leaveTypeId: uniqueId, header, category: 'card', subOrder };
    }

    // 2. MONTHLY OFF LEAVES
    const isMonthlyOff =
      rawCat === 'monthly off leaves' ||
      rawCat === 'monthly off' ||
      lowerName.includes('off') ||
      lowerName.includes('monthly') ||
      itemIdUpper.startsWith('LT-MO');

    if (isMonthlyOff) {
      const monthMap: Record<string, { id: string; defaultHeader: string; order: number }> = {
        jul: { id: 'LT-MO-JUL', defaultHeader: 'Jul Off', order: 1 },
        july: { id: 'LT-MO-JUL', defaultHeader: 'Jul Off', order: 1 },
        '07': { id: 'LT-MO-JUL', defaultHeader: 'Jul Off', order: 1 },

        aug: { id: 'LT-MO-AUG', defaultHeader: 'Aug Off', order: 2 },
        august: { id: 'LT-MO-AUG', defaultHeader: 'Aug Off', order: 2 },
        '08': { id: 'LT-MO-AUG', defaultHeader: 'Aug Off', order: 2 },

        sep: { id: 'LT-MO-SEP', defaultHeader: 'Sep Off', order: 3 },
        september: { id: 'LT-MO-SEP', defaultHeader: 'Sep Off', order: 3 },
        '09': { id: 'LT-MO-SEP', defaultHeader: 'Sep Off', order: 3 },

        oct: { id: 'LT-MO-OCT', defaultHeader: 'Oct Off', order: 4 },
        october: { id: 'LT-MO-OCT', defaultHeader: 'Oct Off', order: 4 },
        '10': { id: 'LT-MO-OCT', defaultHeader: 'Oct Off', order: 4 },

        nov: { id: 'LT-MO-NOV', defaultHeader: 'Nov Off', order: 5 },
        november: { id: 'LT-MO-NOV', defaultHeader: 'Nov Off', order: 5 },
        '11': { id: 'LT-MO-NOV', defaultHeader: 'Nov Off', order: 5 },

        dec: { id: 'LT-MO-DEC', defaultHeader: 'Dec Off', order: 6 },
        december: { id: 'LT-MO-DEC', defaultHeader: 'Dec Off', order: 6 },
        '12': { id: 'LT-MO-DEC', defaultHeader: 'Dec Off', order: 6 },

        jan: { id: 'LT-MO-JAN', defaultHeader: 'Jan Off', order: 7 },
        january: { id: 'LT-MO-JAN', defaultHeader: 'Jan Off', order: 7 },
        '01': { id: 'LT-MO-JAN', defaultHeader: 'Jan Off', order: 7 },

        feb: { id: 'LT-MO-FEB', defaultHeader: 'Feb Off', order: 8 },
        february: { id: 'LT-MO-FEB', defaultHeader: 'Feb Off', order: 8 },
        '02': { id: 'LT-MO-FEB', defaultHeader: 'Feb Off', order: 8 },

        mar: { id: 'LT-MO-MAR', defaultHeader: 'Mar Off', order: 9 },
        march: { id: 'LT-MO-MAR', defaultHeader: 'Mar Off', order: 9 },
        '03': { id: 'LT-MO-MAR', defaultHeader: 'Mar Off', order: 9 },

        apr: { id: 'LT-MO-APR', defaultHeader: 'Apr Off', order: 10 },
        april: { id: 'LT-MO-APR', defaultHeader: 'Apr Off', order: 10 },
        '04': { id: 'LT-MO-APR', defaultHeader: 'Apr Off', order: 10 },

        may: { id: 'LT-MO-MAY', defaultHeader: 'May Off', order: 11 },
        '05': { id: 'LT-MO-MAY', defaultHeader: 'May Off', order: 11 },

        jun: { id: 'LT-MO-JUN', defaultHeader: 'Jun Off', order: 12 },
        june: { id: 'LT-MO-JUN', defaultHeader: 'Jun Off', order: 12 },
        '06': { id: 'LT-MO-JUN', defaultHeader: 'Jun Off', order: 12 },
      };

      let matchedMonth = Object.entries(monthMap).find(([key]) => {
        if (itemIdUpper === `LT-MO-${key.toUpperCase()}`) return true;
        if (itemIdUpper === `LT-MO-${key}`) return true;
        return lowerName === key || lowerName.startsWith(key) || lowerName.includes(key);
      });

      if (matchedMonth) {
        const info = matchedMonth[1];
        const uniqueId = info.id;
        const header = getHeaderName(info.defaultHeader);
        const subOrder = master?.fyMonthOrder || info.order;
        return { leaveTypeId: uniqueId, header, category: 'monthly_off', subOrder };
      }

      const fallbackId = master?.leaveTypeId || (itemIdUpper.startsWith('LT-MO') ? itemIdUpper : `LT-MO-${rawName}`);
      return { leaveTypeId: fallbackId, header: getHeaderName(rawName), category: 'monthly_off', subOrder: master?.fyMonthOrder || 99 };
    }

    // 3. GAZETTED LEAVES
    const isGazetted =
      rawCat === 'gazetted leaves' ||
      rawCat === 'gazetted' ||
      lowerName.includes('14 august') ||
      lowerName.includes('9 november') ||
      lowerName.includes('25 december') ||
      lowerName.includes('5 february') ||
      lowerName.includes('23 march') ||
      lowerName.includes('1 may') ||
      lowerName.includes('28 may') ||
      lowerName.includes('kashmir') ||
      lowerName.includes('iqbal') ||
      lowerName.includes('pakistan day');

    if (isGazetted) {
      const gazettedMap: Record<string, { id: string; defaultHeader: string; order: number }> = {
        '14 august': { id: 'LT-GL-14AUG', defaultHeader: '14 August', order: 1 },
        '9 november': { id: 'LT-GL-09NOV', defaultHeader: '9 November', order: 2 },
        '25 december': { id: 'LT-GL-25DEC', defaultHeader: '25 December', order: 3 },
        '5 february': { id: 'LT-GL-05FEB', defaultHeader: '5 February', order: 4 },
        '23 march': { id: 'LT-GL-23MAR', defaultHeader: '23 March', order: 5 },
        '1 may': { id: 'LT-GL-01MAY', defaultHeader: '1 May', order: 6 },
        '28 may': { id: 'LT-GL-28MAY', defaultHeader: '28 May', order: 7 },
      };

      let matchedGazetted = Object.entries(gazettedMap).find(([key]) => lowerName.includes(key));
      if (matchedGazetted) {
        const info = matchedGazetted[1];
        const uniqueId = master?.leaveTypeId || info.id;
        const header = getHeaderName(info.defaultHeader);
        return { leaveTypeId: uniqueId, header, category: 'gazetted', subOrder: info.order };
      }

      const fallbackId = master?.leaveTypeId || itemIdUpper || `LT-GL-${rawName}`;
      return { leaveTypeId: fallbackId, header: getHeaderName(rawName), category: 'gazetted', subOrder: master?.displayOrder || 99 };
    }

    // 4. ISLAMIC HOLIDAYS
    const isIslamic =
      rawCat === 'islamic holidays' ||
      rawCat === 'eid leaves' ||
      rawCat === 'islamic' ||
      lowerName.includes('muharram') ||
      lowerName.includes('rabi') ||
      lowerName.includes('fitr') ||
      lowerName.includes('adha') ||
      lowerName.includes('eid') ||
      lowerName.includes('ashura');

    if (isIslamic) {
      const islamicMap: Record<string, { id: string; defaultHeader: string; order: number }> = {
        'muharram': { id: 'LT-ISL-MUHARRAM', defaultHeader: 'Muharram', order: 1 },
        'ashura': { id: 'LT-ISL-MUHARRAM', defaultHeader: 'Muharram', order: 1 },
        'rabi': { id: 'LT-ISL-RABI_UL_AWWAL', defaultHeader: '12 Rabi-ul-Awwal', order: 2 },
        'fitr': { id: 'LT-ISL-EID_UL_FITR', defaultHeader: 'Eid-ul-Fitr', order: 3 },
        'adha': { id: 'LT-ISL-EID_UL_ADHA', defaultHeader: 'Eid-ul-Adha', order: 4 },
      };

      let matchedIslamic = Object.entries(islamicMap).find(([key]) => lowerName.includes(key));
      if (matchedIslamic) {
        const info = matchedIslamic[1];
        const uniqueId = master?.leaveTypeId || info.id;
        const header = getHeaderName(info.defaultHeader);
        return { leaveTypeId: uniqueId, header, category: 'islamic', subOrder: info.order };
      }

      const fallbackId = master?.leaveTypeId || itemIdUpper || `LT-ISL-${rawName}`;
      return { leaveTypeId: fallbackId, header: getHeaderName(rawName), category: 'islamic', subOrder: master?.displayOrder || 99 };
    }

    // Fallback to Card Leaves
    const fallbackId = master?.leaveTypeId || itemIdUpper || rawName || 'Leave';
    return { leaveTypeId: fallbackId, header: getHeaderName(rawName || 'Leave'), category: 'card', subOrder: master?.displayOrder || 99 };
  };

  // Helper to get allocations for a record
  const getAllocationsForRecord = (rec: LeaveRecord) => {
    if (rec.selectedLeaveTypes && rec.selectedLeaveTypes.length > 0) {
      return rec.selectedLeaveTypes;
    }
    const r = rec as any;
    if (r.leaveTypeName || r.leaveTypeId) {
      return [
        {
          leaveTypeId: r.leaveTypeId || '',
          leaveTypeName: r.leaveTypeName || r.leaveTypeId || 'Leave',
          days: rec.totalLeaveDays || 0,
        },
      ];
    }
    return [];
  };

  // Download Excel Handler with dynamic Leave-Type columns categorized in strict prompt order
  const handleDownloadExcel = () => {
    if (sortedRecords.length === 0) return;

    // 1. Identify all dynamic leave type columns by unique Leave Type ID
    const dynamicColsMap = new Map<string, CategorizedCol>();

    // Add active leave types from system config
    leaveTypes.forEach((lt) => {
      const cls = classifyLeaveItem(lt, leaveTypes);
      if (!dynamicColsMap.has(cls.leaveTypeId)) {
        dynamicColsMap.set(cls.leaveTypeId, cls);
      }
    });

    // Add any leave types or specific holiday events from exported transaction records
    sortedRecords.forEach((rec) => {
      const allocs = getAllocationsForRecord(rec);
      allocs.forEach((a) => {
        const cls = classifyLeaveItem(a, leaveTypes);
        if (!dynamicColsMap.has(cls.leaveTypeId)) {
          dynamicColsMap.set(cls.leaveTypeId, cls);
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

    // 3. Build rows with fixed essential info columns + dynamic category columns + Leave Status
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

      // Sum assigned days per dynamic leave type ID for this record
      const daysMap: Record<string, number> = {};
      const allocs = getAllocationsForRecord(rec);
      allocs.forEach((a) => {
        const cls = classifyLeaveItem(a, leaveTypes);
        const dayVal = typeof a.days === 'number' ? a.days : 0;
        daysMap[cls.leaveTypeId] = (daysMap[cls.leaveTypeId] || 0) + dayVal;
      });

      // Fixed First Columns:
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
        const days = daysMap[col.leaveTypeId] || 0;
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

        {/* Filter Controls - Farms, Leave Status, Month From, Month To */}
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            {/* Search */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Search Employee / Leave ID
              </label>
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
                disabled={!effectiveAllFarms && accessibleFarms.length <= 1}
                onChange={(e) => setFarmFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
              >
                {(effectiveAllFarms || accessibleFarms.length > 1) && (
                  <option value="ALL">{effectiveAllFarms ? 'All Farms' : 'All Assigned Farms'}</option>
                )}
                {accessibleFarms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Leave Status Filter */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Leave Status
              </label>
              <select
                value={leaveStatusFilter}
                onChange={(e) => setLeaveStatusFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="All">All</option>
                <option value="Without Closure">Without Closure</option>
                <option value="Scheduled">Scheduled</option>
                <option value="Active">Active</option>
                <option value="Overdue">Overdue</option>
                <option value="Return">Return</option>
              </select>
            </div>

            {/* 3. Month From */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month From</label>
              <MonthYearPicker
                value={monthFrom}
                onChange={(val) => setMonthFrom(val)}
                data-testid="month-from-picker"
                placeholder="Month From"
              />
            </div>

            {/* 4. Month To & Clear */}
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

        {/* Transactions Table with Automatic Column Widths and Compact Layout */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-semibold select-none">
                  {/* 1. Leave ID */}
                  <th
                    onClick={() => handleSort('leaveId')}
                    className="px-2.5 py-2.5 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Leave ID</span>
                      {sortField === 'leaveId' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 2. Employee ID */}
                  <th
                    onClick={() => handleSort('employeeId')}
                    className="px-2.5 py-2.5 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Employee ID</span>
                      {sortField === 'employeeId' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 3. Employee */}
                  <th
                    onClick={() => handleSort('employeeName')}
                    className="px-2.5 py-2.5 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Employee</span>
                      {sortField === 'employeeName' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 4. Farm */}
                  <th
                    onClick={() => handleSort('farmId')}
                    className="px-2.5 py-2.5 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Farm</span>
                      {sortField === 'farmId' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 5. Start Date */}
                  <th
                    onClick={() => handleSort('leaveStartDate')}
                    className="px-2.5 py-2.5 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Start Date</span>
                      {sortField === 'leaveStartDate' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 6. End Date */}
                  <th
                    onClick={() => handleSort('leaveEndDate')}
                    className="px-2.5 py-2.5 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>End Date</span>
                      {sortField === 'leaveEndDate' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 7. Days */}
                  <th
                    onClick={() => handleSort('totalLeaveDays')}
                    className="px-2.5 py-2.5 text-right cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Days</span>
                      {sortField === 'totalLeaveDays' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 8. Status */}
                  <th
                    onClick={() => handleSort('status')}
                    className="px-2.5 py-2.5 cursor-pointer hover:bg-slate-100 transition whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Status</span>
                      {sortField === 'status' ? (
                        <span className="text-blue-600 font-bold">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      )}
                    </div>
                  </th>

                  {/* 9. Actions */}
                  <th className="px-2.5 py-2.5 text-center whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {isInvalidMonthRange ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-500">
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
                    <td colSpan={9} className="py-12 text-center text-slate-400 italic">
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
                      canCloseLeaves &&
                      !isClosed &&
                      liveStatus !== 'Cancelled' &&
                      (userProfile ? isInActiveFarmScope(userProfile, selectedFarmId, rec.farmId) : (isPM || !userFarmId || rec.farmId === userFarmId));

                    const authoritativeEmployeeId =
                      rec.employeeId ||
                      employees.find((e) => e.employeeName === rec.employeeName)?.employeeId ||
                      '—';

                    return (
                      <tr key={rec.leaveId} className="hover:bg-slate-50/80 transition">
                        {/* 1. Leave ID - Simple plain text without Copy icon or extra elements */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <span className="font-mono font-bold text-slate-900">
                            {rec.leaveId}
                          </span>
                        </td>

                        {/* 2. Employee ID */}
                        <td className="px-2.5 py-2 font-mono font-semibold text-slate-700 whitespace-nowrap">
                          {authoritativeEmployeeId}
                        </td>

                        {/* 3. Employee */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{rec.employeeName}</div>
                          <div className="text-[10px] text-blue-700 font-mono">
                            {rec.designation}
                          </div>
                        </td>

                        {/* 4. Farm */}
                        <td className="px-2.5 py-2 whitespace-nowrap text-slate-700 font-medium">
                          {rec.farmId}
                        </td>

                        {/* 5. Start Date */}
                        <td className="px-2.5 py-2 font-mono whitespace-nowrap">
                          {formatDate(rec.leaveStartDate)}
                        </td>

                        {/* 6. Leave End Date */}
                        <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">
                          {formatDate(
                            rec.leaveEndDate ||
                              calculateLeaveEndDate(rec.leaveStartDate, rec.totalLeaveDays)
                          )}
                        </td>

                        {/* 7. Days */}
                        <td className="px-2.5 py-2 font-mono font-bold text-right whitespace-nowrap">
                          <div>{rec.totalLeaveDays}d</div>
                          {linkedExts.length > 0 && (
                            <div className="text-[10px] text-amber-700 font-normal">
                              +{linkedExts.reduce((s, e) => s + (e.extensionDays || e.totalExtensionDays || 0), 0)}d ext
                            </div>
                          )}
                        </td>

                        {/* 8. Status */}
                        <td className="px-2.5 py-2 whitespace-nowrap">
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

                        {/* 9. Actions - Renamed Inspect to Preview, SVG icon removed per Change 3.4 */}
                        <td className="px-2.5 py-2 text-center whitespace-nowrap">
                          <div className="inline-flex flex-col items-center gap-1.5">
                            {isApplicableForReturn && (
                              <button
                                type="button"
                                onClick={() => onReturn && onReturn(rec)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold transition cursor-pointer"
                                title="Initiate Leave Return Closure"
                              >
                                <CheckSquare className="w-3.5 h-3.5" />
                                <span>Return Closure</span>
                              </button>
                            )}

                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setInspectRecord(rec);
                                  onView(rec);
                                }}
                                className="inline-flex items-center justify-center px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition cursor-pointer"
                                title="Preview Transaction Details"
                              >
                                <span>Preview</span>
                              </button>

                              {!isGuest && canDeleteLeaves && (!userProfile || isInActiveFarmScope(userProfile, selectedFarmId, rec.farmId)) && (
                                <button
                                  type="button"
                                  onClick={() => onDelete(rec)}
                                  className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer"
                                  title="Delete Transaction & Restore Balance"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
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



