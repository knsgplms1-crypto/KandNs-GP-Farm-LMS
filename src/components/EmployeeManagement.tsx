import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import { collection, getDoc, getDocs, doc, setDoc, updateDoc, deleteDoc, query, where, writeBatch, deleteField } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import {
  hasSubModulePermission,
  canAccessFarm,
  hasAllFarmsAccess,
  getAccessibleFarms,
  getUserAssignedFarmIds,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../utils/permissionUtils';
import {
  queryByActiveFarmScope,
  queryByFarmScopeWithTransfers,
  resolveCanonicalFarmId,
  resolveEmployeeDocId,
} from '../utils/farmQueryUtils';
import { invalidateDashboardCache } from '../utils/dashboardCache';
import { parseApiJsonResponse } from '../utils/apiResponse';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  LeaveBalance,
  FarmTransferRecord,
  LeaveCategory,
  EmployeeQuota,
  EmployeeQuotaSetup,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  CarryForwardRecord,
  LeaveEncashmentRecord,
  PayrollStatus,
} from '../types';
import { LeaveBreakdownTable } from './LeaveBreakdownTable';
import { EmployeeTransferModule } from './EmployeeTransferModule';
import {
  calculateTotalService,
  calculateTotalAge,
  calculateTimeInCurrentFarm,
  calculateTimeSpentAtFarm,
  getEffectiveCurrentFarmStartDate,
  matchesTimeInCurrentFarmFilter,
} from '../utils/serviceCalculator';
import {
  calculateAuthoritativeLeaveBalance,
  calculateAuthoritativeLeaveUsage,
  getFinancialYearFromDate,
} from '../utils/leaveCalculations';
import { selectOnFocus, removeUndefinedFields } from '../utils/formUtils';
import {
  validateLeaveQuota,
  validateEmployeeData,
  parseFlexibleDate,
  validateBatchLeaveQuotas,
  validateAssignedLeaveQuota,
  getLeaveTypeMaxQuota,
  BatchQuotaValidationResult,
  formatDate,
} from '../utils/validation';
import { AUTHORITATIVE_EMPLOYEE_FIELDS } from '../constants';
import { withExponentialBackoff, logFirestoreError, OperationType } from '../utils/firestoreUtils';
import { DateInput, DateInputValidityState } from './common/DateInput';
import { parseDateToISO } from '../utils/dateUtils';
import {
  Users,
  UserPlus,
  Filter,
  Edit2,
  Trash2,
  ArrowRightLeft,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  X,
  FileSpreadsheet,
  Coins,
  Building2,
  Briefcase,
  History,
  Clock,
  Download,
  Eye,
  Shield,
  User,
  MapPin,
  Check,
  Search,
  Loader2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';

export type SortColumn = 'employeeId' | 'employeeName' | 'farm' | 'designation' | 'joiningDate' | 'totalService' | 'age';

const getLocalTodayISO = (): string => {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export interface BulkImportProgress {
  status: 'idle' | 'ready' | 'importing' | 'completed' | 'completed_with_errors' | 'failed';
  statusMessage: string;
  totalRecords: number;
  processed: number;
  successfullyImported: number;
  failed: number;
  remaining: number;
  progressPercentage: number;
  errors: { row: number; empId?: string; message: string }[];
}

export const EXPORT_COLUMN_OPTIONS = [
  { key: 'employeeId', label: 'Employee ID' },
  { key: 'employeeName', label: 'Employee Name' },
  { key: 'fatherName', label: 'Father Name' },
  { key: 'designation', label: 'Designation' },
  { key: 'farm', label: 'Farm' },
  { key: 'joiningDate', label: 'Joining Date' },
  { key: 'dateOfBirth', label: 'Date of Birth' },
  { key: 'lastTransferDate', label: 'Last Transfer Date' },
  { key: 'cnicNumber', label: 'CNIC Number' },
  { key: 'cnicExpiryDate', label: 'CNIC Expiry Date' },
  { key: 'location', label: 'Location' },
  { key: 'mobileNumber', label: 'Mobile Number' },
  { key: 'employmentStatus', label: 'Employment Status' },
  { key: 'employeeStatus', label: 'Employee Status' },
  { key: 'createdDate', label: 'Created Date' },
  { key: 'totalService', label: 'Total Service (Calculated)' },
  { key: 'employeeAge', label: 'Employee Age (Calculated)' },
] as const;

interface EmployeeManagementProps {
  initialStatusFilter?: string;
}

export const EmployeeManagement: React.FC<EmployeeManagementProps> = ({ initialStatusFilter = 'ALL' }) => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = false;
  const canViewEmployees = hasSubModulePermission(userProfile, 'employees', 'directory', 'view');
  const canAddEmployee = hasSubModulePermission(userProfile, 'employees', 'directory', 'add');
  const canEditEmployee = hasSubModulePermission(userProfile, 'employees', 'directory', 'edit');
  const canDeleteEmployee = hasSubModulePermission(userProfile, 'employees', 'directory', 'delete');
  const canTransferEmployee = hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'transfer');
  const canViewTransfer = hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'view') || canTransferEmployee;
  const canExportEmployees = hasSubModulePermission(userProfile, 'employees', 'directory', 'export');
  const canImportEmployees = hasSubModulePermission(userProfile, 'employees', 'directory', 'import');
  const canAccessEmployeesModule =
    canViewEmployees || canAddEmployee || canImportEmployees || canDeleteEmployee || canViewTransfer;
  const isAllFarms = hasAllFarmsAccess(userProfile);
  const assignedFarmIds = getUserAssignedFarmIds(userProfile);
  const effectiveFarmScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
  const userFarmId =
    effectiveFarmScope !== 'ALL' && effectiveFarmScope.length > 0
      ? effectiveFarmScope[0]
      : assignedFarmIds[0] || '';
  const defaultFarmFilter =
    effectiveFarmScope === 'ALL'
      ? 'ALL'
      : effectiveFarmScope.length === 1
      ? effectiveFarmScope[0]
      : 'ALL';
  const defaultSingleFarm =
    effectiveFarmScope !== 'ALL' && effectiveFarmScope.length === 1 ? effectiveFarmScope[0] : '';

  // Tabs / Views
  const [activeSubTab, setActiveSubTab] = useState<'list' | 'add' | 'bulk' | 'delete' | 'transfer'>(() =>
    canViewEmployees
      ? 'list'
      : canAddEmployee
      ? 'add'
      : canImportEmployees
      ? 'bulk'
      : canViewTransfer
      ? 'transfer'
      : canDeleteEmployee
      ? 'delete'
      : 'list'
  );
  const [transferEmpId, setTransferEmpId] = useState<string>('');

  useEffect(() => {
    const firstAllowedTab: 'list' | 'add' | 'bulk' | 'delete' | 'transfer' = canViewEmployees
      ? 'list'
      : canAddEmployee
      ? 'add'
      : canImportEmployees
      ? 'bulk'
      : canViewTransfer
      ? 'transfer'
      : canDeleteEmployee
      ? 'delete'
      : 'list';

    if (activeSubTab === 'list' && !canViewEmployees) {
      setActiveSubTab(firstAllowedTab);
    } else if (activeSubTab === 'add' && !canAddEmployee) {
      setActiveSubTab(firstAllowedTab);
    } else if (activeSubTab === 'bulk' && !canImportEmployees) {
      setActiveSubTab(firstAllowedTab);
    } else if (activeSubTab === 'transfer' && !canViewTransfer) {
      setActiveSubTab(firstAllowedTab);
    } else if (activeSubTab === 'delete' && !canDeleteEmployee) {
      setActiveSubTab(firstAllowedTab);
    }
  }, [activeSubTab, canViewEmployees, canAddEmployee, canImportEmployees, canViewTransfer, canDeleteEmployee]);

  // Selected Employee View State inside All Employees
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [detailsTab, setDetailsTab] = useState<'biodata' | 'transfer'>('biodata');

  // Transfer Form State for Selected Employee
  const [transferDestFarm, setTransferDestFarm] = useState('');
  const [transferDestDesig, setTransferDestDesig] = useState('');
  const [transferEffectiveDate, setTransferEffectiveDate] = useState(new Date().toISOString().split('T')[0]);
  const [transferRemarksInput, setTransferRemarksInput] = useState('');
  const [isTransferring, setIsTransferring] = useState(false);

  // Delete Sub-module State
  const [deleteSubSearch, setDeleteSubSearch] = useState('');
  const [confirmDeleteIdInput, setConfirmDeleteIdInput] = useState('');

  // Bulk Import States
  const [parsedData, setParsedData] = useState<any[]>([]);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [isImporting, setIsImporting] = useState(false);
  const isImportingRef = useRef(false);
  const [importProgress, setImportProgress] = useState<BulkImportProgress | null>(null);
  const [validationResults, setValidationResults] = useState<{
    totalRows: number;
    validRows: number;
    failedRows: number;
    errors: { row: number; empId?: string; message: string }[];
    ready: boolean;
  } | null>(null);

  // Master Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [allDesignations, setAllDesignations] = useState<Designation[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [allTransfers, setAllTransfers] = useState<FarmTransferRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Leave Balances Supporting Collections for Excel Export
  const [allQuotas, setAllQuotas] = useState<EmployeeQuota[]>([]);
  const [allQuotaSetups, setAllQuotaSetups] = useState<EmployeeQuotaSetup[]>([]);
  const [allLeaveRecords, setAllLeaveRecords] = useState<LeaveRecord[]>([]);
  const [allExtensions, setAllExtensions] = useState<LeaveExtension[]>([]);
  const [allClosures, setAllClosures] = useState<LeaveClosure[]>([]);
  const [allCarryForward, setAllCarryForward] = useState<CarryForwardRecord[]>([]);
  const [allEncashments, setAllEncashments] = useState<any[]>([]);
  const [isExporting, setIsExporting] = useState(false);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [filterFarm, setFilterFarm] = useState(defaultFarmFilter);
  const [filterDesignation, setFilterDesignation] = useState('ALL');
  const [filterEmployeeStatus, setFilterEmployeeStatus] = useState<string>(
    initialStatusFilter === 'Active' || initialStatusFilter === 'Inactive' ? initialStatusFilter : 'ALL'
  );
  const [filterPayrollStatus, setFilterPayrollStatus] = useState<string>(
    initialStatusFilter === 'Permanent' || initialStatusFilter === 'Casual' || initialStatusFilter === 'Daily Wager'
      ? initialStatusFilter
      : 'ALL'
  );

  useEffect(() => {
    if (initialStatusFilter) {
      if (initialStatusFilter === 'Active' || initialStatusFilter === 'Inactive') {
        setFilterEmployeeStatus(initialStatusFilter);
      } else if (
        initialStatusFilter === 'Permanent' ||
        initialStatusFilter === 'Casual' ||
        initialStatusFilter === 'Daily Wager'
      ) {
        setFilterPayrollStatus(initialStatusFilter);
      } else if (initialStatusFilter === 'ALL') {
        setFilterEmployeeStatus('ALL');
        setFilterPayrollStatus('ALL');
      }
    }
  }, [initialStatusFilter]);

  // Date Filters (Inclusive maximum boundary)
  const [dobMin, setDobMin] = useState('');
  const [joiningDateMin, setJoiningDateMin] = useState('');

  // Table Column Sorting State (Default: Employee ID ascending)
  const [sortColumn, setSortColumn] = useState<SortColumn>('employeeId');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  const handleSort = (col: SortColumn) => {
    if (sortColumn === col) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColumn(col);
      setSortDirection('asc');
    }
  };

  const renderSortIcon = (col: SortColumn) => {
    if (sortColumn !== col) {
      return <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-blue-600 font-bold shrink-0" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-blue-600 font-bold shrink-0" />
    );
  };

  const getFarmDisplayName = (farmIdOrName: string) => {
    if (!farmIdOrName) return '-';
    const found = farms.find(
      (f) => f.farmId?.toLowerCase() === farmIdOrName.toLowerCase() || f.farmName?.toLowerCase() === farmIdOrName.toLowerCase()
    );
    return found ? found.farmName : farmIdOrName;
  };

  const getPayrollStatusChangeInstruction = (
    previousStatus: PayrollStatus,
    newStatus: PayrollStatus
  ): string => {
    if (previousStatus === 'Daily Wager' && newStatus === 'Permanent') {
      return "Payroll Status Changed to Permanent\n\nThe employee was previously working as a Daily Wager. Please select or confirm the appropriate Joining Date according to the employee's new Permanent employment status. Make sure the date accurately reflects the employee's Permanent employment status.";
    }
    if (previousStatus === 'Casual' && newStatus === 'Permanent') {
      return "Payroll Status Changed to Permanent\n\nThe employee was previously working as a Casual employee. Please select or confirm the appropriate Joining Date according to the employee's new Permanent employment status.";
    }
    if (previousStatus === 'Permanent' && newStatus === 'Casual') {
      return "Payroll Status Changed to Casual\n\nThe employee was previously working as a Permanent employee. Please select or confirm the appropriate Joining Date according to the employee's new Casual employment status.";
    }
    if (previousStatus === 'Daily Wager' && newStatus === 'Casual') {
      return "Payroll Status Changed to Casual\n\nThe employee was previously working as a Daily Wager. Please select or confirm the appropriate Joining Date according to the employee's new Casual employment status.";
    }
    if (previousStatus === 'Permanent' && newStatus === 'Daily Wager') {
      return "Payroll Status Changed to Daily Wager\n\nThe employee was previously working as a Permanent employee. Please select or confirm the appropriate Joining Date according to the employee's new Daily Wager employment status.";
    }
    if (previousStatus === 'Casual' && newStatus === 'Daily Wager') {
      return "Payroll Status Changed to Daily Wager\n\nThe employee was previously working as a Casual employee. Please select or confirm the appropriate Joining Date according to the employee's new Daily Wager employment status.";
    }
    return `Payroll Status Changed to ${newStatus}\n\nPlease select or confirm the appropriate Joining Date according to the employee's new ${newStatus} employment status.`;
  };

  // Add Employee Form State
  const [addForm, setAddForm] = useState<{
    payrollStatus: PayrollStatus;
    employeeId: string;
    employeeName: string;
    fatherName: string;
    designation: string;
    farm: string;
    joiningDate: string;
    dateOfBirth: string;
    onSiteAttendanceDate: string;
    lastTransferDate: string;
    cnicNumber: string;
    cnicExpiryDate: string;
    location: string;
    mobileNumber: string;
  }>({
    payrollStatus: 'Permanent',
    employeeId: '',
    employeeName: '',
    fatherName: '',
    designation: '',
    farm: defaultSingleFarm,
    joiningDate: getLocalTodayISO(),
    dateOfBirth: '',
    onSiteAttendanceDate: '',
    lastTransferDate: '',
    cnicNumber: '',
    cnicExpiryDate: '',
    location: '',
    mobileNumber: '',
  });
  const [addStep, setAddStep] = useState<'info' | 'summary'>('info');
  const [addDateErrors, setAddDateErrors] = useState<Record<string, string | undefined>>({});
  const [isAddingEmployee, setIsAddingEmployee] = useState(false);
  const isAddingEmployeeRef = useRef(false);

  // Edit Employee Profile & Payroll Status Change Modal State
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [isPayrollModalOpen, setIsPayrollModalOpen] = useState<boolean>(false);
  const [pendingPayrollStatus, setPendingPayrollStatus] = useState<PayrollStatus>('Permanent');
  const [modalJoiningDate, setModalJoiningDate] = useState<string>('');
  const [modalError, setModalError] = useState<string | null>(null);

  const [editForm, setEditForm] = useState<{
    payrollStatus: PayrollStatus;
    employeeName: string;
    fatherName: string;
    designation: string;
    joiningDate: string;
    dateOfBirth: string;
    transferDate: string;
    onSiteAttendanceDate: string;
    cnicNumber: string;
    cnicExpiryDate: string;
    location: string;
    mobileNumber: string;
    employeeStatus: 'Active' | 'Inactive';
    employmentStatus: 'Active' | 'Inactive';
  }>({
    payrollStatus: 'Permanent',
    employeeName: '',
    fatherName: '',
    designation: '',
    joiningDate: '',
    dateOfBirth: '',
    transferDate: '',
    onSiteAttendanceDate: '',
    cnicNumber: '',
    cnicExpiryDate: '',
    location: '',
    mobileNumber: '',
    employeeStatus: 'Active',
    employmentStatus: 'Active',
  });
  const [editDateErrors, setEditDateErrors] = useState<Record<string, string | undefined>>({});
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const handleCancelPayrollModal = () => {
    setIsPayrollModalOpen(false);
    setModalError(null);
  };

  const handleConfirmPayrollModal = () => {
    if (!modalJoiningDate || !modalJoiningDate.trim()) {
      setModalError('Joining Date is required. Please select or confirm a valid date.');
      return;
    }

    const parsed = parseFlexibleDate(modalJoiningDate.trim());
    if (!parsed.valid || !parsed.isoDate) {
      setModalError(`Invalid Joining Date "${modalJoiningDate}". Expected format: DD/MM/YYYY or YYYY-MM-DD.`);
      return;
    }

    // Transfer confirmed Payroll Status and Joining Date into pending Edit Employee Profile form state
    setEditForm((prev) => ({
      ...prev,
      payrollStatus: pendingPayrollStatus,
      joiningDate: parsed.isoDate,
    }));

    setIsPayrollModalOpen(false);
    setModalError(null);
  };

  // Delete Confirmation Modal
  const [employeeToDelete, setEmployeeToDelete] = useState<Employee | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<{ processed: number; total: number } | null>(null);

  // Alerts & Messages
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // Load Data
  const loadAllData = async () => {
    if (!userProfile || !canAccessEmployeesModule) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // 1. Farms
      const farmSnap = await getDocs(collection(db, 'Farms'));
      const farmList = farmSnap.docs.map((d) => {
        const fd = d.data() as Farm;
        return { ...fd, farmId: fd.farmId || d.id };
      });
      setFarms(farmList);

      // 2. Designations
      const desigSnap = await getDocs(collection(db, 'Designations'));
      const desigList = desigSnap.docs.map((d) => d.data() as Designation);
      desigList.sort((a, b) => a.designationName.localeCompare(b.designationName));
      setAllDesignations(desigList);
      setDesignations(desigList.filter((d) => d.status === 'Active'));

      // 3. Leave Types
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const ltList = ltSnap.docs
        .map((d) => d.data() as LeaveType)
        .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(ltList.filter((lt) => lt.status === 'Active'));

      // 4. Employees & data migration (obsolete registrationType removal & missing payrollStatus backfill)
      const scopedRawEmployees = await queryByActiveFarmScope<any>(
        'Employees',
        'farm',
        userProfile,
        selectedFarmId
      );
      let cleanupCount = 0;
      let payrollMigratedCount = 0;
      const pendingMigrationUpdates: Array<{ docId: string; farm: string; payload: Record<string, any> }> = [];

      let empList = scopedRawEmployees.map((data) => {
        const docId = String(data.docId || data.employeeId || '').trim();
        const updatePayload: any = {};
        let needsUpdate = false;

        if (data.registrationType !== undefined) {
          updatePayload.registrationType = deleteField();
          needsUpdate = true;
          cleanupCount++;
        }

        const existingPs = data.payrollStatus ? String(data.payrollStatus).trim() : '';
        const validPs = ['Permanent', 'Casual', 'Daily Wager'];
        let finalPs: PayrollStatus = 'Permanent';

        if (existingPs && validPs.includes(existingPs)) {
          finalPs = existingPs as PayrollStatus;
        } else {
          updatePayload.payrollStatus = 'Permanent';
          needsUpdate = true;
          payrollMigratedCount++;
        }

        if (needsUpdate && docId) {
          pendingMigrationUpdates.push({
            docId,
            farm: String(data.farm || ''),
            payload: updatePayload,
          });
        }

        const tfDate = data.lastTransferDate || data.transferDate || '';
        const prov = data.province || data.provinceRegion || '';
        const cleanedData = { ...data };
        delete cleanedData.registrationType;
        return {
          ...cleanedData,
          payrollStatus: finalPs,
          lastTransferDate: tfDate,
          transferDate: tfDate,
          province: prov,
          provinceRegion: prov,
        } as Employee;
      });

      // Enforce active farm scope strictly across all roles (All Farms vs Selected Farms vs Active Farm Switcher) before any writes
      empList = filterByActiveFarmScope(empList, userProfile, selectedFarmId, (e) => e.farm);
      setEmployees(empList);

      // Persist legacy cleanup ONLY for records in active farm scope when caller holds employees.directory.edit permission
      if (canEditEmployee && pendingMigrationUpdates.length > 0) {
        const authorizedMigrations = pendingMigrationUpdates.filter((m) =>
          isInActiveFarmScope(userProfile, selectedFarmId, m.farm)
        );
        await Promise.all(
          authorizedMigrations.map(async (m) => {
            try {
              await updateDoc(doc(db, 'Employees', m.docId), m.payload);
            } catch (cleanErr) {
              console.warn(`[EMPLOYEE MIGRATION] Failed to update document ${m.docId}:`, cleanErr);
            }
          })
        );
        if (authorizedMigrations.length > 0) {
          invalidateDashboardCache('employee-legacy-migration');
        }
        if (cleanupCount > 0 || payrollMigratedCount > 0) {
          console.log(
            `[EMPLOYEE MIGRATION] Processed employee records: removed registrationType from ${cleanupCount}, backfilled Permanent payrollStatus for ${payrollMigratedCount}.`
          );
        }
      }

      const scopedEmpIds = new Set(empList.map((e) => e.employeeId));

      // 5. Farm Transfer History (gated by explicit permission)
      if (canViewEmployees || canViewTransfer || canDeleteEmployee) {
        try {
          const tfSnap = await getDocs(collection(db, 'FarmTransferHistory'));
          const tfList = tfSnap.docs
            .map((d) => d.data() as FarmTransferRecord)
            .filter(
              (t) =>
                scopedEmpIds.has(t.employeeId) ||
                isInActiveFarmScope(userProfile, selectedFarmId, t.previousFarmId) ||
                isInActiveFarmScope(userProfile, selectedFarmId, t.newFarmId)
            );
          setAllTransfers(tfList);
        } catch (tfErr) {
          console.warn('Notice fetching FarmTransferHistory in loadAllData:', tfErr);
          setAllTransfers([]);
        }
      } else {
        setAllTransfers([]);
      }

      // 6. Supporting Leave Collections for Excel Export Balances (includes pre-transfer records for transferred employees)
      if (canViewEmployees || canExportEmployees || canDeleteEmployee) {
        try {
          const [qList, qsList, lrList, extList, clsList, cfList, encList] = await Promise.all([
            queryByFarmScopeWithTransfers<EmployeeQuota>('EmployeeQuotas', 'farmId', userProfile, selectedFarmId, empList).catch(() => []),
            queryByFarmScopeWithTransfers<EmployeeQuotaSetup>('EmployeeQuotaSetups', 'farmId', userProfile, selectedFarmId, empList).catch(() => []),
            queryByFarmScopeWithTransfers<LeaveRecord>('LeaveRecords', 'farmId', userProfile, selectedFarmId, empList).catch(() => []),
            queryByFarmScopeWithTransfers<LeaveExtension>('LeaveExtensions', 'farmId', userProfile, selectedFarmId, empList).catch(() => []),
            queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures', 'farmId', userProfile, selectedFarmId, empList).catch(() => []),
            queryByFarmScopeWithTransfers<CarryForwardRecord>('CarryForwardRecords', 'farmId', userProfile, selectedFarmId, empList).catch(() => []),
            queryByFarmScopeWithTransfers<any>('LeaveEncashments', 'farmId', userProfile, selectedFarmId, empList).catch(() => []),
          ]);
          setAllQuotas(qList);
          setAllQuotaSetups(qsList);
          setAllLeaveRecords(lrList);
          setAllExtensions(
            extList.filter((ext) =>
              scopedEmpIds.has(ext.employeeId) ||
              (Boolean(ext.farmId) && isInActiveFarmScope(userProfile, selectedFarmId, ext.farmId))
            )
          );
          setAllClosures(
            clsList.filter((cls) =>
              scopedEmpIds.has(cls.employeeId) ||
              (Boolean(cls.farmId) && isInActiveFarmScope(userProfile, selectedFarmId, cls.farmId))
            )
          );
          setAllCarryForward(cfList);
          setAllEncashments(encList);
        } catch (balErr) {
          console.warn('Notice fetching leave balance supporting collections:', balErr);
        }
      }
    } catch (err: any) {
      console.error('Failed to load employee management data:', err);
      setNotification({ type: 'error', text: 'Error fetching data. Check network and permissions.' });
    } finally {
      setLoading(false);
    }
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setFilterFarm(defaultFarmFilter);
    setFilterDesignation('ALL');
    setFilterEmployeeStatus('ALL');
    setFilterPayrollStatus('ALL');
    setDobMin('');
    setJoiningDateMin('');
  };

  useEffect(() => {
    setSelectedEmployeeId(null);
    setEditingEmployee(null);
    setFilterFarm(defaultFarmFilter);
    setAddForm((prev) => ({
      ...prev,
      farm: defaultSingleFarm || (isInActiveFarmScope(userProfile, selectedFarmId, prev.farm) ? prev.farm : ''),
    }));
    loadAllData();
  }, [userProfile, selectedFarmId, farmContextVersion, defaultFarmFilter, defaultSingleFarm]);

  const accessibleFarms = React.useMemo(
    () => getAccessibleFarms(userProfile, farms),
    [userProfile, farms]
  );


  // Add Employee Workflow
  const handleCreateEmployee = async () => {
    if (isAddingEmployeeRef.current || isAddingEmployee) {
      return;
    }

    if (!canAddEmployee) {
      setNotification({ type: 'error', text: 'Permission denied: you do not have permission to add employees.' });
      return;
    }

    if (!isInActiveFarmScope(userProfile, selectedFarmId, addForm.farm)) {
      setNotification({ type: 'error', text: `Access denied: you cannot add employees to farm "${addForm.farm}" in the active farm scope.` });
      return;
    }

    setNotification(null);

    const firstAddDateError = Object.values(addDateErrors).find(Boolean);
    if (firstAddDateError) {
      setNotification({ type: 'error', text: firstAddDateError });
      return;
    }

    const validation = validateEmployeeData(
      addForm,
      employees,
      designations,
      farms
    );

    if (!validation.valid) {
      setNotification({ type: 'error', text: validation.errors[0] });
      return;
    }

    const parsedJoin = parseFlexibleDate(addForm.joiningDate.trim());
    if (!parsedJoin.valid || !parsedJoin.isoDate) {
      setNotification({ type: 'error', text: `Invalid Joining Date "${addForm.joiningDate}". Expected format: DD/MM/YYYY.` });
      return;
    }
    const finalJoiningDate = parsedJoin.isoDate;

    const userOnsite = (addForm.onSiteAttendanceDate || '').trim();
    let effectiveOnsiteDate = '';
    if (userOnsite) {
      const parsedOnsite = parseFlexibleDate(userOnsite);
      if (!parsedOnsite.valid || !parsedOnsite.isoDate) {
        setNotification({
          type: 'error',
          text: `Invalid On-site Attendance Date "${userOnsite}". Expected format: DD/MM/YYYY.`,
        });
        return;
      }
      effectiveOnsiteDate = parsedOnsite.isoDate;
    }

    const dobParsed = parseFlexibleDate(addForm.dateOfBirth ? addForm.dateOfBirth.trim() : '');
    const finalDob = dobParsed.valid && dobParsed.isoDate ? dobParsed.isoDate : '';

    const cnicExpParsed = parseFlexibleDate(addForm.cnicExpiryDate ? addForm.cnicExpiryDate.trim() : '');
    const cnicExpVal = cnicExpParsed.valid && cnicExpParsed.isoDate ? cnicExpParsed.isoDate : '';

    isAddingEmployeeRef.current = true;
    setIsAddingEmployee(true);

    const empId = addForm.employeeId.trim();

    try {
      const now = new Date().toISOString();
      const canonicalFarm = resolveCanonicalFarmId(addForm.farm, farms) || addForm.farm;

      const newEmp: Employee = {
        employeeId: empId,
        employeeName: addForm.employeeName.trim(),
        fatherName: addForm.fatherName ? addForm.fatherName.trim() : '',
        farm: canonicalFarm,
        designation: addForm.designation,
        joiningDate: finalJoiningDate,
        payrollStatus: addForm.payrollStatus || 'Permanent',
        dateOfBirth: finalDob,
        ...(effectiveOnsiteDate ? { onSiteAttendanceDate: effectiveOnsiteDate } : {}),
        cnicNumber: addForm.cnicNumber ? addForm.cnicNumber.trim() : '',
        cnicExpiryDate: cnicExpVal,
        location: addForm.location ? addForm.location.trim() : '',
        mobileNumber: addForm.mobileNumber ? addForm.mobileNumber.trim() : '',
        employmentStatus: 'Active',
        employeeStatus: 'Active',
        dutyStatus: 'Present on Duty',
        createdDate: now,
        lastUpdated: now,
      };

      try {
        const existingDoc = await getDoc(doc(db, 'Employees', empId));
        if (existingDoc.exists()) {
          setNotification({
            type: 'error',
            text: `Employee ID "${empId}" already exists in the system. Please enter a unique Employee ID.`,
          });
          return;
        }
      } catch (dupErr: any) {
        if (dupErr?.code === 'permission-denied') {
          setNotification({
            type: 'error',
            text: `Employee ID "${empId}" already exists on another farm. Please enter a unique Employee ID.`,
          });
          return;
        }
      }

      const createBatch = writeBatch(db);
      createBatch.set(doc(db, 'Employees', empId), removeUndefinedFields(newEmp));

      // Requirement 3A: When On-site Attendance Date is explicitly entered on enrollment,
      // reflect it in the relevant FarmTransferHistory initial record without disturbing Joining Date fallback when blank.
      if (effectiveOnsiteDate && canonicalFarm) {
        const initTfId = `TF-INIT-${empId}`;
        const initTransferRecord: FarmTransferRecord = {
          transferId: initTfId,
          employeeId: empId,
          employeeName: newEmp.employeeName,
          previousFarmId: '',
          newFarmId: canonicalFarm,
          previousDesignation: '',
          newDesignation: addForm.designation,
          transferDate: finalJoiningDate,
          onSiteAttendanceDate: effectiveOnsiteDate,
          transferRemarks: 'Initial Farm Assignment - Created on Employee Enrollment',
          transferredBy: userProfile?.fullName || userProfile?.email || 'Authorized Staff',
          createdDate: now,
        };
        createBatch.set(doc(db, 'FarmTransferHistory', initTfId), removeUndefinedFields(initTransferRecord));
      }

      await createBatch.commit();
      invalidateDashboardCache('add-employee');

      setNotification({ type: 'success', text: 'Employee added successfully.' });
      setAddForm({
        payrollStatus: 'Permanent',
        employeeId: '',
        employeeName: '',
        fatherName: '',
        farm: defaultSingleFarm,
        designation: '',
        joiningDate: getLocalTodayISO(),
        dateOfBirth: '',
        onSiteAttendanceDate: '',
        lastTransferDate: '',
        cnicNumber: '',
        cnicExpiryDate: '',
        location: '',
        mobileNumber: '',
      });
      setAddDateErrors({});
      setAddStep('info');
      setActiveSubTab('list');
      await loadAllData();
    } catch (err: any) {
      logFirestoreError(err, OperationType.CREATE, `Employees/${empId}`, auth.currentUser);
      console.error('Error creating employee:', err);
      setNotification({ type: 'error', text: 'Failed to create employee: ' + (err.message || '') });
    } finally {
      setIsAddingEmployee(false);
      isAddingEmployeeRef.current = false;
    }
  };

  // Edit Employee Profile
  const handleSaveEditProfile = async () => {
    if (!editingEmployee || isSavingEdit) return;

    if (!canEditEmployee) {
      setNotification({ type: 'error', text: 'Permission denied: you do not have permission to edit employees.' });
      return;
    }

    if (!isInActiveFarmScope(userProfile, selectedFarmId, editingEmployee.farm)) {
      setNotification({ type: 'error', text: `Access denied: you cannot edit employees assigned to farm "${editingEmployee.farm}" outside your active farm scope.` });
      return;
    }

    if (!editForm.employeeName.trim()) {
      setNotification({ type: 'error', text: 'Employee Name is required.' });
      return;
    }
    if (!editForm.designation.trim()) {
      setNotification({ type: 'error', text: 'Designation is required.' });
      return;
    }

    const firstEditDateError = Object.values(editDateErrors).find(Boolean);
    if (firstEditDateError) {
      setNotification({ type: 'error', text: firstEditDateError });
      return;
    }

    if (!editForm.joiningDate || !editForm.joiningDate.trim()) {
      setNotification({ type: 'error', text: 'Joining Date is required.' });
      return;
    }
    const parsedJoin = parseFlexibleDate(editForm.joiningDate.trim());
    if (!parsedJoin.valid || !parsedJoin.isoDate) {
      setNotification({
        type: 'error',
        text: `Invalid Joining Date "${editForm.joiningDate}". Expected format: DD/MM/YYYY or YYYY-MM-DD.`,
      });
      return;
    }
    const finalJoiningDate = parsedJoin.isoDate;

    let dobVal = '';
    if (editForm.dateOfBirth && editForm.dateOfBirth.trim()) {
      const parsedDob = parseFlexibleDate(editForm.dateOfBirth.trim());
      if (!parsedDob.valid || !parsedDob.isoDate) {
        setNotification({
          type: 'error',
          text: `Invalid Date of Birth "${editForm.dateOfBirth}". Expected format: DD/MM/YYYY.`,
        });
        return;
      }
      dobVal = parsedDob.isoDate;
    }

    let onsiteVal = '';
    if (editForm.onSiteAttendanceDate && editForm.onSiteAttendanceDate.trim()) {
      const parsedOnsite = parseFlexibleDate(editForm.onSiteAttendanceDate.trim());
      if (!parsedOnsite.valid || !parsedOnsite.isoDate) {
        setNotification({
          type: 'error',
          text: `Invalid On-site Attendance Date "${editForm.onSiteAttendanceDate}". Expected format: DD/MM/YYYY.`,
        });
        return;
      }
      onsiteVal = parsedOnsite.isoDate;
    }

    let transferDateVal = '';
    if (editForm.transferDate && editForm.transferDate.trim()) {
      const parsedTf = parseFlexibleDate(editForm.transferDate.trim());
      if (!parsedTf.valid || !parsedTf.isoDate) {
        setNotification({
          type: 'error',
          text: `Invalid Transfer Date "${editForm.transferDate}". Expected format: DD/MM/YYYY.`,
        });
        return;
      }
      transferDateVal = parsedTf.isoDate;
    }

    let cnicExpVal = '';
    if (editForm.cnicExpiryDate && editForm.cnicExpiryDate.trim()) {
      const cnicExpParsed = parseFlexibleDate(editForm.cnicExpiryDate.trim());
      if (!cnicExpParsed.valid || !cnicExpParsed.isoDate) {
        setNotification({
          type: 'error',
          text: `Invalid CNIC Expiry Date "${editForm.cnicExpiryDate}". Expected format: DD/MM/YYYY.`,
        });
        return;
      }
      cnicExpVal = cnicExpParsed.isoDate;
    }

    setIsSavingEdit(true);
    setNotification(null);

    try {
      const updatePayload: Record<string, any> = removeUndefinedFields({
        payrollStatus: editForm.payrollStatus,
        employeeName: editForm.employeeName.trim(),
        fatherName: editForm.fatherName ? editForm.fatherName.trim() : '',
        designation: editForm.designation,
        joiningDate: finalJoiningDate,
        dateOfBirth: dobVal,
        cnicNumber: editForm.cnicNumber ? editForm.cnicNumber.trim() : '',
        cnicExpiryDate: cnicExpVal,
        location: editForm.location ? editForm.location.trim() : '',
        mobileNumber: editForm.mobileNumber ? editForm.mobileNumber.trim() : '',
        employeeStatus: editForm.employeeStatus || editForm.employmentStatus || 'Active',
        employmentStatus: editForm.employeeStatus || editForm.employmentStatus || 'Active',
        lastUpdated: new Date().toISOString(),
      });

      // Attach FieldValue sentinels AFTER removeUndefinedFields so deleteField() is never stripped
      if (onsiteVal) {
        updatePayload.onSiteAttendanceDate = onsiteVal;
      } else {
        updatePayload.onSiteAttendanceDate = deleteField();
      }
      if (transferDateVal) {
        updatePayload.transferDate = transferDateVal;
        updatePayload.lastTransferDate = transferDateVal;
      }

      const empDocId = await resolveEmployeeDocId(db, editingEmployee.employeeId, editingEmployee.docId);
      const empRef = doc(db, 'Employees', empDocId);
      await updateDoc(empRef, updatePayload);

      // Requirement 3B & 3C: Synchronize ONLY the relevant FarmTransferHistory record for the employee's current farm,
      // preserving historical transfer dates and leaving unrelated transfer records untouched.
      try {
        const empTfSnap = await getDocs(
          query(collection(db, 'FarmTransferHistory'), where('employeeId', '==', editingEmployee.employeeId))
        );
        const currentFarmLower = (editingEmployee.farm || '').trim().toLowerCase();
        const sortedTfDocs = [...empTfSnap.docs].sort((a, b) => {
          const da = a.data() as FarmTransferRecord;
          const dbData = b.data() as FarmTransferRecord;
          const aInit = !(da.previousFarmId || '').trim();
          const bInit = !(dbData.previousFarmId || '').trim();
          if (aInit !== bInit) return aInit ? 1 : -1;
          const ka = da.transferDate || da.onSiteAttendanceDate || da.createdDate || '';
          const kb = dbData.transferDate || dbData.onSiteAttendanceDate || dbData.createdDate || '';
          if (ka !== kb) return kb.localeCompare(ka);
          return (dbData.createdDate || '').localeCompare(da.createdDate || '');
        });

        const relevantDoc =
          sortedTfDocs.find(
            (d) => ((d.data() as FarmTransferRecord).newFarmId || '').trim().toLowerCase() === currentFarmLower
          ) || sortedTfDocs[0];

        if (relevantDoc) {
          if (onsiteVal) {
            await updateDoc(doc(db, 'FarmTransferHistory', relevantDoc.id), {
              onSiteAttendanceDate: onsiteVal,
            });
          } else if (relevantDoc.data().onSiteAttendanceDate !== undefined) {
            await updateDoc(doc(db, 'FarmTransferHistory', relevantDoc.id), {
              onSiteAttendanceDate: deleteField(),
            });
          }
        } else if (onsiteVal && editingEmployee.farm) {
          const initTfId = `TF-INIT-${editingEmployee.employeeId}`;
          const initRecord: FarmTransferRecord = {
            transferId: initTfId,
            employeeId: editingEmployee.employeeId,
            employeeName: editForm.employeeName.trim(),
            previousFarmId: '',
            newFarmId: editingEmployee.farm,
            previousDesignation: '',
            newDesignation: editForm.designation,
            transferDate: finalJoiningDate,
            onSiteAttendanceDate: onsiteVal,
            transferRemarks: 'Initial Farm Assignment - Updated from Employee Profile',
            transferredBy: userProfile?.fullName || userProfile?.email || 'Authorized Staff',
            createdDate: new Date().toISOString(),
          };
          await setDoc(doc(db, 'FarmTransferHistory', initTfId), removeUndefinedFields(initRecord));
        }
      } catch (tfSyncErr) {
        console.warn('[EDIT EMPLOYEE] Transfer history On-site Attendance Date sync notice:', tfSyncErr);
      }

      invalidateDashboardCache('edit-employee');
      setNotification({ type: 'success', text: 'Success: Employee profile and payroll status updated successfully.' });
      setEditingEmployee(null);
      setEditDateErrors({});
      await loadAllData();
    } catch (err: any) {
      console.error('Error saving employee profile:', err);
      setNotification({ type: 'error', text: 'Failed to update employee profile: ' + (err.message || '') });
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Permanent Delete Employee
  const handleConfirmDeleteEmployee = async () => {
    if (!employeeToDelete) return;

    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts do not have permission to delete employees.' });
      return;
    }

    if (!canDeleteEmployee) {
      setNotification({ type: 'error', text: 'Permission denied: you do not have permission to delete employees.' });
      return;
    }

    if (!isInActiveFarmScope(userProfile, selectedFarmId, employeeToDelete.farm)) {
      setNotification({
        type: 'error',
        text: `Access denied. You do not have access to delete employees assigned to farm "${employeeToDelete.farm}".`,
      });
      return;
    }

    const cleanInput = confirmDeleteIdInput.trim();
    const targetId = employeeToDelete.employeeId.trim();

    if (cleanInput !== targetId) {
      setNotification({
        type: 'error',
        text: `Confirmation failed: Entered Employee ID "${cleanInput}" does not match target Employee ID "${targetId}".`,
      });
      return;
    }

    setIsDeleting(true);
    setNotification(null);

    try {
      const empId = targetId;

      const balSnap = await getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', empId)));
      const recSnap = await getDocs(query(collection(db, 'LeaveRecords'), where('employeeId', '==', empId)));
      const extSnap = await getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', empId)));
      const clsSnap = await getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', empId)));
      const lTxnSnap = await getDocs(query(collection(db, 'LeavesTransactions'), where('employeeId', '==', empId)));
      const txnSnap = await getDocs(query(collection(db, 'LeaveTransactions'), where('employeeId', '==', empId)));
      const tfSnap = await getDocs(query(collection(db, 'FarmTransferHistory'), where('employeeId', '==', empId)));
      const usrSnap = isPM
        ? await getDocs(query(collection(db, 'Users'), where('employeeId', '==', empId))).catch(() => ({ docs: [], size: 0 }))
        : { docs: [], size: 0 };
      const qSnap = await getDocs(query(collection(db, 'EmployeeQuotas'), where('employeeId', '==', empId)));
      const qsSnap = await getDocs(query(collection(db, 'EmployeeQuotaSetups'), where('employeeId', '==', empId)));
      const adjSnap = await getDocs(query(collection(db, 'QuotaAdjustments'), where('employeeId', '==', empId)));
      const cfSnap = await getDocs(query(collection(db, 'CarryForwardRecords'), where('employeeId', '==', empId)));
      const forfeitSnap = await getDocs(query(collection(db, 'LeaveForfeitures'), where('employeeId', '==', empId)));
      const encashSnap = await getDocs(query(collection(db, 'LeaveEncashments'), where('employeeId', '==', empId)));
      const attSnap = await getDocs(query(collection(db, 'AttendanceRecords'), where('employeeId', '==', empId)));

      const totalDocs =
        balSnap.size +
        recSnap.size +
        extSnap.size +
        clsSnap.size +
        lTxnSnap.size +
        txnSnap.size +
        tfSnap.size +
        usrSnap.size +
        qSnap.size +
        qsSnap.size +
        adjSnap.size +
        cfSnap.size +
        forfeitSnap.size +
        encashSnap.size +
        attSnap.size +
        1;

      let batch = writeBatch(db);
      let count = 0;
      let totalProcessed = 0;

      setDeleteProgress({ processed: 0, total: totalDocs });

      const addToBatch = async (docRef: any) => {
        batch.delete(docRef);
        count++;
        totalProcessed++;
        setDeleteProgress({ processed: totalProcessed, total: totalDocs });
        if (count >= 30) {
          await withExponentialBackoff(() => batch.commit());
          await new Promise((res) => setTimeout(res, 100));
          batch = writeBatch(db);
          count = 0;
        }
      };

      for (const d of balSnap.docs) await addToBatch(d.ref);
      for (const d of recSnap.docs) await addToBatch(d.ref);
      for (const d of extSnap.docs) await addToBatch(d.ref);
      for (const d of clsSnap.docs) await addToBatch(d.ref);
      for (const d of lTxnSnap.docs) await addToBatch(d.ref);
      for (const d of txnSnap.docs) await addToBatch(d.ref);
      for (const d of tfSnap.docs) await addToBatch(d.ref);
      for (const d of usrSnap.docs) await addToBatch(d.ref);
      for (const d of qSnap.docs) await addToBatch(d.ref);
      for (const d of qsSnap.docs) await addToBatch(d.ref);
      for (const d of adjSnap.docs) await addToBatch(d.ref);
      for (const d of cfSnap.docs) await addToBatch(d.ref);
      for (const d of forfeitSnap.docs) await addToBatch(d.ref);
      for (const d of encashSnap.docs) await addToBatch(d.ref);
      for (const d of attSnap.docs) await addToBatch(d.ref);

      if (isPM && usrSnap.docs.length > 0) {
        const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
        for (const d of usrSnap.docs) {
          try {
            const delRes = await fetch('/api/admin/delete-user', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                targetUid: d.id,
                employeeId: empId,
              }),
            });
            await parseApiJsonResponse(delRes, 'Failed to delete user authentication account');
          } catch (apiErr) {
            console.warn('Backend delete-user notice for UID ' + d.id + ':', apiErr);
          }
        }
      }

      const empDocId = await resolveEmployeeDocId(db, empId, employeeToDelete.docId);
      await addToBatch(doc(db, 'Employees', empDocId));

      if (count > 0) {
        await withExponentialBackoff(() => batch.commit());
      }
      invalidateDashboardCache('delete-employee');

      setNotification({
        type: 'success',
        text: `Employee ${empId} (${employeeToDelete.employeeName}) and ALL ${totalDocs} associated database records have been permanently deleted.`,
      });

      setEmployeeToDelete(null);
      setConfirmDeleteIdInput('');
      await loadAllData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to permanently delete employee: ' + (err.message || '') });
    } finally {
      setIsDeleting(false);
      setDeleteProgress(null);
    }
  };

  const getExcelColumns = () => {
    return AUTHORITATIVE_EMPLOYEE_FIELDS.map((f) => f.excelHeader);
  };

  const handleDownloadSampleFile = () => {
    try {
      const headers = getExcelColumns();
      const sampleRow = [
        'SAMPLE-001',
        'Muhammad Ali',
        'Tariq Ali',
        'Poultry Attendant',
        'SAMPLE FARM',
        '01/10/2026',
        '15/05/1995',
        '15/07/2025',
        '37405-1234567-1',
        '01/10/2030',
        'Rawalpindi',
        '03001234567',
      ];

      const worksheet = XLSX.utils.aoa_to_sheet([headers, sampleRow]);

      worksheet['!cols'] = [
        { wch: 16 },
        { wch: 24 },
        { wch: 24 },
        { wch: 24 },
        { wch: 20 },
        { wch: 16 },
        { wch: 16 },
        { wch: 20 },
        { wch: 20 },
        { wch: 18 },
        { wch: 18 },
        { wch: 18 },
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Sample Template');

      const wbout = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Employees_Bulk_Import_Template.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to generate sample file: ' + err.message });
    }
  };

  const runBulkValidation = (data: any[], headers: string[]) => {
    const errors: { row: number; empId?: string; message: string }[] = [];
    const seenEmpIdsInFile = new Set<string>();

    const expectedHeaders = getExcelColumns();
    const isHeaderRecognized = (h: string) => {
      if (!h) return false;
      const clean = h.trim();
      if (expectedHeaders.includes(clean)) return true;
      if (clean === 'Employee Registration Type' || clean === 'Registration Type') return true;
      if (clean === 'Father Name' || clean === 'Father Name (Optional)' || clean === 'Father') return true;
      if (clean === 'Joining Date' || clean === 'Employee Joining Date') return true;
      if (clean === 'Date of Birth' || clean === 'Date of Birth (Optional)') return true;
      if (clean === 'Last Transfer Date' || clean === 'Last Transfer Date (Optional)' || clean === 'Transfer Date' || clean === 'Transfer Date (Optional)') return true;
      if (clean === 'CNIC Number' || clean === 'CNIC Number (Optional)') return true;
      if (clean === 'CNIC Expiry Date' || clean === 'CNIC Expiry Date (Optional)') return true;
      if (clean === 'Location' || clean === 'Location (Optional)') return true;
      if (clean === 'Mobile Number' || clean === 'Mobile Number (Optional)') return true;
      return false;
    };

    const unexpectedCols = headers.filter((h) => h && !isHeaderRecognized(h));
    if (unexpectedCols.length > 0) {
      errors.push({
        row: 1,
        message: `Extra unexpected or obsolete column(s) found: ${unexpectedCols.join(', ')}.`,
      });
    }

    data.forEach((rowObj) => {
      const rowNum = rowObj._rowNumber;
      const regTypeRaw = String(rowObj['Employee Registration Type'] || rowObj['Registration Type'] || '').trim();
      const empId = String(rowObj['Employee ID'] || '').trim();
      const empName = String(rowObj['Employee Name'] || '').trim();
      const fatherNameRaw = String(rowObj['Father Name'] || rowObj['Father Name (Optional)'] || rowObj['Father'] || '').trim();
      const farmRaw = String(rowObj['Farm'] || '').trim();
      const designationRaw = String(rowObj['Designation'] || '').trim();
      const joinDateRaw = String(rowObj['Joining Date'] || rowObj['Employee Joining Date'] || '').trim();
      const dobRaw = String(rowObj['Date of Birth'] || rowObj['Date of Birth (Optional)'] || '').trim();
      const tfRaw = String(
        rowObj['Last Transfer Date'] ||
        rowObj['Last Transfer Date (Optional)'] ||
        rowObj['Transfer Date'] ||
        rowObj['Transfer Date (Optional)'] ||
        ''
      ).trim();
      const cnicNumRaw = String(rowObj['CNIC Number'] || rowObj['CNIC Number (Optional)'] || '').trim();
      const cnicExpRaw = String(rowObj['CNIC Expiry Date'] || rowObj['CNIC Expiry Date (Optional)'] || '').trim();
      const locationRaw = String(rowObj['Location'] || rowObj['Location (Optional)'] || '').trim();
      const mobileNumRaw = String(rowObj['Mobile Number'] || rowObj['Mobile Number (Optional)'] || '').trim();

      const cnicExpParsed = parseFlexibleDate(cnicExpRaw);
      if (cnicExpRaw && (!cnicExpParsed.valid || !cnicExpParsed.isoDate)) {
        errors.push({ row: rowNum, empId, message: `Invalid CNIC Expiry Date "${cnicExpRaw}". Expected format: DD/MM/YYYY.` });
      }

      const isSample =
        empId.toUpperCase().startsWith('SAMPLE') ||
        farmRaw.toUpperCase().includes('SAMPLE') ||
        empName.toUpperCase().includes('SAMPLE');

      if (isSample) {
        errors.push({
          row: rowNum,
          empId,
          message: `Sample/example row detected ("${empId || empName}"). Sample rows must be removed from the Excel file before importing.`,
        });
        return;
      }

      if (empId) {
        if (seenEmpIdsInFile.has(empId.toLowerCase())) {
          errors.push({ row: rowNum, empId, message: `Duplicate Employee ID "${empId}" inside the Excel file.` });
        } else {
          seenEmpIdsInFile.add(empId.toLowerCase());
        }
      }

      const joinParsed = parseFlexibleDate(joinDateRaw);
      const dobParsed = parseFlexibleDate(dobRaw);
      const tfParsed = parseFlexibleDate(tfRaw);

      if (joinDateRaw && (!joinParsed.valid || !joinParsed.isoDate)) {
        errors.push({ row: rowNum, empId, message: `Invalid Joining Date "${joinDateRaw}". Expected format: DD/MM/YYYY.` });
      }
      if (dobRaw && (!dobParsed.valid || !dobParsed.isoDate)) {
        errors.push({ row: rowNum, empId, message: `Invalid Date of Birth "${dobRaw}". Expected format: DD/MM/YYYY.` });
      }
      if (regTypeRaw === 'New Employee' && tfRaw) {
        errors.push({ row: rowNum, empId, message: 'Last Transfer Date must be blank when Employee Registration Type is "New Employee".' });
      } else if (regTypeRaw === 'Already in Service' && tfRaw && (!tfParsed.valid || !tfParsed.isoDate)) {
        errors.push({ row: rowNum, empId, message: `Invalid Last Transfer Date "${tfRaw}". Expected format: DD/MM/YYYY.` });
      }

      const empVal = validateEmployeeData(
        {
          registrationType: regTypeRaw,
          employeeId: empId,
          employeeName: empName,
          fatherName: fatherNameRaw,
          designation: designationRaw,
          farm: farmRaw,
          joiningDate: joinParsed.valid && joinParsed.isoDate ? joinParsed.isoDate : joinDateRaw,
          dateOfBirth: dobParsed.valid && dobParsed.isoDate ? dobParsed.isoDate : dobRaw,
          lastTransferDate: tfParsed.valid && tfParsed.isoDate ? tfParsed.isoDate : tfRaw,
          cnicNumber: cnicNumRaw,
          cnicExpiryDate: cnicExpParsed.valid && cnicExpParsed.isoDate ? cnicExpParsed.isoDate : cnicExpRaw,
          location: locationRaw,
          mobileNumber: mobileNumRaw,
        },
        employees,
        designations,
        farms
      );

      if (!empVal.valid) {
        empVal.errors.forEach((err) => {
          if (!errors.some((e) => e.row === rowNum && e.message === err)) {
            errors.push({ row: rowNum, empId, message: err });
          }
        });
      }

      if (farmRaw) {
        const matchedFarm = farms.find(
          (f) =>
            f.farmId.toLowerCase() === farmRaw.toLowerCase() ||
            f.farmName.toLowerCase() === farmRaw.toLowerCase()
        );
        if (matchedFarm && !isInActiveFarmScope(userProfile, selectedFarmId, matchedFarm.farmId)) {
          errors.push({
            row: rowNum,
            empId,
            message: `Access denied: you do not have active farm scope access to import employees into Farm "${matchedFarm.farmName} (${matchedFarm.farmId})".`,
          });
        }
      }
    });

    const totalRows = data.length;
    const failedRows = errors.length;
    const validRows = totalRows - failedRows;
    const isReady = errors.length === 0 && totalRows > 0;

    setValidationResults({
      totalRows,
      validRows: Math.max(0, validRows),
      failedRows,
      errors,
      ready: isReady,
    });

    if (isReady) {
      setImportProgress({
        status: 'ready',
        statusMessage: 'Ready to Import',
        totalRecords: totalRows,
        processed: 0,
        successfullyImported: 0,
        failed: 0,
        remaining: totalRows,
        progressPercentage: 0,
        errors: [],
      });
    } else {
      setImportProgress(null);
    }
  };

  const handleCancelBulkImport = () => {
    setUploadedFileName('');
    setValidationResults(null);
    setParsedData([]);
    setImportProgress(null);
    setIsImporting(false);
    isImportingRef.current = false;
    const fileInput = document.getElementById('bulkExcelFileInput') as HTMLInputElement | null;
    if (fileInput) {
      fileInput.value = '';
    }
  };

  useEffect(() => {
    if (activeSubTab !== 'bulk' && (uploadedFileName || validationResults || parsedData.length > 0)) {
      handleCancelBulkImport();
    }
  }, [activeSubTab]);

  const handleUploadExcelFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isImportingRef.current || isImporting) return;
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadedFileName(file.name);
    setValidationResults(null);
    setParsedData([]);
    setImportProgress(null);
    e.target.value = '';

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array', cellDates: false });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rawRows = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 });

        if (rawRows.length === 0) {
          setNotification({ type: 'error', text: 'The uploaded file is empty.' });
          setImportProgress({
            status: 'failed',
            statusMessage: 'Import Failed',
            totalRecords: 0,
            processed: 0,
            successfullyImported: 0,
            failed: 0,
            remaining: 0,
            progressPercentage: 0,
            errors: [{ row: 0, message: 'The uploaded file is empty.' }],
          });
          return;
        }

        const headers = (rawRows[0] as string[]).map((h) => String(h || '').trim());
        const hasId = headers.includes('Employee ID');
        const hasName = headers.includes('Employee Name');
        const hasDesig = headers.includes('Designation');
        const hasFarm = headers.includes('Farm');
        const hasJoin = headers.includes('Joining Date') || headers.includes('Employee Joining Date');

        const missingRequired: string[] = [];
        if (!hasId) missingRequired.push('Employee ID');
        if (!hasName) missingRequired.push('Employee Name');
        if (!hasDesig) missingRequired.push('Designation');
        if (!hasFarm) missingRequired.push('Farm');
        if (!hasJoin) missingRequired.push('Joining Date');

        if (missingRequired.length > 0) {
          const msg = `Missing required column headers: ${missingRequired.join(', ')}`;
          setNotification({
            type: 'error',
            text: msg,
          });
          setImportProgress({
            status: 'failed',
            statusMessage: 'Import Failed',
            totalRecords: 0,
            processed: 0,
            successfullyImported: 0,
            failed: 0,
            remaining: 0,
            progressPercentage: 0,
            errors: [{ row: 1, message: msg }],
          });
          return;
        }

        const dataRows = rawRows.slice(1).filter((r: any) => r && r.length > 0 && r.some((val: any) => val !== undefined && val !== null && String(val).trim() !== ''));
        const formatted: any[] = [];

        dataRows.forEach((row: any, index: number) => {
          const rowObj: any = {};
          headers.forEach((header: string, hIdx: number) => {
            rowObj[header] = row[hIdx];
          });
          rowObj._rowNumber = index + 2;
          formatted.push(rowObj);
        });

        setParsedData(formatted);
        runBulkValidation(formatted, headers);
      } catch (err: any) {
        setNotification({ type: 'error', text: 'Failed to read Excel file: ' + err.message });
        setImportProgress({
          status: 'failed',
          statusMessage: 'Import Failed',
          totalRecords: 0,
          processed: 0,
          successfullyImported: 0,
          failed: 0,
          remaining: 0,
          progressPercentage: 0,
          errors: [{ row: 0, message: 'Failed to read Excel file: ' + err.message }],
        });
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleConfirmBulkImport = async () => {
    if (isImportingRef.current || isImporting) {
      return;
    }

    if (!canImportEmployees) {
      setNotification({ type: 'error', text: 'Permission denied: you do not have permission to bulk import employees.' });
      return;
    }

    if (!validationResults || parsedData.length === 0) {
      setNotification({ type: 'error', text: 'Please upload a valid Excel file first.' });
      return;
    }

    if (validationResults.failedRows > 0) {
      setNotification({
        type: 'error',
        text: 'Cannot import data. Please resolve the validation errors first.'
      });
      return;
    }

    isImportingRef.current = true;
    setIsImporting(true);
    setNotification(null);

    const total = parsedData.length;
    let successCount = 0;
    let failedCount = 0;
    const importErrors: { row: number; empId?: string; message: string }[] = [];
    const now = new Date().toISOString();

    setImportProgress({
      status: 'importing',
      statusMessage: 'Importing Employees... Please Wait',
      totalRecords: total,
      processed: 0,
      successfullyImported: 0,
      failed: 0,
      remaining: total,
      progressPercentage: 0,
      errors: [],
    });

    try {
      for (let i = 0; i < parsedData.length; i++) {
        const rowObj = parsedData[i];
        const rowNumber = rowObj._rowNumber || i + 2;
        const regTypeRaw = String(rowObj['Employee Registration Type'] || rowObj['Registration Type'] || '').trim();
        const empId = String(rowObj['Employee ID'] || '').trim();
        const empName = String(rowObj['Employee Name'] || '').trim();
        const fatherNameRaw = String(rowObj['Father Name'] || rowObj['Father Name (Optional)'] || rowObj['Father'] || '').trim();
        const designationRaw = String(rowObj['Designation'] || '').trim();
        const farmRaw = String(rowObj['Farm'] || '').trim();
        const joinDateRaw = String(rowObj['Joining Date'] || rowObj['Employee Joining Date'] || '').trim();

        const targetFarm = farms.find(
          (f) =>
            f.farmId.toLowerCase() === farmRaw.toLowerCase() ||
            f.farmName.toLowerCase() === farmRaw.toLowerCase()
        );
        const rawFarmCandidate = targetFarm ? targetFarm.farmId : farmRaw;
        const farmId = resolveCanonicalFarmId(rawFarmCandidate, farms) || rawFarmCandidate;
        if (!isInActiveFarmScope(userProfile, selectedFarmId, farmId)) {
          failedCount++;
          importErrors.push({
            row: rowNumber,
            empId,
            message: `Access denied: you cannot import employee into farm "${farmId}".`,
          });
          continue;
        }

        const targetDesig = designations.find(
          (d) =>
            d.designationId.toLowerCase() === designationRaw.toLowerCase() ||
            d.designationName.toLowerCase() === designationRaw.toLowerCase()
        );
        const designationName = targetDesig ? targetDesig.designationName : designationRaw;

        const joinParsed = parseFlexibleDate(joinDateRaw);
        const joiningDate = joinParsed.isoDate || joinDateRaw;

        const dobRaw = String(rowObj['Date of Birth'] || rowObj['Date of Birth (Optional)'] || '').trim();
        const dobParsed = parseFlexibleDate(dobRaw);
        const dobFormatted = dobParsed.isoDate || '';

        const tfRaw = String(
          rowObj['Last Transfer Date'] ||
          rowObj['Last Transfer Date (Optional)'] ||
          rowObj['Transfer Date'] ||
          rowObj['Transfer Date (Optional)'] ||
          ''
        ).trim();
        const tfParsed = parseFlexibleDate(tfRaw);
        const tfFormatted = tfParsed.isoDate || '';

        const cnicNumRaw = String(rowObj['CNIC Number'] || rowObj['CNIC Number (Optional)'] || '').trim();
        const cnicExpRaw = String(rowObj['CNIC Expiry Date'] || rowObj['CNIC Expiry Date (Optional)'] || '').trim();
        const cnicExpParsed = parseFlexibleDate(cnicExpRaw);
        const cnicExpFormatted = cnicExpParsed.isoDate || '';
        const locationRaw = String(rowObj['Location'] || rowObj['Location (Optional)'] || '').trim();
        const mobileNumRaw = String(rowObj['Mobile Number'] || rowObj['Mobile Number (Optional)'] || '').trim();

        const psRaw = String(rowObj['Payroll Status'] || rowObj['Payroll'] || '').trim();
        const validPsList = ['Permanent', 'Casual', 'Daily Wager'];
        const payrollStatus: PayrollStatus = validPsList.includes(psRaw) ? (psRaw as PayrollStatus) : 'Permanent';

        const newEmp: Employee = {
          employeeId: empId,
          employeeName: empName,
          fatherName: fatherNameRaw,
          designation: designationName,
          farm: farmId,
          joiningDate: joiningDate,
          payrollStatus: payrollStatus,
          dateOfBirth: dobFormatted,
          lastTransferDate: tfFormatted,
          transferDate: tfFormatted,
          cnicNumber: cnicNumRaw,
          cnicExpiryDate: cnicExpFormatted,
          location: locationRaw,
          mobileNumber: mobileNumRaw,
          employmentStatus: 'Active',
          employeeStatus: 'Active',
          dutyStatus: 'Present on Duty',
          createdDate: now,
          lastUpdated: now,
        };

        try {
          const recordBatch = writeBatch(db);
          const empRef = doc(db, 'Employees', empId);
          recordBatch.set(empRef, newEmp);

          if (tfFormatted && farmId) {
            const initTfRef = doc(db, 'FarmTransferHistory', `TF-INIT-${empId}`);
            const initTransferRecord: FarmTransferRecord = {
              transferId: `TF-INIT-${empId}`,
              employeeId: empId,
              employeeName: empName,
              previousFarmId: '',
              newFarmId: farmId,
              previousDesignation: '',
              newDesignation: designationName,
              transferDate: tfFormatted,
              transferRemarks: 'Initial Farm Assignment - Initialized from bulk import data',
              transferredBy: userProfile?.fullName || 'System Bulk Import',
              createdDate: now,
            };
            recordBatch.set(initTfRef, initTransferRecord, { merge: true });
          }

          await withExponentialBackoff(() => recordBatch.commit());
          successCount++;
        } catch (itemErr: any) {
          console.error(`Error saving employee ${empId}:`, itemErr);
          failedCount++;
          importErrors.push({
            row: rowNumber,
            empId,
            message: itemErr?.message || 'Database write failed for this employee record',
          });
        }

        const currentProcessed = successCount + failedCount;
        const remainingCount = Math.max(0, total - currentProcessed);
        // Ensure that the progress bar does not reach 100% before all records have finished processing
        const progressPct = currentProcessed === total ? 100 : Math.min(99, Math.floor((currentProcessed / total) * 100));

        setImportProgress({
          status: 'importing',
          statusMessage: 'Importing Employees... Please Wait',
          totalRecords: total,
          processed: currentProcessed,
          successfullyImported: successCount,
          failed: failedCount,
          remaining: remainingCount,
          progressPercentage: progressPct,
          errors: [...importErrors],
        });

        // Yield to browser event loop so React can render and DOM updates in real-time
        await new Promise((res) => setTimeout(res, 0));
      }

      const finalStatus =
        failedCount === 0
          ? 'completed'
          : successCount > 0
          ? 'completed_with_errors'
          : 'failed';
      const finalMessage =
        finalStatus === 'completed'
          ? 'Import Completed'
          : finalStatus === 'completed_with_errors'
          ? 'Import Completed with Errors'
          : 'Import Failed';

      setImportProgress({
        status: finalStatus,
        statusMessage: finalMessage,
        totalRecords: total,
        processed: successCount + failedCount,
        successfullyImported: successCount,
        failed: failedCount,
        remaining: 0,
        progressPercentage: 100,
        errors: importErrors,
      });

      if (finalStatus === 'completed') {
        setNotification({
          type: 'success',
          text: `Import Completed: All ${successCount} employee records successfully imported.`
        });
      } else if (finalStatus === 'completed_with_errors') {
        setNotification({
          type: 'warning',
          text: `Import Completed with Errors: ${successCount} succeeded, ${failedCount} failed.`
        });
      } else {
        setNotification({
          type: 'error',
          text: `Import Failed: ${failedCount} records failed to import.`
        });
      }

      if (successCount > 0) {
        invalidateDashboardCache('bulk-import-employees');
      }

      await loadAllData();
    } catch (err: any) {
      console.error('Error in bulk import:', err);
      const curProcessed = successCount + failedCount;
      setImportProgress({
        status: 'failed',
        statusMessage: 'Import Failed',
        totalRecords: total,
        processed: curProcessed,
        successfullyImported: successCount,
        failed: Math.max(failedCount, total - successCount),
        remaining: Math.max(0, total - curProcessed),
        progressPercentage: total > 0 ? Math.floor((curProcessed / total) * 100) : 0,
        errors: [
          ...importErrors,
          { row: 0, message: err?.message || 'Unexpected bulk import failure' },
        ],
      });
      setNotification({ type: 'error', text: 'Import Failed: ' + err.message });
    } finally {
      isImportingRef.current = false;
      setIsImporting(false);
    }
  };

  const filteredEmployees = employees.filter((emp) => {
    const matchesSearch =
      !searchQuery.trim() ||
      emp.employeeId.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      emp.employeeName.toLowerCase().includes(searchQuery.trim().toLowerCase());

    const matchesFarm =
      filterFarm === 'ALL' ||
      (emp.farm || '').trim().toLowerCase() === filterFarm.trim().toLowerCase();
    const matchesDesig = filterDesignation === 'ALL' || emp.designation === filterDesignation;

    const matchesEmpStatus =
      filterEmployeeStatus === 'ALL' ||
      (emp.employeeStatus || emp.employmentStatus || 'Active') === filterEmployeeStatus;

    const empPs = emp.payrollStatus ? String(emp.payrollStatus).trim() : 'Permanent';
    const matchesPayrollStatus =
      filterPayrollStatus === 'ALL' || empPs === filterPayrollStatus;

    let matchesDob = true;
    if (dobMin) {
      const empDob = emp.dateOfBirth ? String(emp.dateOfBirth).trim().split('T')[0] : '';
      if (!empDob) {
        matchesDob = false;
      } else {
        if (empDob > dobMin) matchesDob = false;
      }
    }

    let matchesJoining = true;
    if (joiningDateMin) {
      const empJoin = emp.joiningDate ? String(emp.joiningDate).trim().split('T')[0] : '';
      if (!empJoin) {
        matchesJoining = false;
      } else {
        if (empJoin > joiningDateMin) matchesJoining = false;
      }
    }

    return (
      matchesSearch &&
      matchesFarm &&
      matchesDesig &&
      matchesEmpStatus &&
      matchesPayrollStatus &&
      matchesDob &&
      matchesJoining
    );
  });

  const compareEmployeeIds = (idA: string, idB: string) => {
    const cleanA = (idA || '').trim();
    const cleanB = (idB || '').trim();
    if (/^\d+$/.test(cleanA) && /^\d+$/.test(cleanB)) {
      return parseInt(cleanA, 10) - parseInt(cleanB, 10);
    }
    return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
  };

  const sortedEmployees = React.useMemo(() => {
    return [...filteredEmployees].sort((a, b) => {
      let comparison = 0;
      if (sortColumn === 'employeeId') {
        comparison = compareEmployeeIds(a.employeeId, b.employeeId);
      } else if (sortColumn === 'employeeName') {
        comparison = (a.employeeName || '').localeCompare(b.employeeName || '', undefined, { sensitivity: 'base' });
      } else if (sortColumn === 'farm') {
        comparison = getFarmDisplayName(a.farm).localeCompare(getFarmDisplayName(b.farm), undefined, { sensitivity: 'base' });
      } else if (sortColumn === 'designation') {
        comparison = (a.designation || '').localeCompare(b.designation || '', undefined, { sensitivity: 'base' });
      } else if (sortColumn === 'joiningDate') {
        const timeA = a.joiningDate ? new Date(a.joiningDate).getTime() || 0 : 0;
        const timeB = b.joiningDate ? new Date(b.joiningDate).getTime() || 0 : 0;
        comparison = timeA - timeB;
      } else if (sortColumn === 'totalService') {
        const timeA = a.joiningDate ? new Date(a.joiningDate).getTime() || 0 : Date.now();
        const timeB = b.joiningDate ? new Date(b.joiningDate).getTime() || 0 : Date.now();
        comparison = timeB - timeA;
      } else if (sortColumn === 'age') {
        const dobA = a.dateOfBirth ? new Date(a.dateOfBirth).getTime() || 0 : Date.now();
        const dobB = b.dateOfBirth ? new Date(b.dateOfBirth).getTime() || 0 : Date.now();
        comparison = dobB - dobA;
      }

      return sortDirection === 'asc' ? comparison : -comparison;
    });
  }, [filteredEmployees, sortColumn, sortDirection, farms]);

  const handleDirectDownloadExcel = async () => {
    if (isExporting) return;
    if (!canExportEmployees) {
      setNotification({ type: 'error', text: 'Permission denied: you do not have permission to export employee data.' });
      return;
    }
    setIsExporting(true);
    setNotification(null);

    try {
      const dateStr = new Date().toISOString().split('T')[0];
      const filename = `All_Employees_Export_${dateStr}.xlsx`;

      const headers = [
        'Payroll Status',
        'Employee Status',
        'Duty Status',
        'Employee ID',
        'Employee Name',
        'Father Name',
        'Designation',
        'Farm',
        'Date',
        'Date of Birth',
        'Last Transfer Date',
        'CNIC Number',
        'CNIC Expiry',
        'Location',
        'Mobile Number',
        'AL Remaining Balance',
        'CL Remaining Balance',
        'SL Remaining Balance',
      ];

      const alType = leaveTypes.find(
        (lt) =>
          lt.leaveTypeId === 'LT-001' ||
          lt.leaveCode === 'AL' ||
          (lt.category === 'Card Leaves' && (lt.leaveTypeName === 'AL' || lt.leaveTypeName === 'Annual Leave')) ||
          lt.leaveTypeName === 'AL' ||
          lt.leaveTypeName?.toLowerCase().includes('annual')
      ) || ({ leaveTypeId: 'LT-001', leaveTypeName: 'AL', leaveCode: 'AL', category: 'Card Leaves' } as LeaveType);

      const clType = leaveTypes.find(
        (lt) =>
          lt.leaveTypeId === 'LT-002' ||
          lt.leaveCode === 'CL' ||
          (lt.category === 'Card Leaves' && (lt.leaveTypeName === 'CL' || lt.leaveTypeName === 'Casual Leave')) ||
          lt.leaveTypeName === 'CL' ||
          lt.leaveTypeName?.toLowerCase().includes('casual')
      ) || ({ leaveTypeId: 'LT-002', leaveTypeName: 'CL', leaveCode: 'CL', category: 'Card Leaves' } as LeaveType);

      const slType = leaveTypes.find(
        (lt) =>
          lt.leaveTypeId === 'LT-003' ||
          lt.leaveCode === 'SL' ||
          (lt.category === 'Card Leaves' && (lt.leaveTypeName === 'SL' || lt.leaveTypeName === 'Sick Leave')) ||
          lt.leaveTypeName === 'SL' ||
          lt.leaveTypeName?.toLowerCase().includes('sick')
      ) || ({ leaveTypeId: 'LT-003', leaveTypeName: 'SL', leaveCode: 'SL', category: 'Card Leaves' } as LeaveType);

      const alTypeId = alType.leaveTypeId || 'LT-001';
      const clTypeId = clType.leaveTypeId || 'LT-002';
      const slTypeId = slType.leaveTypeId || 'LT-003';

      const currentFY = getFinancialYearFromDate(dateStr) || 'FY-2026-27';

      // Ensure fresh supporting records to eliminate any asynchronous timing issue
      let currentQuotas = allQuotas;
      let currentQuotaSetups = allQuotaSetups;
      let currentLeaveRecords = allLeaveRecords;
      let currentExtensions = allExtensions;
      let currentClosures = allClosures;
      let currentCarryForward = allCarryForward;
      let currentEncashments = allEncashments;

      try {
        const [qList, qsList, lrList, extList, clsList, cfList, encList] = await Promise.all([
          queryByFarmScopeWithTransfers<EmployeeQuota>('EmployeeQuotas', 'farmId', userProfile, selectedFarmId, employees).catch(() => []),
          queryByFarmScopeWithTransfers<EmployeeQuotaSetup>('EmployeeQuotaSetups', 'farmId', userProfile, selectedFarmId, employees).catch(() => []),
          queryByFarmScopeWithTransfers<LeaveRecord>('LeaveRecords', 'farmId', userProfile, selectedFarmId, employees).catch(() => []),
          queryByFarmScopeWithTransfers<LeaveExtension>('LeaveExtensions', 'farmId', userProfile, selectedFarmId, employees).catch(() => []),
          queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures', 'farmId', userProfile, selectedFarmId, employees).catch(() => []),
          queryByFarmScopeWithTransfers<CarryForwardRecord>('CarryForwardRecords', 'farmId', userProfile, selectedFarmId, employees).catch(() => []),
          queryByFarmScopeWithTransfers<any>('LeaveEncashments', 'farmId', userProfile, selectedFarmId, employees).catch(() => []),
        ]);
        const scopedEmpIds = new Set(employees.map((e) => e.employeeId));
        if (qList.length > 0) currentQuotas = qList;
        if (qsList.length > 0) currentQuotaSetups = qsList;
        if (lrList.length > 0) currentLeaveRecords = lrList;
        if (extList.length > 0) {
          currentExtensions = extList.filter((ext) =>
            scopedEmpIds.has(ext.employeeId) ||
            (Boolean(ext.farmId) && isInActiveFarmScope(userProfile, selectedFarmId, ext.farmId))
          );
        }
        if (clsList.length > 0) {
          currentClosures = clsList.filter((cls) =>
            scopedEmpIds.has(cls.employeeId) ||
            (Boolean(cls.farmId) && isInActiveFarmScope(userProfile, selectedFarmId, cls.farmId))
          );
        }
        if (cfList.length > 0) currentCarryForward = cfList;
        if (encList.length > 0) currentEncashments = encList;
      } catch (fetchErr) {
        console.warn('Notice fetching fresh leave data for Excel export:', fetchErr);
      }

      const rows = sortedEmployees.map((emp) => {
        const cleanVal = (val: string | null | undefined): string => {
          if (!val || val === 'Not Available' || val === '—' || val === 'N/A' || val === 'NULL' || val === 'UNDEFINED') {
            return '';
          }
          return String(val).trim();
        };

        const cleanDateVal = (val: string | null | undefined): string => {
          if (!val || val === 'Not Available' || val === '—' || val === 'No Transfers Recorded') {
            return '';
          }
          const formatted = formatDate(val, '');
          return formatted === '—' ? '' : formatted;
        };

        const empStatus = cleanVal(emp.employeeStatus || emp.employmentStatus) || 'Active';
        const dutyStatus = cleanVal(emp.dutyStatus) || 'Present on Duty';
        const empId = cleanVal(emp.employeeId);
        const empName = cleanVal(emp.employeeName);
        const fatherName = cleanVal(emp.fatherName);
        const designation = cleanVal(emp.designation);
        const farm = cleanVal(getFarmDisplayName(emp.farm)) || cleanVal(emp.farm);
        const joiningDate = cleanDateVal(emp.joiningDate);
        const dob = cleanDateVal(emp.dateOfBirth);
        const lastTransfer = cleanDateVal(emp.lastTransferDate || emp.transferDate);
        const cnic = cleanVal(emp.cnicNumber);
        const cnicExp = cleanDateVal(emp.cnicExpiryDate);
        const location = cleanVal(emp.location);
        const mobile = cleanVal(emp.mobileNumber);

        const normEmpId = (emp.employeeId || '').trim().toLowerCase();

        const setupDoc = currentQuotaSetups.find(
          (s) => (s.employeeId || '').trim().toLowerCase() === normEmpId && (!s.financialYearId || s.financialYearId === currentFY)
        );

        // --- AL Remaining Balance ---
        const alQDoc = currentQuotas.find(
          (q) =>
            (q.employeeId || '').trim().toLowerCase() === normEmpId &&
            (!q.financialYearId || q.financialYearId === currentFY) &&
            (q.leaveTypeId === 'LT-001' || q.leaveTypeId === alTypeId || q.leaveTypeId === 'AL')
        );
        const isALConfigured = Boolean(
          alQDoc ||
            (setupDoc?.basicQuotas &&
              (setupDoc.basicQuotas['LT-001'] !== undefined ||
                (alTypeId && setupDoc.basicQuotas[alTypeId] !== undefined) ||
                setupDoc.basicQuotas['AL'] !== undefined))
        );

        let alVal: number | string = '';
        if (isALConfigured) {
          const alQuota = alQDoc
            ? (alQDoc.revisedQuota ?? alQDoc.originalQuota ?? 0)
            : (setupDoc?.basicQuotas?.[alTypeId] ?? setupDoc?.basicQuotas?.['LT-001'] ?? setupDoc?.basicQuotas?.['AL'] ?? 0);

          const alCfRec = currentCarryForward.find(
            (c) =>
              (c.employeeId || '').trim().toLowerCase() === normEmpId &&
              (!c.newFinancialYearId || c.newFinancialYearId === currentFY) &&
              (c.leaveTypeId === 'LT-001' || c.leaveTypeId === alTypeId || c.leaveTypeId === 'AL')
          );
          const alCarryForward = alQDoc?.carryForward ?? alCfRec?.actualCarryForward ?? 0;

          const alUsage = calculateAuthoritativeLeaveUsage({
            employeeId: emp.employeeId,
            leaveTypeId: alTypeId,
            financialYearId: currentFY,
            leaveRecords: currentLeaveRecords,
            extensions: currentExtensions,
            closures: currentClosures,
          });

          const encRec = currentEncashments.find(
            (e) =>
              (e.employeeId || '').trim().toLowerCase() === normEmpId &&
              (!e.financialYearId || e.financialYearId === currentFY) &&
              (!e.status || e.status === 'Encashed')
          );
          const alEncashed = encRec ? Number(encRec.encashedDays || encRec.annualLeaveEncash || 0) : Number(alQDoc?.encashed || 0);

          alVal = Math.max(0, alQuota + alCarryForward - alUsage.netUsedDays - alEncashed);
        }

        // --- CL Remaining Balance ---
        const clQDoc = currentQuotas.find(
          (q) =>
            (q.employeeId || '').trim().toLowerCase() === normEmpId &&
            (!q.financialYearId || q.financialYearId === currentFY) &&
            (q.leaveTypeId === 'LT-002' || q.leaveTypeId === clTypeId || q.leaveTypeId === 'CL')
        );
        const isCLConfigured = Boolean(
          clQDoc ||
            (setupDoc?.basicQuotas &&
              (setupDoc.basicQuotas['LT-002'] !== undefined ||
                (clTypeId && setupDoc.basicQuotas[clTypeId] !== undefined) ||
                setupDoc.basicQuotas['CL'] !== undefined))
        );

        let clVal: number | string = '';
        if (isCLConfigured) {
          const clQuota = clQDoc
            ? (clQDoc.revisedQuota ?? clQDoc.originalQuota ?? 0)
            : (setupDoc?.basicQuotas?.[clTypeId] ?? setupDoc?.basicQuotas?.['LT-002'] ?? setupDoc?.basicQuotas?.['CL'] ?? 0);

          const clCfRec = currentCarryForward.find(
            (c) =>
              (c.employeeId || '').trim().toLowerCase() === normEmpId &&
              (!c.newFinancialYearId || c.newFinancialYearId === currentFY) &&
              (c.leaveTypeId === 'LT-002' || c.leaveTypeId === clTypeId || c.leaveTypeId === 'CL')
          );
          const clCarryForward = clQDoc?.carryForward ?? clCfRec?.actualCarryForward ?? 0;

          const clUsage = calculateAuthoritativeLeaveUsage({
            employeeId: emp.employeeId,
            leaveTypeId: clTypeId,
            financialYearId: currentFY,
            leaveRecords: currentLeaveRecords,
            extensions: currentExtensions,
            closures: currentClosures,
          });

          clVal = clQuota + clCarryForward - clUsage.netUsedDays;
        }

        // --- SL Remaining Balance (Authoritative source matching LeaveBalancesModule) ---
        const slQDoc = currentQuotas.find(
          (q) =>
            (q.employeeId || '').trim().toLowerCase() === normEmpId &&
            (!q.financialYearId || q.financialYearId === currentFY) &&
            (q.leaveTypeId === 'LT-003' || q.leaveTypeId === slTypeId || q.leaveTypeId === 'SL')
        );
        const isSLConfigured = Boolean(
          slQDoc ||
            (setupDoc?.basicQuotas &&
              (setupDoc.basicQuotas['LT-003'] !== undefined ||
                (slTypeId && setupDoc.basicQuotas[slTypeId] !== undefined) ||
                setupDoc.basicQuotas['SL'] !== undefined))
        );

        let slVal: number | string = '';
        if (isSLConfigured) {
          const slQuota = slQDoc
            ? (slQDoc.revisedQuota ?? slQDoc.originalQuota ?? 0)
            : (setupDoc?.basicQuotas?.[slTypeId] ?? setupDoc?.basicQuotas?.['LT-003'] ?? setupDoc?.basicQuotas?.['SL'] ?? 0);

          const slCfRec = currentCarryForward.find(
            (c) =>
              (c.employeeId || '').trim().toLowerCase() === normEmpId &&
              (!c.newFinancialYearId || c.newFinancialYearId === currentFY) &&
              (c.leaveTypeId === 'LT-003' || c.leaveTypeId === slTypeId || c.leaveTypeId === 'SL')
          );
          const slCarryForward = slQDoc?.carryForward ?? slCfRec?.actualCarryForward ?? 0;

          const slUsage = calculateAuthoritativeLeaveUsage({
            employeeId: emp.employeeId,
            leaveTypeId: slTypeId,
            financialYearId: currentFY,
            leaveRecords: currentLeaveRecords,
            extensions: currentExtensions,
            closures: currentClosures,
          });

          slVal = Math.max(0, slQuota + slCarryForward - slUsage.netUsedDays);
        }

        const payrollStatus = cleanVal(emp.payrollStatus) || 'Permanent';

        return [
          payrollStatus,
          empStatus,
          dutyStatus,
          empId,
          empName,
          fatherName,
          designation,
          farm,
          joiningDate,
          dob,
          lastTransfer,
          cnic,
          cnicExp,
          location,
          mobile,
          alVal,
          clVal,
          slVal,
        ];
      });

      const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);

      worksheet['!cols'] = [
        { wch: 16 },
        { wch: 18 },
        { wch: 16 },
        { wch: 24 },
        { wch: 22 },
        { wch: 22 },
        { wch: 20 },
        { wch: 14 },
        { wch: 14 },
        { wch: 18 },
        { wch: 18 },
        { wch: 14 },
        { wch: 18 },
        { wch: 16 },
        { wch: 22 },
        { wch: 22 },
        { wch: 22 },
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'All Employees');

      const wbout = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setNotification({
        type: 'success',
        text: `Excel export "${filename}" generated and downloaded successfully (${rows.length} employee records).`,
      });
    } catch (err: any) {
      console.error('Error generating Excel download:', err);
      setNotification({ type: 'error', text: 'Failed to download Excel file: ' + (err.message || '') });
    } finally {
      setIsExporting(false);
    }
  };


  const selectedEmployee = selectedEmployeeId
    ? employees.find((e) => e.employeeId === selectedEmployeeId) || null
    : null;

  const handleSelectEmployee = (emp: Employee) => {
    setSelectedEmployeeId(emp.employeeId);
    setDetailsTab('biodata');
    setTransferDestFarm('');
    setTransferDestDesig(emp.designation);
    setTransferEffectiveDate(new Date().toISOString().split('T')[0]);
    setTransferRemarksInput('');
  };

  const handleBackToEmployeeList = () => {
    setSelectedEmployeeId(null);
    setEditingEmployee(null);
  };

  const handleExecuteTransfer = async (emp: Employee) => {
    setNotification(null);

    if (!canTransferEmployee) {
      setNotification({ type: 'error', text: 'You do not have permission to execute employee farm transfers.' });
      return;
    }

    const canonicalDestFarm = resolveCanonicalFarmId(transferDestFarm, farms) || transferDestFarm.trim();

    if (!isInActiveFarmScope(userProfile, selectedFarmId, emp.farm) || !canAccessFarm(userProfile, canonicalDestFarm)) {
      setNotification({ type: 'error', text: 'Access denied: you can only transfer employees between your assigned farms.' });
      return;
    }

    if (!canonicalDestFarm) {
      setNotification({ type: 'error', text: 'Please select a destination GP Farm.' });
      return;
    }

    if (canonicalDestFarm.toLowerCase() === (emp.farm || '').trim().toLowerCase()) {
      setNotification({ type: 'error', text: 'Destination farm must be different from the employee\'s current farm.' });
      return;
    }

    if (!transferEffectiveDate) {
      setNotification({ type: 'error', text: 'Please specify a valid transfer date.' });
      return;
    }

    setIsTransferring(true);
    try {
      const now = new Date().toISOString();
      const transferId = `TF-${Date.now()}`;
      const targetDesig = transferDestDesig || emp.designation;
      const empDocId = await resolveEmployeeDocId(db, emp.employeeId, emp.docId);

      // 1. Create FarmTransferRecord
      const transferRecord: FarmTransferRecord = {
        transferId,
        employeeId: emp.employeeId,
        employeeName: emp.employeeName,
        previousFarmId: emp.farm,
        newFarmId: canonicalDestFarm,
        previousDesignation: emp.designation,
        newDesignation: targetDesig,
        transferDate: transferEffectiveDate,
        transferRemarks: transferRemarksInput.trim() || 'Employee farm transfer',
        transferredBy: userProfile?.fullName || userProfile?.email || 'Authorized User',
        createdDate: now,
      };

      // 2. Evaluate chronological timeline for historical integrity & backdated transfers
      const existingEmpTransfers = allTransfers.filter((t) => t.employeeId === emp.employeeId);
      const combinedTransfers = [...existingEmpTransfers, transferRecord];
      combinedTransfers.sort((a, b) => (a.transferDate || '').localeCompare(b.transferDate || ''));

      const latestChronologicalTransfer = combinedTransfers[combinedTransfers.length - 1];
      const isLatestOrFuture = latestChronologicalTransfer.transferId === transferId;

      const batch = writeBatch(db);
      batch.set(doc(db, 'FarmTransferHistory', transferId), transferRecord);

      if (isLatestOrFuture) {
        batch.update(doc(db, 'Employees', empDocId), {
          farm: canonicalDestFarm,
          designation: targetDesig,
          transferDate: transferEffectiveDate,
          lastTransferDate: transferEffectiveDate,
          lastUpdated: now,
        });
      } else {
        batch.update(doc(db, 'Employees', empDocId), {
          lastTransferDate: latestChronologicalTransfer.transferDate,
          transferDate: latestChronologicalTransfer.transferDate,
          lastUpdated: now,
        });
      }

      await withExponentialBackoff(() => batch.commit());
      invalidateDashboardCache('transfer-employee');

      setNotification({
        type: 'success',
        text: `Success: Transfer recorded for ${emp.employeeName} (${emp.employeeId}) to ${getFarmDisplayName(canonicalDestFarm)} effective ${transferEffectiveDate}.${
          !isLatestOrFuture ? ' (Archived as backdated transfer in history; current farm remains unchanged)' : ''
        }`,
      });

      setTransferDestFarm('');
      setTransferRemarksInput('');
      setTransferEffectiveDate(new Date().toISOString().split('T')[0]);

      await loadAllData();
    } catch (err: any) {
      console.error('Error executing farm transfer:', err);
      setNotification({ type: 'error', text: 'Failed to execute transfer: ' + (err.message || '') });
    } finally {
      setIsTransferring(false);
    }
  };

  if (!canAccessEmployeesModule) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-md mx-auto space-y-3 my-8">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h3 className="text-base font-bold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-500">
          You do not have permission to access Employee Management. Contact your Production Manager.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shadow-sm">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">Employee Management Module</h1>
            <p className="text-xs text-slate-500">
              Manage K&N's Grand Parent poultry farm staff records, profiles, and employment statuses.
            </p>
          </div>
        </div>

        {/* Action Tabs Switcher */}
        <div className="flex items-center gap-2">
          {canViewEmployees && (
            <button
              type="button"
              onClick={() => setActiveSubTab('list')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                activeSubTab === 'list'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>All Employees</span>
            </button>
          )}

          {canAddEmployee && !isGuest && (
            <button
              type="button"
              onClick={() => setActiveSubTab('add')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                activeSubTab === 'add'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add Employee</span>
            </button>
          )}
          {canImportEmployees && !isGuest && (
            <button
              type="button"
              onClick={() => setActiveSubTab('bulk')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                activeSubTab === 'bulk'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Bulk Import</span>
            </button>
          )}
        </div>
      </div>

      {/* Notification Banner */}
      {notification && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-center justify-between gap-3 shadow-sm ${
            notification.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="font-medium">{notification.text}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="text-slate-400 hover:text-slate-700 text-xs font-bold px-2 py-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* SUB-VIEW 1: ALL EMPLOYEES DIRECTORY LIST */}
      {activeSubTab === 'list' && canViewEmployees && !selectedEmployee && !editingEmployee && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="flex-1">
                <input
                  type="text"
                  data-search-box="true"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by Employee ID or Name..."
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer flex items-center gap-1.5"
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>Clear Filters</span>
                </button>

                {canExportEmployees && (
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={handleDirectDownloadExcel}
                    className="px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                  >
                    {isExporting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{isExporting ? 'Downloading Excel...' : 'Download Employees'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Row 1: Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Farm</label>
                <select
                  value={filterFarm}
                  onChange={(e) => setFilterFarm(e.target.value)}
                  disabled={effectiveFarmScope !== 'ALL' && effectiveFarmScope.length <= 1}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
                >
                  {(effectiveFarmScope === 'ALL' || effectiveFarmScope.length > 1) && (
                    <option value="ALL">{isAllFarms ? 'All Farms' : 'All Assigned Farms'}</option>
                  )}
                  {accessibleFarms
                    .filter((f) => effectiveFarmScope === 'ALL' || effectiveFarmScope.some((id) => id.toLowerCase() === f.farmId.toLowerCase()))
                    .map((f) => (
                    <option key={f.farmId} value={f.farmId}>
                      {f.farmName} ({f.farmId})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Designation</label>
                <select
                  value={filterDesignation}
                  onChange={(e) => setFilterDesignation(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="ALL">All Designations</option>
                  {allDesignations.map((d) => (
                    <option key={d.designationId} value={d.designationName}>
                      {d.designationName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Employee Status</label>
                <select
                  value={filterEmployeeStatus}
                  onChange={(e) => setFilterEmployeeStatus(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Payroll Status</label>
                <select
                  value={filterPayrollStatus}
                  onChange={(e) => setFilterPayrollStatus(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Permanent">Permanent</option>
                  <option value="Casual">Casual</option>
                  <option value="Daily Wager">Daily Wager</option>
                </select>
              </div>
            </div>

            {/* Row 2: Single Date Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                  Date of Birth (MIN)
                </label>
                <DateInput
                  value={dobMin}
                  onChange={(e) => setDobMin(e.target.value)}
                  title="Date of Birth (MIN)"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                  Joining Date (MIN)
                </label>
                <DateInput
                  value={joiningDateMin}
                  onChange={(e) => setJoiningDateMin(e.target.value)}
                  title="Joining Date (MIN)"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                />
              </div>
            </div>
          </div>

          {/* Table Header Bar: Employee Record Count & Informational Text immediately ABOVE the table */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1 pt-1 text-xs text-slate-600 font-medium">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-900 bg-white border border-slate-200 px-3 py-1 rounded-xl shadow-2xs">
                Showing {sortedEmployees.length} of {employees.length} employees
              </span>
            </div>
            <div className="text-[11px] text-slate-500 font-medium italic">
              NGP Poultry Farm Record System, Click any row to view profile
            </div>
          </div>

          {/* Table without overall blue background; alternating white & light-blue rows */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700 border-collapse">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[11px] border-b border-slate-200">
                  <tr>
                    <th
                      onClick={() => handleSort('employeeId')}
                      className="px-4 py-3 font-semibold cursor-pointer select-none hover:bg-slate-100 transition"
                      title="Click to sort by Employee ID"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Employee ID</span>
                        {renderSortIcon('employeeId')}
                      </div>
                    </th>
                    <th
                      onClick={() => handleSort('employeeName')}
                      className="px-4 py-3 font-semibold cursor-pointer select-none hover:bg-slate-100 transition"
                      title="Click to sort by Name"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Name</span>
                        {renderSortIcon('employeeName')}
                      </div>
                    </th>
                    <th
                      onClick={() => handleSort('farm')}
                      className="px-4 py-3 font-semibold cursor-pointer select-none hover:bg-slate-100 transition"
                      title="Click to sort by Farm"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Farm</span>
                        {renderSortIcon('farm')}
                      </div>
                    </th>
                    <th
                      onClick={() => handleSort('designation')}
                      className="px-4 py-3 font-semibold cursor-pointer select-none hover:bg-slate-100 transition"
                      title="Click to sort by Designation"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Designation</span>
                        {renderSortIcon('designation')}
                      </div>
                    </th>
                    <th
                      onClick={() => handleSort('joiningDate')}
                      className="px-4 py-3 font-semibold cursor-pointer select-none hover:bg-slate-100 transition"
                      title="Click to sort by Joining Date"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Joining Date</span>
                        {renderSortIcon('joiningDate')}
                      </div>
                    </th>
                    <th
                      onClick={() => handleSort('totalService')}
                      className="px-4 py-3 font-semibold cursor-pointer select-none hover:bg-slate-100 transition"
                      title="Click to sort by Total Service"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Total Service</span>
                        {renderSortIcon('totalService')}
                      </div>
                    </th>
                    <th
                      onClick={() => handleSort('age')}
                      className="px-4 py-3 font-semibold cursor-pointer select-none hover:bg-slate-100 transition"
                      title="Click to sort by Age"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Age</span>
                        {renderSortIcon('age')}
                      </div>
                    </th>
                    <th className="px-4 py-3 font-semibold text-right select-none">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        Loading employee records...
                      </td>
                    </tr>
                  ) : sortedEmployees.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        No employees found matching the specified filters.
                      </td>
                    </tr>
                  ) : (
                    sortedEmployees.map((emp, idx) => {
                      return (
                        <tr
                          key={emp.employeeId}
                          onClick={() => handleSelectEmployee(emp)}
                          className={`transition cursor-pointer group ${
                            idx % 2 === 0 ? 'bg-white' : 'bg-blue-50/20'
                          } hover:bg-blue-100/40`}
                        >
                          <td className="px-4 py-3 font-mono font-bold text-blue-600 group-hover:text-blue-700">
                            {emp.employeeId}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="font-semibold text-slate-900 text-xs">{emp.employeeName}</span>
                              <span
                                className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold border tracking-tight"
                                style={{
                                  color:
                                    (emp.payrollStatus || 'Permanent') === 'Casual'
                                      ? '#1D4ED8'
                                      : (emp.payrollStatus || 'Permanent') === 'Daily Wager'
                                      ? '#DC2626'
                                      : '#166534',
                                  backgroundColor:
                                    (emp.payrollStatus || 'Permanent') === 'Casual'
                                      ? 'rgba(29, 78, 216, 0.08)'
                                      : (emp.payrollStatus || 'Permanent') === 'Daily Wager'
                                      ? 'rgba(220, 38, 38, 0.08)'
                                      : 'rgba(22, 101, 52, 0.08)',
                                  borderColor:
                                    (emp.payrollStatus || 'Permanent') === 'Casual'
                                      ? 'rgba(29, 78, 216, 0.25)'
                                      : (emp.payrollStatus || 'Permanent') === 'Daily Wager'
                                      ? 'rgba(220, 38, 38, 0.25)'
                                      : 'rgba(22, 101, 52, 0.25)',
                                }}
                              >
                                {emp.payrollStatus || 'Permanent'}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] text-slate-700 font-medium">
                              {getFarmDisplayName(emp.farm)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{emp.designation}</td>
                          <td className="px-4 py-3 text-slate-600 font-mono text-[11px]">{formatDate(emp.joiningDate)}</td>
                          <td className="px-4 py-3 text-slate-700 font-medium text-[11px] whitespace-nowrap">
                            {calculateTotalService(emp.joiningDate)}
                          </td>
                          <td className="px-4 py-3 text-slate-700 font-medium text-[11px] whitespace-nowrap">
                            {calculateTotalAge(emp.dateOfBirth)}
                          </td>
                          <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => handleSelectEmployee(emp)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 hover:text-emerald-800 border border-emerald-200 hover:border-emerald-300 font-semibold text-xs transition cursor-pointer shadow-2xs"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Profile</span>
                              </button>
                              {canTransferEmployee && !isGuest && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTransferEmpId(emp.employeeId);
                                    setActiveSubTab('transfer');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 hover:text-blue-800 border border-blue-200 hover:border-blue-300 font-semibold text-xs transition cursor-pointer shadow-2xs"
                                  title="Transfer Employee"
                                >
                                  <ArrowRightLeft className="w-3.5 h-3.5 text-blue-600" />
                                  <span>Transfer</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 1B: SELECTED EMPLOYEE PROFILE (BIO DATA & TRANSFER TABS) */}
      {activeSubTab === 'list' && selectedEmployee && !editingEmployee && (
        <div className="space-y-5 animate-fadeIn">
          {/* Top Back Button */}
          <div className="pb-1">
            <button
              type="button"
              onClick={handleBackToEmployeeList}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:brightness-90 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 border border-emerald-700 text-white rounded-xl text-sm font-semibold shadow-sm transition cursor-pointer w-fit"
            >
              <ArrowLeft className="w-4 h-4 text-white stroke-[2.5]" />
              <span>Back</span>
            </button>
          </div>

          {/* Main Employee Profile Section */}
          <div className="space-y-5">
            {/* Employee Profile Header & Action Buttons */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white border-[1.5px] border-slate-400 rounded-2xl p-5 sm:p-6 shadow-sm">
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-600">
                    Employee Profile
                  </h3>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2.5 sm:gap-3">
                    <span className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight break-words">
                      {selectedEmployee.employeeName}
                    </span>
                    <span className="hidden sm:inline-block h-5 w-px bg-slate-300" aria-hidden="true" />
                    <span className="inline-flex items-center px-3 py-1 rounded-lg bg-blue-50 border border-blue-300 font-mono font-bold text-sm text-blue-800">
                      {selectedEmployee.employeeId}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {canEditEmployee && !isGuest && (
                    <button
                      type="button"
                      onClick={() => {
                        const savedPs = (selectedEmployee.payrollStatus || 'Permanent') as PayrollStatus;
                        setEditDateErrors({});
                        setEditingEmployee(selectedEmployee);
                        setEditForm({
                          payrollStatus: savedPs,
                          employeeName: selectedEmployee.employeeName || '',
                          fatherName: selectedEmployee.fatherName || '',
                          designation: selectedEmployee.designation || '',
                          joiningDate: selectedEmployee.joiningDate || '',
                          dateOfBirth: selectedEmployee.dateOfBirth || '',
                          transferDate: selectedEmployee.transferDate || '',
                          onSiteAttendanceDate: selectedEmployee.onSiteAttendanceDate || '',
                          cnicNumber: selectedEmployee.cnicNumber || '',
                          cnicExpiryDate: selectedEmployee.cnicExpiryDate || '',
                          location: selectedEmployee.location || '',
                          mobileNumber: selectedEmployee.mobileNumber || '',
                          employeeStatus: (selectedEmployee.employeeStatus === 'Inactive' || selectedEmployee.employmentStatus === 'Inactive') ? 'Inactive' : 'Active',
                          employmentStatus: (selectedEmployee.employeeStatus === 'Inactive' || selectedEmployee.employmentStatus === 'Inactive') ? 'Inactive' : 'Active',
                        });
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:brightness-90 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 text-white font-semibold text-xs sm:text-sm shadow-sm transition cursor-pointer"
                    >
                      <Edit2 className="w-4 h-4" />
                      <span>Edit Employee</span>
                    </button>
                  )}
                  {canTransferEmployee && !isGuest && (
                    <button
                      type="button"
                      onClick={() => {
                        setTransferEmpId(selectedEmployee.employeeId);
                        setActiveSubTab('transfer');
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 active:brightness-90 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 text-white font-semibold text-xs sm:text-sm shadow-sm transition cursor-pointer"
                    >
                      <ArrowRightLeft className="w-4 h-4" />
                      <span>Transfer</span>
                    </button>
                  )}
                  {canDeleteEmployee && !isGuest && (
                    <button
                      type="button"
                      onClick={() => {
                        setEmployeeToDelete(selectedEmployee);
                        setConfirmDeleteIdInput('');
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 active:brightness-95 focus:outline-none focus:ring-2 focus:ring-rose-500 focus:ring-offset-2 text-rose-700 border border-rose-200 font-semibold text-xs sm:text-sm shadow-sm transition cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Delete Employee</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Calculated Information: Total Service & Total Age */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-5 bg-gradient-to-br from-[#eff6ff] to-[#eef2ff] border-[1.5px] border-blue-400 rounded-2xl shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-bold text-blue-800 uppercase tracking-wider flex items-center gap-2">
                      <Clock className="w-4 h-4 text-blue-700" />
                      Total Service
                    </span>
                    <span className="inline-flex items-center gap-1.5 bg-white border border-blue-400 px-3 py-1 rounded-lg shadow-2xs text-xs sm:text-sm">
                      <span className="font-semibold text-blue-800">From</span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatDate(selectedEmployee.joiningDate)}
                      </span>
                    </span>
                  </div>
                  <div className="mt-2.5 text-2xl sm:text-[26px] font-extrabold text-slate-900 tracking-tight">
                    {calculateTotalService(selectedEmployee.joiningDate)}
                  </div>
                  <p className="text-xs text-slate-600 font-medium mt-1.5">
                    Calculated dynamically using calendar years, months, and days to current date.
                  </p>
                </div>

                <div className="p-5 bg-gradient-to-br from-[#faf5ff] to-[#fdf2f8] border-[1.5px] border-purple-400 rounded-2xl shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-bold text-purple-800 uppercase tracking-wider flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-purple-700" />
                      Total Age
                    </span>
                    <span className="inline-flex items-center gap-1.5 bg-white border border-purple-400 px-3 py-1 rounded-lg shadow-2xs text-xs sm:text-sm">
                      <span className="font-semibold text-purple-800">Date of Birth:</span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatDate(selectedEmployee.dateOfBirth)}
                      </span>
                    </span>
                  </div>
                  <div className="mt-2.5 text-2xl sm:text-[26px] font-extrabold text-slate-900 tracking-tight">
                    {calculateTotalAge(selectedEmployee.dateOfBirth)}
                  </div>
                  <p className="text-xs text-slate-600 font-medium mt-1.5">
                    Calculated dynamically using actual calendar birth dates to current date.
                  </p>
                </div>
              </div>

              {/* Detailed Bio Data Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Card 1: Personal & Identification Information */}
                <div className="bg-white border-[1.5px] border-slate-400 rounded-2xl p-6 shadow-sm space-y-4">
                  <h4 className="text-sm font-bold text-slate-900 uppercase tracking-wider pb-3 border-b border-slate-300 flex items-center gap-2">
                    <User className="w-4 h-4 text-blue-600" />
                    Personal & Identification Information
                  </h4>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Payroll Status</dt>
                      <dd className="font-semibold text-slate-900 mt-1">
                        <span
                          className={`inline-block px-2.5 py-1 rounded-md text-xs font-bold border ${
                            selectedEmployee.payrollStatus === 'Casual'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : selectedEmployee.payrollStatus === 'Daily Wager'
                              ? 'bg-purple-50 text-purple-800 border-purple-200'
                              : 'bg-blue-50 text-blue-800 border-blue-200'
                          }`}
                        >
                          {selectedEmployee.payrollStatus || 'Permanent'}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Employee ID</dt>
                      <dd className="font-mono font-bold text-blue-700 text-sm mt-1">{selectedEmployee.employeeId}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Full Name</dt>
                      <dd className="text-base font-extrabold text-slate-950 mt-1">{selectedEmployee.employeeName}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Father Name</dt>
                      <dd className="font-semibold text-slate-900 text-sm mt-1">{selectedEmployee.fatherName || 'Not Available'}</dd>
                    </div>

                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Date of Birth</dt>
                      <dd className="font-mono font-semibold text-slate-900 text-sm mt-1">{formatDate(selectedEmployee.dateOfBirth, 'Not Available')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">CNIC Number</dt>
                      <dd className="font-mono font-semibold text-slate-900 text-sm mt-1">{selectedEmployee.cnicNumber || 'Not Available'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">CNIC Expiry Date</dt>
                      <dd className="font-mono font-semibold text-slate-900 text-sm mt-1">{formatDate(selectedEmployee.cnicExpiryDate, 'Not Available')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Mobile Number</dt>
                      <dd className="font-mono font-semibold text-slate-900 text-sm mt-1">{selectedEmployee.mobileNumber || 'Not Available'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Personal Location / Residence</dt>
                      <dd className="font-semibold text-slate-900 text-sm mt-1">{selectedEmployee.location || 'Not Available'}</dd>
                    </div>
                  </dl>
                </div>

                {/* Card 2: Employment & Current Farm Assignment */}
                <div className="bg-white border-[1.5px] border-slate-400 rounded-2xl p-6 shadow-sm space-y-4">
                  <h4 className="text-sm font-bold text-slate-900 uppercase tracking-wider pb-3 border-b border-slate-300 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-emerald-600" />
                    Employment & Current Farm Assignment
                  </h4>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Current Assigned Farm</dt>
                      <dd className="font-bold text-slate-900 text-sm mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block shrink-0" />
                        <span>{getFarmDisplayName(selectedEmployee.farm)}</span>
                        <span className="font-mono text-xs font-bold text-slate-700">({selectedEmployee.farm})</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Farm Geographic Location</dt>
                      <dd className="font-semibold text-slate-900 text-sm mt-1">
                        {farms.find((f) => f.farmId?.toLowerCase() === selectedEmployee.farm?.toLowerCase())?.farmLocation || 'Not Available'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Designation</dt>
                      <dd className="font-semibold text-slate-900 text-sm mt-1">{selectedEmployee.designation || 'Not Available'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Employee Joining Date</dt>
                      <dd className="font-mono font-semibold text-slate-900 text-sm mt-1">{formatDate(selectedEmployee.joiningDate, 'Not Available')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">On-site Attendance Date</dt>
                      <dd className="font-mono font-semibold text-slate-900 text-sm mt-1">
                        {selectedEmployee.onSiteAttendanceDate
                          ? formatDate(selectedEmployee.onSiteAttendanceDate)
                          : 'Not Set (Using Fallback)'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Last Farm Transfer Date</dt>
                      <dd className="font-mono font-semibold text-slate-900 text-sm mt-1">
                        {formatDate(selectedEmployee.lastTransferDate || selectedEmployee.transferDate, 'No Transfers Recorded')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Employee Status</dt>
                      <dd className="font-semibold text-slate-900 mt-1">
                        <span
                          className={`inline-block px-2.5 py-1 rounded-md text-xs font-bold border ${
                            (selectedEmployee.employeeStatus || selectedEmployee.employmentStatus) === 'Inactive'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {selectedEmployee.employeeStatus || selectedEmployee.employmentStatus || 'Active'}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Duty Status</dt>
                      <dd className="font-semibold text-slate-900 mt-1">
                        <span
                          className={`inline-block px-2.5 py-1 rounded-md text-xs font-bold border ${
                            (selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string)) === 'On Leave'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : (selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string)) === 'Overdue'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string) || 'Present / On Duty'}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Record Created</dt>
                      <dd className="font-mono font-medium text-slate-700 text-xs sm:text-[13px] mt-1">{formatDate(selectedEmployee.createdDate, 'Not Available')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-600 font-semibold text-xs sm:text-[13px]">Last Updated</dt>
                      <dd className="font-mono font-medium text-slate-700 text-xs sm:text-[13px] mt-1">{formatDate(selectedEmployee.lastUpdated, 'Not Available')}</dd>
                    </div>
                  </dl>
                </div>
              </div>

              {/* Complete Transfer History Table */}
              <div className="bg-white border-[1.5px] border-slate-400 rounded-2xl p-6 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-300">
                  <div className="flex flex-wrap items-center gap-2">
                    <History className="w-4 h-4 text-blue-600" />
                    <h3 className="text-sm sm:text-base font-bold text-slate-900">Complete Transfer History</h3>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-800 border border-slate-300">
                      {allTransfers.filter((t) => t.employeeId === selectedEmployee.employeeId).length} Records
                    </span>
                  </div>
                  <span className="text-xs font-medium text-slate-600">
                    Chronological audit log for {selectedEmployee.employeeId}
                  </span>
                </div>

                <div className="border border-slate-300 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-300 text-slate-700 uppercase tracking-wider text-[11px]">
                        <tr>
                          <th className="px-3.5 py-2.5 font-bold">Transfer ID</th>
                          <th className="px-3 py-2.5 font-bold">Previous Farm</th>
                          <th className="px-3 py-2.5 font-bold">Destination Farm</th>
                          <th className="px-3 py-2.5 font-bold">Transfer Date</th>
                          <th className="px-3 py-2.5 font-bold">On-site Attendance Date</th>
                          <th className="px-3 py-2.5 font-bold">Time Spent at Farm</th>
                          <th className="px-3 py-2.5 font-bold">Remarks</th>
                          <th className="px-3 py-2.5 font-bold">Transferred By</th>
                          <th className="px-3.5 py-2.5 font-bold text-right">Recorded At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {(() => {
                          const empTfs = allTransfers.filter((t) => t.employeeId === selectedEmployee.employeeId);
                          if (empTfs.length === 0) {
                            return (
                              <tr>
                                <td colSpan={9} className="px-4 py-8 text-center text-slate-600">
                                  <div className="space-y-1">
                                    <p className="font-semibold text-slate-700">No transfer history records found for this employee.</p>
                                    <p className="text-xs text-slate-600">
                                      Employee has remained at initial assigned farm <span className="font-semibold text-slate-800">{getFarmDisplayName(selectedEmployee.farm)}</span> since joining ({formatDate(selectedEmployee.joiningDate)}). Time Spent at Farm: <span className="font-bold text-blue-700">{calculateTimeInCurrentFarm(selectedEmployee, allTransfers)}</span>.
                                    </p>
                                  </div>
                                </td>
                              </tr>
                            );
                          }

                          const currentEffective = getEffectiveCurrentFarmStartDate(selectedEmployee, allTransfers);
                          const sortedRecords = [...empTfs].sort((a, b) => {
                            const dateA = a.transferDate || a.createdDate || '';
                            const dateB = b.transferDate || b.createdDate || '';
                            return dateB.localeCompare(dateA);
                          });

                          return sortedRecords.map((record) => {
                            const isCurrentAssignment = Boolean(
                              (currentEffective.transferRecord &&
                                currentEffective.transferRecord.transferId === record.transferId) ||
                              (!currentEffective.transferRecord &&
                                (record.newFarmId || '').trim().toLowerCase() === (selectedEmployee.farm || '').trim().toLowerCase())
                            );
                            const spent = calculateTimeSpentAtFarm(record, empTfs, selectedEmployee);
                            const isInitialAssignment = !record.previousFarmId || record.transferRemarks?.includes('Initial Farm Assignment');

                            return (
                              <tr
                                key={record.transferId}
                                className={`transition ${isCurrentAssignment ? 'bg-blue-50/50 hover:bg-blue-50/80' : 'hover:bg-slate-50/80'}`}
                              >
                                <td className="px-3.5 py-2.5 font-mono text-xs font-bold text-blue-700">
                                  <div className="flex items-center gap-1.5">
                                    <span>{record.transferId}</span>
                                    {isCurrentAssignment && (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-300 uppercase">
                                        Current
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  {isInitialAssignment ? (
                                    <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium text-xs italic">
                                      Initial Assignment
                                    </span>
                                  ) : (
                                    <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-medium text-xs">
                                      {getFarmDisplayName(record.previousFarmId)} ({record.previousFarmId})
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-xs">
                                    {getFarmDisplayName(record.newFarmId)} ({record.newFarmId})
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 font-mono font-medium text-slate-800 text-xs">
                                  {formatDate(record.transferDate)}
                                </td>
                                <td className="px-3 py-2.5 font-mono font-bold text-slate-900 text-xs">
                                  {record.onSiteAttendanceDate ? formatDate(record.onSiteAttendanceDate) : '—'}
                                </td>
                                <td className="px-3 py-2.5 font-medium text-xs whitespace-nowrap">
                                  {spent.isCurrent ? (
                                    <span className="font-bold text-blue-800 bg-blue-100/70 px-2 py-0.5 rounded-md border border-blue-200">
                                      {spent.durationText}
                                    </span>
                                  ) : (
                                    <span className="text-slate-800 font-medium">
                                      {spent.durationText}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-slate-700 max-w-xs truncate" title={record.transferRemarks || ''}>
                                  {record.transferRemarks || '—'}
                                </td>
                                <td className="px-3 py-2.5 text-slate-700">
                                  {record.transferredBy || '—'}
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono text-[11px] text-slate-600">
                                  {record.createdDate ? new Date(record.createdDate).toLocaleString() : '—'}
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
        </div>
      )}

      {/* SUB-VIEW: EDIT EMPLOYEE PROFILE */}
      {activeSubTab === 'list' && editingEmployee && (
        <div className="max-w-4xl mx-auto space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setEditingEmployee(null)}
                  disabled={isSavingEdit}
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Back to All Employees"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-blue-600 uppercase tracking-wider">Employee Management</span>
                    <span className="text-slate-300">/</span>
                    <span className="text-xs text-slate-500 font-medium">All Employees</span>
                    <span className="text-slate-300">/</span>
                    <span className="text-xs font-bold text-slate-900">Edit Profile</span>
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2 mt-0.5">
                    <Edit2 className="w-5 h-5 text-blue-600" />
                    Edit Employee Profile
                  </h2>
                </div>
              </div>
            </div>

            <div className="mt-4 p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-semibold">Editing Employee</span>
                  <span className="text-slate-900 font-bold text-sm">{editingEmployee.employeeName}</span>
                </div>
                <div className="hidden sm:block h-6 w-px bg-slate-200" />
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-semibold">Employee ID</span>
                  <span className="font-mono font-bold text-blue-600">{editingEmployee.employeeId}</span>
                </div>
                <div className="hidden sm:block h-6 w-px bg-slate-200" />
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-semibold">Current Farm</span>
                  <span className="text-slate-800 font-medium">{getFarmDisplayName(editingEmployee.farm)} ({editingEmployee.farm})</span>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
            {/* Payroll Status Section - Positioned at the very top of Edit Employee Profile */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
              <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                Payroll Status <span className="text-rose-500">*</span>
              </label>
              <div className="flex flex-row flex-wrap items-center gap-4 sm:gap-6 pt-1">
                {(['Permanent', 'Casual', 'Daily Wager'] as PayrollStatus[]).map((statusOption) => {
                  const isSelected = editForm.payrollStatus === statusOption;
                  return (
                    <label
                      key={statusOption}
                      onClick={() => {
                        if (statusOption === editForm.payrollStatus) return;
                        setPendingPayrollStatus(statusOption);
                        setModalJoiningDate(editForm.joiningDate || editingEmployee.joiningDate || '');
                        setModalError(null);
                        setIsPayrollModalOpen(true);
                      }}
                      className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition select-none ${
                        isSelected
                          ? 'bg-blue-50 border-blue-600 text-blue-900 shadow-2xs'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50 hover:border-slate-400'
                      }`}
                    >
                      <div
                        className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                          isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-400 bg-white'
                        }`}
                      >
                        {isSelected && (
                          <svg className="w-3 h-3 stroke-current" viewBox="0 0 12 12" fill="none">
                            <path d="M2.5 6L5 8.5L9.5 3.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                      </div>
                      <span>{statusOption}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Separate Centered Modal Dialog for Payroll Status Change */}
            {isPayrollModalOpen && editingEmployee && (
              <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
                <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl max-w-lg w-full space-y-5 animate-in fade-in zoom-in-95 duration-150">
                  {/* Modal Header */}
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600">
                        <AlertTriangle className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">Change Payroll Status</h3>
                        <p className="text-[11px] text-slate-500">Confirm employment status change and joining date</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleCancelPayrollModal}
                      className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 transition cursor-pointer text-xs font-bold"
                    >
                      ✕
                    </button>
                  </div>

                  {/* Modal Error Banner */}
                  {modalError && (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{modalError}</span>
                    </div>
                  )}

                  {/* Current vs Newly Selected Status */}
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                        Current Payroll Status
                      </span>
                      <span className="inline-block px-2.5 py-1 rounded-md text-xs font-bold bg-slate-200 text-slate-800">
                        {editForm.payrollStatus}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 block mb-0.5">
                        Newly Selected Status
                      </span>
                      <span className="inline-block px-2.5 py-1 rounded-md text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
                        {pendingPayrollStatus}
                      </span>
                    </div>
                  </div>

                  {/* Dynamic Status-Specific Instruction */}
                  <div className="p-3.5 bg-amber-50/90 border border-amber-300 rounded-xl text-xs text-amber-950 whitespace-pre-line leading-relaxed font-medium">
                    {getPayrollStatusChangeInstruction(
                      editForm.payrollStatus,
                      pendingPayrollStatus
                    )}
                  </div>

                  {/* Joining Date Field & Reference */}
                  <div className="space-y-2 pt-1">
                    <label className="block text-xs font-bold text-slate-800">
                      Joining Date <span className="text-rose-500">*</span>
                    </label>
                    <DateInput
                      required
                      value={modalJoiningDate}
                      onChange={(e) => {
                        setModalJoiningDate(e.target.value);
                        if (modalError) setModalError(null);
                      }}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono font-semibold"
                    />
                    <div className="flex flex-col gap-1 pt-0.5 text-[11px] text-slate-500 font-mono">
                      <span>
                        Previously saved Joining Date:{' '}
                        <strong className="text-slate-800">{formatDate(editingEmployee.joiningDate)}</strong>
                      </span>
                      <span className="text-[10px] text-slate-400 italic font-sans font-normal">
                        Note: You may confirm the existing date or select a new valid date for the employee&apos;s new status.
                      </span>
                    </div>
                  </div>

                  {/* Modal Action Buttons */}
                  <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={handleCancelPayrollModal}
                      className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs transition cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmPayrollModal}
                      className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-sm transition cursor-pointer flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Confirm</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1">
                  Employee ID (Read-only)
                </label>
                <input
                  type="text"
                  disabled
                  value={editingEmployee.employeeId}
                  className="w-full px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-500 cursor-not-allowed font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Employee Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={editForm.employeeName}
                  onChange={(e) => setEditForm({ ...editForm, employeeName: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Father Name <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={editForm.fatherName}
                  onChange={(e) => setEditForm({ ...editForm, fatherName: e.target.value })}
                  placeholder="Employee's father name"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Designation <span className="text-rose-500">*</span>
                </label>
                <select
                  value={editForm.designation}
                  onChange={(e) => setEditForm({ ...editForm, designation: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  {editForm.designation && !designations.some((d) => d.designationName === editForm.designation) && (
                    <option value={editForm.designation}>{editForm.designation} (Current - Inactive)</option>
                  )}
                  {designations.map((d) => (
                    <option key={d.designationId} value={d.designationName}>
                      {d.designationName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Joining Date <span className="text-rose-500">*</span>
                </label>
                <DateInput
                  required
                  preserveInvalidInput
                  value={editForm.joiningDate}
                  onChange={(e) => setEditForm({ ...editForm, joiningDate: e.target.value })}
                  onValidityChange={(st: DateInputValidityState) =>
                    setEditDateErrors((prev) => ({ ...prev, joiningDate: st.isValid ? undefined : st.error }))
                  }
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
                {editDateErrors.joiningDate && (
                  <p className="text-[11px] text-rose-600 mt-1">{editDateErrors.joiningDate}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Date of Birth <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <DateInput
                  preserveInvalidInput
                  value={editForm.dateOfBirth}
                  onChange={(e) => setEditForm({ ...editForm, dateOfBirth: e.target.value })}
                  onValidityChange={(st: DateInputValidityState) =>
                    setEditDateErrors((prev) => ({ ...prev, dateOfBirth: st.isValid ? undefined : st.error }))
                  }
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
                {editDateErrors.dateOfBirth && (
                  <p className="text-[11px] text-rose-600 mt-1">{editDateErrors.dateOfBirth}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  On-site Attendance Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <DateInput
                  preserveInvalidInput
                  value={editForm.onSiteAttendanceDate}
                  onChange={(e) => setEditForm({ ...editForm, onSiteAttendanceDate: e.target.value })}
                  onValidityChange={(st: DateInputValidityState) =>
                    setEditDateErrors((prev) => ({ ...prev, onSiteAttendanceDate: st.isValid ? undefined : st.error }))
                  }
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
                {editDateErrors.onSiteAttendanceDate && (
                  <p className="text-[11px] text-rose-600 mt-1">{editDateErrors.onSiteAttendanceDate}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Transfer Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <DateInput
                  preserveInvalidInput
                  value={editForm.transferDate}
                  onChange={(e) => setEditForm({ ...editForm, transferDate: e.target.value })}
                  onValidityChange={(st: DateInputValidityState) =>
                    setEditDateErrors((prev) => ({ ...prev, transferDate: st.isValid ? undefined : st.error }))
                  }
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
                {editDateErrors.transferDate && (
                  <p className="text-[11px] text-rose-600 mt-1">{editDateErrors.transferDate}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  CNIC Number <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={editForm.cnicNumber}
                  onChange={(e) => setEditForm({ ...editForm, cnicNumber: e.target.value })}
                  placeholder="e.g. 12345-6789012-3"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  CNIC Expiry Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <DateInput
                  preserveInvalidInput
                  value={editForm.cnicExpiryDate}
                  onChange={(e) => setEditForm({ ...editForm, cnicExpiryDate: e.target.value })}
                  onValidityChange={(st: DateInputValidityState) =>
                    setEditDateErrors((prev) => ({ ...prev, cnicExpiryDate: st.isValid ? undefined : st.error }))
                  }
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
                {editDateErrors.cnicExpiryDate && (
                  <p className="text-[11px] text-rose-600 mt-1">{editDateErrors.cnicExpiryDate}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Location <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={editForm.location}
                  onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                  placeholder="e.g. Rawalpindi"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mobile Number <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={editForm.mobileNumber}
                  onChange={(e) => setEditForm({ ...editForm, mobileNumber: e.target.value })}
                  placeholder="e.g. 03001234567"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Employee Status <span className="text-rose-500">*</span>
                </label>
                <select
                  value={editForm.employeeStatus || editForm.employmentStatus || 'Active'}
                  onChange={(e) => {
                    const val = e.target.value as 'Active' | 'Inactive';
                    setEditForm({ ...editForm, employeeStatus: val, employmentStatus: val });
                  }}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-3 pt-6 border-t border-slate-200">
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => setEditingEmployee(null)}
                className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Cancel & Back to All Employees</span>
              </button>

              <div className="w-full sm:w-auto flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={() => setEditingEmployee(null)}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={handleSaveEditProfile}
                  className="flex items-center justify-center gap-1.5 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed min-w-[140px]"
                >
                  {isSavingEdit ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                      <span>Saving Changes...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Save Changes</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: ADD NEW EMPLOYEE WORKFLOW */}
      {activeSubTab === 'add' && canAddEmployee && !isGuest && (
        <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4 mb-6">
            <div className="flex items-center gap-3">
              <span
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  addStep === 'info' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
                }`}
              >
                1
              </span>
              <span className={`text-xs font-semibold ${addStep === 'info' ? 'text-slate-900' : 'text-slate-400'}`}>
                Employee Information
              </span>
            </div>
            <span className="text-slate-300">→</span>
            <div className="flex items-center gap-3">
              <span
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  addStep === 'summary' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
                }`}
              >
                2
              </span>
              <span className={`text-xs font-semibold ${addStep === 'summary' ? 'text-slate-900' : 'text-slate-400'}`}>
                Employee Summary
              </span>
            </div>
            <span className="text-slate-300">→</span>
            <div className="flex items-center gap-3">
              <span className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold bg-slate-100 text-slate-500">
                3
              </span>
              <span className="text-xs font-semibold text-slate-400">
                Submit / Save Employee
              </span>
            </div>
          </div>

          {addStep === 'info' && (
            <div className="space-y-4">
              {/* Payroll Status Section - Positioned at the very top, ABOVE all existing 12 fields */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
                <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Payroll Status <span className="text-rose-500">*</span>
                </label>
                <div className="flex flex-row flex-wrap items-center gap-4 sm:gap-6 pt-1">
                  {(['Permanent', 'Casual', 'Daily Wager'] as PayrollStatus[]).map((statusOption) => {
                    const isSelected = addForm.payrollStatus === statusOption;
                    return (
                      <label
                        key={statusOption}
                        onClick={() => setAddForm({ ...addForm, payrollStatus: statusOption })}
                        className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition select-none ${
                          isSelected
                            ? 'bg-blue-50 border-blue-600 text-blue-900 shadow-2xs'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50 hover:border-slate-400'
                        }`}
                      >
                        <div
                          className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                            isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-400 bg-white'
                          }`}
                        >
                          {isSelected && (
                            <svg className="w-3 h-3 stroke-current" viewBox="0 0 12 12" fill="none">
                              <path d="M2.5 6L5 8.5L9.5 3.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          )}
                        </div>
                        <span>{statusOption}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <p className="text-xs text-slate-500 leading-relaxed">
                Step 1: Enter employee information. Fields 1 to 5 are required; Date of Birth, On-site Attendance Date, CNIC, Location, and Mobile are optional.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    1. Employee ID <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={addForm.employeeId}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, employeeId: e.target.value.toUpperCase() })}
                    placeholder="e.g. EMP-101"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    2. Employee Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={addForm.employeeName}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, employeeName: e.target.value })}
                    placeholder="Full legal employee name"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    3. Father Name <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addForm.fatherName}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, fatherName: e.target.value })}
                    placeholder="Employee's father name"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    4. Designation <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={addForm.designation}
                    onChange={(e) => setAddForm({ ...addForm, designation: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="">Select Designation...</option>
                    {designations.map((d) => (
                      <option key={d.designationId} value={d.designationName}>
                        {d.designationName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    5. Farm <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={addForm.farm}
                    onChange={(e) => setAddForm({ ...addForm, farm: e.target.value })}
                    disabled={effectiveFarmScope !== 'ALL' && effectiveFarmScope.length <= 1}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-60"
                  >
                    <option value="">Select Farm...</option>
                    {accessibleFarms
                      .filter((f) => effectiveFarmScope === 'ALL' || effectiveFarmScope.some((id) => id.toLowerCase() === f.farmId.toLowerCase()))
                      .map((f) => (
                      <option key={f.farmId} value={f.farmId}>
                        {f.farmName} ({f.farmId})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    6. Joining Date <span className="text-rose-500">*</span>
                  </label>
                  <DateInput
                    required
                    preserveInvalidInput
                    value={addForm.joiningDate}
                    onChange={(e) => setAddForm({ ...addForm, joiningDate: e.target.value })}
                    onValidityChange={(st: DateInputValidityState) =>
                      setAddDateErrors((prev) => ({ ...prev, joiningDate: st.isValid ? undefined : st.error }))
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  {addDateErrors.joiningDate && (
                    <p className="text-[11px] text-rose-600 mt-1">{addDateErrors.joiningDate}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    7. Date of Birth <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <DateInput
                    preserveInvalidInput
                    value={addForm.dateOfBirth}
                    onChange={(e) => setAddForm({ ...addForm, dateOfBirth: e.target.value })}
                    onValidityChange={(st: DateInputValidityState) =>
                      setAddDateErrors((prev) => ({ ...prev, dateOfBirth: st.isValid ? undefined : st.error }))
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  {addDateErrors.dateOfBirth && (
                    <p className="text-[11px] text-rose-600 mt-1">{addDateErrors.dateOfBirth}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    8. On-site Attendance Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <DateInput
                    preserveInvalidInput
                    value={addForm.onSiteAttendanceDate}
                    onChange={(e) => setAddForm({ ...addForm, onSiteAttendanceDate: e.target.value })}
                    onValidityChange={(st: DateInputValidityState) =>
                      setAddDateErrors((prev) => ({ ...prev, onSiteAttendanceDate: st.isValid ? undefined : st.error }))
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  {addDateErrors.onSiteAttendanceDate && (
                    <p className="text-[11px] text-rose-600 mt-1">{addDateErrors.onSiteAttendanceDate}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    9. CNIC Number <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addForm.cnicNumber}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, cnicNumber: e.target.value })}
                    placeholder="e.g. 12345-6789012-3"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    10. CNIC Expiry Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <DateInput
                    preserveInvalidInput
                    value={addForm.cnicExpiryDate}
                    onChange={(e) => setAddForm({ ...addForm, cnicExpiryDate: e.target.value })}
                    onValidityChange={(st: DateInputValidityState) =>
                      setAddDateErrors((prev) => ({ ...prev, cnicExpiryDate: st.isValid ? undefined : st.error }))
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  {addDateErrors.cnicExpiryDate && (
                    <p className="text-[11px] text-rose-600 mt-1">{addDateErrors.cnicExpiryDate}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    11. Location <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addForm.location}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, location: e.target.value })}
                    placeholder="e.g. Rawalpindi"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    12. Mobile Number <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addForm.mobileNumber}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, mobileNumber: e.target.value })}
                    placeholder="e.g. 03001234567"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setActiveSubTab('list')}
                  className="px-4 py-2 rounded-xl text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const firstAddDateError = Object.values(addDateErrors).find(Boolean);
                    if (firstAddDateError) {
                      setNotification({ type: 'error', text: firstAddDateError });
                      return;
                    }
                    const validation = validateEmployeeData(
                      addForm,
                      employees,
                      designations,
                      farms
                    );
                    if (!validation.valid) {
                      setNotification({ type: 'error', text: validation.errors[0] });
                      return;
                    }
                    setAddStep('summary');
                  }}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
                >
                  Next: Employee Summary →
                </button>
              </div>
            </div>
          )}

          {addStep === 'summary' && (
            <div className="space-y-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <h3 className="text-xs font-bold text-blue-700 uppercase tracking-wider">
                  Employee Information Summary
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500">Payroll Status:</span>
                    <p className="font-semibold text-blue-700">{addForm.payrollStatus || 'Permanent'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">1. Employee ID:</span>
                    <p className="font-mono font-bold text-slate-900">{addForm.employeeId || '—'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">2. Employee Name:</span>
                    <p className="font-semibold text-slate-900">{addForm.employeeName || '—'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">3. Father Name:</span>
                    <p className="text-slate-800 font-medium">{addForm.fatherName?.trim() || 'Not Provided'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">4. Designation:</span>
                    <p className="text-slate-800 font-medium">{addForm.designation || '—'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">5. Farm:</span>
                    <p className="text-slate-800 font-medium">
                      {addForm.farm ? `${getFarmDisplayName(addForm.farm)} (${addForm.farm})` : '—'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">6. Joining Date:</span>
                    <p className="text-slate-800 font-medium">{addForm.joiningDate ? formatDate(addForm.joiningDate) : '—'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">7. Date of Birth:</span>
                    <p className="text-slate-800">{addForm.dateOfBirth ? formatDate(addForm.dateOfBirth) : 'Not Provided'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">8. On-site Attendance Date:</span>
                    <p className="text-slate-800">
                      {addForm.onSiteAttendanceDate
                        ? formatDate(addForm.onSiteAttendanceDate)
                        : (addForm.joiningDate ? `${formatDate(addForm.joiningDate)} (Joining Date fallback for Time Spent at Farm)` : 'Not Provided')}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">9. CNIC Number:</span>
                    <p className="text-slate-800 font-medium">{addForm.cnicNumber?.trim() || 'Not Provided'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">10. CNIC Expiry Date:</span>
                    <p className="text-slate-800">{addForm.cnicExpiryDate ? formatDate(addForm.cnicExpiryDate) : 'Not Provided'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">11. Location:</span>
                    <p className="text-slate-800">{addForm.location?.trim() || 'Not Provided'}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">12. Mobile Number:</span>
                    <p className="text-slate-800">{addForm.mobileNumber?.trim() || 'Not Provided'}</p>
                  </div>
                </div>
              </div>

              <div className="flex justify-between items-center pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAddStep('info')}
                  className="px-4 py-2 rounded-xl text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  ← Back to Employee Information
                </button>
                <button
                  type="button"
                  disabled={isAddingEmployee}
                  onClick={handleCreateEmployee}
                  className="flex items-center justify-center gap-2 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isAddingEmployee ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Adding Employee...</span>
                    </>
                  ) : (
                    <span>Add Employee</span>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-VIEW 3: BULK EMPLOYEE IMPORT */}
      {activeSubTab === 'bulk' && canImportEmployees && !isGuest && (
        <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-sm">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Bulk Import</h2>
              <p className="text-xs text-slate-500">
                Download the synchronized sample Excel template, fill employee details, and upload.
              </p>
            </div>
          </div>

          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2 text-xs text-slate-700">
            <div className="font-semibold text-blue-900 flex items-center gap-1.5 text-xs">
              <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Bulk Import Guidelines:</span>
            </div>
            <ul className="space-y-1 list-disc list-inside text-[11px] text-slate-600 leading-relaxed">
              <li>Use the synchronized 13-field template.</li>
              <li>Standard Date format: <span className="font-mono font-semibold text-blue-800">DD/MM/YYYY</span>.</li>
              <li>Remove sample rows before importing.</li>
            </ul>
          </div>

          <div className={`grid grid-cols-1 ${uploadedFileName ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3`}>
            <button
              type="button"
              disabled={isImporting}
              onClick={handleDownloadSampleFile}
              className="px-4 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-semibold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Download Sample File
            </button>

            <button
              type="button"
              disabled={isImporting}
              onClick={() => document.getElementById('bulkExcelFileInput')?.click()}
              className="px-4 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-semibold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Upload Sample File
            </button>

            {uploadedFileName && (
              <button
                type="button"
                onClick={handleCancelBulkImport}
                disabled={isImporting}
                className="px-4 py-2.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 font-semibold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <X className="w-4 h-4" />
                Cancel / Close
              </button>
            )}

            <button
              type="button"
              data-testid="bulk-import-submit-btn-top"
              disabled={!validationResults || validationResults.failedRows > 0 || isImporting || importProgress?.status === 'completed'}
              onClick={handleConfirmBulkImport}
              className={`px-4 py-2.5 font-semibold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 ${
                validationResults && validationResults.failedRows === 0 && !isImporting && importProgress?.status !== 'completed'
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              }`}
            >
              {isImporting ? 'Importing Employees... Please Wait' : importProgress?.status === 'completed' ? 'Import Completed' : 'Import Employees'}
            </button>
          </div>

          <input
            type="file"
            id="bulkExcelFileInput"
            accept=".xlsx"
            disabled={isImporting}
            className="hidden"
            onChange={handleUploadExcelFile}
          />

          {uploadedFileName && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <div>
                  <span className="text-slate-500 font-medium">Uploaded File:</span>{' '}
                  <span className="font-mono font-bold text-slate-900">{uploadedFileName}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <div>
                    <span className="text-slate-500 font-medium">Status:</span>{' '}
                    <span
                      data-testid="import-header-status"
                      className={`font-semibold ${
                        isImporting
                          ? 'text-blue-600'
                          : importProgress?.status === 'completed'
                          ? 'text-emerald-600'
                          : importProgress?.status === 'completed_with_errors'
                          ? 'text-amber-600'
                          : importProgress?.status === 'failed' || (validationResults && validationResults.failedRows > 0)
                          ? 'text-rose-600'
                          : 'text-emerald-600'
                      }`}
                    >
                      {importProgress?.statusMessage || (validationResults && validationResults.failedRows > 0 ? 'Validation Error' : 'Ready to Import')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelBulkImport}
                    disabled={isImporting}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:text-rose-700 bg-white hover:bg-rose-50 border border-slate-300 hover:border-rose-300 rounded-lg transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cancel / Close</span>
                  </button>
                </div>
              </div>

              {/* Validation Failure Card */}
              {validationResults && validationResults.failedRows > 0 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 bg-slate-100 rounded-lg">
                      <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Total Rows</p>
                      <p className="text-base font-bold text-slate-900">{validationResults.totalRows}</p>
                    </div>
                    <div className="p-2 bg-emerald-50 rounded-lg border border-emerald-100">
                      <p className="text-[10px] text-emerald-600 font-semibold uppercase tracking-wider">Successfully Verified</p>
                      <p className="text-base font-bold text-emerald-700">{validationResults.validRows}</p>
                    </div>
                    <div className="p-2 bg-rose-50 rounded-lg border border-rose-100">
                      <p className="text-[10px] text-rose-600 font-semibold uppercase tracking-wider">Failed / Errors</p>
                      <p className="text-base font-bold text-rose-700">{validationResults.failedRows}</p>
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-48 overflow-y-auto border border-rose-200 bg-rose-50/50 p-3 rounded-lg text-rose-950 font-medium">
                    <p className="text-[11px] font-bold text-rose-950 border-b border-rose-200 pb-1 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      Validation Error Log:
                    </p>
                    <ul className="space-y-1 list-disc list-inside text-[11px]">
                      {validationResults.errors.map((err, idx) => (
                        <li key={idx}>
                          Row {err.row}
                          {err.empId && <span className="font-mono text-blue-700"> [{err.empId}]</span>}: {err.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {/* Real-Time Import Progress Card */}
              {importProgress && (
                <div
                  data-testid="bulk-import-progress-card"
                  className={`p-4 rounded-xl border transition-all ${
                    importProgress.status === 'importing'
                      ? 'bg-blue-50/70 border-blue-200'
                      : importProgress.status === 'completed'
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : importProgress.status === 'completed_with_errors'
                      ? 'bg-amber-50/70 border-amber-200'
                      : importProgress.status === 'failed'
                      ? 'bg-rose-50/70 border-rose-200'
                      : 'bg-white border-slate-200'
                  } space-y-3.5`}
                >
                  {/* Status header with completion percentage */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {importProgress.status === 'importing' && (
                        <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin shrink-0" />
                      )}
                      {importProgress.status === 'completed' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      )}
                      {importProgress.status === 'completed_with_errors' && (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      )}
                      {importProgress.status === 'failed' && (
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      )}
                      {importProgress.status === 'ready' && (
                        <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                      )}
                      <span
                        data-testid="import-status-message"
                        className={`text-xs font-bold ${
                          importProgress.status === 'importing'
                            ? 'text-blue-900'
                            : importProgress.status === 'completed'
                            ? 'text-emerald-900'
                            : importProgress.status === 'completed_with_errors'
                            ? 'text-amber-900'
                            : importProgress.status === 'failed'
                            ? 'text-rose-900'
                            : 'text-slate-800'
                        }`}
                      >
                        {importProgress.statusMessage}
                      </span>
                    </div>

                    <div className="text-xs font-mono font-bold text-slate-800 flex items-center gap-1.5">
                      <span className="text-[11px] font-normal text-slate-500 uppercase tracking-wider">Completion:</span>
                      <span data-testid="import-progress-percentage" className="text-sm font-bold text-blue-700">
                        {importProgress.progressPercentage}%
                      </span>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div
                    role="progressbar"
                    aria-valuenow={importProgress.progressPercentage}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="w-full bg-slate-200 rounded-full h-3 overflow-hidden shadow-inner"
                  >
                    <div
                      data-testid="import-progress-bar-fill"
                      className={`h-full transition-all duration-150 rounded-full ${
                        importProgress.status === 'completed'
                          ? 'bg-emerald-600'
                          : importProgress.status === 'completed_with_errors'
                          ? 'bg-amber-500'
                          : importProgress.status === 'failed'
                          ? 'bg-rose-600'
                          : 'bg-blue-600'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, importProgress.progressPercentage))}%` }}
                    />
                  </div>

                  {/* Real-Time Import Statistics */}
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center pt-1">
                    <div className="p-2 bg-white/90 rounded-lg border border-slate-200 shadow-2xs">
                      <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Total Records</p>
                      <p data-testid="stat-total-records" className="text-sm sm:text-base font-bold text-slate-900">
                        {importProgress.totalRecords}
                      </p>
                    </div>

                    <div className="p-2 bg-white/90 rounded-lg border border-slate-200 shadow-2xs">
                      <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Processed</p>
                      <p data-testid="stat-processed" className="text-sm sm:text-base font-bold text-blue-900">
                        {importProgress.processed}
                      </p>
                    </div>

                    <div className="p-2 bg-emerald-50/90 rounded-lg border border-emerald-200 shadow-2xs">
                      <p className="text-[10px] text-emerald-700 font-semibold uppercase tracking-wider">Successfully Imported</p>
                      <p data-testid="stat-successfully-imported" className="text-sm sm:text-base font-bold text-emerald-700">
                        {importProgress.successfullyImported}
                      </p>
                    </div>

                    <div className="p-2 bg-rose-50/90 rounded-lg border border-rose-200 shadow-2xs">
                      <p className="text-[10px] text-rose-700 font-semibold uppercase tracking-wider">Failed</p>
                      <p data-testid="stat-failed" className="text-sm sm:text-base font-bold text-rose-700">
                        {importProgress.failed}
                      </p>
                    </div>

                    <div className="p-2 bg-white/90 rounded-lg border border-slate-200 shadow-2xs">
                      <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Remaining</p>
                      <p data-testid="stat-remaining" className="text-sm sm:text-base font-bold text-slate-700">
                        {importProgress.remaining}
                      </p>
                    </div>

                    <div className="p-2 bg-blue-50/90 rounded-lg border border-blue-200 shadow-2xs">
                      <p className="text-[10px] text-blue-700 font-semibold uppercase tracking-wider">Progress</p>
                      <p data-testid="stat-progress-pct" className="text-sm sm:text-base font-bold text-blue-700">
                        {importProgress.progressPercentage}%
                      </p>
                    </div>
                  </div>

                  {/* Failed Records Error Reporting if any errors during import */}
                  {importProgress.errors.length > 0 && (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto border border-rose-200 bg-rose-50/80 p-3 rounded-lg text-rose-950 font-medium">
                      <p className="text-[11px] font-bold text-rose-950 border-b border-rose-200 pb-1 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        <span>Failed Records Log ({importProgress.errors.length} failed record{importProgress.errors.length > 1 ? 's' : ''}):</span>
                      </p>
                      <ul className="space-y-1 list-disc list-inside text-[11px]">
                        {importProgress.errors.map((err, idx) => (
                          <li key={idx}>
                            {err.row > 0 ? `Row ${err.row}` : 'System'}
                            {err.empId && <span className="font-mono text-blue-700"> [{err.empId}]</span>}: {err.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Post-import actions */}
                  {(importProgress.status === 'completed' || importProgress.status === 'completed_with_errors' || importProgress.status === 'failed') && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-200">
                      <p className="text-xs text-slate-600 font-medium">
                        {importProgress.status === 'completed'
                          ? '✓ All employee records successfully imported.'
                          : importProgress.status === 'completed_with_errors'
                          ? `Import completed with ${importProgress.failed} failed record(s). You can correct these records and retry.`
                          : 'Import failed. Please review errors and retry.'}
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveSubTab('list')}
                          className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-lg transition shadow-xs cursor-pointer"
                        >
                          View Employee List
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelBulkImport}
                          className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-semibold text-xs rounded-lg transition cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Action Buttons Footer */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleCancelBulkImport}
                  disabled={isImporting}
                  className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-semibold text-xs rounded-lg transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <X className="w-3.5 h-3.5 text-slate-500" />
                  Cancel / Close
                </button>
                <button
                  type="button"
                  data-testid="bulk-import-submit-btn"
                  disabled={!validationResults || validationResults.failedRows > 0 || isImporting || importProgress?.status === 'completed'}
                  onClick={handleConfirmBulkImport}
                  className={`px-4 py-1.5 font-semibold text-xs rounded-lg transition flex items-center justify-center gap-1.5 ${
                    validationResults && validationResults.failedRows === 0 && !isImporting && importProgress?.status !== 'completed'
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shadow-xs'
                      : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                  }`}
                >
                  {isImporting ? 'Importing Employees... Please Wait' : importProgress?.status === 'completed' ? 'Import Completed' : 'Import Employees'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-VIEW: TRANSFER EMPLOYEE */}
      {activeSubTab === 'transfer' && canViewTransfer && (
        <div className="space-y-4 animate-fadeIn">
          {canViewEmployees && (
            <div className="flex items-center justify-between bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <button
                type="button"
                onClick={() => setActiveSubTab('list')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs transition cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Employee List</span>
              </button>
            </div>
          )}
          <EmployeeTransferModule preselectedEmpId={transferEmpId} />
        </div>
      )}

      {/* SUB-VIEW 5: PERMANENT DELETE EMPLOYEE SUB-MODULE */}
      {activeSubTab === 'delete' && canDeleteEmployee && (
        <div className="space-y-5 animate-fadeIn">
          <div className="bg-white border border-rose-200 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-rose-100">
              <div className="w-10 h-10 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-600">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">Delete Employee Sub-Module</h2>
                <p className="text-xs text-slate-500">
                  Select an employee to permanently remove their profile and ALL associated historical records.
                </p>
              </div>
            </div>

            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                data-search-box="true"
                value={deleteSubSearch}
                onChange={(e) => setDeleteSubSearch(e.target.value)}
                placeholder="Search employee by ID or Name..."
                className="w-full pl-11 pr-3.5 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-3.5 py-2.5 font-bold">Employee ID</th>
                    <th className="px-3 py-2.5 font-bold">Name</th>
                    <th className="px-3 py-2.5 font-bold">Designation</th>
                    <th className="px-3 py-2.5 font-bold">Farm Name</th>
                    <th className="px-3.5 py-2.5 text-right font-bold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {employees
                    .filter((e) => {
                      const matchSearch =
                        e.employeeId.toLowerCase().includes(deleteSubSearch.toLowerCase()) ||
                        e.employeeName.toLowerCase().includes(deleteSubSearch.toLowerCase());
                      const matchFarm = isInActiveFarmScope(userProfile, selectedFarmId, e.farm);
                      return matchSearch && matchFarm;
                    })
                    .map((emp) => (
                      <tr key={emp.employeeId} className="hover:bg-rose-50/50 transition">
                        <td className="px-3.5 py-2.5 font-mono font-bold text-blue-600">{emp.employeeId}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900">{emp.employeeName}</td>
                        <td className="px-3 py-2.5 text-slate-600">{emp.designation}</td>
                        <td className="px-3 py-2.5 text-slate-600">{getFarmDisplayName(emp.farm)}</td>
                        <td className="px-3.5 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setEmployeeToDelete(emp);
                              setConfirmDeleteIdInput('');
                            }}
                            className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-semibold text-xs transition cursor-pointer shadow-xs"
                          >
                            Select for Deletion
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL FOR DELETION */}
      {employeeToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-rose-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-bold text-slate-900">
                Permanently Delete Employee ({employeeToDelete.employeeId})
              </h3>
            </div>

            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-950 space-y-1.5 leading-relaxed">
              <p className="font-semibold">
                Warning: This action will permanently remove employee <span className="underline">{employeeToDelete.employeeName}</span> ({employeeToDelete.employeeId}) and ALL associated database records across 12 collections (Leave balances, leave history, extensions, closures, transactions, farm transfers, user accounts, quotas, adjustments, and carry forward records).
              </p>
              <p className="text-[11px] text-rose-900">
                This operation is irreversible. To confirm, please type the exact Employee ID below:
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Type Employee ID to Confirm: <span className="font-mono font-bold text-rose-600">{employeeToDelete.employeeId}</span>
              </label>
              <input
                type="text"
                value={confirmDeleteIdInput}
                onChange={(e) => setConfirmDeleteIdInput(e.target.value)}
                placeholder={`Type "${employeeToDelete.employeeId}" here...`}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-rose-500/25 focus:border-rose-500"
              />
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setEmployeeToDelete(null);
                  setConfirmDeleteIdInput('');
                }}
                disabled={isDeleting}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting || confirmDeleteIdInput.trim() !== employeeToDelete.employeeId.trim()}
                onClick={handleConfirmDeleteEmployee}
                className={`px-5 py-2 font-semibold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 ${
                  isDeleting || confirmDeleteIdInput.trim() !== employeeToDelete.employeeId.trim()
                    ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                    : 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer'
                }`}
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting {deleteProgress ? `${Math.round((deleteProgress.processed / deleteProgress.total) * 100)}%` : '...'}</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirm Permanent Deletion</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
