import React, { useState, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc, query, where, writeBatch } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Employee, Farm, Designation, LeaveType, LeaveBalance, FarmTransferRecord, LeaveCategory } from '../types';
import { LeaveBreakdownTable } from './LeaveBreakdownTable';
import { calculateTotalService, calculateProratedLeaves, getFinancialYearRange } from '../utils/serviceCalculator';
import { selectOnFocus } from '../utils/formUtils';
import { validateLeaveQuota } from '../utils/validation';
import {
  Users,
  UserPlus,
  Search,
  Filter,
  Eye,
  Edit2,
  Trash2,
  ArrowRightLeft,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  X,
  FileSpreadsheet,
  Coins,
  Building2,
  Briefcase,
  History,
  Clock,
  Download,
} from 'lucide-react';

export interface QuotaValidationResult {
  valid: boolean;
  error?: string;
  errors: string[];
  invalidFieldIds: string[];
}

export const validateLeaveQuotas = (
  quotas: { [ltId: string]: number | string },
  leaveTypes: LeaveType[],
  balances?: LeaveBalance[]
): QuotaValidationResult => {
  const errors: string[] = [];
  const invalidFieldIds: string[] = [];

  for (const lt of leaveTypes) {
    const rawVal = quotas[lt.leaveTypeId];
    const valStr = rawVal !== undefined && rawVal !== null ? String(rawVal) : '';

    // Check Leave Quota specific constraint: New quota cannot be less than Used
    if (balances && balances.length > 0) {
      const bal = balances.find((b) => b.leaveTypeId === lt.leaveTypeId);
      if (bal && lt.quotaType !== 'Unlimited') {
        const used = bal.used || 0;
        const valNum = Number(valStr);
        if (!isNaN(valNum) && valNum < used) {
          errors.push(`New quota for ${lt.leaveTypeName} (${valNum}) cannot be less than used leave (${used}).`);
          invalidFieldIds.push(lt.leaveTypeId);
          continue;
        }
      }
    }

    // Validate using centralized rules
    const maxLimit = lt.totalQuota !== undefined && lt.totalQuota !== null ? lt.totalQuota : (lt.defaultQuota || 0);
    const result = validateLeaveQuota(valStr, lt.leaveTypeName, maxLimit, lt.quotaType);
    
    if (!result.valid) {
      errors.push(result.error!);
      invalidFieldIds.push(lt.leaveTypeId);
    }
  }

  return {
    valid: errors.length === 0,
    error: errors.length > 0 ? errors[0] : undefined,
    errors,
    invalidFieldIds,
  };
};

export const EmployeeManagement: React.FC = () => {
  const { userProfile, assignedFarm } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = userProfile?.role === 'Guest';
  const userFarmId = userProfile?.assignedFarmId || '';

  // Tabs / Views
  const [activeSubTab, setActiveSubTab] = useState<'list' | 'add' | 'bulk' | 'quotaChange' | 'delete'>('list');

  // Delete Sub-module State
  const [deleteSubSearch, setDeleteSubSearch] = useState('');
  const [confirmDeleteIdInput, setConfirmDeleteIdInput] = useState('');

  // Bulk Import States
  const [parsedData, setParsedData] = useState<any[]>([]);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [isImporting, setIsImporting] = useState(false);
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

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [filterFarm, setFilterFarm] = useState(isPM ? 'ALL' : userFarmId);
  const [filterDesignation, setFilterDesignation] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');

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

  // Selected Employee Details Modal
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [detailTab, setDetailTab] = useState<'profile' | 'balances' | 'records' | 'extensions' | 'closures' | 'transfers'>('profile');
  const [employeeBalances, setEmployeeBalances] = useState<LeaveBalance[]>([]);
  const [employeeRecords, setEmployeeRecords] = useState<any[]>([]);
  const [employeeExtensions, setEmployeeExtensions] = useState<any[]>([]);
  const [employeeClosures, setEmployeeClosures] = useState<any[]>([]);
  const [employeeTransfers, setEmployeeTransfers] = useState<FarmTransferRecord[]>([]);

  // Add Employee Form State (1. ID, 2. Name, 3. Farm, 4. Designation, 5. Joining Date, 6. Date of Birth, 7. Last Transfer Date, 8. Province/Region, 9. District, 10. City/Area)
  const [addForm, setAddForm] = useState({
    employeeId: '',
    employeeName: '',
    farm: isPM ? '' : userFarmId,
    designation: '',
    joiningDate: new Date().toISOString().split('T')[0],
    dateOfBirth: '',
    lastTransferDate: '',
    provinceRegion: '',
    district: '',
    cityArea: '',
  });
  const [quotasToAssign, setQuotasToAssign] = useState<{ [ltId: string]: number }>({});
  const [showPreCalcModal, setShowPreCalcModal] = useState(false);
  const [preCalculatedQuotas, setPreCalculatedQuotas] = useState<{ [ltId: string]: number } | null>(null);
  const [modalInputs, setModalInputs] = useState<{ [ltId: string]: string }>({});
  const [lastHandledDate, setLastHandledDate] = useState<string | null>(null);
  const [addStep, setAddStep] = useState<'info' | 'quota' | 'review'>('info');

  // Edit Employee Profile State
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editForm, setEditForm] = useState<{
    employeeName: string;
    designation: string;
    joiningDate: string;
    dateOfBirth: string;
    lastTransferDate: string;
    provinceRegion: string;
    district: string;
    cityArea: string;
    employmentStatus: 'Active' | 'Inactive';
  }>({
    employeeName: '',
    designation: '',
    joiningDate: '',
    dateOfBirth: '',
    lastTransferDate: '',
    provinceRegion: '',
    district: '',
    cityArea: '',
    employmentStatus: 'Active',
  });

  // Farm Transfer State (Production Manager only)
  const [transferringEmployee, setTransferringEmployee] = useState<Employee | null>(null);
  const [transferForm, setTransferForm] = useState({
    newFarmId: '',
    newDesignation: '',
    transferDate: new Date().toISOString().split('T')[0],
    transferRemarks: '',
  });

  // Change Leave Quota State
  const [quotaTargetEmployee, setQuotaTargetEmployee] = useState<Employee | null>(null);
  const [quotaChanges, setQuotaChanges] = useState<{ [ltId: string]: number }>({});

  // Quota Validation Error Details & Highlight States
  const [quotaValidationErrors, setQuotaValidationErrors] = useState<string[]>([]);
  const [invalidQuotaFields, setInvalidQuotaFields] = useState<string[]>([]);

  // Delete Confirmation Modal
  const [employeeToDelete, setEmployeeToDelete] = useState<Employee | null>(null);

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

      // Initial empty quotas for adding new employee (do not prefill values)
      setQuotasToAssign({});

      // 4. Employees
      let empQuery = collection(db, 'Employees');
      const empSnap = await getDocs(empQuery);
      let empList = empSnap.docs.map((d) => d.data() as Employee);

      // Enforce farm-based access strictly
      if (!isPM) {
        empList = empList.filter((e) => e.farm === userFarmId);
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

  // Retrieve employee's transfer date for their current farm from FarmTransferHistory
  const getEmployeeTransferDate = (empId: string, currentFarm: string) => {
    if (!empId || !currentFarm || !allTransfers || allTransfers.length === 0) return '—';

    const matches = allTransfers.filter((t) => {
      if (t.employeeId?.toLowerCase() !== empId.toLowerCase()) return false;
      const destFarm = (t.newFarmId || (t as any).newFarm || (t as any).toFarm || '').toLowerCase();
      return destFarm === currentFarm.toLowerCase();
    });

    if (matches.length === 0) return '—';

    matches.sort((a, b) => {
      const timeA = new Date(a.createdDate || a.transferDate || (a as any).effectiveDate || 0).getTime();
      const timeB = new Date(b.createdDate || b.transferDate || (b as any).effectiveDate || 0).getTime();
      return timeB - timeA;
    });

    const rawDate = matches[0].transferDate || (matches[0] as any).effectiveDate || (matches[0] as any).date || (matches[0] as any).transferredAt || '';
    if (!rawDate) return '—';
    return String(rawDate).split('T')[0];
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setFilterFarm(isPM ? 'ALL' : userFarmId);
    setFilterDesignation('ALL');
    setFilterStatus('ALL');
    setDobFrom('');
    setDobTo('');
    setTransferFrom('');
    setTransferTo('');
    setJoiningDateFrom('');
    setJoiningDateTo('');
  };

  useEffect(() => {
    loadAllData();
  }, [userProfile]);

  // Load employee related data when opening details
  const openEmployeeDetails = async (emp: Employee) => {
    setSelectedEmployee(emp);
    setDetailTab('profile');

    try {
      // 1. Balances
      const balQuery = query(collection(db, 'LeaveBalances'), where('employeeId', '==', emp.employeeId));
      const balSnap = await getDocs(balQuery);
      setEmployeeBalances(balSnap.docs.map((d) => d.data() as LeaveBalance));

      // 2. Records
      const recQuery = query(collection(db, 'LeaveRecords'), where('employeeId', '==', emp.employeeId));
      const recSnap = await getDocs(recQuery);
      setEmployeeRecords(recSnap.docs.map((d) => d.data()));

      // 3. Extensions
      const extQuery = query(collection(db, 'LeaveExtensions'), where('employeeId', '==', emp.employeeId));
      const extSnap = await getDocs(extQuery);
      setEmployeeExtensions(extSnap.docs.map((d) => d.data()));

      // 4. Closures
      const clsQuery = query(collection(db, 'LeaveClosures'), where('employeeId', '==', emp.employeeId));
      const clsSnap = await getDocs(clsQuery);
      setEmployeeClosures(clsSnap.docs.map((d) => d.data()));

      // 5. Transfer History
      const tfQuery = query(collection(db, 'FarmTransferHistory'), where('employeeId', '==', emp.employeeId));
      const tfSnap = await getDocs(tfQuery);
      setEmployeeTransfers(tfSnap.docs.map((d) => d.data() as FarmTransferRecord));
    } catch (err) {
      console.error('Error fetching employee sub-records:', err);
    }
  };

  // Initialize modal inputs when modal opens
  useEffect(() => {
    if (showPreCalcModal && preCalculatedQuotas) {
      const initial: { [key: string]: string } = {};
      Object.entries(preCalculatedQuotas).forEach(([id, val]) => initial[id] = val.toString());
      setModalInputs(initial);
    }
  }, [showPreCalcModal, preCalculatedQuotas]);

  // Watch Joining Date for pre-calculation
  useEffect(() => {
    if (addStep !== 'quota') return;
    if (!addForm.joiningDate) return;
    if (lastHandledDate === addForm.joiningDate) return;

    const joiningDate = new Date(addForm.joiningDate);
    const { start, end } = getFinancialYearRange(new Date());

    if (joiningDate >= start && joiningDate <= end) {
      const prorated = calculateProratedLeaves(addForm.joiningDate);
      if (prorated) {
        // Robust identification: match by leaveCode (if available) or name keywords
        const findLt = (keywords: string[]) => {
          return leaveTypes.find(lt => 
            keywords.some(keyword => 
              lt.leaveTypeName.toLowerCase().includes(keyword.toLowerCase()) ||
              (lt.leaveCode && lt.leaveCode.toLowerCase().includes(keyword.toLowerCase()))
            )
          );
        };

        const alLt = findLt(['annual', 'al']);
        const clLt = findLt(['casual', 'cl']);
        const slLt = findLt(['sick', 'sl']);

        if (!alLt) console.warn('Could not identify Annual Leave type');
        if (!clLt) console.warn('Could not identify Casual Leave type');
        if (!slLt) console.warn('Could not identify Sick Leave type');

        const calculated: { [ltId: string]: number } = {};
        if (alLt) calculated[alLt.leaveTypeId] = parseFloat(prorated.al.toString());
        if (clLt) calculated[clLt.leaveTypeId] = parseFloat(prorated.cl.toString());
        if (slLt) calculated[slLt.leaveTypeId] = parseFloat(prorated.sl.toString());

        if (Object.keys(calculated).length > 0) {
          setPreCalculatedQuotas(calculated);
          setShowPreCalcModal(true);
          setLastHandledDate(addForm.joiningDate);
        }
      }
    }
  }, [addForm.joiningDate, leaveTypes, addStep, lastHandledDate]);

  // Add Employee Workflow (Requirement 8)
  const handleCreateEmployee = async () => {
    setNotification(null);
    const empId = addForm.employeeId.trim();

    if (!empId || !addForm.employeeName.trim() || !addForm.designation || !addForm.farm || !addForm.joiningDate) {
      setNotification({ type: 'error', text: 'This field is required. Please fill all fields.' });
      return;
    }

    // Check duplicate ID
    const exists = employees.some((e) => e.employeeId.toLowerCase() === empId.toLowerCase());
    if (exists) {
      setNotification({ type: 'error', text: 'Employee ID already exists. Please enter a unique Employee ID.' });
      return;
    }

    // Validate quotas before saving to Firestore
    const valRes = validateLeaveQuotas(quotasToAssign, leaveTypes);
    if (!valRes.valid) {
      setNotification({ type: 'error', text: valRes.error! });
      return;
    }

    try {
      const now = new Date().toISOString();
      const newEmp: Employee = {
        employeeId: empId,
        employeeName: addForm.employeeName.trim(),
        farm: addForm.farm,
        designation: addForm.designation,
        joiningDate: addForm.joiningDate,
        dateOfBirth: addForm.dateOfBirth ? addForm.dateOfBirth.trim() : '',
        lastTransferDate: addForm.lastTransferDate ? addForm.lastTransferDate.trim() : '',
        provinceRegion: addForm.provinceRegion ? addForm.provinceRegion.trim() : '',
        district: addForm.district ? addForm.district.trim() : '',
        cityArea: addForm.cityArea ? addForm.cityArea.trim() : '',
        employmentStatus: 'Active',
        employeeStatus: 'Present/Active', // Requirement 8: Starts as Present/Active
        createdDate: now,
        lastUpdated: now,
      };

      const batch = writeBatch(db);

      // Save Employee doc
      const empRef = doc(db, 'Employees', empId);
      batch.set(empRef, newEmp);

      // Assign Quota for ALL currently active leave types (Empty input = 0)
      leaveTypes.forEach((lt) => {
        let assigned = 0;
        if (lt.quotaType === 'Unlimited') {
          assigned = 999999;
        } else {
          const rawVal = quotasToAssign[lt.leaveTypeId];
          if (rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '') {
            const parsed = Number(rawVal);
            assigned = isNaN(parsed) ? 0 : Math.max(0, parsed);
          } else {
            assigned = 0;
          }
        }

        const balRef = doc(db, 'LeaveBalances', `${empId}_${lt.leaveTypeId}`);
        batch.set(balRef, {
          employeeId: empId,
          leaveTypeId: lt.leaveTypeId,
          totalQuota: assigned,
          used: 0,
          remaining: assigned,
        });
      });

      await batch.commit();

      setNotification({ type: 'success', text: `Employee ${empId} created successfully with assigned leave quotas.` });
      // Reset form
      setAddForm({
        employeeId: '',
        employeeName: '',
        farm: isPM ? '' : userFarmId,
        designation: '',
        joiningDate: new Date().toISOString().split('T')[0],
        dateOfBirth: '',
        lastTransferDate: '',
        provinceRegion: '',
        district: '',
        cityArea: '',
      });
      setAddStep('info');
      setLastHandledDate(null);
      setActiveSubTab('list');
      await loadAllData();
    } catch (err: any) {
      console.error('Error creating employee:', err);
      setNotification({ type: 'error', text: 'Failed to create employee: ' + (err.message || '') });
    }
  };

  // Edit Employee Profile (Allow editing Name, Designation, Joining Date, Date of Birth, Last Transfer Date, Province/Region, District, City/Area, Employment Status)
  const handleSaveEditProfile = async () => {
    if (!editingEmployee) return;
    try {
      const empRef = doc(db, 'Employees', editingEmployee.employeeId);
      await updateDoc(empRef, {
        employeeName: editForm.employeeName.trim(),
        designation: editForm.designation,
        joiningDate: editForm.joiningDate,
        dateOfBirth: editForm.dateOfBirth ? editForm.dateOfBirth.trim() : '',
        lastTransferDate: editForm.lastTransferDate ? editForm.lastTransferDate.trim() : '',
        provinceRegion: editForm.provinceRegion ? editForm.provinceRegion.trim() : '',
        district: editForm.district ? editForm.district.trim() : '',
        cityArea: editForm.cityArea ? editForm.cityArea.trim() : '',
        employmentStatus: editForm.employmentStatus || 'Active',
        lastUpdated: new Date().toISOString(),
      });
      setNotification({ type: 'success', text: 'Success: Employee profile and employment status updated successfully.' });
      setEditingEmployee(null);
      await loadAllData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update employee profile: ' + (err.message || '') });
    }
  };

  // Permanent Delete Employee (Full Data Removal across all 9 collections)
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

    try {
      const empId = targetId;

      // 1. Fetch all documents belonging exclusively to empId
      const balSnap = await getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', empId)));
      const recSnap = await getDocs(query(collection(db, 'LeaveRecords'), where('employeeId', '==', empId)));
      const extSnap = await getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', empId)));
      const clsSnap = await getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', empId)));
      const lTxnSnap = await getDocs(query(collection(db, 'LeavesTransactions'), where('employeeId', '==', empId)));
      const txnSnap = await getDocs(query(collection(db, 'LeaveTransactions'), where('employeeId', '==', empId)));
      const tfSnap = await getDocs(query(collection(db, 'FarmTransferHistory'), where('employeeId', '==', empId)));
      const usrSnap = await getDocs(query(collection(db, 'Users'), where('employeeId', '==', empId)));

      let batch = writeBatch(db);
      let count = 0;

      const addToBatch = async (docRef: any) => {
        batch.delete(docRef);
        count++;
        if (count >= 400) {
          await batch.commit();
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

      // Call backend API to delete linked Firebase Auth user account(s) if any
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

      // Delete Employee profile document itself
      await addToBatch(doc(db, 'Employees', empId));

      if (count > 0) {
        await batch.commit();
      }

      const totalDocs =
        balSnap.size +
        recSnap.size +
        extSnap.size +
        clsSnap.size +
        lTxnSnap.size +
        txnSnap.size +
        tfSnap.size +
        usrSnap.size +
        1;

      setNotification({
        type: 'success',
        text: `Employee ${empId} (${employeeToDelete.employeeName}) and ALL ${totalDocs} associated database records (balances, leave history, extensions, closures, transactions, transfers) have been permanently deleted.`,
      });

      setEmployeeToDelete(null);
      setConfirmDeleteIdInput('');
      if (selectedEmployee?.employeeId === empId) {
        setSelectedEmployee(null);
      }
      await loadAllData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to permanently delete employee: ' + (err.message || '') });
    }
  };

  // Dynamic columns generator for Excel bulk import (strictly matching Add New Employee form fields)
  const getExcelColumns = () => {
    const cols = [
      'Employee ID',
      'Employee Name',
      'Farm',
      'Designation',
      'Employee Joining Date',
      'Date of Birth',
      'Last Transfer Date',
      'Province/Region',
      'District',
      'City/Area',
    ];

    // Follow the same category order: Card Leaves, Monthly Off, Gazetted Leaves, Eid Leaves
    const categoryOrder: LeaveCategory[] = [
      'Card Leaves',
      'Monthly Off Leaves',
      'Gazetted Leaves',
      'Eid Leaves',
    ];

    const sortedLeaveTypes = [...leaveTypes].sort((a, b) => {
      const catA = categoryOrder.indexOf(a.category);
      const catB = categoryOrder.indexOf(b.category);
      if (catA !== catB) return catA - catB;
      return (a.displayOrder || 0) - (b.displayOrder || 0);
    });

    sortedLeaveTypes.forEach((lt) => {
      cols.push(`${lt.leaveTypeName} Quota`);
    });
    return cols;
  };

  // 1. Download Blank dynamically generated Excel Sample File
  const handleDownloadSampleFile = () => {
    try {
      const headers = getExcelColumns();
      const worksheet = XLSX.utils.aoa_to_sheet([headers]);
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

  // 2. Validate function
  const runBulkValidation = (data: any[], headers: string[]) => {
    const errors: { row: number; empId?: string; message: string }[] = [];
    const seenEmpIdsInFile = new Set<string>();

    const expectedHeaders = getExcelColumns();
    const isHeaderRecognized = (h: string) => {
      if (!h) return false;
      const clean = h.trim();
      if (expectedHeaders.includes(clean)) return true;
      if (clean === 'Joining Date') return true;
      if (clean === 'Date of Birth (Optional)') return true;
      if (clean === 'Last Transfer Date (Optional)') return true;
      if (clean === 'Province/Region (Optional)') return true;
      if (clean === 'District (Optional)') return true;
      if (clean === 'City/Area (Optional)') return true;
      if (leaveTypes.some((lt) => lt.leaveTypeName === clean || `${lt.leaveTypeName} Quota` === clean)) return true;
      return false;
    };

    const unexpectedCols = headers.filter((h) => h && !isHeaderRecognized(h));
    if (unexpectedCols.length > 0) {
      errors.push({
        row: 1,
        message: `Extra unexpected or obsolete column(s) found: ${unexpectedCols.join(', ')}. Please use the updated sample template.`,
      });
    }

    data.forEach((rowObj) => {
      const rowNum = rowObj._rowNumber;
      const empId = String(rowObj['Employee ID'] || '').trim();
      const empName = String(rowObj['Employee Name'] || '').trim();
      const joinDateRaw = String(rowObj['Employee Joining Date'] || rowObj['Joining Date'] || '').trim();
      const farmRaw = String(rowObj['Farm'] || '').trim();
      const designationRaw = String(rowObj['Designation'] || '').trim();

      if (!empId) {
        errors.push({ row: rowNum, message: 'Employee ID is required.' });
      } else {
        if (seenEmpIdsInFile.has(empId.toLowerCase())) {
          errors.push({ row: rowNum, empId, message: `Duplicate Employee ID "${empId}" inside the Excel file.` });
        } else {
          seenEmpIdsInFile.add(empId.toLowerCase());
        }

        const existsInDb = employees.some((e) => e.employeeId.toLowerCase() === empId.toLowerCase());
        if (existsInDb) {
          errors.push({ row: rowNum, empId, message: `Employee ID "${empId}" already exists in the database.` });
        }
      }

      if (!empName) {
        errors.push({ row: rowNum, empId, message: 'Employee Name is required.' });
      }

      if (!joinDateRaw) {
        errors.push({ row: rowNum, empId, message: 'Employee Joining Date is required.' });
      } else {
        const d = new Date(joinDateRaw);
        if (isNaN(d.getTime())) {
          errors.push({ row: rowNum, empId, message: `Invalid Joining Date "${joinDateRaw}". Use YYYY-MM-DD format.` });
        }
      }

      if (!farmRaw) {
        errors.push({ row: rowNum, empId, message: 'Farm is required.' });
      } else {
        const farmExists = farms.some(
          (f) => f.farmId.toLowerCase() === farmRaw.toLowerCase() || f.farmName.toLowerCase() === farmRaw.toLowerCase()
        );
        if (!farmExists) {
          errors.push({ row: rowNum, empId, message: `Invalid farm "${farmRaw}". Must match an existing Farm ID or Name.` });
        }
      }

      if (!designationRaw) {
        errors.push({ row: rowNum, empId, message: 'Designation is required.' });
      } else {
        const desigExists = designations.some(
          (d) =>
            d.designationId.toLowerCase() === designationRaw.toLowerCase() ||
            d.designationName.toLowerCase() === designationRaw.toLowerCase()
        );
        if (!desigExists) {
          errors.push({ row: rowNum, empId, message: `Invalid designation "${designationRaw}". Must match an existing Designation.` });
        }
      }

      // Validate Optional Date of Birth
      const dobRaw = String(rowObj['Date of Birth'] || rowObj['Date of Birth (Optional)'] || '').trim();
      if (dobRaw) {
        const d = new Date(dobRaw);
        if (isNaN(d.getTime())) {
          errors.push({ row: rowNum, empId, message: `Invalid Date of Birth "${dobRaw}". Use YYYY-MM-DD format.` });
        }
      }

      // Validate Optional Last Transfer Date
      const lastTfRaw = String(rowObj['Last Transfer Date'] || rowObj['Last Transfer Date (Optional)'] || '').trim();
      if (lastTfRaw) {
        const d = new Date(lastTfRaw);
        if (isNaN(d.getTime())) {
          errors.push({ row: rowNum, empId, message: `Invalid Last Transfer Date "${lastTfRaw}". Use YYYY-MM-DD format.` });
        }
      }

      // Validate leave quotas against central rules
      const rowQuotas: { [ltId: string]: number | string } = {};
      leaveTypes.forEach((lt) => {
        const quotaKey = `${lt.leaveTypeName} Quota`;
        const fallbackKey = lt.leaveTypeName;
        const val = rowObj[quotaKey] !== undefined ? rowObj[quotaKey] : rowObj[fallbackKey];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          rowQuotas[lt.leaveTypeId] = val;
        }
      });
      const rowValRes = validateLeaveQuotas(rowQuotas, leaveTypes);
      if (!rowValRes.valid) {
        rowValRes.errors.forEach((err) => {
          errors.push({ row: rowNum, empId, message: err });
        });
      }
    });

    const totalRows = data.length;
    const failedRows = errors.length;
    const validRows = totalRows - failedRows;

    setValidationResults({
      totalRows,
      validRows: Math.max(0, validRows),
      failedRows,
      errors,
      ready: errors.length === 0 && totalRows > 0,
    });
  };

  // 3. File upload handler
  const handleUploadExcelFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadedFileName(file.name);
    setValidationResults(null);
    setParsedData([]);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rawRows = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 });

        if (rawRows.length === 0) {
          setNotification({ type: 'error', text: 'The uploaded file is empty.' });
          return;
        }

        const headers = (rawRows[0] as string[]).map(h => String(h || '').trim());
        const hasId = headers.includes('Employee ID');
        const hasName = headers.includes('Employee Name');
        const hasFarm = headers.includes('Farm');
        const hasDesig = headers.includes('Designation');
        const hasJoin = headers.includes('Employee Joining Date') || headers.includes('Joining Date');

        const missingRequired: string[] = [];
        if (!hasId) missingRequired.push('Employee ID');
        if (!hasName) missingRequired.push('Employee Name');
        if (!hasFarm) missingRequired.push('Farm');
        if (!hasDesig) missingRequired.push('Designation');
        if (!hasJoin) missingRequired.push('Employee Joining Date');
        
        if (missingRequired.length > 0) {
          setNotification({
            type: 'error',
            text: `Missing required column headers: ${missingRequired.join(', ')}`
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
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // 4. Trigger bulk import on OK
  const handleConfirmBulkImport = async () => {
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

    setIsImporting(true);
    setNotification(null);

    try {
      let successCount = 0;
      const now = new Date().toISOString();
      let batch = writeBatch(db);
      let count = 0;

      const commitBatchIfNeeded = async () => {
        if (count >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          count = 0;
        }
      };

      for (const rowObj of parsedData) {
        const empId = String(rowObj['Employee ID'] || '').trim();
        const empName = String(rowObj['Employee Name'] || '').trim();
        const designationRaw = String(rowObj['Designation'] || '').trim();
        const farmRaw = String(rowObj['Farm'] || '').trim();
        const joinDateRaw = String(rowObj['Employee Joining Date'] || rowObj['Joining Date'] || '').trim();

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

        const d = new Date(joinDateRaw);
        const joiningDate = d.toISOString().split('T')[0];

        const dobRaw = rowObj['Date of Birth'] || rowObj['Date of Birth (Optional)'] || '';
        const lastTfRaw = rowObj['Last Transfer Date'] || rowObj['Last Transfer Date (Optional)'] || '';
        const provinceRaw = rowObj['Province/Region'] || rowObj['Province/Region (Optional)'] || '';
        const districtRaw = rowObj['District'] || rowObj['District (Optional)'] || '';
        const cityRaw = rowObj['City/Area'] || rowObj['City/Area (Optional)'] || '';

        const newEmp: Employee = {
          employeeId: empId,
          employeeName: empName,
          designation: designationName,
          farm: farmId,
          joiningDate: joiningDate,
          dateOfBirth: dobRaw ? String(dobRaw).trim() : '',
          lastTransferDate: lastTfRaw ? String(lastTfRaw).trim() : '',
          provinceRegion: provinceRaw ? String(provinceRaw).trim() : '',
          district: districtRaw ? String(districtRaw).trim() : '',
          cityArea: cityRaw ? String(cityRaw).trim() : '',
          employmentStatus: 'Active',
          employeeStatus: 'Present/Active',
          createdDate: now,
          lastUpdated: now,
        };

        const empRef = doc(db, 'Employees', empId);
        batch.set(empRef, newEmp);
        count++;
        await commitBatchIfNeeded();

        leaveTypes.forEach((lt) => {
          const quotaKey = `${lt.leaveTypeName} Quota`;
          const fallbackKey = lt.leaveTypeName;
          const raw = rowObj[quotaKey] !== undefined ? rowObj[quotaKey] : rowObj[fallbackKey];
          let assigned = 0;

          if (lt.quotaType === 'Unlimited') {
            assigned = 999999;
          } else if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
            const parsed = Number(raw);
            assigned = isNaN(parsed) ? 0 : Math.max(0, parsed);
          } else {
            assigned = 0;
          }

          const balRef = doc(db, 'LeaveBalances', `${empId}_${lt.leaveTypeId}`);
          batch.set(balRef, {
            employeeId: empId,
            leaveTypeId: lt.leaveTypeId,
            totalQuota: assigned,
            used: 0,
            remaining: assigned,
          });
          count++;
        });

        await commitBatchIfNeeded();
        successCount++;
      }

      if (count > 0) {
        await batch.commit();
      }

      setNotification({
        type: 'success',
        text: `Bulk Import Completed. Total Rows: ${parsedData.length}, Successfully Imported: ${successCount}, Failed: 0.`
      });

      setParsedData([]);
      setUploadedFileName('');
      setValidationResults(null);
      await loadAllData();
      setActiveSubTab('list');
    } catch (err: any) {
      console.error('Error in bulk import:', err);
      setNotification({ type: 'error', text: 'Bulk import failed: ' + err.message });
    } finally {
      setIsImporting(false);
    }
  };

  // Farm Transfer (Requirement 35: Production Manager only)
  const handleConfirmFarmTransfer = async () => {
    if (!transferringEmployee || !isPM) return;

    if (!transferForm.newFarmId || transferForm.newFarmId === transferringEmployee.farm) {
      setNotification({ type: 'error', text: 'Please select a different destination farm.' });
      return;
    }

    if (!transferForm.transferDate) {
      setNotification({ type: 'error', text: 'Please select a valid Transfer Date.' });
      return;
    }

    try {
      const now = new Date().toISOString();
      const transferId = `TF-${Date.now()}`;

      // 1. Save FarmTransferHistory with selected transferDate
      await setDoc(doc(db, 'FarmTransferHistory', transferId), {
        transferId,
        employeeId: transferringEmployee.employeeId,
        employeeName: transferringEmployee.employeeName,
        previousFarmId: transferringEmployee.farm,
        newFarmId: transferForm.newFarmId,
        previousDesignation: transferringEmployee.designation,
        newDesignation: transferForm.newDesignation || transferringEmployee.designation,
        transferDate: transferForm.transferDate,
        transferRemarks: transferForm.transferRemarks || 'Transferred by Production Manager',
        transferredBy: userProfile?.fullName || 'Production Manager',
        createdDate: now,
      });

      // 2. Update Employee profile farm & designation
      await updateDoc(doc(db, 'Employees', transferringEmployee.employeeId), {
        farm: transferForm.newFarmId,
        designation: transferForm.newDesignation || transferringEmployee.designation,
        lastUpdated: now,
      });

      setNotification({
        type: 'success',
        text: `Employee ${transferringEmployee.employeeId} successfully transferred to Farm ${transferForm.newFarmId} on ${transferForm.transferDate}.`,
      });
      setTransferringEmployee(null);
      await loadAllData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to transfer employee: ' + (err.message || '') });
    }
  };

  // Change Leave Quota (Requirement 18: New quota cannot be less than Used)
  const handleSaveQuotaChanges = async () => {
    if (!quotaTargetEmployee) return;

    // Validate quotas before saving to Firestore
    const valRes = validateLeaveQuotas(quotaChanges, leaveTypes, employeeBalances);
    if (!valRes.valid) {
      setNotification({ type: 'error', text: valRes.error! });
      return;
    }

    try {
      const batch = writeBatch(db);

      for (const lt of leaveTypes) {
        let newQuota = quotaChanges[lt.leaveTypeId];
        if (newQuota === undefined || newQuota === null || String(newQuota).trim() === '') {
          newQuota = 0;
        } else {
          newQuota = Number(newQuota);
        }

        const currentBal = employeeBalances.find((b) => b.leaveTypeId === lt.leaveTypeId);
        const used = currentBal?.used || 0;

        const balRef = doc(db, 'LeaveBalances', `${quotaTargetEmployee.employeeId}_${lt.leaveTypeId}`);
        const total = lt.quotaType === 'Unlimited' ? 999999 : newQuota;
        const remaining = lt.quotaType === 'Unlimited' ? 999999 : total - used;

        batch.set(
          balRef,
          {
            employeeId: quotaTargetEmployee.employeeId,
            leaveTypeId: lt.leaveTypeId,
            totalQuota: total,
            used: used,
            remaining: remaining,
          },
          { merge: true }
        );
      }

      await batch.commit();
      setNotification({ type: 'success', text: `Leave quotas updated for employee ${quotaTargetEmployee.employeeId}.` });
      setQuotaTargetEmployee(null);
      await loadAllData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update leave quota: ' + (err.message || '') });
    }
  };

  // Filtered employees list
  const dobValidationError = Boolean(dobFrom && dobTo && dobFrom > dobTo);
  const transferValidationError = Boolean(transferFrom && transferTo && transferFrom > transferTo);
  const joiningValidationError = Boolean(joiningDateFrom && joiningDateTo && joiningDateFrom > joiningDateTo);

  const filteredEmployees = employees.filter((emp) => {
    // 1. Search Query (Employee ID or Employee Name)
    const matchesSearch =
      !searchQuery.trim() ||
      emp.employeeId.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      emp.employeeName.toLowerCase().includes(searchQuery.trim().toLowerCase());

    // 2. Farm Filter
    const matchesFarm = filterFarm === 'ALL' || emp.farm === filterFarm;

    // 3. Designation Filter
    const matchesDesig = filterDesignation === 'ALL' || emp.designation === filterDesignation;

    // 4. Status Filter
    const matchesStatus = filterStatus === 'ALL' || emp.employeeStatus === filterStatus;

    // 5. Date of Birth Range Filter
    let matchesDob = true;
    if (dobFrom || dobTo) {
      if (dobValidationError) {
        matchesDob = false; // Do not match invalid range
      } else {
        const empDob = emp.dateOfBirth ? String(emp.dateOfBirth).trim().split('T')[0] : '';
        if (!empDob) {
          matchesDob = false; // Empty DOB does not match date range filter
        } else {
          if (dobFrom && empDob < dobFrom) matchesDob = false;
          if (dobTo && empDob > dobTo) matchesDob = false;
        }
      }
    }

    // 6. Transfer Date Range Filter
    let matchesTransfer = true;
    if (transferFrom || transferTo) {
      if (transferValidationError) {
        matchesTransfer = false; // Do not match invalid range
      } else {
        const empTfDate = getEmployeeTransferDate(emp.employeeId, emp.farm);
        if (!empTfDate || empTfDate === '—') {
          matchesTransfer = false; // "—" / No transfer date does not match filter
        } else {
          const cleanTfDate = empTfDate.split('T')[0];
          if (transferFrom && cleanTfDate < transferFrom) matchesTransfer = false;
          if (transferTo && cleanTfDate > transferTo) matchesTransfer = false;
        }
      }
    }

    // 7. Joining Date Filter
    let matchesJoining = true;
    if (joiningDateFrom || joiningDateTo) {
      if (joiningValidationError) {
        matchesJoining = false;
      } else {
        const empJoining = emp.joiningDate ? String(emp.joiningDate).trim().split('T')[0] : '';
        if (!empJoining) {
          matchesJoining = false;
        } else {
          if (joiningDateFrom && empJoining < joiningDateFrom) matchesJoining = false;
          if (joiningDateTo && empJoining > joiningDateTo) matchesJoining = false;
        }
      }
    }

    return (
      matchesSearch &&
      matchesFarm &&
      matchesDesig &&
      matchesStatus &&
      matchesDob &&
      matchesTransfer &&
      matchesJoining
    );
  });

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    filterFarm !== (isPM ? 'ALL' : userFarmId) ||
    filterDesignation !== 'ALL' ||
    filterStatus !== 'ALL' ||
    Boolean(dobFrom) ||
    Boolean(dobTo) ||
    Boolean(transferFrom) ||
    Boolean(transferTo) ||
    Boolean(joiningDateFrom) ||
    Boolean(joiningDateTo);

  // Export Filtered Employees Data Table to Excel
  const handleExportAllEmployeesExcel = () => {
    if (filteredEmployees.length === 0) {
      setNotification({
        type: 'warning',
        text: 'No employee records match the active filters to export.',
      });
      return;
    }

    const exportData = filteredEmployees.map((emp) => {
      const totalService = calculateTotalService(emp.joiningDate);
      const transferDate =
        getEmployeeTransferDate(emp.employeeId, emp.farm) !== '—'
          ? getEmployeeTransferDate(emp.employeeId, emp.farm)
          : emp.lastTransferDate || '—';
      const employmentStatus = emp.employmentStatus || 'Active';

      return {
        'Employee ID': emp.employeeId,
        'Employee Name': emp.employeeName,
        'Farm Name': getFarmDisplayName(emp.farm),
        'Designation': emp.designation,
        'Employee Joining Date': emp.joiningDate || '—',
        'Total Service': totalService,
        'Date of Birth': emp.dateOfBirth || '—',
        'Last Transfer Date': transferDate,
        'Province/Region': emp.provinceRegion || '—',
        'District': emp.district || '—',
        'City/Area': emp.cityArea || '—',
        'Employment Status': employmentStatus,
        'Leave Status': emp.employeeStatus || 'Present/Active',
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const max_widths = Object.keys(exportData[0] || {}).map((key) => {
      let max = key.length;
      exportData.forEach((row: any) => {
        const val = String(row[key] || '');
        if (val.length > max) max = val.length;
      });
      return { wch: Math.min(Math.max(max + 2, 10), 40) };
    });
    worksheet['!cols'] = max_widths;

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Filtered Employees');

    const todayStr = new Date().toISOString().split('T')[0];
    XLSX.writeFile(workbook, `All_Employees_Export_${todayStr}.xlsx`);

    setNotification({
      type: 'success',
      text: `Successfully exported ${filteredEmployees.length} employee record(s) to Excel.`,
    });
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Module Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-600" />
            Employee Management
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage employee profiles, leave quota allocations, farm transfers, and bio records.
          </p>
        </div>

        {/* Action Tabs */}
        {!isGuest && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveSubTab('list')}
              className={`px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                activeSubTab === 'list'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-50'
              }`}
            >
              All Employees
            </button>
            <button
              onClick={() => {
                setActiveSubTab('add');
                setAddStep('info');
              }}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                activeSubTab === 'add'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-50'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add New Employee
            </button>
            <button
              onClick={() => setActiveSubTab('bulk')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                activeSubTab === 'bulk'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 bg-white border border-slate-300 hover:bg-slate-50'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-slate-400" />
              Bulk Import
            </button>
          </div>
        )}
      </div>

      {/* Global Notification Banner */}
      {notification && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between shadow-sm animate-fadeIn text-xs ${
            notification.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
              : notification.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800 font-semibold'
              : 'bg-amber-50 border-amber-200 text-amber-800 font-semibold'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />}
            {notification.type === 'error' && <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />}
            {notification.type === 'warning' && <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />}
            <span>{notification.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUB-VIEW 1: EMPLOYEE LIST */}
      {activeSubTab === 'list' && (
        <div className="space-y-4">
          {/* Comprehensive Filter Panel */}
          <div className="bg-white border border-slate-200 p-4 rounded-2xl space-y-4 shadow-sm">
            {/* Header, Download Excel & Clear Button */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-blue-600" />
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Filter Employees
                </h3>
                {hasActiveFilters && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                    Filters Active
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportAllEmployeesExcel}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition cursor-pointer"
                  title="Export currently filtered employee records to Excel"
                >
                  <Download className="w-3.5 h-3.5 text-white" />
                  Download in Excel
                </button>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 transition cursor-pointer w-fit"
                  >
                    <X className="w-3.5 h-3.5" />
                    Clear Filters
                  </button>
                )}
              </div>
            </div>

            {/* Validation Alerts for Invalid Ranges */}
            {(dobValidationError || transferValidationError || joiningValidationError) && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-xs text-rose-800">
                {dobValidationError && (
                  <p className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                    Invalid Date of Birth range: "Date of Birth From" cannot be after "Date of Birth To".
                  </p>
                )}
                {transferValidationError && (
                  <p className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                    Invalid Transfer Date range: "Transfer Date From" cannot be after "Transfer Date To".
                  </p>
                )}
                {joiningValidationError && (
                  <p className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                    Invalid Joining Date range: "Joining Date From" cannot be after "Joining Date To".
                  </p>
                )}
              </div>
            )}

            {/* Row 1: Basic Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Search */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search ID or Name..."
                  className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              {/* Farm Filter */}
              <div>
                <select
                  value={filterFarm}
                  onChange={(e) => setFilterFarm(e.target.value)}
                  disabled={!isPM}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-60"
                >
                  {isPM && <option value="ALL">All GP Farms</option>}
                  {farms.map((f) => (
                    <option key={f.farmId} value={f.farmId}>
                      {f.farmName} ({f.farmId})
                    </option>
                  ))}
                </select>
              </div>

              {/* Designation Filter */}
              <div>
                <select
                  value={filterDesignation}
                  onChange={(e) => setFilterDesignation(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="ALL">All Designations</option>
                  {allDesignations.map((d) => (
                    <option key={d.designationId} value={d.designationName}>
                      {d.designationName} {d.status === 'Inactive' ? '(Inactive)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Employee Status Filter */}
              <div>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Present/Active">Present/Active</option>
                  <option value="On Leave">On Leave</option>
                  <option value="Overdue">Overdue</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
            </div>

            {/* Row 2: Date Range Filters (DOB, Transfer Date, Joining Date) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
              {/* Date of Birth Range */}
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Date of Birth Range
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">From</label>
                    <input
                      type="date"
                      value={dobFrom}
                      onChange={(e) => setDobFrom(e.target.value)}
                      title="Date of Birth From"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">To</label>
                    <input
                      type="date"
                      value={dobTo}
                      onChange={(e) => setDobTo(e.target.value)}
                      title="Date of Birth To"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* Transfer Date Range */}
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Transfer Date Range
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">From</label>
                    <input
                      type="date"
                      value={transferFrom}
                      onChange={(e) => setTransferFrom(e.target.value)}
                      title="Transfer Date From"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">To</label>
                    <input
                      type="date"
                      value={transferTo}
                      onChange={(e) => setTransferTo(e.target.value)}
                      title="Transfer Date To"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* Joining Date Range */}
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Joining Date Range
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">From</label>
                    <input
                      type="date"
                      value={joiningDateFrom}
                      onChange={(e) => setJoiningDateFrom(e.target.value)}
                      title="Joining Date From"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-xl text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-400 block mb-0.5">To</label>
                    <input
                      type="date"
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

          {/* Table (11 Columns: ID, Name, Farm Name, Designation, Joining Date, Total Service, Date of Birth, Employment Status, Leave Status, Transfer Date, Actions) */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[11px] border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Employee ID</th>
                    <th className="px-4 py-3 font-semibold">Employee Name</th>
                    <th className="px-4 py-3 font-semibold">Farm Name</th>
                    <th className="px-4 py-3 font-semibold">Designation</th>
                    <th className="px-4 py-3 font-semibold">Employee Joining Date</th>
                    <th className="px-4 py-3 font-semibold">Total Service</th>
                    <th className="px-4 py-3 font-semibold">Date of Birth</th>
                    <th className="px-4 py-3 font-semibold">Employment Status</th>
                    <th className="px-4 py-3 font-semibold">Leave Status</th>
                    <th className="px-4 py-3 font-semibold">Transfer Date</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-400">
                        Loading employee records...
                      </td>
                    </tr>
                  ) : filteredEmployees.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-400">
                        No employees found matching the specified filters.
                      </td>
                    </tr>
                  ) : (
                    filteredEmployees.map((emp) => (
                      <tr key={emp.employeeId} className="hover:bg-slate-50/80 transition">
                        {/* 1. Employee ID */}
                        <td className="px-4 py-3 font-mono font-bold text-blue-600">{emp.employeeId}</td>

                        {/* 2. Employee Name */}
                        <td className="px-4 py-3 font-medium text-slate-900">{emp.employeeName}</td>

                        {/* 3. Farm Name */}
                        <td className="px-4 py-3">
                          <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] text-slate-700 font-medium">
                            {getFarmDisplayName(emp.farm)}
                          </span>
                        </td>

                        {/* 4. Designation */}
                        <td className="px-4 py-3 text-slate-600">{emp.designation}</td>

                        {/* 5. Employee Joining Date */}
                        <td className="px-4 py-3 text-slate-600 font-mono text-[11px]">{emp.joiningDate || '—'}</td>

                        {/* 6. Total Service (Dynamic Years, Months, Days) */}
                        <td className="px-4 py-3 text-slate-800 font-medium text-[11px] whitespace-nowrap">
                          {calculateTotalService(emp.joiningDate)}
                        </td>

                        {/* 7. Date of Birth */}
                        <td className="px-4 py-3 text-slate-600 font-mono text-[11px]">{emp.dateOfBirth || '—'}</td>

                        {/* 8. Employment Status (Overall Record Status) */}
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                              (emp.employmentStatus || 'Active') === 'Active'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : 'bg-slate-100 border-slate-300 text-slate-600'
                            }`}
                          >
                            {emp.employmentStatus || 'Active'}
                          </span>
                        </td>

                        {/* 10. Leave Status (Duty/Leave Status) */}
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                              emp.employeeStatus === 'Present/Active'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : emp.employeeStatus === 'On Leave'
                                ? 'bg-amber-50 border-amber-200 text-amber-700'
                                : emp.employeeStatus === 'Overdue'
                                ? 'bg-rose-50 border-rose-200 text-rose-700'
                                : 'bg-slate-100 border-slate-200 text-slate-600'
                            }`}
                          >
                            {emp.employeeStatus}
                          </span>
                        </td>

                        {/* 11. Transfer Date (Read-Only) */}
                        <td className="px-4 py-3 text-slate-600 font-mono text-[11px] font-medium">
                          {getEmployeeTransferDate(emp.employeeId, emp.farm)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* View Details */}
                            <button
                              onClick={() => openEmployeeDetails(emp)}
                              title="View Details"
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>

                            {/* Edit Profile */}
                            {!isGuest && (
                              <button
                                onClick={() => {
                                  setEditingEmployee(emp);
                                  setEditForm({
                                    employeeName: emp.employeeName || '',
                                    designation: emp.designation || '',
                                    joiningDate: emp.joiningDate || '',
                                    dateOfBirth: emp.dateOfBirth || '',
                                    lastTransferDate: emp.lastTransferDate || '',
                                    provinceRegion: emp.provinceRegion || '',
                                    district: emp.district || '',
                                    cityArea: emp.cityArea || '',
                                    employmentStatus: emp.employmentStatus || 'Active',
                                  });
                                }}
                                title="Edit Profile"
                                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 transition cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* Change Leave Quota */}
                            {!isGuest && (
                              <button
                                onClick={async () => {
                                  setQuotaTargetEmployee(emp);
                                  const balQuery = query(
                                    collection(db, 'LeaveBalances'),
                                    where('employeeId', '==', emp.employeeId)
                                  );
                                  const balSnap = await getDocs(balQuery);
                                  const bals = balSnap.docs.map((d) => d.data() as LeaveBalance);
                                  setEmployeeBalances(bals);
                                  const initQ: { [key: string]: number } = {};
                                  bals.forEach((b) => {
                                    initQ[b.leaveTypeId] = b.totalQuota;
                                  });
                                  setQuotaChanges(initQ);
                                }}
                                title="Change Leave Quota"
                                className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-600 transition cursor-pointer"
                              >
                                <Coins className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* Farm Transfer (PM Only) */}
                            {isPM && (
                              <button
                                onClick={() => {
                                  setTransferringEmployee(emp);
                                  setTransferForm({
                                    newFarmId: '',
                                    newDesignation: emp.designation,
                                    transferDate: new Date().toISOString().split('T')[0],
                                    transferRemarks: '',
                                  });
                                }}
                                title="Farm Transfer"
                                className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-600 transition cursor-pointer"
                              >
                                <ArrowRightLeft className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* Delete Employee (PM, Farm Manager, Office Clerk) */}
                            {!isGuest && (
                              <button
                                onClick={() => {
                                  setEmployeeToDelete(emp);
                                  setConfirmDeleteIdInput('');
                                }}
                                title="Delete Employee"
                                className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
              <span>Showing {filteredEmployees.length} of {employees.length} employees</span>
              <span>K&N's GP Poultry Farm Record System</span>
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: ADD NEW EMPLOYEE WORKFLOW */}
      {activeSubTab === 'add' && !isGuest && (
        <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
          {/* Stepper Header */}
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
                  addStep === 'quota' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
                }`}
              >
                2
              </span>
              <span className={`text-xs font-semibold ${addStep === 'quota' ? 'text-slate-900' : 'text-slate-400'}`}>
                Leave Quota Assignment
              </span>
            </div>
            <span className="text-slate-300">→</span>
            <div className="flex items-center gap-3">
              <span
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                  addStep === 'review' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
                }`}
              >
                3
              </span>
              <span className={`text-xs font-semibold ${addStep === 'review' ? 'text-slate-900' : 'text-slate-400'}`}>
                Review & Confirm
              </span>
            </div>
          </div>

          {/* STEP 1: EMPLOYEE INFORMATION (Exact 10-field order) */}
          {addStep === 'info' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-500 leading-relaxed">
                Step 1: Enter employee information. Fields 1 to 5 are required; Date of Birth, Last Transfer Date, Province/Region, District, and City/Area are optional. Employee status starts automatically as{' '}
                <span className="text-emerald-600 font-semibold">Present/Active</span>.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 1. Employee ID — Required */}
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
                  <p className="text-[10px] text-slate-400 mt-1">Unique, manually entered, permanent ID.</p>
                </div>

                {/* 2. Employee Name — Required */}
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

                {/* 3. Farm — Required */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    3. Farm <span className="text-rose-500">*</span>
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

                {/* 4. Designation — Required */}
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

                {/* 5. Employee Joining Date — Required */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    5. Employee Joining Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={addForm.joiningDate}
                    onChange={(e) => setAddForm({ ...addForm, joiningDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Official regular joining date.</p>
                </div>

                {/* 6. Date of Birth — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    6. Date of Birth <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="date"
                    value={addForm.dateOfBirth}
                    onChange={(e) => setAddForm({ ...addForm, dateOfBirth: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Optional. Can be entered or updated later.</p>
                </div>

                {/* 7. Last Transfer Date — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    7. Last Transfer Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="date"
                    value={addForm.lastTransferDate}
                    onChange={(e) => setAddForm({ ...addForm, lastTransferDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Optional. Date of most recent transfer if applicable.</p>
                </div>

                {/* 8. Province/Region — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    8. Province/Region <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addForm.provinceRegion}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, provinceRegion: e.target.value })}
                    placeholder="e.g. Punjab, Sindh, KPK, Balochistan"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Optional province or administrative region.</p>
                </div>

                {/* 9. District — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    9. District <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addForm.district}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, district: e.target.value })}
                    placeholder="e.g. Rawalpindi, Lahore, Abbottabad"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Optional district.</p>
                </div>

                {/* 10. City/Area — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    10. City/Area <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addForm.cityArea}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, cityArea: e.target.value })}
                    placeholder="e.g. Gujar Khan, Taxila, Chakwal"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Optional city or local area name.</p>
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
                    if (
                      !addForm.employeeId.trim() ||
                      !addForm.employeeName.trim() ||
                      !addForm.farm ||
                      !addForm.designation ||
                      !addForm.joiningDate
                    ) {
                      setNotification({ type: 'error', text: 'Please fill all 5 required employee fields: Employee ID, Employee Name, Farm, Designation, and Employee Joining Date.' });
                      return;
                    }
                    setAddStep('quota');
                  }}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
                >
                  Next: Assign Leave Quotas →
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: LEAVE CODE ASSIGNMENT (Category-wise organization: 4 separate cards) */}
          {addStep === 'quota' && (() => {
            const isCardCategory = (lt: LeaveType) =>
              lt.category === 'Card Leaves' || lt.category?.toLowerCase().includes('card');

            const isMonthlyCategory = (lt: LeaveType) =>
              lt.category === 'Monthly Off Leaves' ||
              lt.category?.toLowerCase().includes('monthly') ||
              lt.leaveTypeName.toLowerCase().includes('off');

            const isGazettedCategory = (lt: LeaveType) =>
              (lt.category === 'Gazetted Leaves' || lt.category?.toLowerCase().includes('gazetted')) &&
              !isMonthlyCategory(lt);

            const isEidCategory = (lt: LeaveType) =>
              lt.category === 'Eid Leaves' || lt.category?.toLowerCase().includes('eid');

            const cardLeavesList = leaveTypes.filter((lt) => isCardCategory(lt));
            const monthlyOffLeavesList = leaveTypes.filter((lt) => !isCardCategory(lt) && isMonthlyCategory(lt));
            const gazettedLeavesList = leaveTypes.filter(
              (lt) => !isCardCategory(lt) && !isMonthlyCategory(lt) && isGazettedCategory(lt)
            );
            const eidLeavesList = leaveTypes.filter(
              (lt) => !isCardCategory(lt) && !isMonthlyCategory(lt) && !isGazettedCategory(lt) && isEidCategory(lt)
            );
            const otherLeavesList = leaveTypes.filter(
              (lt) =>
                !isCardCategory(lt) &&
                !isMonthlyCategory(lt) &&
                !isGazettedCategory(lt) &&
                !isEidCategory(lt)
            );

            const renderLeaveTypeInput = (lt: LeaveType) => {
              const isInvalid = invalidQuotaFields.includes(lt.leaveTypeId);
              const maxLimit = lt.totalQuota !== undefined && lt.totalQuota !== null ? lt.totalQuota : lt.defaultQuota;

              return (
                <div
                  key={lt.leaveTypeId}
                  className={`p-3 bg-white rounded-xl border transition flex items-center justify-between gap-3 ${
                    isInvalid
                      ? 'border-rose-300 bg-rose-50/40 ring-1 ring-rose-400'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className={`text-xs font-semibold truncate ${isInvalid ? 'text-rose-900 font-bold' : 'text-slate-900'}`}>
                        {lt.leaveTypeName}
                      </p>
                      {lt.leaveCode && lt.leaveCode !== lt.leaveTypeName && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">
                          {lt.leaveCode}
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      {lt.quotaType === 'Unlimited' ? (
                        <span className="text-emerald-600 font-medium">Unlimited Quota</span>
                      ) : maxLimit !== undefined && maxLimit !== null && maxLimit >= 0 ? (
                        <span>Default / Max Limit: <strong className="text-slate-700">{maxLimit} d</strong></span>
                      ) : (
                        <span>Standard Quota</span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    {lt.quotaType === 'Unlimited' ? (
                      <span className="text-xs font-semibold text-emerald-700 px-3 py-1 bg-emerald-50 border border-emerald-200 rounded-lg whitespace-nowrap">
                        Unlimited (LWP)
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <label className="text-[11px] text-slate-500 font-medium">Quota:</label>
                        <input
                          type="number"
                          min="0"
                          value={quotasToAssign[lt.leaveTypeId] !== undefined ? quotasToAssign[lt.leaveTypeId] : ''}
                          placeholder="0"
                          onFocus={selectOnFocus}
                          onChange={(e) => {
                            const val = e.target.value === '' ? ('' as any) : parseInt(e.target.value);
                            setQuotasToAssign({
                              ...quotasToAssign,
                              [lt.leaveTypeId]: val,
                            });
                            if (isInvalid) {
                              const updatedInvalid = invalidQuotaFields.filter((id) => id !== lt.leaveTypeId);
                              setInvalidQuotaFields(updatedInvalid);
                              if (updatedInvalid.length === 0) setQuotaValidationErrors([]);
                            }
                          }}
                          className={`w-20 px-2.5 py-1.5 bg-white border rounded-lg text-xs text-right font-medium focus:outline-none transition ${
                            isInvalid
                              ? 'border-rose-500 bg-rose-50/70 text-rose-900 ring-2 ring-rose-500/20 font-bold'
                              : 'border-slate-300 text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'
                          }`}
                        />
                        <span className="text-[11px] text-slate-500">Days</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            };

            return (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Step 2: Leave Code Assignment</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Assign initial leave quotas for this employee. Leave types and rules are synchronized dynamically from the centralized Leave Types module.
                  </p>
                </div>

                {/* Multi-error alert panel in Step 2 */}
                {quotaValidationErrors.length > 0 && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-1.5 text-xs text-rose-800 animate-fadeIn">
                    <div className="flex items-center justify-between font-bold text-rose-900 pb-1 border-b border-rose-200/60">
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                        Validation Errors ({quotaValidationErrors.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setQuotaValidationErrors([]);
                          setInvalidQuotaFields([]);
                        }}
                        className="text-rose-500 hover:text-rose-800 text-[11px] font-semibold cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                    <ul className="list-disc list-inside space-y-1 pt-1 text-[11px]">
                      {quotaValidationErrors.map((err, idx) => (
                        <li key={idx} className="leading-snug">
                          {err}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* CATEGORY 1: Card Leaves */}
                <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/40 shadow-xs">
                  <div className="bg-slate-100/80 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-600"></span>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Card Leaves</h4>
                    </div>
                    <span className="text-[11px] text-slate-500 font-medium">
                      {cardLeavesList.length} leave type{cardLeavesList.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="p-3">
                    {cardLeavesList.length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-2 text-center">No active Card Leaves configured.</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {cardLeavesList.map(renderLeaveTypeInput)}
                      </div>
                    )}
                  </div>
                </div>

                {/* CATEGORY 2: Monthly Off */}
                <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/40 shadow-xs">
                  <div className="bg-slate-100/80 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-600"></span>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Monthly Off</h4>
                    </div>
                    <span className="text-[11px] text-slate-500 font-medium">
                      {monthlyOffLeavesList.length} leave type{monthlyOffLeavesList.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="p-3">
                    {monthlyOffLeavesList.length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-2 text-center">No active Monthly Off leaves configured.</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {monthlyOffLeavesList.map(renderLeaveTypeInput)}
                      </div>
                    )}
                  </div>
                </div>

                {/* CATEGORY 3: Gazetted Leaves */}
                <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/40 shadow-xs">
                  <div className="bg-slate-100/80 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-600"></span>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Gazetted Leaves</h4>
                    </div>
                    <span className="text-[11px] text-slate-500 font-medium">
                      {gazettedLeavesList.length} leave type{gazettedLeavesList.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="p-3">
                    {gazettedLeavesList.length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-2 text-center">No active Gazetted Leaves configured.</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {gazettedLeavesList.map(renderLeaveTypeInput)}
                      </div>
                    )}
                  </div>
                </div>

                {/* CATEGORY 4: Eid Leaves */}
                <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/40 shadow-xs">
                  <div className="bg-slate-100/80 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-purple-600"></span>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Eid Leaves</h4>
                    </div>
                    <span className="text-[11px] text-slate-500 font-medium">
                      {eidLeavesList.length} leave type{eidLeavesList.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="p-3">
                    {eidLeavesList.length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-2 text-center">No active Eid Leaves configured.</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {eidLeavesList.map(renderLeaveTypeInput)}
                      </div>
                    )}
                  </div>
                </div>

                {/* Additional / Custom Category if configured in centralized Leave Types */}
                {otherLeavesList.length > 0 && (
                  <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/40 shadow-xs">
                    <div className="bg-slate-100/80 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-600"></span>
                        <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Other Leaves</h4>
                      </div>
                      <span className="text-[11px] text-slate-500 font-medium">
                        {otherLeavesList.length} leave type{otherLeavesList.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="p-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {otherLeavesList.map(renderLeaveTypeInput)}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex justify-between items-center pt-4 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setAddStep('info')}
                    className="px-4 py-2 rounded-xl text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    ← Back to Bio Details
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const valRes = validateLeaveQuotas(quotasToAssign, leaveTypes);
                      if (!valRes.valid) {
                        setQuotaValidationErrors(valRes.errors);
                        setInvalidQuotaFields(valRes.invalidFieldIds);
                        setNotification({ type: 'error', text: valRes.error! });
                        return;
                      }
                      setQuotaValidationErrors([]);
                      setInvalidQuotaFields([]);
                      setAddStep('review');
                    }}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
                  >
                    Review Details & Confirm →
                  </button>
                </div>
              </div>
            );
          })()}

          {/* STEP 3: REVIEW & CONFIRM */}
          {addStep === 'review' && (() => {
            const getAssignedQuotaVal = (lt: LeaveType) => {
              const rawVal = quotasToAssign[lt.leaveTypeId];
              if (lt.quotaType === 'Unlimited') {
                return rawVal === 0 ? 0 : 999999;
              }
              if (rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '') {
                const parsed = Number(rawVal);
                return isNaN(parsed) ? 0 : Math.max(0, parsed);
              }
              return 0;
            };

            const isCardCategory = (lt: LeaveType) =>
              lt.category === 'Card Leaves' || lt.category?.toLowerCase().includes('card');

            const isMonthlyCategory = (lt: LeaveType) =>
              lt.category === 'Monthly Off Leaves' ||
              lt.category?.toLowerCase().includes('monthly') ||
              lt.leaveTypeName.toLowerCase().includes('off');

            const isGazettedCategory = (lt: LeaveType) =>
              (lt.category === 'Gazetted Leaves' || lt.category?.toLowerCase().includes('gazetted')) &&
              !isMonthlyCategory(lt);

            const isEidCategory = (lt: LeaveType) =>
              lt.category === 'Eid Leaves' || lt.category?.toLowerCase().includes('eid');

            // Zero Leave Quotas Rule: If quota has value 0, do NOT display it
            const positiveItems = leaveTypes
              .map((lt) => ({ lt, val: getAssignedQuotaVal(lt) }))
              .filter((item) => item.val > 0);

            const cardLeavesPos = positiveItems.filter(({ lt }) => isCardCategory(lt));
            const monthlyOffPos = positiveItems.filter(({ lt }) => !isCardCategory(lt) && isMonthlyCategory(lt));
            const gazettedPos = positiveItems.filter(
              ({ lt }) => !isCardCategory(lt) && !isMonthlyCategory(lt) && isGazettedCategory(lt)
            );
            const eidPos = positiveItems.filter(
              ({ lt }) => !isCardCategory(lt) && !isMonthlyCategory(lt) && !isGazettedCategory(lt) && isEidCategory(lt)
            );
            const otherPos = positiveItems.filter(
              ({ lt }) =>
                !isCardCategory(lt) &&
                !isMonthlyCategory(lt) &&
                !isGazettedCategory(lt) &&
                !isEidCategory(lt)
            );

            return (
              <div className="space-y-4">
                {/* Employee Information Summary (Required fields always shown; Empty optional fields omitted) */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <h3 className="text-xs font-bold text-blue-700 uppercase tracking-wider">
                    Employee Information Summary
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
                    {/* 1. Employee ID — Required */}
                    <div>
                      <span className="text-slate-500">1. Employee ID:</span>
                      <p className="font-mono font-bold text-slate-900">{addForm.employeeId}</p>
                    </div>

                    {/* 2. Employee Name — Required */}
                    <div>
                      <span className="text-slate-500">2. Employee Name:</span>
                      <p className="font-semibold text-slate-900">{addForm.employeeName}</p>
                    </div>

                    {/* 3. Farm — Required */}
                    <div>
                      <span className="text-slate-500">3. Farm:</span>
                      <p className="text-slate-800 font-medium">
                        {getFarmDisplayName(addForm.farm)} ({addForm.farm})
                      </p>
                    </div>

                    {/* 4. Designation — Required */}
                    <div>
                      <span className="text-slate-500">4. Designation:</span>
                      <p className="text-slate-800 font-medium">{addForm.designation}</p>
                    </div>

                    {/* 5. Employee Joining Date — Required */}
                    <div>
                      <span className="text-slate-500">5. Employee Joining Date:</span>
                      <p className="text-slate-800 font-medium">{addForm.joiningDate}</p>
                    </div>

                    {/* 6. Date of Birth — Optional (Omit if empty) */}
                    {addForm.dateOfBirth && addForm.dateOfBirth.trim() !== '' && (
                      <div>
                        <span className="text-slate-500">6. Date of Birth:</span>
                        <p className="text-slate-800">{addForm.dateOfBirth}</p>
                      </div>
                    )}

                    {/* 7. Last Transfer Date — Optional (Omit if empty) */}
                    {addForm.lastTransferDate && addForm.lastTransferDate.trim() !== '' && (
                      <div>
                        <span className="text-slate-500">7. Last Transfer Date:</span>
                        <p className="text-slate-800">{addForm.lastTransferDate}</p>
                      </div>
                    )}

                    {/* 8. Province/Region — Optional (Omit if empty) */}
                    {addForm.provinceRegion && addForm.provinceRegion.trim() !== '' && (
                      <div>
                        <span className="text-slate-500">8. Province/Region:</span>
                        <p className="text-slate-800">{addForm.provinceRegion}</p>
                      </div>
                    )}

                    {/* 9. District — Optional (Omit if empty) */}
                    {addForm.district && addForm.district.trim() !== '' && (
                      <div>
                        <span className="text-slate-500">9. District:</span>
                        <p className="text-slate-800">{addForm.district}</p>
                      </div>
                    )}

                    {/* 10. City/Area — Optional (Omit if empty) */}
                    {addForm.cityArea && addForm.cityArea.trim() !== '' && (
                      <div>
                        <span className="text-slate-500">10. City/Area:</span>
                        <p className="text-slate-800">{addForm.cityArea}</p>
                      </div>
                    )}

                    <div>
                      <span className="text-slate-500">Initial Status:</span>
                      <p className="text-emerald-600 font-semibold">Present/Active</p>
                    </div>
                  </div>
                </div>

                {/* ASSIGNED LEAVE QUOTAS SUMMARY (Only non-zero quotas displayed) */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-blue-700 uppercase tracking-wider">
                      Assigned Leave Quotas Summary
                    </h3>
                    <span className="text-[11px] text-slate-500 font-medium">
                      {positiveItems.length === 0 ? 'No positive quotas assigned' : `${positiveItems.length} non-zero assignment(s)`}
                    </span>
                  </div>

                  {positiveItems.length === 0 ? (
                    <div className="p-3 bg-white border border-slate-200 rounded-lg text-center text-slate-500 text-xs italic">
                      No positive leave quotas assigned. All unassigned leave quotas will be stored as numeric 0.
                    </div>
                  ) : (
                    <div className="space-y-3 text-xs">
                      {cardLeavesPos.length > 0 && (
                        <div className="bg-white p-3 rounded-lg border border-slate-200">
                          <p className="text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-2 border-b border-slate-100 pb-1">
                            Card Leaves
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {cardLeavesPos.map(({ lt, val }) => (
                              <div key={lt.leaveTypeId} className="p-2 bg-slate-50 rounded border border-slate-200">
                                <span className="text-[10px] text-slate-500 block truncate">{lt.leaveTypeName}</span>
                                <span className="font-bold text-slate-900">
                                  {lt.quotaType === 'Unlimited' ? 'Unlimited' : `${val} d`}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {monthlyOffPos.length > 0 && (
                        <div className="bg-white p-3 rounded-lg border border-slate-200">
                          <p className="text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-2 border-b border-slate-100 pb-1">
                            Monthly Off
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {monthlyOffPos.map(({ lt, val }) => (
                              <div key={lt.leaveTypeId} className="p-2 bg-slate-50 rounded border border-slate-200 flex justify-between items-center">
                                <span className="text-slate-700 font-medium truncate">{lt.leaveTypeName}:</span>
                                <span className="font-bold text-blue-700 ml-1">{val}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {gazettedPos.length > 0 && (
                        <div className="bg-white p-3 rounded-lg border border-slate-200">
                          <p className="text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-2 border-b border-slate-100 pb-1">
                            Gazetted Leaves
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                            {gazettedPos.map(({ lt, val }) => (
                              <div key={lt.leaveTypeId} className="p-2 bg-slate-50 rounded border border-slate-200 flex justify-between items-center">
                                <span className="text-slate-700 font-medium text-[11px] truncate">{lt.leaveTypeName}:</span>
                                <span className="font-bold text-blue-700 ml-1">{val}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {eidPos.length > 0 && (
                        <div className="bg-white p-3 rounded-lg border border-slate-200">
                          <p className="text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-2 border-b border-slate-100 pb-1">
                            Eid Leaves
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                            {eidPos.map(({ lt, val }) => (
                              <div key={lt.leaveTypeId} className="p-2 bg-slate-50 rounded border border-slate-200 flex justify-between items-center">
                                <span className="text-slate-700 font-medium text-[11px] truncate">{lt.leaveTypeName}:</span>
                                <span className="font-bold text-blue-700 ml-1">{val}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {otherPos.length > 0 && (
                        <div className="bg-white p-3 rounded-lg border border-slate-200">
                          <p className="text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-2 border-b border-slate-100 pb-1">
                            Other Leaves
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {otherPos.map(({ lt, val }) => (
                              <div key={lt.leaveTypeId} className="p-2 bg-slate-50 rounded border border-slate-200 flex justify-between items-center">
                                <span className="text-slate-700 font-medium text-[11px] truncate">{lt.leaveTypeName}:</span>
                                <span className="font-bold text-blue-700 ml-1">{val}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex justify-between items-center pt-4 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setAddStep('quota')}
                    className="px-4 py-2 rounded-xl text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    ← Back to Quota Assignment
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateEmployee}
                    className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
                  >
                    Confirm & Create Employee Record
                  </button>
                </div>
              </div>
            );
          })()}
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
                Download a dynamically synchronized sample template, fill details, and upload.
              </p>
            </div>
          </div>

          {/* Action Buttons in exact sequence */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={handleDownloadSampleFile}
              className="px-4 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-semibold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Download Sample File
            </button>

            <button
              type="button"
              onClick={() => document.getElementById('bulkExcelFileInput')?.click()}
              className="px-4 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-semibold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Upload Sample File
            </button>

            <button
              type="button"
              disabled={!validationResults || validationResults.failedRows > 0 || isImporting}
              onClick={handleConfirmBulkImport}
              className={`px-4 py-2.5 font-semibold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 ${
                validationResults && validationResults.failedRows === 0 && !isImporting
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              }`}
            >
              {isImporting ? 'Importing...' : 'OK'}
            </button>
          </div>

          {/* Hidden File Input */}
          <input
            type="file"
            id="bulkExcelFileInput"
            accept=".xlsx"
            className="hidden"
            onChange={handleUploadExcelFile}
          />

          {/* Upload Status Area */}
          {uploadedFileName && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <div>
                  <span className="text-slate-500 font-medium">Uploaded File:</span>{' '}
                  <span className="font-mono font-bold text-slate-900">{uploadedFileName}</span>
                </div>
                {validationResults && (
                  <div>
                    <span className="text-slate-500 font-medium">Validation Status:</span>{' '}
                    <span
                      className={`font-semibold ${
                        validationResults.failedRows > 0 ? 'text-rose-600' : 'text-emerald-600'
                      }`}
                    >
                      {validationResults.failedRows > 0 ? 'Error / Ready to fix' : 'Ready to Import'}
                    </span>
                  </div>
                )}
              </div>

              {validationResults && (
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

                  {validationResults.errors.length > 0 && (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto border border-rose-200 bg-rose-50/50 p-3 rounded-lg text-rose-950 font-medium">
                      <p className="text-[11px] font-bold text-rose-950 border-b border-rose-200 pb-1 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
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
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: VIEW EMPLOYEE DETAILS (6 Authoritative Tabs: Profile, Leave Balance, Leave History, Active Leave-Return, Extensions, Transfer History) */}
      {selectedEmployee && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <span className="font-mono text-blue-600">{selectedEmployee.employeeId}</span>
                  <span>-</span>
                  <span>{selectedEmployee.employeeName}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedEmployee.designation} · Farm {selectedEmployee.farm} · Status:{' '}
                  <span className="font-semibold text-emerald-600">{selectedEmployee.employeeStatus}</span>
                </p>
              </div>
              <button
                onClick={() => setSelectedEmployee(null)}
                className="p-1.5 rounded-lg bg-slate-200 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 6 Authoritative Tabs per Requirement 8 */}
            <div className="flex border-b border-slate-200 bg-slate-50/50 overflow-x-auto px-4">
              {[
                { id: 'profile', label: '1. Profile' },
                { id: 'balances', label: '2. Leave Balance' },
                { id: 'records', label: '3. Leave History' },
                { id: 'closures', label: '4. Active Leave-Return' },
                { id: 'extensions', label: '5. Extensions' },
                { id: 'transfers', label: '6. Transfer History' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setDetailTab(tab.id as any)}
                  className={`px-4 py-3 text-xs font-semibold whitespace-nowrap border-b-2 transition cursor-pointer ${
                    detailTab === tab.id
                      ? 'border-blue-600 text-blue-600 bg-white'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Modal Tab Content */}
            <div className="p-6 overflow-y-auto flex-1 text-xs text-slate-700">
              {/* Tab 1: Profile */}
              {detailTab === 'profile' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                    <div>
                      <span className="text-slate-500 block">1. Employee ID:</span>
                      <span className="font-mono font-bold text-blue-600 text-sm">{selectedEmployee.employeeId}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">2. Employee Name:</span>
                      <span className="font-semibold text-slate-900 text-sm">{selectedEmployee.employeeName}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">3. Farm:</span>
                      <span className="text-slate-800 font-medium">{getFarmDisplayName(selectedEmployee.farm)} ({selectedEmployee.farm})</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">4. Designation:</span>
                      <span className="text-slate-800 font-medium">{selectedEmployee.designation}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">5. Joining Date:</span>
                      <span className="text-slate-800 font-medium">{selectedEmployee.joiningDate}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">6. Date of Birth:</span>
                      <span className="text-slate-800">{selectedEmployee.dateOfBirth || <span className="text-slate-400 italic">Not Specified</span>}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">7. Last Transfer Date:</span>
                      <span className="text-slate-800 font-medium">
                        {getEmployeeTransferDate(selectedEmployee.employeeId, selectedEmployee.farm) !== '—'
                          ? getEmployeeTransferDate(selectedEmployee.employeeId, selectedEmployee.farm)
                          : (selectedEmployee.lastTransferDate || <span className="text-slate-400 italic">—</span>)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">8. Province/Region:</span>
                      <span className="text-slate-800">{selectedEmployee.provinceRegion || <span className="text-slate-400 italic">Not Specified</span>}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">9. District:</span>
                      <span className="text-slate-800">{selectedEmployee.district || <span className="text-slate-400 italic">Not Specified</span>}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">10. City/Area:</span>
                      <span className="text-slate-800">{selectedEmployee.cityArea || <span className="text-slate-400 italic">Not Specified</span>}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Total Service:</span>
                      <span className="font-semibold text-blue-700">{calculateTotalService(selectedEmployee.joiningDate)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Employment Status:</span>
                      <span className={`font-bold ${(selectedEmployee.employmentStatus || 'Active') === 'Active' ? 'text-emerald-600' : 'text-slate-600'}`}>
                        {selectedEmployee.employmentStatus || 'Active'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Leave Status:</span>
                      <span className="font-bold text-emerald-600">{selectedEmployee.employeeStatus}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 2: Leave Balance */}
              {detailTab === 'balances' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {employeeBalances.map((b) => {
                      const lt = leaveTypes.find((l) => l.leaveTypeId === b.leaveTypeId);
                      const isUnlimited = lt?.quotaType === 'Unlimited';
                      return (
                        <div key={b.leaveTypeId} className="p-3 bg-white border border-slate-200 rounded-xl shadow-sm">
                          <div className="flex justify-between items-start">
                            <span className="font-semibold text-slate-900">{lt?.leaveTypeName || b.leaveTypeId}</span>
                            <span className="text-[10px] text-slate-500">{lt?.category}</span>
                          </div>
                          <div className="mt-2 flex items-center justify-between text-[11px] pt-1 border-t border-slate-100">
                            <span className="text-slate-500">Total: {isUnlimited ? '∞' : b.totalQuota}</span>
                            <span className="text-amber-600 font-medium">Used: {b.used}</span>
                            <span className="font-bold text-emerald-600">Rem: {isUnlimited ? '∞' : b.remaining}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {employeeBalances.length === 0 && (
                    <p className="text-center text-slate-400 py-6">No leave balance records configured.</p>
                  )}
                </div>
              )}

              {/* Tab 3: Leave History */}
              {detailTab === 'records' && (
                <div className="space-y-2">
                  {employeeRecords.map((r) => (
                    <div key={r.leaveId} className="p-3 bg-white border border-slate-200 rounded-xl space-y-1 shadow-sm">
                      <div className="flex justify-between items-center">
                        <span className="font-mono font-bold text-blue-600">{r.leaveId}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700">
                          {r.status}
                        </span>
                      </div>
                      <p className="text-slate-700">
                        From: <span className="font-semibold text-slate-900">{r.leaveStartDate}</span> → Expected Return:{' '}
                        <span className="font-semibold text-slate-900">{r.expectedReturnDate}</span> ({r.totalLeaveDays} calendar days)
                      </p>
                      <div className="pt-2">
                        <LeaveBreakdownTable
                          selectedLeaveTypes={r.selectedLeaveTypes}
                          extensions={employeeExtensions.filter((e) => e.leaveId === r.leaveId)}
                          leaveTypes={leaveTypes}
                          employeeBalances={employeeBalances}
                        />
                      </div>
                    </div>
                  ))}
                  {employeeRecords.length === 0 && (
                    <p className="text-center text-slate-400 py-6">No historical leave records found.</p>
                  )}
                </div>
              )}

              {/* Tab 4: Active Leave-Return */}
              {detailTab === 'closures' && (
                <div className="space-y-2">
                  {employeeClosures.map((c) => (
                    <div key={c.returnId} className="p-3 bg-white border border-slate-200 rounded-xl shadow-sm">
                      <div className="flex justify-between">
                        <span className="font-mono font-bold text-emerald-600">{c.returnId}</span>
                        <span className="font-semibold text-slate-700">Status: {c.returnStatus}</span>
                      </div>
                      <p className="text-slate-600 mt-1">
                        Actual Return Date: <span className="text-slate-900 font-semibold">{c.actualReturnDate}</span> |
                        Overdue: {c.overdueDays} days | Restored: {c.unusedDaysRestored} days
                      </p>
                    </div>
                  ))}
                  {employeeClosures.length === 0 && (
                    <p className="text-center text-slate-400 py-6">No return/closure records logged.</p>
                  )}
                </div>
              )}

              {/* Tab 5: Extensions */}
              {detailTab === 'extensions' && (
                <div className="space-y-2">
                  {employeeExtensions.map((ext) => (
                    <div key={ext.extensionId} className="p-3 bg-white border border-slate-200 rounded-xl shadow-sm">
                      <div className="flex justify-between">
                        <span className="font-mono font-bold text-amber-600">{ext.extensionId}</span>
                        <span className="font-semibold text-slate-800">+{ext.extensionDays} Extension Days</span>
                      </div>
                      <p className="text-slate-600 mt-1">
                        Prev Return: {ext.previousExpectedReturnDate} → New Return: {ext.newExpectedReturnDate}
                      </p>
                      {ext.extensionRemarks && (
                        <p className="text-[11px] text-slate-500 italic mt-0.5">Remarks: {ext.extensionRemarks}</p>
                      )}
                    </div>
                  ))}
                  {employeeExtensions.length === 0 && (
                    <p className="text-center text-slate-400 py-6">No leave extension records found.</p>
                  )}
                </div>
              )}

              {/* Tab 6: Transfer History */}
              {detailTab === 'transfers' && (
                <div className="space-y-2">
                  {employeeTransfers.map((tf) => (
                    <div key={tf.transferId} className="p-3 bg-white border border-slate-200 rounded-xl shadow-sm">
                      <div className="flex justify-between">
                        <span className="font-mono text-slate-500">{tf.transferId}</span>
                        <span className="text-slate-400">{tf.transferDate}</span>
                      </div>
                      <p className="text-slate-900 font-medium mt-1">
                        Transferred from <span className="text-amber-600 font-semibold">{tf.previousFarmId}</span> →{' '}
                        <span className="text-emerald-600 font-semibold">{tf.newFarmId}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">Transferred By: {tf.transferredBy}</p>
                    </div>
                  ))}
                  {employeeTransfers.length === 0 && (
                    <p className="text-center text-slate-400 py-6">No farm transfer history for this employee.</p>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                onClick={() => setSelectedEmployee(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-semibold cursor-pointer transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: EDIT EMPLOYEE PROFILE */}
      {editingEmployee && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Edit2 className="w-4 h-4 text-blue-600" />
              Edit Employee Profile
            </h3>
            <p className="text-xs text-slate-500">
              Only Name, Designation, and Joining Date are editable here per Master Blueprint.
            </p>

            <div>
              <label className="block text-xs text-slate-500 mb-1">Employee ID (Read-only)</label>
              <input
                type="text"
                disabled
                value={editingEmployee.employeeId}
                className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-500 cursor-not-allowed font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Employee Name</label>
              <input
                type="text"
                value={editForm.employeeName}
                onChange={(e) => setEditForm({ ...editForm, employeeName: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Designation</label>
              <select
                value={editForm.designation}
                onChange={(e) => setEditForm({ ...editForm, designation: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                {/* If employee's current designation is inactive, preserve it in options */}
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">Joining Date <span className="text-rose-500">*</span></label>
              <input
                type="date"
                required
                value={editForm.joiningDate}
                onChange={(e) => setEditForm({ ...editForm, joiningDate: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Date of Birth <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
              </label>
              <input
                type="date"
                value={editForm.dateOfBirth}
                onChange={(e) => setEditForm({ ...editForm, dateOfBirth: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Last Transfer Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
              </label>
              <input
                type="date"
                value={editForm.lastTransferDate}
                onChange={(e) => setEditForm({ ...editForm, lastTransferDate: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Province/Region <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
              </label>
              <input
                type="text"
                value={editForm.provinceRegion}
                onChange={(e) => setEditForm({ ...editForm, provinceRegion: e.target.value })}
                placeholder="e.g. Punjab, Sindh, KPK, Balochistan"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                District <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
              </label>
              <input
                type="text"
                value={editForm.district}
                onChange={(e) => setEditForm({ ...editForm, district: e.target.value })}
                placeholder="e.g. Rawalpindi, Lahore, Abbottabad"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                City/Area <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
              </label>
              <input
                type="text"
                value={editForm.cityArea}
                onChange={(e) => setEditForm({ ...editForm, cityArea: e.target.value })}
                placeholder="e.g. Gujar Khan, Taxila, Chakwal"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Employment Status <span className="text-rose-500">*</span>
              </label>
              <select
                value={editForm.employmentStatus || 'Active'}
                onChange={(e) => setEditForm({ ...editForm, employmentStatus: e.target.value as 'Active' | 'Inactive' })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
              >
                <option value="Active">Active (Company Employee Record Active)</option>
                <option value="Inactive">Inactive (Company Employee Record Retained / Discontinued)</option>
              </select>
              <p className="text-[10px] text-slate-500 mt-1">
                Note: Employment Status controls company record retention and is completely separate from Leave Status.
              </p>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingEmployee(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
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
        </div>
      )}

      {/* MODAL 3: FARM TRANSFER (Production Manager Only, Requirement 35) */}
      {transferringEmployee && isPM && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-amber-600" />
              Transfer Employee to Another GP Farm
            </h3>
            <p className="text-xs text-slate-500">
              Transferring <span className="text-slate-900 font-semibold">{transferringEmployee.employeeName}</span> (ID:{' '}
              <span className="font-mono text-blue-600">{transferringEmployee.employeeId}</span>) from Current Farm:{' '}
              <span className="text-slate-900 font-bold">{transferringEmployee.farm}</span>.
            </p>

            {/* 1. Destination Farm */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Select Destination Farm <span className="text-rose-500">*</span>
              </label>
              <select
                value={transferForm.newFarmId}
                onChange={(e) => setTransferForm({ ...transferForm, newFarmId: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="">Select Destination Farm...</option>
                {farms
                  .filter((f) => f.farmId !== transferringEmployee.farm)
                  .map((f) => (
                    <option key={f.farmId} value={f.farmId}>
                      {f.farmName} ({f.farmId}) - {f.farmLocation}
                    </option>
                  ))}
              </select>
            </div>

            {/* 2. Designation at New Farm */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Designation at New Farm</label>
              <select
                value={transferForm.newDesignation}
                onChange={(e) => setTransferForm({ ...transferForm, newDesignation: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                {designations.map((d) => (
                  <option key={d.designationId} value={d.designationName}>
                    {d.designationName}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Transfer Date */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Transfer Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={transferForm.transferDate}
                onChange={(e) => setTransferForm({ ...transferForm, transferDate: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <p className="text-[10px] text-slate-400 mt-1">
                Defaults to today ({new Date().toISOString().split('T')[0]}), but you can select an effective transfer date in the past or future.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Transfer Remarks</label>
              <textarea
                rows={2}
                value={transferForm.transferRemarks}
                onChange={(e) => setTransferForm({ ...transferForm, transferRemarks: e.target.value })}
                placeholder="Reason for transfer / Administrative order reference..."
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setTransferringEmployee(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmFarmTransfer}
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
              >
                Confirm Farm Transfer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: CHANGE LEAVE QUOTA (Requirement 18) */}
      {quotaTargetEmployee && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Coins className="w-4 h-4 text-blue-600" />
                  Change Leave Quota
                </h3>
                <p className="text-xs text-slate-500">
                  Employee: <span className="text-slate-900 font-semibold">{quotaTargetEmployee.employeeName}</span> ({quotaTargetEmployee.employeeId})
                </p>
              </div>
              <button
                onClick={() => setQuotaTargetEmployee(null)}
                className="p-1.5 rounded-lg bg-slate-200 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-800">
              Rule: New quota cannot be less than Used leave days. LWP is unlimited.
            </div>

            {/* Multi-error alert box in Modal 4 */}
            {quotaValidationErrors.length > 0 && (
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-1.5 text-xs text-rose-800 animate-fadeIn">
                <div className="flex items-center justify-between font-bold text-rose-900 pb-1 border-b border-rose-200/60">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-rose-600 flex-shrink-0" />
                    Validation Errors ({quotaValidationErrors.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setQuotaValidationErrors([]);
                      setInvalidQuotaFields([]);
                    }}
                    className="text-rose-500 hover:text-rose-800 text-[11px] font-semibold cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
                <ul className="list-disc list-inside space-y-1 pt-1 text-[11px]">
                  {quotaValidationErrors.map((err, idx) => (
                    <li key={idx} className="leading-snug">
                      {err}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/50 p-2">
              {leaveTypes.map((lt) => {
                const bal = employeeBalances.find((b) => b.leaveTypeId === lt.leaveTypeId);
                const used = bal?.used || 0;
                const total = quotaChanges[lt.leaveTypeId] ?? bal?.totalQuota ?? lt.totalQuota;
                const isUnlimited = lt.quotaType === 'Unlimited';
                const isInvalid = invalidQuotaFields.includes(lt.leaveTypeId);

                return (
                  <div
                    key={lt.leaveTypeId}
                    className={`p-2.5 flex items-center justify-between gap-3 text-xs rounded-lg transition ${
                      isInvalid ? 'bg-rose-50/50' : ''
                    }`}
                  >
                    <div>
                      <p className={`font-semibold ${isInvalid ? 'text-rose-900 font-bold' : 'text-slate-900'}`}>
                        {lt.leaveTypeName}
                      </p>
                      <p className="text-[10px] text-slate-500">{lt.category}</p>
                    </div>

                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 block">Used Days</span>
                        <span className="font-mono text-amber-600 font-semibold">{used}</span>
                      </div>

                      {isUnlimited ? (
                        <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 rounded-lg text-[11px] border border-emerald-200 font-medium">
                          Unlimited
                        </span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <label className="text-[10px] text-slate-500">Total Quota:</label>
                          <input
                            type="number"
                            value={quotaChanges[lt.leaveTypeId] !== undefined ? quotaChanges[lt.leaveTypeId] : total}
                            onChange={(e) => {
                              const val = e.target.value === '' ? ('' as any) : parseInt(e.target.value);
                              setQuotaChanges({
                                ...quotaChanges,
                                [lt.leaveTypeId]: val,
                              });
                              if (isInvalid) {
                                const updatedInvalid = invalidQuotaFields.filter((id) => id !== lt.leaveTypeId);
                                setInvalidQuotaFields(updatedInvalid);
                                if (updatedInvalid.length === 0) setQuotaValidationErrors([]);
                              }
                            }}
                            className={`w-16 px-2 py-1 bg-white border rounded-lg text-xs text-right focus:outline-none transition ${
                              isInvalid
                                ? 'border-rose-500 bg-rose-50/60 text-rose-900 ring-2 ring-rose-500/20 font-bold'
                                : 'border-slate-300 text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'
                            }`}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setQuotaTargetEmployee(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveQuotaChanges}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
              >
                Save Quota Changes
              </button>
            </div>
          </div>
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

            {/* Search Input */}
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={deleteSubSearch}
                onChange={(e) => setDeleteSubSearch(e.target.value)}
                placeholder="Search employee by ID or Name..."
                className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>

            {/* Employee Selection List */}
            <div className="border border-slate-200 rounded-xl overflow-hidden max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-3.5 py-2.5 font-bold">Employee ID</th>
                    <th className="px-3 py-2.5 font-bold">Name</th>
                    <th className="px-3 py-2.5 font-bold">Designation</th>
                    <th className="px-3 py-2.5 font-bold">Farm Name</th>
                    <th className="px-3 py-2.5 font-bold">Status</th>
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
                        <td className="px-3 py-2.5 font-semibold text-slate-700">{emp.employeeStatus}</td>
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

      {/* MODAL 5: DELETE EMPLOYEE CONFIRMATION */}
      {employeeToDelete && !isGuest && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-rose-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-rose-100">
              <div className="w-10 h-10 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Permanent Delete Employee</h3>
                <p className="text-xs text-rose-700 font-semibold">Complete Database & Transaction Data Removal</p>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">Employee ID:</span>
                <span className="font-mono font-bold text-blue-600">{employeeToDelete.employeeId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Employee Name:</span>
                <span className="font-bold text-slate-900">{employeeToDelete.employeeName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Designation & Farm:</span>
                <span className="font-medium text-slate-800">{employeeToDelete.designation} · Farm {employeeToDelete.farm}</span>
              </div>
            </div>

            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-950 space-y-2">
              <p className="font-bold text-rose-900">
                This action will permanently delete the employee and ALL of their historical data, including leave transactions, leave history, leave extensions, returns, balances, transfer history, and employee-related records. This action cannot be undone.
              </p>
              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-rose-800 font-medium">
                <li>Employee Profile document (`Employees`)</li>
                <li>All Leave Balances for all 34 leave types (`LeaveBalances`)</li>
                <li>All Active, Scheduled, Overdue & Returned Leave Records (`LeaveRecords`)</li>
                <li>All Leave Extensions (`LeaveExtensions`) & Return Closures (`LeaveClosures`)</li>
                <li>All Leave Transaction Logs (`LeavesTransactions` & `LeaveTransactions`)</li>
                <li>Farm Transfer History (`FarmTransferHistory`) & User Login (`Users`)</li>
              </ul>
            </div>

            <div className="space-y-1.5 pt-1">
              <label className="block text-xs font-semibold text-slate-700">
                To confirm deletion, type employee ID <strong className="font-mono text-rose-700 font-bold">{employeeToDelete.employeeId}</strong> below:
              </label>
              <input
                type="text"
                value={confirmDeleteIdInput}
                onChange={(e) => setConfirmDeleteIdInput(e.target.value)}
                placeholder={`Type ${employeeToDelete.employeeId} here...`}
                className="w-full px-3 py-2 bg-white border border-rose-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setEmployeeToDelete(null);
                  setConfirmDeleteIdInput('');
                }}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmDeleteIdInput.trim() !== employeeToDelete.employeeId.trim()}
                onClick={handleConfirmDeleteEmployee}
                className={`px-5 py-2 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 ${
                  confirmDeleteIdInput.trim() === employeeToDelete.employeeId.trim()
                    ? 'bg-rose-600 hover:bg-rose-700 cursor-pointer'
                    : 'bg-rose-300 cursor-not-allowed'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Permanent Delete Employee</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Leave Quota Pre-Calculation Dialog */}
      {showPreCalcModal && preCalculatedQuotas && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-xl space-y-4">
            <h2 className="text-sm font-bold text-slate-900">Leave Quota Pre-Calculation</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              The following leave quota values have been calculated based on the employee's Joining Date. You may review, edit, or clear these values before saving.
            </p>
            <div className="bg-slate-50 p-4 rounded-xl space-y-2">
              {leaveTypes.filter(lt => preCalculatedQuotas[lt.leaveTypeId] !== undefined).map(lt => (
                <div key={lt.leaveTypeId} className="flex justify-between items-center text-xs gap-3">
                  <span className="font-semibold text-slate-700 flex-1">{lt.leaveTypeName}</span>
                  <input 
                    type="number"
                    value={modalInputs[lt.leaveTypeId] || ''}
                    onFocus={selectOnFocus}
                    onChange={(e) => setModalInputs(prev => ({ ...prev, [lt.leaveTypeId]: e.target.value }))}
                    className="w-20 px-2 py-1 border border-slate-300 rounded text-right font-mono text-xs"
                  />
                </div>
              ))}
            </div>
            <div className="flex gap-2 justify-end">
              <button
                onClick={() => { setShowPreCalcModal(false); setPreCalculatedQuotas(null); setModalInputs({}); }}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const finalQuotas: { [key: string]: number } = {};
                  Object.entries(modalInputs).forEach(([id, val]) => {
                     finalQuotas[id] = parseFloat(val) || 0;
                  });
                  setQuotasToAssign({ ...quotasToAssign, ...finalQuotas });
                  setShowPreCalcModal(false);
                  setModalInputs({});
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700"
              >
                Accept / OK
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
