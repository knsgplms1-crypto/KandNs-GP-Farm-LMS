import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc, query, where, writeBatch, deleteField } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { hasPermission, canAccessFarm } from '../utils/permissionUtils';
import { Employee, Farm, Designation, LeaveType, LeaveBalance, FarmTransferRecord, LeaveCategory } from '../types';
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
import { calculateAuthoritativeLeaveBalance } from '../utils/leaveCalculations';
import { selectOnFocus } from '../utils/formUtils';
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
import { withExponentialBackoff } from '../utils/firestoreUtils';
import { DateInput } from './common/DateInput';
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
} from 'lucide-react';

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
  const { userProfile, assignedFarm } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = false;
  const canAddEmployee = hasPermission(userProfile, 'employees', 'add');
  const canEditEmployee = hasPermission(userProfile, 'employees', 'edit');
  const canDeleteEmployee = hasPermission(userProfile, 'employees', 'delete');
  const canTransferEmployee = hasPermission(userProfile, 'employees', 'transfer');
  const canExportEmployees = hasPermission(userProfile, 'employees', 'export');
  const canImportEmployees = hasPermission(userProfile, 'employees', 'import');
  const userFarmId = userProfile?.assignedFarmId || '';

  // Tabs / Views
  const [activeSubTab, setActiveSubTab] = useState<'list' | 'add' | 'bulk' | 'delete' | 'transfer'>('list');
  const [transferEmpId, setTransferEmpId] = useState<string>('');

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

  // Export Modal States
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportModalError, setExportModalError] = useState<string | null>(null);

  const [exportFilters, setExportFilters] = useState({
    farm: isPM ? 'ALL' : userFarmId,
    designation: 'ALL',
    employmentStatus: 'ALL',
    employeeStatus: 'ALL',
    employeeId: '',
    employeeName: '',
    employmentType: 'ALL',
    joiningDateFrom: '',
    joiningDateTo: '',
    dobFrom: '',
    dobTo: '',
    ageMin: '',
    ageMax: '',
    serviceMinYears: '',
    serviceMaxYears: '',
  });

  const [selectedExportColumns, setSelectedExportColumns] = useState<string[]>([
    'employeeId',
    'employeeName',
    'fatherName',
    'designation',
    'farm',
    'joiningDate',
    'dateOfBirth',
    'lastTransferDate',
    'cnicNumber',
    'cnicExpiryDate',
    'location',
    'mobileNumber',
    'employmentStatus',
    'employeeStatus',
    'createdDate',
    'totalService',
    'employeeAge',
  ]);

  useEffect(() => {
    if (!isPM && userFarmId) {
      setExportFilters((prev) => ({ ...prev, farm: userFarmId }));
    }
  }, [userFarmId, isPM]);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [filterFarm, setFilterFarm] = useState(isPM ? 'ALL' : userFarmId);
  const [filterDesignation, setFilterDesignation] = useState('ALL');
  const [filterEmployeeStatus, setFilterEmployeeStatus] = useState<string>(
    initialStatusFilter === 'Active' || initialStatusFilter === 'Inactive' ? initialStatusFilter : 'ALL'
  );
  const [filterDutyStatus, setFilterDutyStatus] = useState<string>(
    initialStatusFilter === 'Present on Duty' || initialStatusFilter === 'Present / On Duty' || initialStatusFilter === 'On Leave'
      ? (initialStatusFilter === 'Present / On Duty' ? 'Present on Duty' : initialStatusFilter)
      : initialStatusFilter === 'Present/Active'
      ? 'Present on Duty'
      : 'ALL'
  );
  const [filterTimeInFarm, setFilterTimeInFarm] = useState('ALL');

  useEffect(() => {
    if (initialStatusFilter) {
      if (initialStatusFilter === 'Active' || initialStatusFilter === 'Inactive') {
        setFilterEmployeeStatus(initialStatusFilter);
      } else if (
        initialStatusFilter === 'Present on Duty' ||
        initialStatusFilter === 'Present / On Duty' ||
        initialStatusFilter === 'On Leave'
      ) {
        setFilterDutyStatus(
          initialStatusFilter === 'Present / On Duty' ? 'Present on Duty' : initialStatusFilter
        );
      } else if (initialStatusFilter === 'Present/Active') {
        setFilterDutyStatus('Present on Duty');
      } else if (initialStatusFilter === 'ALL') {
        setFilterEmployeeStatus('ALL');
        setFilterDutyStatus('ALL');
      }
    }
  }, [initialStatusFilter]);

  // Date Range Filters
  const [dobFrom, setDobFrom] = useState('');
  const [dobTo, setDobTo] = useState('');
  const [transferFrom, setTransferFrom] = useState('');
  const [transferTo, setTransferTo] = useState('');
  const [joiningDateFrom, setJoiningDateFrom] = useState('');
  const [joiningDateTo, setJoiningDateTo] = useState('');

  const getFarmDisplayName = (farmIdOrName: string) => {
    if (!farmIdOrName) return '-';
    const found = farms.find(
      (f) => f.farmId?.toLowerCase() === farmIdOrName.toLowerCase() || f.farmName?.toLowerCase() === farmIdOrName.toLowerCase()
    );
    return found ? found.farmName : farmIdOrName;
  };

  // Add Employee Form State
  const [addForm, setAddForm] = useState<{
    employeeId: string;
    employeeName: string;
    fatherName: string;
    designation: string;
    farm: string;
    joiningDate: string;
    dateOfBirth: string;
    lastTransferDate: string;
    cnicNumber: string;
    cnicExpiryDate: string;
    location: string;
    mobileNumber: string;
  }>({
    employeeId: '',
    employeeName: '',
    fatherName: '',
    designation: '',
    farm: isPM ? '' : userFarmId,
    joiningDate: new Date().toISOString().split('T')[0],
    dateOfBirth: '',
    lastTransferDate: '',
    cnicNumber: '',
    cnicExpiryDate: '',
    location: '',
    mobileNumber: '',
  });
  const [addStep, setAddStep] = useState<'info' | 'summary'>('info');
  const [isAddingEmployee, setIsAddingEmployee] = useState(false);
  const isAddingEmployeeRef = useRef(false);

  // Edit Employee Profile State
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editForm, setEditForm] = useState<{
    employeeName: string;
    fatherName: string;
    designation: string;
    joiningDate: string;
    dateOfBirth: string;
    transferDate: string;
    cnicNumber: string;
    cnicExpiryDate: string;
    location: string;
    mobileNumber: string;
    employeeStatus: 'Active' | 'Inactive';
    employmentStatus: 'Active' | 'Inactive';
  }>({
    employeeName: '',
    fatherName: '',
    designation: '',
    joiningDate: '',
    dateOfBirth: '',
    transferDate: '',
    cnicNumber: '',
    cnicExpiryDate: '',
    location: '',
    mobileNumber: '',
    employeeStatus: 'Active',
    employmentStatus: 'Active',
  });

  // Delete Confirmation Modal
  const [employeeToDelete, setEmployeeToDelete] = useState<Employee | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<{ processed: number; total: number } | null>(null);

  // Alerts & Messages
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // Load Data
  const loadAllData = async () => {
    setLoading(true);
    try {
      // 1. Farms
      const farmSnap = await getDocs(collection(db, 'Farms'));
      const farmList = farmSnap.docs.map((d) => d.data() as Farm);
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

      // 4. Employees & cleanup obsolete registrationType property
      let empQuery = collection(db, 'Employees');
      const empSnap = await getDocs(empQuery);
      let cleanupCount = 0;
      let empList = await Promise.all(
        empSnap.docs.map(async (d) => {
          const data = d.data() as any;
          if (data.registrationType !== undefined) {
            try {
              await updateDoc(doc(db, 'Employees', d.id), { registrationType: deleteField() });
              cleanupCount++;
            } catch (cleanErr) {
              console.warn(`[EMPLOYEE CLEANUP] Failed to remove registrationType from ${d.id}:`, cleanErr);
            }
          }
          const tfDate = data.lastTransferDate || data.transferDate || '';
          const prov = data.province || data.provinceRegion || '';
          const cleanedData = { ...data };
          delete cleanedData.registrationType;
          return {
            ...cleanedData,
            lastTransferDate: tfDate,
            transferDate: tfDate,
            province: prov,
            provinceRegion: prov,
          } as Employee;
        })
      );

      if (cleanupCount > 0) {
        console.log(`[EMPLOYEE CLEANUP] Successfully removed obsolete registrationType property from ${cleanupCount} employee records.`);
      }

      // Enforce farm-based access strictly
      if (!isPM) {
        empList = empList.filter((e) => canAccessFarm(userProfile, e.farm));
      }
      setEmployees(empList);

      // 5. Farm Transfer History
      try {
        const tfSnap = await getDocs(collection(db, 'FarmTransferHistory'));
        const tfList = tfSnap.docs.map((d) => d.data() as FarmTransferRecord);
        setAllTransfers(tfList);
      } catch (tfErr) {
        console.warn('Notice fetching FarmTransferHistory in loadAllData:', tfErr);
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
    setFilterFarm(isPM ? 'ALL' : userFarmId);
    setFilterDesignation('ALL');
    setFilterEmployeeStatus('ALL');
    setFilterDutyStatus('ALL');
    setFilterTimeInFarm('ALL');
    setDobFrom('');
    setDobTo('');
    setJoiningDateFrom('');
    setJoiningDateTo('');
  };

  const handleClearExportFilters = () => {
    setExportFilters({
      farm: isPM ? 'ALL' : userFarmId,
      designation: 'ALL',
      employmentStatus: 'ALL',
      employeeStatus: 'ALL',
      employeeId: '',
      employeeName: '',
      employmentType: 'ALL',
      joiningDateFrom: '',
      joiningDateTo: '',
      dobFrom: '',
      dobTo: '',
      ageMin: '',
      ageMax: '',
      serviceMinYears: '',
      serviceMaxYears: '',
    });
    setExportModalError(null);
  };

  const handleSelectAllExportColumns = () => {
    setSelectedExportColumns(EXPORT_COLUMN_OPTIONS.map((c) => c.key));
    setExportModalError(null);
  };

  const handleClearExportColumns = () => {
    setSelectedExportColumns([]);
    setExportModalError(null);
  };

  const handleToggleExportColumn = (key: string) => {
    setExportModalError(null);
    setSelectedExportColumns((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleExecuteExcelExport = async () => {
    setExportModalError(null);

    if (selectedExportColumns.length === 0) {
      setExportModalError('Please select at least one column to export.');
      return;
    }

    setIsExporting(true);
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      const response = await fetch('/api/employees/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          filters: exportFilters,
          selectedColumns: selectedExportColumns,
        }),
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error || `Export failed with HTTP status ${response.status}`);
      }

      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition');
      let filename = `Employees_Export_${new Date().toISOString().split('T')[0]}.xlsx`;
      if (disposition && disposition.includes('filename=')) {
        const match = disposition.match(/filename="?([^";]+)"?/);
        if (match && match[1]) {
          filename = match[1];
        }
      }

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);

      setNotification({
        type: 'success',
        text: `Excel file "${filename}" downloaded successfully.`,
      });
      setIsExportModalOpen(false);
    } catch (err: any) {
      console.error('[EXCEL EXPORT ERROR]:', err);
      setExportModalError(err.message || 'Failed to download Excel export file.');
    } finally {
      setIsExporting(false);
    }
  };

  useEffect(() => {
    loadAllData();
  }, [userProfile]);

  // Add Employee Workflow
  const handleCreateEmployee = async () => {
    if (isAddingEmployeeRef.current || isAddingEmployee) {
      return;
    }

    setNotification(null);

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

    isAddingEmployeeRef.current = true;
    setIsAddingEmployee(true);

    const empId = addForm.employeeId.trim();

    try {
      const now = new Date().toISOString();
      const rawLastTf = addForm.lastTransferDate ? addForm.lastTransferDate.trim() : '';
      const parsedLastTf = parseDateToISO(rawLastTf);
      const lastTf = parsedLastTf || rawLastTf;
      const cnicExpParsed = parseFlexibleDate(addForm.cnicExpiryDate ? addForm.cnicExpiryDate.trim() : '');
      const cnicExpVal = cnicExpParsed.valid && cnicExpParsed.isoDate ? cnicExpParsed.isoDate : (addForm.cnicExpiryDate ? addForm.cnicExpiryDate.trim() : '');

      const newEmp: Employee = {
        employeeId: empId,
        employeeName: addForm.employeeName.trim(),
        fatherName: addForm.fatherName ? addForm.fatherName.trim() : '',
        farm: addForm.farm,
        designation: addForm.designation,
        joiningDate: addForm.joiningDate,
        dateOfBirth: addForm.dateOfBirth ? addForm.dateOfBirth.trim() : '',
        lastTransferDate: lastTf,
        transferDate: lastTf,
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

      await setDoc(doc(db, 'Employees', empId), newEmp);

      // Initial Farm Assignment History Entry
      if (parsedLastTf && addForm.farm) {
        const initTransferRecord: FarmTransferRecord = {
          transferId: `TF-INIT-${empId}`,
          employeeId: empId,
          employeeName: addForm.employeeName.trim(),
          previousFarmId: '',
          newFarmId: addForm.farm,
          previousDesignation: '',
          newDesignation: addForm.designation,
          transferDate: parsedLastTf,
          transferRemarks: 'Initial Farm Assignment - Initialized from employee creation data',
          transferredBy: userProfile?.fullName || 'System Initialization',
          createdDate: now,
        };
        await setDoc(doc(db, 'FarmTransferHistory', `TF-INIT-${empId}`), initTransferRecord, { merge: true });
      }

      setNotification({ type: 'success', text: 'Employee added successfully.' });
      setAddForm({
        employeeId: '',
        employeeName: '',
        fatherName: '',
        farm: isPM ? '' : userFarmId,
        designation: '',
        joiningDate: new Date().toISOString().split('T')[0],
        dateOfBirth: '',
        lastTransferDate: '',
        cnicNumber: '',
        cnicExpiryDate: '',
        location: '',
        mobileNumber: '',
      });
      setAddStep('info');
      setActiveSubTab('list');
      await loadAllData();
    } catch (err: any) {
      console.error('Error creating employee:', err);
      setNotification({ type: 'error', text: 'Failed to create employee: ' + (err.message || '') });
    } finally {
      setIsAddingEmployee(false);
      isAddingEmployeeRef.current = false;
    }
  };

  // Edit Employee Profile
  const handleSaveEditProfile = async () => {
    if (!editingEmployee) return;
    try {
      const cnicExpParsed = parseFlexibleDate(editForm.cnicExpiryDate ? editForm.cnicExpiryDate.trim() : '');
      const cnicExpVal = cnicExpParsed.valid && cnicExpParsed.isoDate ? cnicExpParsed.isoDate : (editForm.cnicExpiryDate ? editForm.cnicExpiryDate.trim() : '');

      const empRef = doc(db, 'Employees', editingEmployee.employeeId);
      await updateDoc(empRef, {
        employeeName: editForm.employeeName.trim(),
        fatherName: editForm.fatherName ? editForm.fatherName.trim() : '',
        designation: editForm.designation,
        joiningDate: editForm.joiningDate,
        dateOfBirth: editForm.dateOfBirth ? editForm.dateOfBirth.trim() : '',
        transferDate: editForm.transferDate ? editForm.transferDate.trim() : '',
        cnicNumber: editForm.cnicNumber ? editForm.cnicNumber.trim() : '',
        cnicExpiryDate: cnicExpVal,
        location: editForm.location ? editForm.location.trim() : '',
        mobileNumber: editForm.mobileNumber ? editForm.mobileNumber.trim() : '',
        employeeStatus: editForm.employeeStatus || editForm.employmentStatus || 'Active',
        employmentStatus: editForm.employeeStatus || editForm.employmentStatus || 'Active',
        lastUpdated: new Date().toISOString(),
      });
      setNotification({ type: 'success', text: 'Success: Employee profile and employment status updated successfully.' });
      setEditingEmployee(null);
      await loadAllData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update employee profile: ' + (err.message || '') });
    }
  };

  // Permanent Delete Employee
  const handleConfirmDeleteEmployee = async () => {
    if (!employeeToDelete) return;

    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts do not have permission to delete employees.' });
      return;
    }

    if (!isPM && userFarmId && employeeToDelete.farm !== userFarmId) {
      setNotification({
        type: 'error',
        text: `Access denied. You can only delete employees assigned to your farm (${userFarmId}).`,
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
      const usrSnap = await getDocs(query(collection(db, 'Users'), where('employeeId', '==', empId)));
      const qSnap = await getDocs(query(collection(db, 'EmployeeQuotas'), where('employeeId', '==', empId)));
      const qsSnap = await getDocs(query(collection(db, 'EmployeeQuotaSetups'), where('employeeId', '==', empId)));
      const adjSnap = await getDocs(query(collection(db, 'QuotaAdjustments'), where('employeeId', '==', empId)));
      const cfSnap = await getDocs(query(collection(db, 'CarryForwardRecords'), where('employeeId', '==', empId)));
      const forfeitSnap = await getDocs(query(collection(db, 'LeaveForfeitures'), where('employeeId', '==', empId)));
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
      for (const d of attSnap.docs) await addToBatch(d.ref);

      const token = auth.currentUser ? await auth.currentUser.getIdToken(true) : '';
      for (const d of usrSnap.docs) {
        try {
          await fetch('/api/admin/delete-user', {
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
        } catch (apiErr) {
          console.warn('Backend delete-user notice for UID ' + d.id + ':', apiErr);
        }
      }

      await addToBatch(doc(db, 'Employees', empId));

      if (count > 0) {
        await withExponentialBackoff(() => batch.commit());
      }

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
        const farmId = targetFarm ? targetFarm.farmId : farmRaw;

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

        const newEmp: Employee = {
          employeeId: empId,
          employeeName: empName,
          fatherName: fatherNameRaw,
          designation: designationName,
          farm: farmId,
          joiningDate: joiningDate,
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

  const dobValidationError = Boolean(dobFrom && dobTo && dobFrom > dobTo);
  const joiningValidationError = Boolean(joiningDateFrom && joiningDateTo && joiningDateFrom > joiningDateTo);

  const filteredEmployees = employees.filter((emp) => {
    const matchesSearch =
      !searchQuery.trim() ||
      emp.employeeId.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      emp.employeeName.toLowerCase().includes(searchQuery.trim().toLowerCase());

    const matchesFarm = filterFarm === 'ALL' || emp.farm === filterFarm;
    const matchesDesig = filterDesignation === 'ALL' || emp.designation === filterDesignation;

    const matchesEmpStatus =
      filterEmployeeStatus === 'ALL' ||
      (emp.employeeStatus || emp.employmentStatus || 'Active') === filterEmployeeStatus;

    const currentDuty = emp.dutyStatus || (emp.employeeStatus as string) || 'Present on Duty';
    const isPresentDuty =
      currentDuty === 'Present on Duty' ||
      currentDuty === 'Present / On Duty' ||
      currentDuty === 'Present' ||
      currentDuty === 'Present/Active' ||
      currentDuty === 'Active';

    const isLeaveDuty = currentDuty === 'On Leave';

    const matchesDutyStatus =
      filterDutyStatus === 'ALL' ||
      (filterDutyStatus === 'Present on Duty' && isPresentDuty) ||
      (filterDutyStatus === 'On Leave' && isLeaveDuty);

    let matchesDob = true;
    if (dobFrom || dobTo) {
      if (dobValidationError) {
        matchesDob = false;
      } else {
        const empDob = emp.dateOfBirth ? String(emp.dateOfBirth).trim().split('T')[0] : '';
        if (!empDob) {
          matchesDob = false;
        } else {
          if (dobFrom && empDob < dobFrom) matchesDob = false;
          if (dobTo && empDob > dobTo) matchesDob = false;
        }
      }
    }

    let matchesJoining = true;
    if (joiningDateFrom || joiningDateTo) {
      if (joiningValidationError) {
        matchesJoining = false;
      } else {
        const empJoin = emp.joiningDate ? String(emp.joiningDate).trim().split('T')[0] : '';
        if (!empJoin) {
          matchesJoining = false;
        } else {
          if (joiningDateFrom && empJoin < joiningDateFrom) matchesJoining = false;
          if (joiningDateTo && empJoin > joiningDateTo) matchesJoining = false;
        }
      }
    }

    const matchesTimeInFarm = matchesTimeInCurrentFarmFilter(emp, allTransfers, filterTimeInFarm);

    return matchesSearch && matchesFarm && matchesDesig && matchesEmpStatus && matchesDutyStatus && matchesDob && matchesJoining && matchesTimeInFarm;
  });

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

    if (!transferDestFarm) {
      setNotification({ type: 'error', text: 'Please select a destination GP Farm.' });
      return;
    }

    if (transferDestFarm === emp.farm) {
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

      // 1. Create FarmTransferRecord
      const transferRecord: FarmTransferRecord = {
        transferId,
        employeeId: emp.employeeId,
        employeeName: emp.employeeName,
        previousFarmId: emp.farm,
        newFarmId: transferDestFarm,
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
        batch.update(doc(db, 'Employees', emp.employeeId), {
          farm: transferDestFarm,
          designation: targetDesig,
          transferDate: transferEffectiveDate,
          lastTransferDate: transferEffectiveDate,
          lastUpdated: now,
        });
      } else {
        batch.update(doc(db, 'Employees', emp.employeeId), {
          lastTransferDate: latestChronologicalTransfer.transferDate,
          transferDate: latestChronologicalTransfer.transferDate,
          lastUpdated: now,
        });
      }

      await withExponentialBackoff(() => batch.commit());

      setNotification({
        type: 'success',
        text: `Success: Transfer recorded for ${emp.employeeName} (${emp.employeeId}) to ${getFarmDisplayName(transferDestFarm)} effective ${transferEffectiveDate}.${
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

          {canAddEmployee && !isGuest && (
            <>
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
            </>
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
      {activeSubTab === 'list' && !selectedEmployee && !editingEmployee && (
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
                    onClick={() => {
                      setExportModalError(null);
                      setIsExportModalOpen(true);
                    }}
                    className="px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Employees</span>
                  </button>
                )}
              </div>
            </div>

            {/* Row 1: Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Farm</label>
                <select
                  value={filterFarm}
                  onChange={(e) => setFilterFarm(e.target.value)}
                  disabled={!isPM}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
                >
                  {isPM && <option value="ALL">All Farms</option>}
                  {farms.map((f) => (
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
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Duty Status</label>
                <select
                  value={filterDutyStatus}
                  onChange={(e) => setFilterDutyStatus(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
                >
                  <option value="ALL">All Status</option>
                  <option value="Present on Duty">Present on Duty</option>
                  <option value="On Leave">On Leave</option>
                </select>
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">Time in Current Farm</label>
                <select
                  value={filterTimeInFarm}
                  onChange={(e) => setFilterTimeInFarm(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="ALL">All Durations (Clear)</option>
                  <option value="<1M">Less than 1 month</option>
                  <option value="1M-6M">1 month to less than 6 months</option>
                  <option value="6M-1Y">6 months to less than 1 year</option>
                  <option value="1Y-3Y">1 year to less than 3 years</option>
                  <option value="3Y-5Y">3 years to less than 5 years</option>
                  <option value=">=5Y">5 years or more</option>
                </select>
              </div>
            </div>

            {/* Row 2: Date Range Filters (Transfer Date Range Filter completely removed) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Date of Birth Range
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">From</label>
                    <DateInput
                      value={dobFrom}
                      onChange={(e) => setDobFrom(e.target.value)}
                      title="Date of Birth From"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">To</label>
                    <DateInput
                      value={dobTo}
                      onChange={(e) => setDobTo(e.target.value)}
                      title="Date of Birth To"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Joining Date Range
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">From</label>
                    <DateInput
                      value={joiningDateFrom}
                      onChange={(e) => setJoiningDateFrom(e.target.value)}
                      title="Joining Date From"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">To</label>
                    <DateInput
                      value={joiningDateTo}
                      onChange={(e) => setJoiningDateTo(e.target.value)}
                      title="Joining Date To"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Table without row-level Edit/Delete buttons; rows are selectable */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[11px] border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Employee ID</th>
                    <th className="px-4 py-3 font-semibold">Employee Name</th>
                    <th className="px-4 py-3 font-semibold">Farm Name</th>
                    <th className="px-4 py-3 font-semibold">Designation</th>
                    <th className="px-4 py-3 font-semibold">Employee Status</th>
                    <th className="px-4 py-3 font-semibold">Duty Status</th>
                    <th className="px-4 py-3 font-semibold">Employee Joining Date</th>
                    <th className="px-4 py-3 font-semibold">Total Service</th>
                    <th className="px-4 py-3 font-semibold">Age</th>
                    <th className="px-4 py-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                        Loading employee records...
                      </td>
                    </tr>
                  ) : filteredEmployees.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                        No employees found matching the specified filters.
                      </td>
                    </tr>
                  ) : (
                    filteredEmployees.map((emp) => {
                      const empStatusVal = emp.employeeStatus || emp.employmentStatus || 'Active';
                      const isLeaveDuty = emp.dutyStatus === 'On Leave';
                      const displayDutyStatus = isLeaveDuty ? 'On Leave' : 'Present on Duty';
                      return (
                        <tr
                          key={emp.employeeId}
                          onClick={() => handleSelectEmployee(emp)}
                          className="hover:bg-blue-50/50 transition cursor-pointer group"
                        >
                          <td className="px-4 py-3 font-mono font-bold text-blue-600 group-hover:text-blue-700">
                            {emp.employeeId}
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-900">
                            {emp.employeeName}
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] text-slate-700 font-medium">
                              {getFarmDisplayName(emp.farm)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{emp.designation}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                empStatusVal === 'Inactive'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {empStatusVal}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                isLeaveDuty
                                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {displayDutyStatus}
                            </span>
                          </td>
                        <td className="px-4 py-3 text-slate-600 font-mono text-[11px]">{formatDate(emp.joiningDate)}</td>
                        <td className="px-4 py-3 text-slate-700 font-medium text-[11px] whitespace-nowrap">
                          {calculateTotalService(emp.joiningDate)}
                        </td>
                        <td className="px-4 py-3 text-slate-700 font-medium text-[11px] whitespace-nowrap">
                          {calculateTotalAge(emp.dateOfBirth)}
                        </td>
                        <td className="px-4 py-3 text-slate-700 font-medium text-[11px]">
                          {emp.location || getFarmDisplayName(emp.farm) || '—'}
                        </td>
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleSelectEmployee(emp)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white font-semibold text-xs transition cursor-pointer shadow-2xs border border-blue-200 hover:border-blue-600"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View Profile</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTransferEmpId(emp.employeeId);
                                setActiveSubTab('transfer');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-600 text-amber-700 hover:text-white font-semibold text-xs transition cursor-pointer shadow-2xs border border-amber-200 hover:border-amber-600"
                              title="Transfer Employee"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                              <span>Transfer</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Showing {filteredEmployees.length} of {employees.length} employees (Click any row to view profile)</span>
              <span>K&N's GP Poultry Farm Record System</span>
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 1B: SELECTED EMPLOYEE PROFILE (BIO DATA & TRANSFER TABS) */}
      {activeSubTab === 'list' && selectedEmployee && !editingEmployee && (
        <div className="space-y-5 animate-fadeIn">
          {/* Top Breadcrumb & Back Button */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2">
            <button
              type="button"
              onClick={handleBackToEmployeeList}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-semibold shadow-2xs transition cursor-pointer w-fit"
            >
              <ArrowLeft className="w-4 h-4 text-slate-500" />
              <span>Back to Employee Directory</span>
            </button>

            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>Employee Directory</span>
              <span>/</span>
              <span className="font-semibold text-slate-900">{selectedEmployee.employeeName} ({selectedEmployee.employeeId})</span>
            </div>
          </div>

          {/* Selected Employee Summary Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center font-bold text-xl shadow-xs">
                  {selectedEmployee.employeeName ? selectedEmployee.employeeName.charAt(0).toUpperCase() : 'E'}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-extrabold text-slate-900">{selectedEmployee.employeeName}</h2>
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                      {selectedEmployee.employeeId}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                      (selectedEmployee.employeeStatus || selectedEmployee.employmentStatus) === 'Inactive'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}>
                      Status: {selectedEmployee.employeeStatus || selectedEmployee.employmentStatus || 'Active'}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                      (selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string)) === 'On Leave'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : (selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string)) === 'Overdue'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}>
                      Duty: {selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string) || 'Present / On Duty'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 mt-1">
                    <span className="flex items-center gap-1 font-medium text-slate-700">
                      <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                      {selectedEmployee.designation || 'Unassigned Designation'}
                    </span>
                    <span className="flex items-center gap-1 font-medium text-slate-700">
                      <Building2 className="w-3.5 h-3.5 text-slate-400" />
                      {getFarmDisplayName(selectedEmployee.farm)} ({selectedEmployee.farm})
                    </span>
                  </div>
                </div>
              </div>

              {/* Two Tabs Navigation */}
              <div className="flex items-center gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl">
                <button
                  type="button"
                  onClick={() => setDetailsTab('biodata')}
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                    detailsTab === 'biodata'
                      ? 'bg-white text-blue-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  <span>Employee Bio Data</span>
                </button>
              </div>
            </div>
          </div>

          {/* TAB 1: EMPLOYEE BIO DATA */}
          {detailsTab === 'biodata' && (
            <div className="space-y-5 animate-fadeIn">
              {/* Bio Data Action Bar (Edit Employee & Delete Employee inside Bio Data tab) */}
              <div className="flex items-center justify-between bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Employee Master Bio Data</h3>
                  <p className="text-xs text-slate-500">Authoritative personal, employment, and farm location records.</p>
                </div>
                <div className="flex items-center gap-2">
                  {canEditEmployee && !isGuest && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingEmployee(selectedEmployee);
                        setEditForm({
                          employeeName: selectedEmployee.employeeName || '',
                          fatherName: selectedEmployee.fatherName || '',
                          designation: selectedEmployee.designation || '',
                          joiningDate: selectedEmployee.joiningDate || '',
                          dateOfBirth: selectedEmployee.dateOfBirth || '',
                          transferDate: selectedEmployee.transferDate || selectedEmployee.lastTransferDate || '',
                          cnicNumber: selectedEmployee.cnicNumber || '',
                          cnicExpiryDate: selectedEmployee.cnicExpiryDate || '',
                          location: selectedEmployee.location || '',
                          mobileNumber: selectedEmployee.mobileNumber || '',
                          employeeStatus: (selectedEmployee.employeeStatus === 'Inactive' || selectedEmployee.employmentStatus === 'Inactive') ? 'Inactive' : 'Active',
                          employmentStatus: (selectedEmployee.employeeStatus === 'Inactive' || selectedEmployee.employmentStatus === 'Inactive') ? 'Inactive' : 'Active',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-2xs transition cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Edit Employee</span>
                    </button>
                  )}
                  {canDeleteEmployee && !isGuest && (
                    <button
                      type="button"
                      onClick={() => {
                        setEmployeeToDelete(selectedEmployee);
                        setConfirmDeleteIdInput('');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-xs shadow-2xs transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Employee</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Calculated Information: Total Service & Total Age */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200 rounded-2xl shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-blue-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-blue-600" />
                      Total Service
                    </span>
                    <span className="text-[10px] text-blue-600 bg-blue-100/60 px-2 py-0.5 rounded-md font-mono">
                      From {formatDate(selectedEmployee.joiningDate)}
                    </span>
                  </div>
                  <div className="mt-2 text-xl font-extrabold text-slate-900 tracking-tight">
                    {calculateTotalService(selectedEmployee.joiningDate)}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Calculated dynamically using calendar years, months, and days to current date.
                  </p>
                </div>

                <div className="p-4 bg-gradient-to-br from-purple-50 to-pink-50 border border-purple-200 rounded-2xl shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-purple-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-purple-600" />
                      Total Age
                    </span>
                    <span className="text-[10px] text-purple-600 bg-purple-100/60 px-2 py-0.5 rounded-md font-mono">
                      DOB: {formatDate(selectedEmployee.dateOfBirth)}
                    </span>
                  </div>
                  <div className="mt-2 text-xl font-extrabold text-slate-900 tracking-tight">
                    {calculateTotalAge(selectedEmployee.dateOfBirth)}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Calculated dynamically using actual calendar birth dates to current date.
                  </p>
                </div>
              </div>

              {/* Detailed Bio Data Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Card 1: Personal & Identification Information */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-3.5">
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider pb-2 border-b border-slate-100 flex items-center gap-1.5">
                    <User className="w-4 h-4 text-blue-600" />
                    Personal & Identification Information
                  </h4>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Employee ID</dt>
                      <dd className="font-mono font-bold text-blue-600 mt-0.5">{selectedEmployee.employeeId}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Full Name</dt>
                      <dd className="font-semibold text-slate-900 mt-0.5">{selectedEmployee.employeeName}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Father Name</dt>
                      <dd className="font-semibold text-slate-800 mt-0.5">{selectedEmployee.fatherName || 'Not Available'}</dd>
                    </div>

                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Date of Birth</dt>
                      <dd className="font-mono text-slate-800 mt-0.5">{formatDate(selectedEmployee.dateOfBirth, 'Not Available')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">CNIC Number</dt>
                      <dd className="font-mono text-slate-800 mt-0.5">{selectedEmployee.cnicNumber || 'Not Available'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">CNIC Expiry Date</dt>
                      <dd className="font-mono text-slate-800 mt-0.5">{formatDate(selectedEmployee.cnicExpiryDate, 'Not Available')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Mobile Number</dt>
                      <dd className="font-mono text-slate-800 mt-0.5">{selectedEmployee.mobileNumber || 'Not Available'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Personal Location / Residence</dt>
                      <dd className="text-slate-800 mt-0.5">{selectedEmployee.location || 'Not Available'}</dd>
                    </div>
                  </dl>
                </div>

                {/* Card 2: Employment & Current Farm Assignment */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-2xs space-y-3.5">
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider pb-2 border-b border-slate-100 flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-emerald-600" />
                    Employment & Current Farm Assignment
                  </h4>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Current Assigned Farm</dt>
                      <dd className="font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                        {getFarmDisplayName(selectedEmployee.farm)}
                        <span className="font-mono text-[10px] text-slate-500">({selectedEmployee.farm})</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Farm Geographic Location</dt>
                      <dd className="text-slate-800 mt-0.5">
                        {farms.find((f) => f.farmId?.toLowerCase() === selectedEmployee.farm?.toLowerCase())?.farmLocation || 'Not Available'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Designation</dt>
                      <dd className="font-semibold text-slate-900 mt-0.5">{selectedEmployee.designation || 'Not Available'}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Employee Joining Date</dt>
                      <dd className="font-mono text-slate-800 mt-0.5">{formatDate(selectedEmployee.joiningDate, 'Not Available')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Last Farm Transfer Date</dt>
                      <dd className="font-mono text-slate-800 mt-0.5">
                        {formatDate(selectedEmployee.lastTransferDate || selectedEmployee.transferDate, 'No Transfers Recorded')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Employee Status</dt>
                      <dd className="font-semibold text-slate-800 mt-0.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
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
                      <dt className="text-slate-400 font-medium text-[11px]">Duty Status</dt>
                      <dd className="font-semibold text-slate-800 mt-0.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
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
                      <dt className="text-slate-400 font-medium text-[11px]">Record Created</dt>
                      <dd className="font-mono text-slate-500 text-[11px] mt-0.5">{formatDate(selectedEmployee.createdDate, 'Not Available')}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-400 font-medium text-[11px]">Last Updated</dt>
                      <dd className="font-mono text-slate-500 text-[11px] mt-0.5">{formatDate(selectedEmployee.lastUpdated, 'Not Available')}</dd>
                    </div>
                  </dl>
                </div>
              </div>

              {/* Complete Transfer History Table */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-2xs space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-blue-600" />
                    <h3 className="text-sm font-bold text-slate-900">Complete Transfer History</h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                      {allTransfers.filter((t) => t.employeeId === selectedEmployee.employeeId).length} Records
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    Chronological audit log for {selectedEmployee.employeeId}
                  </span>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px]">
                        <tr>
                          <th className="px-3.5 py-2.5 font-bold">Transfer ID</th>
                          <th className="px-3 py-2.5 font-bold">Previous Farm</th>
                          <th className="px-3 py-2.5 font-bold">Destination Farm</th>
                          <th className="px-3 py-2.5 font-bold">Effective Transfer Date</th>
                          <th className="px-3 py-2.5 font-bold">Time Spent at Farm</th>
                          <th className="px-3 py-2.5 font-bold">Remarks</th>
                          <th className="px-3 py-2.5 font-bold">Transferred By</th>
                          <th className="px-3.5 py-2.5 font-bold text-right">Recorded At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(() => {
                          const empTfs = allTransfers.filter((t) => t.employeeId === selectedEmployee.employeeId);
                          if (empTfs.length === 0) {
                            return (
                              <tr>
                                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                                  <div className="space-y-1">
                                    <p className="font-medium text-slate-600">No transfer history records found for this employee.</p>
                                    <p className="text-[11px] text-slate-500">
                                      Employee has remained at initial assigned farm <span className="font-semibold text-slate-700">{getFarmDisplayName(selectedEmployee.farm)}</span> since joining ({formatDate(selectedEmployee.joiningDate)}). Time Spent at Farm: <span className="font-bold text-blue-700">{calculateTimeInCurrentFarm(selectedEmployee, allTransfers)}</span>.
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
                                <td className="px-3.5 py-2.5 font-mono text-[11px] font-bold text-blue-600">
                                  <div className="flex items-center gap-1.5">
                                    <span>{record.transferId}</span>
                                    {isCurrentAssignment && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-100 text-blue-700 border border-blue-200 uppercase">
                                        Current
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  {isInitialAssignment ? (
                                    <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 font-medium text-[11px] italic">
                                      Initial Assignment
                                    </span>
                                  ) : (
                                    <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium text-[11px]">
                                      {getFarmDisplayName(record.previousFarmId)} ({record.previousFarmId})
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-[11px]">
                                    {getFarmDisplayName(record.newFarmId)} ({record.newFarmId})
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 font-mono font-bold text-slate-900 text-[11px]">
                                  {formatDate(record.transferDate)}
                                </td>
                                <td className="px-3 py-2.5 font-medium text-[11px] whitespace-nowrap">
                                  {spent.isCurrent ? (
                                    <span className="font-bold text-blue-700 bg-blue-100/70 px-2 py-0.5 rounded-md border border-blue-200">
                                      {spent.durationText}
                                    </span>
                                  ) : (
                                    <span className="text-slate-700 font-medium">
                                      {spent.durationText}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-slate-600 max-w-xs truncate" title={record.transferRemarks || ''}>
                                  {record.transferRemarks || '—'}
                                </td>
                                <td className="px-3 py-2.5 text-slate-600">
                                  {record.transferredBy || '—'}
                                </td>
                                <td className="px-3.5 py-2.5 text-right font-mono text-[10px] text-slate-400">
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
          )}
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
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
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

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingEmployee(null)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEditProfile}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
                >
                  Save Changes
                </button>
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
                  value={editForm.joiningDate}
                  onChange={(e) => setEditForm({ ...editForm, joiningDate: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Date of Birth <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <DateInput
                  value={editForm.dateOfBirth}
                  onChange={(e) => setEditForm({ ...editForm, dateOfBirth: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Transfer Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                </label>
                <DateInput
                  value={editForm.transferDate}
                  onChange={(e) => setEditForm({ ...editForm, transferDate: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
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
                  value={editForm.cnicExpiryDate}
                  onChange={(e) => setEditForm({ ...editForm, cnicExpiryDate: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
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
                onClick={() => setEditingEmployee(null)}
                className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Cancel & Back to All Employees</span>
              </button>

              <div className="w-full sm:w-auto flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingEmployee(null)}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEditProfile}
                  className="flex items-center justify-center gap-1.5 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: ADD NEW EMPLOYEE WORKFLOW */}
      {activeSubTab === 'add' && !isGuest && (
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
              <p className="text-xs text-slate-500 leading-relaxed">
                Step 1: Enter employee information. Fields 1 to 5 are required; Date of Birth, Last Transfer Date, CNIC, Location, and Mobile are optional.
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
                    disabled={!isPM}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-60"
                  >
                    <option value="">Select Farm...</option>
                    {farms.map((f) => (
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
                    value={addForm.joiningDate}
                    onChange={(e) => setAddForm({ ...addForm, joiningDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    7. Date of Birth <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <DateInput
                    value={addForm.dateOfBirth}
                    onChange={(e) => setAddForm({ ...addForm, dateOfBirth: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    8. Last Transfer Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <DateInput
                    value={addForm.lastTransferDate}
                    onChange={(e) => setAddForm({ ...addForm, lastTransferDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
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
                    value={addForm.cnicExpiryDate}
                    onChange={(e) => setAddForm({ ...addForm, cnicExpiryDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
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
                    <span className="text-slate-500">8. Last Transfer Date:</span>
                    <p className="text-slate-800">{addForm.lastTransferDate ? formatDate(addForm.lastTransferDate) : 'Not Provided'}</p>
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
      {activeSubTab === 'bulk' && !isGuest && (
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
      {activeSubTab === 'transfer' && (
        <div className="space-y-4 animate-fadeIn">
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
          <EmployeeTransferModule preselectedEmpId={transferEmpId} />
        </div>
      )}

      {/* SUB-VIEW 5: PERMANENT DELETE EMPLOYEE SUB-MODULE */}
      {activeSubTab === 'delete' && (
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
                      const matchFarm = isPM || !userFarmId || e.farm === userFarmId;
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

      {/* EXPORT EMPLOYEES DIALOG MODAL */}
      {isExportModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden my-auto animate-fadeIn">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    Download Employees (Excel Export)
                  </h3>
                  <p className="text-xs text-slate-300">
                    Filter employees and select fields for custom Excel spreadsheet generation.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExportModalOpen(false)}
                disabled={isExporting}
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1 text-xs">
              {/* Error Alert */}
              {exportModalError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 font-medium flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{exportModalError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExportModalError(null)}
                    className="text-rose-500 hover:text-rose-800 font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Section 1: Employee Filters */}
              <div className="space-y-3 bg-slate-50 border border-slate-200 p-4 rounded-xl">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                    <Filter className="w-3.5 h-3.5 text-blue-600" />
                    <span>1. Employee Filters</span>
                  </h4>
                  <button
                    type="button"
                    onClick={handleClearExportFilters}
                    disabled={isExporting}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer disabled:opacity-50"
                  >
                    Clear Export Filters
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Farm Scope
                    </label>
                    <select
                      value={exportFilters.farm}
                      onChange={(e) => setExportFilters({ ...exportFilters, farm: e.target.value })}
                      disabled={!isPM || isExporting}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100"
                    >
                      {isPM && <option value="ALL">All Authorized Farms</option>}
                      {farms
                        .filter((f) => canAccessFarm(userProfile, f.farmId))
                        .map((f) => (
                          <option key={f.farmId} value={f.farmId}>
                            {f.farmName} ({f.farmId})
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Designation
                    </label>
                    <select
                      value={exportFilters.designation}
                      onChange={(e) => setExportFilters({ ...exportFilters, designation: e.target.value })}
                      disabled={isExporting}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    >
                      <option value="ALL">All Designations</option>
                      {designations.map((d) => (
                        <option key={d.designationId} value={d.designationName}>
                          {d.designationName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Employment Status
                    </label>
                    <select
                      value={exportFilters.employmentStatus}
                      onChange={(e) => setExportFilters({ ...exportFilters, employmentStatus: e.target.value })}
                      disabled={isExporting}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Duty / Leave Status
                    </label>
                    <select
                      value={exportFilters.employeeStatus}
                      onChange={(e) => setExportFilters({ ...exportFilters, employeeStatus: e.target.value })}
                      disabled={isExporting}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    >
                      <option value="ALL">All Duty Statuses</option>
                      <option value="Present/Active">Present / Active</option>
                      <option value="On Leave">On Leave</option>
                      <option value="Overdue">Overdue</option>
                      <option value="Inactive">Inactive</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Employee ID Search
                    </label>
                    <input
                      type="text"
                      value={exportFilters.employeeId}
                      onChange={(e) => setExportFilters({ ...exportFilters, employeeId: e.target.value })}
                      disabled={isExporting}
                      placeholder="Search ID..."
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Employee Name Search
                    </label>
                    <input
                      type="text"
                      value={exportFilters.employeeName}
                      onChange={(e) => setExportFilters({ ...exportFilters, employeeName: e.target.value })}
                      disabled={isExporting}
                      placeholder="Search Name..."
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Joining Date Range (From - To)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <DateInput
                        value={exportFilters.joiningDateFrom}
                        onChange={(e) => setExportFilters({ ...exportFilters, joiningDateFrom: e.target.value })}
                        disabled={isExporting}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                      <DateInput
                        value={exportFilters.joiningDateTo}
                        onChange={(e) => setExportFilters({ ...exportFilters, joiningDateTo: e.target.value })}
                        disabled={isExporting}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Date of Birth Range (From - To)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <DateInput
                        value={exportFilters.dobFrom}
                        onChange={(e) => setExportFilters({ ...exportFilters, dobFrom: e.target.value })}
                        disabled={isExporting}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                      <DateInput
                        value={exportFilters.dobTo}
                        onChange={(e) => setExportFilters({ ...exportFilters, dobTo: e.target.value })}
                        disabled={isExporting}
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Age Range (Years)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={exportFilters.ageMin}
                        onChange={(e) => setExportFilters({ ...exportFilters, ageMin: e.target.value })}
                        disabled={isExporting}
                        placeholder="Min Age"
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={exportFilters.ageMax}
                        onChange={(e) => setExportFilters({ ...exportFilters, ageMax: e.target.value })}
                        disabled={isExporting}
                        placeholder="Max Age"
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                      Total Service Range (Years)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="number"
                        min="0"
                        max="50"
                        value={exportFilters.serviceMinYears}
                        onChange={(e) => setExportFilters({ ...exportFilters, serviceMinYears: e.target.value })}
                        disabled={isExporting}
                        placeholder="Min Service Yrs"
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                      <input
                        type="number"
                        min="0"
                        max="50"
                        value={exportFilters.serviceMaxYears}
                        onChange={(e) => setExportFilters({ ...exportFilters, serviceMaxYears: e.target.value })}
                        disabled={isExporting}
                        placeholder="Max Service Yrs"
                        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Select Excel Columns */}
              <div className="space-y-3 bg-white border border-slate-200 p-4 rounded-xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <div>
                    <h4 className="font-bold text-slate-900 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                      <span>2. Select Excel Columns</span>
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Check the fields you wish to include. Sequence will follow standard employee record format ({selectedExportColumns.length} of {EXPORT_COLUMN_OPTIONS.length} selected).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSelectAllExportColumns}
                      disabled={isExporting}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-md text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      Select All Columns
                    </button>
                    <button
                      type="button"
                      onClick={handleClearExportColumns}
                      disabled={isExporting}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-md text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      Clear Selection
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                  {EXPORT_COLUMN_OPTIONS.map((col) => {
                    const isChecked = selectedExportColumns.includes(col.key);
                    const isCalculated = col.key === 'totalService' || col.key === 'employeeAge';
                    return (
                      <label
                        key={col.key}
                        className={`p-2.5 rounded-xl border flex items-center gap-2.5 transition cursor-pointer select-none ${
                          isChecked
                            ? isCalculated
                              ? 'bg-purple-50/70 border-purple-200 text-purple-950 font-semibold'
                              : 'bg-blue-50/70 border-blue-200 text-blue-950 font-semibold'
                            : 'bg-slate-50/50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleExportColumn(col.key)}
                          disabled={isExporting}
                          className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                        <span className="text-xs">{col.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Status / Loading Notification */}
              {isExporting && (
                <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-center gap-3 text-blue-900 font-semibold">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600 shrink-0" />
                  <span>Preparing Excel file, please wait...</span>
                </div>
              )}
            </div>

            {/* Modal Footer / Actions */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={handleClearExportFilters}
                disabled={isExporting}
                className="w-full sm:w-auto px-4 py-2 text-slate-600 hover:text-slate-900 font-semibold text-xs transition cursor-pointer disabled:opacity-50"
              >
                Clear Export Filters
              </button>

              <div className="w-full sm:w-auto flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsExportModalOpen(false)}
                  disabled={isExporting}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-semibold text-xs rounded-xl transition cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleExecuteExcelExport}
                  disabled={isExporting || selectedExportColumns.length === 0}
                  className={`px-6 py-2 rounded-xl font-bold text-xs shadow-sm transition flex items-center justify-center gap-2 ${
                    isExporting || selectedExportColumns.length === 0
                      ? 'bg-slate-200 text-slate-400 border border-slate-300 cursor-not-allowed'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                  }`}
                >
                  {isExporting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Preparing Excel...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Download Excel</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
