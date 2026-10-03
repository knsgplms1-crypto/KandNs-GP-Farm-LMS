import React, { useState, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc, query, where, writeBatch } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Employee, Farm, Designation, LeaveType, LeaveBalance, FarmTransferRecord, LeaveCategory, EmployeeRegistrationType } from '../types';
import { LeaveBreakdownTable } from './LeaveBreakdownTable';
import { calculateTotalService } from '../utils/serviceCalculator';
import { selectOnFocus } from '../utils/formUtils';
import {
  validateLeaveQuota,
  validateEmployeeData,
  parseFlexibleDate,
  validateBatchLeaveQuotas,
  validateAssignedLeaveQuota,
  getLeaveTypeMaxQuota,
  BatchQuotaValidationResult,
} from '../utils/validation';
import { AUTHORITATIVE_EMPLOYEE_FIELDS } from '../constants';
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

export type QuotaValidationResult = BatchQuotaValidationResult;

export const validateLeaveQuotas = (
  quotas: { [ltId: string]: number | string },
  leaveTypes: LeaveType[],
  balances?: LeaveBalance[]
): QuotaValidationResult => {
  // Use ONE centralized validation function
  return validateBatchLeaveQuotas(quotas, leaveTypes, balances);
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

  // Add Employee Form State (11 Authoritative Fields per specification)
  const [addForm, setAddForm] = useState<{
    registrationType: EmployeeRegistrationType | '';
    employeeId: string;
    employeeName: string;
    designation: string;
    farm: string;
    joiningDate: string;
    dateOfBirth: string;
    lastTransferDate: string;
    province: string;
    district: string;
    cityArea: string;
  }>({
    registrationType: '',
    employeeId: '',
    employeeName: '',
    designation: '',
    farm: isPM ? '' : userFarmId,
    joiningDate: new Date().toISOString().split('T')[0],
    dateOfBirth: '',
    lastTransferDate: '',
    province: '',
    district: '',
    cityArea: '',
  });
  const [addStep, setAddStep] = useState<'info' | 'summary'>('info');
  const [addQuotas, setAddQuotas] = useState<{ [ltId: string]: string | number }>({});

  // Edit Employee Profile State
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editForm, setEditForm] = useState<{
    employeeName: string;
    designation: string;
    joiningDate: string;
    dateOfBirth: string;
    transferDate: string;
    provinceRegion: string;
    district: string;
    cityArea: string;
    employmentStatus: 'Active' | 'Inactive';
  }>({
    employeeName: '',
    designation: '',
    joiningDate: '',
    dateOfBirth: '',
    transferDate: '',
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
  const [quotaChanges, setQuotaChanges] = useState<{ [ltId: string]: number | string }>({});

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


      // 4. Employees
      let empQuery = collection(db, 'Employees');
      const empSnap = await getDocs(empQuery);
      let empList = empSnap.docs.map((d) => {
        const data = d.data() as Employee;
        const tfDate = data.lastTransferDate || data.transferDate || '';
        const prov = data.province || data.provinceRegion || '';
        return {
          ...data,
          lastTransferDate: tfDate,
          transferDate: tfDate,
          province: prov,
          provinceRegion: prov,
        };
      });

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

  // Add Employee Workflow (12 Fields per specification)
  const handleCreateEmployee = async () => {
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

    // Centralized validation for initial employee leave quotas
    const quotaVal = validateBatchLeaveQuotas(addQuotas, leaveTypes);
    if (!quotaVal.valid) {
      setNotification({ type: 'error', text: quotaVal.error! });
      return;
    }

    const empId = addForm.employeeId.trim();

    try {
      const now = new Date().toISOString();
      const lastTf = addForm.registrationType === 'New Employee' ? '' : (addForm.lastTransferDate ? addForm.lastTransferDate.trim() : '');
      const newEmp: Employee = {
        employeeId: empId,
        employeeName: addForm.employeeName.trim(),
        registrationType: addForm.registrationType,
        farm: addForm.farm,
        designation: addForm.designation,
        joiningDate: addForm.joiningDate,
        dateOfBirth: addForm.dateOfBirth ? addForm.dateOfBirth.trim() : '',
        lastTransferDate: lastTf,
        transferDate: lastTf, // Preserved for backward compatibility
        province: addForm.province ? addForm.province.trim() : '',
        provinceRegion: addForm.province ? addForm.province.trim() : '', // Preserved for backward compatibility
        district: addForm.district ? addForm.district.trim() : '',
        cityArea: addForm.cityArea ? addForm.cityArea.trim() : '',
        employmentStatus: 'Active',
        employeeStatus: 'Present/Active',
        createdDate: now,
        lastUpdated: now,
      };

      const batch = writeBatch(db);
      const empRef = doc(db, 'Employees', empId);
      batch.set(empRef, newEmp);

      // Initialize all applicable leave type balances to 0 (or manually assigned quota)
      for (const lt of leaveTypes) {
        const rawQ = addQuotas[lt.leaveTypeId];
        const assignedQ = (rawQ === undefined || rawQ === null || String(rawQ).trim() === '') ? 0 : Number(rawQ);
        const balRef = doc(db, 'LeaveBalances', `${empId}_${lt.leaveTypeId}`);
        batch.set(balRef, {
          employeeId: empId,
          leaveTypeId: lt.leaveTypeId,
          totalQuota: assignedQ,
          used: 0,
          remaining: assignedQ,
        });
      }

      await batch.commit();

      setNotification({ type: 'success', text: `Employee ${empId} created successfully.` });
      // Reset form
      setAddForm({
        registrationType: '',
        employeeId: '',
        employeeName: '',
        farm: isPM ? '' : userFarmId,
        designation: '',
        joiningDate: new Date().toISOString().split('T')[0],
        dateOfBirth: '',
        lastTransferDate: '',
        province: '',
        district: '',
        cityArea: '',
      });
      setAddQuotas({});
      setAddStep('info');
      setActiveSubTab('list');
      await loadAllData();
    } catch (err: any) {
      console.error('Error creating employee:', err);
      setNotification({ type: 'error', text: 'Failed to create employee: ' + (err.message || '') });
    }
  };

  // Edit Employee Profile (Allow editing Name, Designation, Joining Date, Date of Birth, Transfer Date, Province/Region, District, City/Area, Employment Status)
  const handleSaveEditProfile = async () => {
    if (!editingEmployee) return;
    try {
      const empRef = doc(db, 'Employees', editingEmployee.employeeId);
      await updateDoc(empRef, {
        employeeName: editForm.employeeName.trim(),
        designation: editForm.designation,
        joiningDate: editForm.joiningDate,
        dateOfBirth: editForm.dateOfBirth ? editForm.dateOfBirth.trim() : '',
        transferDate: editForm.transferDate ? editForm.transferDate.trim() : '',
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
      const qSnap = await getDocs(query(collection(db, 'EmployeeQuotas'), where('employeeId', '==', empId)));
      const adjSnap = await getDocs(query(collection(db, 'QuotaAdjustments'), where('employeeId', '==', empId)));
      const cfSnap = await getDocs(query(collection(db, 'CarryForwardRecords'), where('employeeId', '==', empId)));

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
      for (const d of qSnap.docs) await addToBatch(d.ref);
      for (const d of adjSnap.docs) await addToBatch(d.ref);
      for (const d of cfSnap.docs) await addToBatch(d.ref);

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

  // Dynamic columns generator for Excel bulk import (strictly matching the 12 Add New Employee form fields)
  const getExcelColumns = () => {
    return AUTHORITATIVE_EMPLOYEE_FIELDS.map((f) => f.excelHeader);
  };

  // 1. Download Blank dynamically generated Excel Sample File with 2 demonstration rows
  const handleDownloadSampleFile = () => {
    try {
      const headers = getExcelColumns();
      const sampleRow1 = [
        'New Employee',
        'SAMPLE-001',
        'Muhammad Ali',
        'Poultry Attendant',
        'SAMPLE FARM',
        '01/10/2026',
        '15/05/1995',
        '',
        'Khyber Pakhtunkhwa',
        'Abbottabad',
        'Abbottabad',
      ];
      const sampleRow2 = [
        'Already in Service',
        'SAMPLE-002',
        'Ahmad Khan',
        'Farm Manager',
        'SAMPLE FARM',
        '10/03/2020',
        '20/08/1988',
        '15/07/2025',
        'Khyber Pakhtunkhwa',
        'Abbottabad',
        'Abbottabad',
      ];

      const worksheet = XLSX.utils.aoa_to_sheet([headers, sampleRow1, sampleRow2]);

      worksheet['!cols'] = [
        { wch: 28 }, // Employee Registration Type
        { wch: 16 }, // Employee ID
        { wch: 24 }, // Employee Name
        { wch: 24 }, // Designation
        { wch: 18 }, // Farm
        { wch: 16 }, // Joining Date
        { wch: 16 }, // Date of Birth
        { wch: 20 }, // Last Transfer Date
        { wch: 24 }, // Province
        { wch: 20 }, // District
        { wch: 20 }, // City / Area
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

  // 2. Validate function
  const runBulkValidation = (data: any[], headers: string[]) => {
    const errors: { row: number; empId?: string; message: string }[] = [];
    const seenEmpIdsInFile = new Set<string>();

    const expectedHeaders = getExcelColumns();
    const isHeaderRecognized = (h: string) => {
      if (!h) return false;
      const clean = h.trim();
      if (expectedHeaders.includes(clean)) return true;
      if (clean === 'Employee Registration Type' || clean === 'Registration Type') return true;
      if (clean === 'Joining Date' || clean === 'Employee Joining Date') return true;
      if (clean === 'Date of Birth' || clean === 'Date of Birth (Optional)') return true;
      if (clean === 'Last Transfer Date' || clean === 'Last Transfer Date (Optional)' || clean === 'Transfer Date' || clean === 'Transfer Date (Optional)') return true;
      if (clean === 'Province' || clean === 'Province (Optional)' || clean === 'Province/Region' || clean === 'Province/Region (Optional)') return true;
      if (clean === 'District' || clean === 'District (Optional)') return true;
      if (clean === 'City / Area' || clean === 'City / Area (Optional)' || clean === 'City/Area' || clean === 'City/Area (Optional)') return true;
      return false;
    };

    const unexpectedCols = headers.filter((h) => h && !isHeaderRecognized(h));
    if (unexpectedCols.length > 0) {
      errors.push({
        row: 1,
        message: `Extra unexpected or obsolete column(s) found: ${unexpectedCols.join(', ')}. Please use the updated sample template (Quota columns are not permitted in employee bulk import).`,
      });
    }

    data.forEach((rowObj) => {
      const rowNum = rowObj._rowNumber;
      const regTypeRaw = String(rowObj['Employee Registration Type'] || rowObj['Registration Type'] || '').trim();
      const empId = String(rowObj['Employee ID'] || '').trim();
      const empName = String(rowObj['Employee Name'] || '').trim();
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
      const provinceRaw = String(
        rowObj['Province'] ||
        rowObj['Province (Optional)'] ||
        rowObj['Province/Region'] ||
        rowObj['Province/Region (Optional)'] ||
        ''
      ).trim();
      const districtRaw = String(rowObj['District'] || rowObj['District (Optional)'] || '').trim();
      const cityRaw = String(
        rowObj['City / Area'] ||
        rowObj['City / Area (Optional)'] ||
        rowObj['City/Area'] ||
        rowObj['City/Area (Optional)'] ||
        ''
      ).trim();

      // Check if sample row was left in the file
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

      // Check duplicates in uploaded file
      if (empId) {
        if (seenEmpIdsInFile.has(empId.toLowerCase())) {
          errors.push({ row: rowNum, empId, message: `Duplicate Employee ID "${empId}" inside the Excel file.` });
        } else {
          seenEmpIdsInFile.add(empId.toLowerCase());
        }
      }

      // Check date formats and values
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

      // Authoritative unified employee validation
      const empVal = validateEmployeeData(
        {
          registrationType: regTypeRaw,
          employeeId: empId,
          employeeName: empName,
          designation: designationRaw,
          farm: farmRaw,
          joiningDate: joinParsed.valid && joinParsed.isoDate ? joinParsed.isoDate : joinDateRaw,
          dateOfBirth: dobParsed.valid && dobParsed.isoDate ? dobParsed.isoDate : dobRaw,
          lastTransferDate: tfParsed.valid && tfParsed.isoDate ? tfParsed.isoDate : tfRaw,
          province: provinceRaw,
          district: districtRaw,
          cityArea: cityRaw,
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
        const workbook = XLSX.read(data, { type: 'array', cellDates: false });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rawRows = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 });

        if (rawRows.length === 0) {
          setNotification({ type: 'error', text: 'The uploaded file is empty.' });
          return;
        }

        const headers = (rawRows[0] as string[]).map((h) => String(h || '').trim());
        const hasRegType = headers.includes('Employee Registration Type') || headers.includes('Registration Type');
        const hasId = headers.includes('Employee ID');
        const hasName = headers.includes('Employee Name');
        const hasDesig = headers.includes('Designation');
        const hasFarm = headers.includes('Farm');
        const hasJoin = headers.includes('Joining Date') || headers.includes('Employee Joining Date');

        const missingRequired: string[] = [];
        if (!hasRegType) missingRequired.push('Employee Registration Type');
        if (!hasId) missingRequired.push('Employee ID');
        if (!hasName) missingRequired.push('Employee Name');
        if (!hasDesig) missingRequired.push('Designation');
        if (!hasFarm) missingRequired.push('Farm');
        if (!hasJoin) missingRequired.push('Joining Date');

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
        const regTypeRaw = String(rowObj['Employee Registration Type'] || rowObj['Registration Type'] || '').trim();
        const empId = String(rowObj['Employee ID'] || '').trim();
        const empName = String(rowObj['Employee Name'] || '').trim();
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
        const tfFormatted = (regTypeRaw === 'Already in Service' && tfParsed.isoDate) ? tfParsed.isoDate : '';

        const provinceRaw = String(
          rowObj['Province'] ||
          rowObj['Province (Optional)'] ||
          rowObj['Province/Region'] ||
          rowObj['Province/Region (Optional)'] ||
          ''
        ).trim();
        const districtRaw = String(rowObj['District'] || rowObj['District (Optional)'] || '').trim();
        const cityRaw = String(
          rowObj['City / Area'] ||
          rowObj['City / Area (Optional)'] ||
          rowObj['City/Area'] ||
          rowObj['City/Area (Optional)'] ||
          ''
        ).trim();

        const newEmp: Employee = {
          employeeId: empId,
          employeeName: empName,
          registrationType: regTypeRaw as 'New Employee' | 'Already in Service',
          designation: designationName,
          farm: farmId,
          joiningDate: joiningDate,
          dateOfBirth: dobFormatted,
          lastTransferDate: tfFormatted,
          transferDate: tfFormatted,
          province: provinceRaw,
          provinceRegion: provinceRaw,
          district: districtRaw,
          cityArea: cityRaw,
          employmentStatus: 'Active',
          employeeStatus: 'Present/Active',
          createdDate: now,
          lastUpdated: now,
        };

        const empRef = doc(db, 'Employees', empId);
        batch.set(empRef, newEmp);
        count++;
        await commitBatchIfNeeded();

        // Initialize all applicable leave type balances to 0 for imported employee
        for (const lt of leaveTypes) {
          const balRef = doc(db, 'LeaveBalances', `${empId}_${lt.leaveTypeId}`);
          batch.set(balRef, {
            employeeId: empId,
            leaveTypeId: lt.leaveTypeId,
            totalQuota: 0,
            used: 0,
            remaining: 0,
          });
          count++;
          await commitBatchIfNeeded();
        }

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
        transferDate: transferForm.transferDate,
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
      setQuotaValidationErrors(valRes.errors);
      setInvalidQuotaFields(valRes.invalidFieldIds);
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
        const total = newQuota;
        const remaining = total - used;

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
        const empTfDate = (emp.transferDate || emp.lastTransferDate) ? String(emp.transferDate || emp.lastTransferDate).trim().split('T')[0] : '';
        if (!empTfDate) {
          matchesTransfer = false; // Empty transfer date does not match filter
        } else {
          if (transferFrom && empTfDate < transferFrom) matchesTransfer = false;
          if (transferTo && empTfDate > transferTo) matchesTransfer = false;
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
      const transferDate = (emp.transferDate || emp.lastTransferDate)
        ? String(emp.transferDate || emp.lastTransferDate).trim().split('T')[0]
        : '—';
      const employmentStatus = emp.employmentStatus || 'Active';

      return {
        'Employee ID': emp.employeeId,
        'Employee Name': emp.employeeName,
        'Farm Name': getFarmDisplayName(emp.farm),
        'Designation': emp.designation,
        'Employee Joining Date': emp.joiningDate || '—',
        'Total Service': totalService,
        'Date of Birth': emp.dateOfBirth || '—',
        'Transfer Date': transferDate,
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

                        {/* 11. Transfer Date */}
                        <td className="px-4 py-3 text-slate-600 font-mono text-[11px] font-medium">
                          {(emp.transferDate || emp.lastTransferDate) ? String(emp.transferDate || emp.lastTransferDate).trim().split('T')[0] : '—'}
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
                                    transferDate: emp.transferDate || emp.lastTransferDate || '',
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
                                  leaveTypes.forEach((lt) => {
                                    if (initQ[lt.leaveTypeId] === undefined) {
                                      initQ[lt.leaveTypeId] = 0;
                                    }
                                  });
                                  setQuotaChanges(initQ);
                                  setQuotaValidationErrors([]);
                                  setInvalidQuotaFields([]);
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
              <span
                className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold bg-slate-100 text-slate-500"
              >
                3
              </span>
              <span className="text-xs font-semibold text-slate-400">
                Submit / Save Employee
              </span>
            </div>
          </div>

          {/* STEP 1: EMPLOYEE INFORMATION (Exact 11-field order) */}
          {addStep === 'info' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-500 leading-relaxed">
                Step 1: Enter employee information. Fields 1 to 6 are required; Date of Birth, Last Transfer Date (conditional), Province, District, and City / Area are optional. Employee status starts automatically as{' '}
                <span className="text-emerald-600 font-semibold">Present/Active</span>.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 1. Employee Registration Type — Required */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    1. Employee Registration Type <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={addForm.registrationType}
                    onChange={(e) => {
                      const val = e.target.value as EmployeeRegistrationType | '';
                      setAddForm({
                        ...addForm,
                        registrationType: val,
                        lastTransferDate: val === 'New Employee' ? '' : addForm.lastTransferDate,
                      });
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="">Select Registration Type...</option>
                    <option value="New Employee">New Employee</option>
                    <option value="Already in Service">Already in Service</option>
                  </select>
                  <p className="text-[10px] text-slate-400 mt-1">Select registration status (New Employee or Already in Service).</p>
                </div>

                {/* 2. Employee ID — Required */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    2. Employee ID <span className="text-rose-500">*</span>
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
                  <p className="text-[10px] text-slate-400 mt-1">Unique, permanent, immutable Employee ID.</p>
                </div>

                {/* 3. Employee Name — Required */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    3. Employee Name <span className="text-rose-500">*</span>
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

                {/* 5. Farm — Required */}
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

                {/* 6. Joining Date — Required */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    6. Joining Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={addForm.joiningDate}
                    onChange={(e) => setAddForm({ ...addForm, joiningDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Official joining date.</p>
                </div>

                {/* 7. Date of Birth — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    7. Date of Birth <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="date"
                    value={addForm.dateOfBirth}
                    onChange={(e) => setAddForm({ ...addForm, dateOfBirth: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Optional. Can be entered or updated later.</p>
                </div>

                {/* 8. Last Transfer Date — Optional / Conditional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    8. Last Transfer Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="date"
                    disabled={addForm.registrationType === 'New Employee' || !addForm.registrationType}
                    value={addForm.lastTransferDate}
                    onChange={(e) => setAddForm({ ...addForm, lastTransferDate: e.target.value })}
                    className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none ${
                      addForm.registrationType === 'New Employee' || !addForm.registrationType
                        ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                        : 'bg-white border-slate-300 text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500'
                    }`}
                  />
                  <p className="text-[10px] text-slate-400 mt-1">
                    {addForm.registrationType === 'New Employee'
                      ? 'Disabled for New Employee. User cannot enter a Last Transfer Date.'
                      : addForm.registrationType === 'Already in Service'
                      ? 'Optional. Enter employee’s latest transfer date if applicable.'
                      : 'Disabled. Select Employee Registration Type first.'}
                  </p>
                </div>

                {/* 9. Province — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    9. Province <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={addForm.province}
                    onFocus={selectOnFocus}
                    onChange={(e) => setAddForm({ ...addForm, province: e.target.value })}
                    placeholder="e.g. Punjab, Sindh, KPK, Balochistan"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Optional province or administrative region.</p>
                </div>

                {/* 10. District — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    10. District <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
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

                {/* 11. City / Area — Optional */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    11. City / Area <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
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

              {/* Optional Leave Quotas Assignment (Defaults to 0) */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Coins className="w-4 h-4 text-blue-600" />
                      Initial Leave Quota Allocations (Optional - Defaults to 0)
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Every applicable Leave Type starts with quota = 0. Maximum Quota represents the validation limit only.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                  {leaveTypes.map((lt) => {
                    const isUnlimited = lt.quotaType === 'Unlimited';
                    const maxAllowed = isUnlimited ? 'Unlimited' : (lt.maximumQuota ?? lt.totalQuota ?? 0);
                    const val = addQuotas[lt.leaveTypeId] !== undefined ? addQuotas[lt.leaveTypeId] : 0;
                    return (
                      <div key={lt.leaveTypeId} className="p-2.5 bg-white border border-slate-200 rounded-lg shadow-2xs space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-900">{lt.leaveTypeName}</span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            Max: <strong className="text-slate-700">{maxAllowed}</strong>
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-500">Assigned Quota:</span>
                          <input
                            type="number"
                            min={0}
                            max={isUnlimited ? undefined : (typeof maxAllowed === 'number' ? maxAllowed : undefined)}
                            value={val === '' ? '' : val}
                            placeholder="0"
                            onChange={(e) => {
                              const entered = e.target.value === '' ? ('' as any) : parseInt(e.target.value, 10);
                              setAddQuotas({
                                ...addQuotas,
                                [lt.leaveTypeId]: entered,
                              });
                            }}
                            className="w-16 px-2 py-1 bg-white border border-slate-300 rounded-md text-xs text-right font-mono focus:outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        </div>
                      </div>
                    );
                  })}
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
                    const qValidation = validateBatchLeaveQuotas(addQuotas, leaveTypes);
                    if (!qValidation.valid) {
                      setNotification({ type: 'error', text: qValidation.error! });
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

          {/* STEP 2: EMPLOYEE SUMMARY */}
          {addStep === 'summary' && (
            <div className="space-y-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <h3 className="text-xs font-bold text-blue-700 uppercase tracking-wider">
                  Employee Information Summary
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
                  {/* 1. Employee Registration Type */}
                  <div>
                    <span className="text-slate-500">1. Registration Type:</span>
                    <p className="font-semibold text-blue-700">{addForm.registrationType}</p>
                  </div>

                  {/* 2. Employee ID */}
                  <div>
                    <span className="text-slate-500">2. Employee ID:</span>
                    <p className="font-mono font-bold text-slate-900">{addForm.employeeId}</p>
                  </div>

                  {/* 3. Employee Name */}
                  <div>
                    <span className="text-slate-500">3. Employee Name:</span>
                    <p className="font-semibold text-slate-900">{addForm.employeeName}</p>
                  </div>

                  {/* 4. Designation */}
                  <div>
                    <span className="text-slate-500">4. Designation:</span>
                    <p className="text-slate-800 font-medium">{addForm.designation}</p>
                  </div>

                  {/* 5. Farm */}
                  <div>
                    <span className="text-slate-500">5. Farm:</span>
                    <p className="text-slate-800 font-medium">
                      {getFarmDisplayName(addForm.farm)} ({addForm.farm})
                    </p>
                  </div>

                  {/* 6. Joining Date */}
                  <div>
                    <span className="text-slate-500">6. Joining Date:</span>
                    <p className="text-slate-800 font-medium">{addForm.joiningDate}</p>
                  </div>

                  {/* 7. Date of Birth — Optional */}
                  {addForm.dateOfBirth && addForm.dateOfBirth.trim() !== '' && (
                    <div>
                      <span className="text-slate-500">7. Date of Birth:</span>
                      <p className="text-slate-800">{addForm.dateOfBirth}</p>
                    </div>
                  )}

                  {/* 8. Last Transfer Date — Conditional */}
                  {addForm.registrationType === 'Already in Service' && addForm.lastTransferDate && addForm.lastTransferDate.trim() !== '' && (
                    <div>
                      <span className="text-slate-500">8. Last Transfer Date:</span>
                      <p className="text-slate-800">{addForm.lastTransferDate}</p>
                    </div>
                  )}

                  {/* 9. Province — Optional */}
                  {addForm.province && addForm.province.trim() !== '' && (
                    <div>
                      <span className="text-slate-500">9. Province:</span>
                      <p className="text-slate-800">{addForm.province}</p>
                    </div>
                  )}

                  {/* 10. District — Optional */}
                  {addForm.district && addForm.district.trim() !== '' && (
                    <div>
                      <span className="text-slate-500">10. District:</span>
                      <p className="text-slate-800">{addForm.district}</p>
                    </div>
                  )}

                  {/* 11. City / Area — Optional */}
                  {addForm.cityArea && addForm.cityArea.trim() !== '' && (
                    <div>
                      <span className="text-slate-500">11. City / Area:</span>
                      <p className="text-slate-800">{addForm.cityArea}</p>
                    </div>
                  )}

                  <div>
                    <span className="text-slate-500">Initial Status:</span>
                    <p className="text-emerald-600 font-semibold">Present/Active</p>
                  </div>
                </div>

                {/* Initial Leave Quotas Breakdown in Summary */}
                <div className="pt-3 border-t border-slate-200">
                  <span className="text-slate-700 text-xs font-semibold block mb-2">Initial Assigned Leave Quotas:</span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-xs">
                    {leaveTypes.map((lt) => {
                      const q = addQuotas[lt.leaveTypeId] !== undefined && addQuotas[lt.leaveTypeId] !== '' ? addQuotas[lt.leaveTypeId] : 0;
                      const isUnlimited = lt.quotaType === 'Unlimited';
                      const maxAllowed = isUnlimited ? 'Unlimited' : (lt.maximumQuota ?? lt.totalQuota ?? 0);
                      return (
                        <div key={lt.leaveTypeId} className="p-2 bg-white rounded-lg border border-slate-200 flex justify-between items-center text-[11px]">
                          <span className="font-medium text-slate-800">{lt.leaveTypeName}:</span>
                          <span className="font-mono font-bold text-blue-700">{q} <span className="text-[9px] text-slate-400 font-normal">(Max: {maxAllowed})</span></span>
                        </div>
                      );
                    })}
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
                  onClick={handleCreateEmployee}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
                >
                  Submit / Save Employee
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

          {/* Bulk Import Guidance Card */}
          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2 text-xs text-slate-700">
            <div className="font-semibold text-blue-900 flex items-center gap-1.5 text-xs">
              <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Bulk Import Guidelines (Synchronized with Add New Employee Form):</span>
            </div>
            <ul className="space-y-1 list-disc list-inside text-[11px] text-slate-600 leading-relaxed">
              <li>
                <span className="font-medium text-slate-800">11 Form Fields:</span> Registration Type, Employee ID, Employee Name, Designation, Farm, Joining Date, Date of Birth, Last Transfer Date, Province, District, City / Area.
              </li>
              <li>
                <span className="font-medium text-slate-800">Standard Date Format:</span> Use <span className="font-mono font-semibold text-blue-800">DD/MM/YYYY</span> (e.g. <span className="font-mono text-slate-800">01/10/2026</span>, <span className="font-mono text-slate-800">15/05/1995</span>).
              </li>
              <li>
                <span className="font-medium text-slate-800">Two Sample Rows:</span> The template includes 2 example rows (<span className="font-mono font-semibold">SAMPLE-001</span> & <span className="font-mono font-semibold">SAMPLE-002</span>) for demonstration. Please remove or replace them before importing.
              </li>
              <li>
                <span className="font-medium text-slate-800">Last Transfer Date:</span> Must be blank for <span className="italic">New Employee</span>; optional for <span className="italic">Already in Service</span>.
              </li>
              <li>
                <span className="font-medium text-slate-800">No Leave Quotas:</span> Leave quotas and balances are managed separately under Quota Management and must NOT be added to this import template.
              </li>
            </ul>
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
                      <span className="text-slate-500 block">Registration Type:</span>
                      <span className="font-semibold text-blue-700">{selectedEmployee.registrationType || <span className="text-slate-400 italic">—</span>}</span>
                    </div>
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
                        {(selectedEmployee.lastTransferDate || selectedEmployee.transferDate) ? (
                          String(selectedEmployee.lastTransferDate || selectedEmployee.transferDate).trim().split('T')[0]
                        ) : (
                          <span className="text-slate-400 italic">—</span>
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">8. Province:</span>
                      <span className="text-slate-800">{selectedEmployee.province || selectedEmployee.provinceRegion || <span className="text-slate-400 italic">Not Specified</span>}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">9. District:</span>
                      <span className="text-slate-800">{selectedEmployee.district || <span className="text-slate-400 italic">Not Specified</span>}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">10. City / Area:</span>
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
                    {leaveTypes.map((lt) => {
                      const b = employeeBalances.find((x) => x.leaveTypeId === lt.leaveTypeId);
                      const isUnlimited = lt.quotaType === 'Unlimited';
                      const assigned = b ? b.totalQuota : 0;
                      const used = b ? b.used : 0;
                      const remaining = b ? b.remaining : 0;
                      const maxLimit = isUnlimited ? 'Unlimited' : (lt.maximumQuota ?? lt.totalQuota ?? 0);
                      return (
                        <div key={lt.leaveTypeId} className="p-3 bg-white border border-slate-200 rounded-xl shadow-sm">
                          <div className="flex justify-between items-start">
                            <span className="font-semibold text-slate-900">{lt.leaveTypeName}</span>
                            <span className="text-[10px] text-slate-500">{lt.category}</span>
                          </div>
                          <div className="mt-2 flex items-center justify-between text-[11px] pt-1 border-t border-slate-100">
                            <span className="text-slate-500">Assigned: <strong className="text-slate-800 font-mono">{assigned}</strong></span>
                            <span className="text-amber-600 font-medium">Used: <strong className="font-mono">{used}</strong></span>
                            <span className="font-bold text-emerald-600">Rem: <strong className="font-mono">{remaining}</strong></span>
                          </div>
                          <div className="mt-1 text-[10px] text-slate-400 font-mono">
                            Max Allowed: {maxLimit}
                          </div>
                        </div>
                      );
                    })}
                  </div>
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
                Transfer Date <span className="text-slate-400 font-normal text-[11px]">(Optional)</span>
              </label>
              <input
                type="date"
                value={editForm.transferDate}
                onChange={(e) => setEditForm({ ...editForm, transferDate: e.target.value })}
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
              Rule: 0 &le; Assigned Quota &le; Maximum Allowed. Assigned quota cannot be less than Used leave days. If left empty, saved as 0.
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
                const currentAssigned = bal ? bal.totalQuota : 0;
                const isUnlimited = lt.quotaType === 'Unlimited';
                const maxAllowed = isUnlimited ? 'Unlimited' : (lt.maximumQuota ?? lt.totalQuota ?? 0);
                const assignedVal = quotaChanges[lt.leaveTypeId] !== undefined ? quotaChanges[lt.leaveTypeId] : currentAssigned;
                const isInvalid = invalidQuotaFields.includes(lt.leaveTypeId);

                return (
                  <div
                    key={lt.leaveTypeId}
                    className={`p-3 flex items-center justify-between gap-3 text-xs rounded-xl transition ${
                      isInvalid ? 'bg-rose-50/60 ring-1 ring-rose-300' : 'hover:bg-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`font-semibold ${isInvalid ? 'text-rose-900 font-bold' : 'text-slate-900'}`}>
                          {lt.leaveTypeName}
                        </span>
                        <span className="text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                          {lt.category}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-1 flex items-center gap-2">
                        <span>Used Days: <strong className="text-amber-600 font-mono">{used}</strong></span>
                        <span>•</span>
                        <span>Maximum Allowed: <strong className="text-slate-700 font-mono">{maxAllowed}</strong></span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <label className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                        Assigned Quota:
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={isUnlimited ? undefined : (typeof maxAllowed === 'number' ? maxAllowed : undefined)}
                        value={assignedVal === '' ? '' : assignedVal}
                        placeholder="0"
                        onChange={(e) => {
                          const val = e.target.value === '' ? ('' as any) : parseInt(e.target.value, 10);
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
                        className={`w-20 px-2.5 py-1.5 bg-white border rounded-xl text-xs text-right font-mono focus:outline-none transition ${
                          isInvalid
                            ? 'border-rose-500 bg-rose-50/80 text-rose-900 ring-2 ring-rose-500/20 font-bold'
                            : 'border-slate-300 text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-semibold'
                        }`}
                      />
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
                <li>All Employee Quota records & Multi-Year History (`EmployeeQuotas`)</li>
                <li>All Quota Adjustments audit records (`QuotaAdjustments`)</li>
                <li>All Carry-Forward transactions (`CarryForwardRecords`)</li>
                <li>All Leave Balances for all leave types (`LeaveBalances`)</li>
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
    </div>
  );
};

