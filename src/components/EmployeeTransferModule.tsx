import React, { useState, useEffect, useMemo, useRef } from 'react';
import { collection, getDocs, doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import {
  hasSubModulePermission,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../utils/permissionUtils';
import {
  queryByActiveFarmScope,
  resolveCanonicalFarmId,
  resolveEmployeeDocId,
} from '../utils/farmQueryUtils';
import { invalidateDashboardCache } from '../utils/dashboardCache';
import { Employee, Farm, FarmTransferRecord, Designation } from '../types';
import { formatDate, parseDateToISO } from '../utils/validation';
import { calculateTimeSpentAtFarm, calculateTimeInCurrentFarm } from '../utils/serviceCalculator';
import { DateInput, DateInputValidityState } from './common/DateInput';
import {
  ArrowRightLeft,
  Building2,
  History,
  CheckCircle2,
  AlertTriangle,
  User,
  ChevronDown,
  X,
} from 'lucide-react';

interface EmployeeTransferModuleProps {
  preselectedEmpId?: string;
}

const getLocalTodayISO = (): string => {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export const EmployeeTransferModule: React.FC<EmployeeTransferModuleProps> = ({ preselectedEmpId }) => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const canTransfer = hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'transfer');
  const canViewTransfer = hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'view') || canTransfer;

  // Master Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [allFarmsList, setAllFarmsList] = useState<Farm[]>([]);
  const [allTransfers, setAllTransfers] = useState<FarmTransferRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Transfer Form State
  const [selectedEmpId, setSelectedEmpId] = useState(preselectedEmpId || '');
  const [newFarmId, setNewFarmId] = useState('');
  const [newDesignation, setNewDesignation] = useState('');
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [transferDate, setTransferDate] = useState(getLocalTodayISO);
  const [onSiteAttendanceDate, setOnSiteAttendanceDate] = useState('');
  const [transferDateValidity, setTransferDateValidity] = useState<DateInputValidityState>({
    isValid: true,
    isEmpty: false,
    rawText: '',
  });
  const [onsiteDateValidity, setOnsiteDateValidity] = useState<DateInputValidityState>({
    isValid: false,
    isEmpty: true,
    rawText: '',
  });
  const [dateResetKey, setDateResetKey] = useState(0);
  const [transferRemarks, setTransferRemarks] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  // Searchable Employee Dropdown State (Requirement 5 - NO magnifying glass icons per UI_DESIGN_RULES.md)
  const [employeeDropdownOpen, setEmployeeDropdownOpen] = useState(false);
  const [employeeSearchQuery, setEmployeeSearchQuery] = useState('');
  const employeeDropdownRef = useRef<HTMLDivElement>(null);
  const employeeSearchInputRef = useRef<HTMLInputElement>(null);

  // Notification Banner
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (preselectedEmpId) {
      setSelectedEmpId(preselectedEmpId);
      setNewFarmId('');
      setOnSiteAttendanceDate('');
      setTransferRemarks('');
      setTransferDate(getLocalTodayISO());
      setDateResetKey((k) => k + 1);
    }
  }, [preselectedEmpId]);

  useEffect(() => {
    if (selectedEmpId && employees.length > 0) {
      const emp = employees.find((x) => x.employeeId === selectedEmpId);
      if (emp && !newDesignation) {
        setNewDesignation(emp.designation);
      }
    }
  }, [selectedEmpId, employees]);

  // Close searchable employee dropdown on outside click or Escape key
  useEffect(() => {
    if (!employeeDropdownOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (
        employeeDropdownRef.current &&
        !employeeDropdownRef.current.contains(event.target as Node)
      ) {
        setEmployeeDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEmployeeDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [employeeDropdownOpen]);

  // Focus search input when opening employee dropdown
  useEffect(() => {
    if (employeeDropdownOpen && employeeSearchInputRef.current) {
      employeeSearchInputRef.current.focus();
    }
  }, [employeeDropdownOpen]);

  const loadData = async () => {
    if (!userProfile || !canViewTransfer) {
      setEmployees([]);
      setAllTransfers([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // 1. Farms — dynamically retrieve ALL existing farms for Destination Farm dropdown (Requirement 1)
      const farmSnap = await getDocs(collection(db, 'Farms'));
      const fetchedFarms = farmSnap.docs.map((d) => {
        const fd = d.data() as Farm;
        return {
          ...fd,
          farmId: fd.farmId || d.id,
        };
      });
      setAllFarmsList(fetchedFarms);

      // 2. Designations
      const desigSnap = await getDocs(collection(db, 'Designations'));
      setDesignations(desigSnap.docs.map((d) => d.data() as Designation).filter((d) => d.status === 'Active'));

      // 3. Employees (strictly scoped to user's active farm assignment / scope)
      const rawEmployees = await queryByActiveFarmScope<Employee>(
        'Employees',
        'farm',
        userProfile,
        selectedFarmId
      );
      const empList = filterByActiveFarmScope(rawEmployees, userProfile, selectedFarmId, (e) => e.farm);
      setEmployees(empList);
      const scopedEmpIds = new Set(empList.map((e) => e.employeeId));
      if (selectedEmpId && !empList.some((e) => e.employeeId === selectedEmpId)) {
        setSelectedEmpId('');
        setNewFarmId('');
        setNewDesignation('');
        setOnSiteAttendanceDate('');
        setEmployeeSearchQuery('');
        setDateResetKey((k) => k + 1);
      }

      // 4. FarmTransferHistory (scoped to active farm selection and currently assigned employees)
      const tfSnap = await getDocs(collection(db, 'FarmTransferHistory'));
      let tfList = tfSnap.docs.map((d) => d.data() as FarmTransferRecord);
      tfList = tfList.filter(
        (t) =>
          scopedEmpIds.has(t.employeeId) ||
          isInActiveFarmScope(userProfile, selectedFarmId, t.previousFarmId) ||
          isInActiveFarmScope(userProfile, selectedFarmId, t.newFarmId)
      );
      tfList.sort((a, b) =>
        (b.transferDate || b.createdDate || '').localeCompare(a.transferDate || a.createdDate || '')
      );
      setAllTransfers(tfList);
    } catch (err: any) {
      console.error('Error loading employee transfer data:', err);
      setNotification({ type: 'error', text: 'Failed to load transfer records.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [userProfile, selectedFarmId, farmContextVersion, canViewTransfer]);

  const getFarmName = (farmId: string) => {
    const f = allFarmsList.find((x) => x.farmId?.toLowerCase() === farmId?.toLowerCase());
    return f ? `${f.farmName} (${f.farmId})` : farmId;
  };

  const activeEmployees = useMemo(
    () => employees.filter((e) => (e.employmentStatus || 'Active') === 'Active'),
    [employees]
  );

  const filteredEmployees = useMemo(() => {
    const query = employeeSearchQuery.trim().toLowerCase();
    if (!query) return activeEmployees;
    return activeEmployees.filter((emp) => {
      const id = (emp.employeeId || '').toLowerCase();
      const name = (emp.employeeName || '').toLowerCase();
      return id.includes(query) || name.includes(query);
    });
  }, [activeEmployees, employeeSearchQuery]);

  const selectedEmployee = employees.find((e) => e.employeeId === selectedEmpId);

  const destinationFarms = useMemo(() => {
    return allFarmsList.filter(
      (f) => !selectedEmployee || f.farmId.trim().toLowerCase() !== (selectedEmployee.farm || '').trim().toLowerCase()
    );
  }, [allFarmsList, selectedEmployee]);

  // Selected employee's transfer records
  const selectedEmpTransfers = allTransfers.filter(
    (t) => t.employeeId && selectedEmpId && t.employeeId.trim().toLowerCase() === selectedEmpId.trim().toLowerCase()
  );

  const handleSelectEmployeeForTransfer = (id: string) => {
    setSelectedEmpId(id);
    const emp = employees.find((x) => x.employeeId === id);
    setNewFarmId('');
    setNewDesignation(emp ? emp.designation : '');
    setTransferDate(getLocalTodayISO());
    setOnSiteAttendanceDate('');
    setTransferRemarks('');
    setNotification(null);
    setDateResetKey((k) => k + 1);
    setEmployeeDropdownOpen(false);
    setEmployeeSearchQuery('');
  };

  // Handle Transfer Submission
  const handleExecuteTransfer = async () => {
    setNotification(null);
    setIsProcessing(true);

    if (!canTransfer) {
      setNotification({ type: 'error', text: 'You do not have permission to execute employee farm transfers.' });
      setIsProcessing(false);
      return;
    }

    if (!selectedEmpId) {
      setNotification({ type: 'error', text: 'Please select an employee to transfer.' });
      setIsProcessing(false);
      return;
    }

    if (!selectedEmployee) {
      setNotification({ type: 'error', text: 'Selected employee record not found.' });
      setIsProcessing(false);
      return;
    }

    if (!isInActiveFarmScope(userProfile, selectedFarmId, selectedEmployee.farm)) {
      setNotification({
        type: 'error',
        text: `You are not authorized to transfer employees from farm "${selectedEmployee.farm}" in the active farm scope.`,
      });
      setIsProcessing(false);
      return;
    }

    if (!newFarmId) {
      setNotification({ type: 'error', text: 'Please select a destination GP Farm.' });
      setIsProcessing(false);
      return;
    }

    const canonicalDestFarmId =
      resolveCanonicalFarmId(newFarmId, allFarmsList) || newFarmId.trim();

    const validDestFarm = allFarmsList.find(
      (f) => f.farmId.trim().toLowerCase() === canonicalDestFarmId.toLowerCase()
    );

    if (!validDestFarm) {
      setNotification({
        type: 'error',
        text: `Destination farm "${canonicalDestFarmId}" does not exist in the system.`,
      });
      setIsProcessing(false);
      return;
    }

    if (canonicalDestFarmId.toLowerCase() === (selectedEmployee.farm || '').trim().toLowerCase()) {
      setNotification({ type: 'error', text: "Destination farm must be different from the employee's current farm." });
      setIsProcessing(false);
      return;
    }

    const validTransferIso = transferDateValidity.isValid ? parseDateToISO(transferDate) : '';
    if (!transferDate || !validTransferIso) {
      setNotification({
        type: 'error',
        text:
          transferDateValidity.error ||
          'Please enter or pick a valid Transfer Date in DD/MM/YYYY format.',
      });
      setIsProcessing(false);
      return;
    }

    const validOnsiteIso = onsiteDateValidity.isValid ? parseDateToISO(onSiteAttendanceDate) : '';
    if (!onSiteAttendanceDate || !validOnsiteIso) {
      setNotification({
        type: 'error',
        text:
          onsiteDateValidity.error ||
          'Please enter or pick a valid On-site Attendance Date in DD/MM/YYYY format.',
      });
      setIsProcessing(false);
      return;
    }

    try {
      const now = new Date().toISOString();
      const transferId = `TF-${Date.now()}`;
      const targetDesig = newDesignation || selectedEmployee.designation;
      const targetEmpDocId = await resolveEmployeeDocId(db, selectedEmployee.employeeId, selectedEmployee.docId);

      // 1. Save FarmTransferHistory record
      const transferRecord: FarmTransferRecord = {
        transferId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        previousFarmId: selectedEmployee.farm,
        newFarmId: canonicalDestFarmId,
        previousDesignation: selectedEmployee.designation,
        newDesignation: targetDesig,
        transferDate: validTransferIso,
        onSiteAttendanceDate: validOnsiteIso,
        transferRemarks:
          transferRemarks.trim() ||
          `Transferred by ${userProfile?.fullName || 'Authorized Staff'} (${userProfile?.role || 'Staff'})`,
        transferredBy: userProfile?.fullName || userProfile?.role || 'Authorized Staff',
        createdDate: now,
      };

      await setDoc(doc(db, 'FarmTransferHistory', transferId), transferRecord);

      // 2. Update Employee profile (farm, designation, transferDate, onSiteAttendanceDate)
      await updateDoc(doc(db, 'Employees', targetEmpDocId), {
        farm: canonicalDestFarmId,
        designation: targetDesig,
        transferDate: validTransferIso,
        lastTransferDate: validTransferIso,
        onSiteAttendanceDate: validOnsiteIso,
        lastUpdated: now,
      });
      invalidateDashboardCache('employee-transfer-module');

      setNotification({
        type: 'success',
        text: `Success: Employee ${selectedEmployee.employeeId} (${selectedEmployee.employeeName}) successfully transferred from ${selectedEmployee.farm} to ${canonicalDestFarmId} effective ${formatDate(validTransferIso)} (On-site Attendance: ${formatDate(validOnsiteIso)}).`,
      });

      // Reset form fields cleanly
      setNewFarmId('');
      setNewDesignation('');
      setTransferRemarks('');
      setTransferDate(getLocalTodayISO());
      setOnSiteAttendanceDate('');
      setDateResetKey((k) => k + 1);

      await loadData();
    } catch (err: any) {
      console.error('Error executing farm transfer:', err);
      setNotification({ type: 'error', text: 'Failed to execute transfer: ' + (err.message || '') });
    } finally {
      setIsProcessing(false);
    }
  };

  if (!canViewTransfer) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-md mx-auto space-y-3 my-8">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h3 className="text-base font-bold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-500">
          You do not have permission to view or execute Employee Farm Transfers. Contact your Production Manager.
        </p>
      </div>
    );
  }

  const isSubmitReady =
    canTransfer &&
    Boolean(selectedEmpId) &&
    Boolean(newFarmId) &&
    Boolean(transferDate) &&
    Boolean(onSiteAttendanceDate) &&
    transferDateValidity.isValid &&
    onsiteDateValidity.isValid &&
    !isProcessing;

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-12">
      {/* Module Title Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shadow-sm">
            <ArrowRightLeft className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 tracking-tight">Employee Farm Transfer Module</h1>
            <p className="text-xs text-slate-500">
              Manage cross-farm transfers for K&N's Grand Parent Poultry Farms with complete historical audit trail.
            </p>
          </div>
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

      {!canTransfer && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Notice: You do not have permission to execute employee farm transfers. You are currently viewing transfer records in read-only mode.
          </span>
        </div>
      )}

      {/* SECTION 1: TRANSFER EMPLOYEE TO ANOTHER GRAND PARENT FARM */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Form */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-blue-600" />
              Transfer Employee to Another Grand Parent Farm
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select an employee and destination farm. Leave quotas, balances, and historical records remain preserved while the employee farm assignment is updated.
            </p>
          </div>

          <div className="space-y-4">
            {/* 1. Searchable Select Employee Dropdown (NO magnifying glass icon per UI_DESIGN_RULES.md) */}
            <div ref={employeeDropdownRef} className="relative">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Select Employee <span className="text-rose-500">*</span>
              </label>
              <button
                type="button"
                disabled={!canTransfer && !canViewTransfer}
                onClick={() => setEmployeeDropdownOpen((prev) => !prev)}
                aria-expanded={employeeDropdownOpen}
                aria-haspopup="listbox"
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-left flex items-center justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium cursor-pointer"
              >
                <span className={selectedEmployee ? 'text-slate-900 truncate' : 'text-slate-400 truncate'}>
                  {selectedEmployee
                    ? `${selectedEmployee.employeeId} - ${selectedEmployee.employeeName} (${selectedEmployee.designation} @ ${selectedEmployee.farm})`
                    : 'Select Employee by ID or Name...'}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                    employeeDropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {employeeDropdownOpen && (
                <div className="absolute z-30 left-0 right-0 mt-1.5 bg-white border border-slate-300 rounded-xl shadow-lg overflow-hidden">
                  <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                    <div className="relative flex items-center">
                      <input
                        ref={employeeSearchInputRef}
                        type="text"
                        value={employeeSearchQuery}
                        onChange={(e) => setEmployeeSearchQuery(e.target.value)}
                        placeholder="Type Employee Name or ID..."
                        aria-label="Filter employees by name or ID"
                        autoComplete="off"
                        className="w-full pl-3 pr-8 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                      {employeeSearchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setEmployeeSearchQuery('');
                            employeeSearchInputRef.current?.focus();
                          }}
                          title="Clear search"
                          className="absolute right-2 text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div role="listbox" className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                    {filteredEmployees.length === 0 ? (
                      <div className="px-3.5 py-6 text-center text-xs text-slate-500 font-medium">
                        No employees found
                      </div>
                    ) : (
                      filteredEmployees.map((emp) => {
                        const isSelected = emp.employeeId === selectedEmpId;
                        return (
                          <button
                            key={emp.employeeId}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => handleSelectEmployeeForTransfer(emp.employeeId)}
                            className={`w-full px-3.5 py-2.5 text-left text-xs transition flex items-center justify-between gap-2 cursor-pointer ${
                              isSelected
                                ? 'bg-blue-50 text-blue-900 font-semibold'
                                : 'text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-bold text-blue-700">{emp.employeeId}</span>
                              <span className="mx-1.5 text-slate-300">—</span>
                              <span className="font-semibold text-slate-900">{emp.employeeName}</span>
                            </div>
                            <span className="text-[11px] text-slate-500 shrink-0">
                              {emp.designation} @ {emp.farm}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <p className="text-[10px] text-slate-400 mt-1">Only active employees within your assigned farm scope are eligible for transfer.</p>
            </div>

            {/* 2. Destination Farm (All existing farms dynamically loaded from Firestore Farms collection) */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Destination Farm <span className="text-rose-500">*</span>
              </label>
              <select
                value={newFarmId}
                onChange={(e) => setNewFarmId(e.target.value)}
                disabled={!canTransfer || !selectedEmpId}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium"
              >
                <option value="">Select Destination GP Farm...</option>
                {destinationFarms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId}){f.farmLocation ? ` — ${f.farmLocation}` : ''}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-400 mt-1">Select target Grand Parent farm location.</p>
            </div>

            {/* 3. Designation at New Farm */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Designation at New Farm <span className="text-slate-400 font-normal">(Optional Update)</span>
              </label>
              <select
                value={newDesignation}
                onChange={(e) => setNewDesignation(e.target.value)}
                disabled={!canTransfer || !selectedEmpId || isProcessing}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium"
              >
                <option value="">Select New Designation...</option>
                {designations.map((d) => (
                  <option key={d.designationId} value={d.designationName}>
                    {d.designationName}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-400 mt-1">Defaults to current designation if left unchanged.</p>
            </div>

            {/* 4. Transfer Date (Calendar Picker + Manual DD/MM/YYYY Entry) */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Transfer Date <span className="text-rose-500">*</span>
              </label>
              <DateInput
                name="transferDate"
                required
                preserveInvalidInput
                resetSignal={dateResetKey}
                value={transferDate}
                onChange={(e) => setTransferDate(e.target.value)}
                onValidityChange={setTransferDateValidity}
                disabled={!canTransfer || !selectedEmpId || isProcessing}
                className={`px-3.5 py-2.5 bg-white border rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 disabled:bg-slate-100 disabled:cursor-not-allowed font-mono ${
                  !transferDateValidity.isEmpty && !transferDateValidity.isValid
                    ? 'border-rose-400 focus:ring-rose-500/20 focus:border-rose-500'
                    : 'border-slate-300 focus:ring-blue-500/20 focus:border-blue-500'
                }`}
              />
              {!transferDateValidity.isEmpty && !transferDateValidity.isValid ? (
                <p className="text-[11px] text-rose-600 font-medium mt-1">{transferDateValidity.error}</p>
              ) : (
                <p className="text-[10px] text-slate-400 mt-1">
                  Enter manually (DD/MM/YYYY) or use calendar picker. Official date on which transfer becomes effective.
                </p>
              )}
            </div>

            {/* 5. On-site Attendance Date (Calendar Picker + Manual DD/MM/YYYY Entry) */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                On-site Attendance Date <span className="text-rose-500">*</span>
              </label>
              <DateInput
                name="onSiteAttendanceDate"
                required
                preserveInvalidInput
                resetSignal={dateResetKey}
                value={onSiteAttendanceDate}
                onChange={(e) => setOnSiteAttendanceDate(e.target.value)}
                onValidityChange={setOnsiteDateValidity}
                disabled={!canTransfer || !selectedEmpId || isProcessing}
                className={`px-3.5 py-2.5 bg-white border rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 disabled:bg-slate-100 disabled:cursor-not-allowed font-mono ${
                  !onsiteDateValidity.isEmpty && !onsiteDateValidity.isValid
                    ? 'border-rose-400 focus:ring-rose-500/20 focus:border-rose-500'
                    : 'border-slate-300 focus:ring-blue-500/20 focus:border-blue-500'
                }`}
              />
              {!onsiteDateValidity.isEmpty && !onsiteDateValidity.isValid ? (
                <p className="text-[11px] text-rose-600 font-medium mt-1">{onsiteDateValidity.error}</p>
              ) : (
                <p className="text-[10px] text-slate-400 mt-1">
                  Enter manually (DD/MM/YYYY) or use calendar picker. Effective attendance start date at destination farm.
                </p>
              )}
            </div>

            {/* 6. Transfer Remarks / Order Reference */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Transfer Remarks / Order Reference <span className="text-slate-400 font-normal">(Optional)</span>
              </label>
              <textarea
                rows={3}
                value={transferRemarks}
                onChange={(e) => setTransferRemarks(e.target.value)}
                disabled={!canTransfer || !selectedEmpId || isProcessing}
                placeholder="e.g. Administrative transfer per annual rotation policy..."
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed"
              />
            </div>

            {/* Submit Button */}
            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={handleExecuteTransfer}
                disabled={!isSubmitReady}
                className={`px-6 py-2.5 rounded-xl font-semibold text-xs shadow-sm transition flex items-center justify-center gap-2 ${
                  isSubmitReady
                    ? 'bg-blue-600 hover:bg-blue-700 text-white cursor-pointer'
                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                }`}
              >
                {isProcessing ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                ) : (
                  <ArrowRightLeft className="w-4 h-4" />
                )}
                <span>{isProcessing ? 'Processing Transfer...' : 'Transfer Employee'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Col: Selected Employee Card Preview */}
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
            <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider border-b border-slate-100 pb-2.5 flex items-center gap-2">
              <User className="w-4 h-4 text-blue-600" />
              Employee Transfer Profile Preview
            </h3>

            {selectedEmployee ? (
              <div className="space-y-3 text-xs">
                <div className="p-3 bg-blue-50/60 border border-blue-100 rounded-xl space-y-1">
                  <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider block">Selected Staff</span>
                  <p className="font-bold text-slate-900 text-sm">{selectedEmployee.employeeName}</p>
                  <p className="font-mono font-semibold text-blue-700">{selectedEmployee.employeeId}</p>
                </div>

                <div className="space-y-2 pt-1">
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Current Farm:</span>
                    <span className="font-semibold text-slate-900">{getFarmName(selectedEmployee.farm)}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Designation:</span>
                    <span className="font-semibold text-slate-800">{selectedEmployee.designation}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Joining Date:</span>
                    <span className="font-mono text-slate-700">{formatDate(selectedEmployee.joiningDate)}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <span className="text-slate-500">Employment Status:</span>
                    <span className="font-semibold text-emerald-600">{selectedEmployee.employmentStatus || 'Active'}</span>
                  </div>
                </div>

                {newFarmId && (
                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl space-y-1">
                    <span className="text-[10px] font-bold text-blue-800 uppercase tracking-wider block">Transfer Destination</span>
                    <p className="font-bold text-slate-900">{getFarmName(newFarmId)}</p>
                    <p className="text-[11px] text-slate-700">
                      Transfer Date: <strong className="font-mono">{transferDate ? formatDate(transferDate) : 'Invalid / Pending'}</strong>
                    </p>
                    <p className="text-[11px] text-blue-900">
                      On-site Attendance: <strong className="font-mono">{onSiteAttendanceDate ? formatDate(onSiteAttendanceDate) : 'Not Selected'}</strong>
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-slate-400 space-y-2">
                <User className="w-8 h-8 mx-auto text-slate-300" />
                <p className="text-xs">Select an employee from the dropdown to preview transfer details.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 2: TRANSFER HISTORY */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden space-y-4">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="w-5 h-5 text-amber-600" />
              Transfer History
            </h2>
            <p className="text-xs text-slate-500">
              {selectedEmployee
                ? `Transfer audit records for ${selectedEmployee.employeeName} (${selectedEmployee.employeeId}).`
                : 'Select an employee above to view their exclusive transfer history.'}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[11px] border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">Transfer ID</th>
                <th className="px-4 py-3 font-semibold">Previous Farm</th>
                <th className="px-4 py-3 font-semibold">Destination Farm</th>
                <th className="px-4 py-3 font-semibold">Transfer Date</th>
                <th className="px-4 py-3 font-semibold">On-site Attendance Date</th>
                <th className="px-4 py-3 font-semibold">Time Spent at Farm</th>
                <th className="px-4 py-3 font-semibold">Transferred By</th>
                <th className="px-4 py-3 font-semibold">Transfer Remarks</th>
                <th className="px-4 py-3 font-semibold">Recorded At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    Loading transfer history...
                  </td>
                </tr>
              ) : !selectedEmpId ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-slate-400 space-y-2">
                    <User className="w-8 h-8 mx-auto text-slate-300" />
                    <p className="text-xs font-medium">Please select an employee above to view their transfer history.</p>
                  </td>
                </tr>
              ) : selectedEmpTransfers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-slate-400 space-y-2">
                    <History className="w-8 h-8 mx-auto text-slate-300" />
                    <p className="text-xs font-medium text-slate-600">No transfer history records available for this employee.</p>
                    {selectedEmployee && (
                      <p className="text-[11px] text-slate-500">
                        Employee has remained at <span className="font-semibold text-slate-700">{getFarmName(selectedEmployee.farm)}</span> since Joining Date ({formatDate(selectedEmployee.joiningDate)}). Time Spent at Farm: <span className="font-bold text-blue-700">{calculateTimeInCurrentFarm(selectedEmployee, allTransfers)}</span>.
                      </p>
                    )}
                  </td>
                </tr>
              ) : (
                selectedEmpTransfers.map((t) => {
                  const spentResult = calculateTimeSpentAtFarm(t, allTransfers, selectedEmployee);
                  const isInitial = !t.previousFarmId || t.transferRemarks?.includes('Initial Farm Assignment');
                  return (
                    <tr key={t.transferId} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 font-mono font-bold text-amber-600">{t.transferId}</td>
                      <td className="px-4 py-3 font-medium text-slate-600">
                        {isInitial ? 'Initial Assignment' : getFarmName(t.previousFarmId)}
                      </td>
                      <td className="px-4 py-3 font-bold text-emerald-700">{getFarmName(t.newFarmId)}</td>
                      <td className="px-4 py-3 font-mono text-slate-700">{formatDate(t.transferDate)}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-blue-900">
                        {t.onSiteAttendanceDate ? formatDate(t.onSiteAttendanceDate) : '—'}
                      </td>
                      <td className="px-4 py-3 font-semibold text-blue-700 font-mono">{spentResult.durationText}</td>
                      <td className="px-4 py-3 text-slate-600">{t.transferredBy}</td>
                      <td className="px-4 py-3 text-slate-500 italic max-w-xs truncate" title={t.transferRemarks}>
                        {t.transferRemarks || '—'}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-500 text-[11px]">{formatDate(t.createdDate)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
          <span>
            {selectedEmployee
              ? `Showing ${selectedEmpTransfers.length} transfer record(s) for ${selectedEmployee.employeeName}`
              : 'Select an employee to view transfer history'}
          </span>
          <span>K&N's GP Poultry Farm Audit Trail</span>
        </div>
      </div>
    </div>
  );
};

