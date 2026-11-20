import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import {
  hasSubModulePermission,
  canAccessFarm,
  getAccessibleFarms,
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
import { formatDate } from '../utils/validation';
import { calculateTimeSpentAtFarm } from '../utils/serviceCalculator';
import {
  ArrowRightLeft,
  Building2,
  History,
  CheckCircle2,
  AlertTriangle,
  User,
} from 'lucide-react';

interface EmployeeTransferModuleProps {
  preselectedEmpId?: string;
}

export const EmployeeTransferModule: React.FC<EmployeeTransferModuleProps> = ({ preselectedEmpId }) => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const canTransfer = hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'transfer');
  const canViewTransfer = hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'view') || canTransfer;

  // Master Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [allFarmsList, setAllFarmsList] = useState<Farm[]>([]);
  const [allTransfers, setAllTransfers] = useState<FarmTransferRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Transfer Form State
  const [selectedEmpId, setSelectedEmpId] = useState(preselectedEmpId || '');
  const [newFarmId, setNewFarmId] = useState('');
  const [newDesignation, setNewDesignation] = useState('');
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [transferDate, setTransferDate] = useState(new Date().toISOString().split('T')[0]);
  const [onSiteAttendanceDate, setOnSiteAttendanceDate] = useState('');
  const [transferRemarks, setTransferRemarks] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  // Notification Banner
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (preselectedEmpId) {
      setSelectedEmpId(preselectedEmpId);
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

  const loadData = async () => {
    if (!userProfile || !canViewTransfer) {
      setEmployees([]);
      setAllTransfers([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // 1. Farms
      const farmSnap = await getDocs(collection(db, 'Farms'));
      const fetchedFarms = farmSnap.docs.map((d) => d.data() as Farm);
      setAllFarmsList(fetchedFarms);
      setFarms(getAccessibleFarms(userProfile, fetchedFarms));

      // 2. Designations
      const desigSnap = await getDocs(collection(db, 'Designations'));
      setDesignations(desigSnap.docs.map((d) => d.data() as Designation).filter(d => d.status === 'Active'));

      // 3. Employees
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
      tfList.sort((a, b) => new Date(b.createdDate || b.transferDate || 0).getTime() - new Date(a.createdDate || a.transferDate || 0).getTime());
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
    const f = allFarmsList.find((x) => x.farmId?.toLowerCase() === farmId?.toLowerCase())
      || farms.find((x) => x.farmId?.toLowerCase() === farmId?.toLowerCase());
    return f ? `${f.farmName} (${f.farmId})` : farmId;
  };

  const selectedEmployee = employees.find((e) => e.employeeId === selectedEmpId);

  // Selected employee's transfer records
  const selectedEmpTransfers = allTransfers.filter(
    (t) => t.employeeId && selectedEmpId && t.employeeId.trim().toLowerCase() === selectedEmpId.trim().toLowerCase()
  );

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
      setNotification({ type: 'error', text: `You are not authorized to transfer employees from farm "${selectedEmployee.farm}" in the active farm scope.` });
      setIsProcessing(false);
      return;
    }

    if (!newFarmId) {
      setNotification({ type: 'error', text: 'Please select a destination GP Farm.' });
      setIsProcessing(false);
      return;
    }

    const canonicalDestFarmId =
      resolveCanonicalFarmId(newFarmId, allFarmsList.length > 0 ? allFarmsList : farms) || newFarmId.trim();

    if (!canAccessFarm(userProfile, canonicalDestFarmId)) {
      setNotification({ type: 'error', text: `You are not authorized to transfer employees to destination farm "${canonicalDestFarmId}".` });
      setIsProcessing(false);
      return;
    }

    if (canonicalDestFarmId.toLowerCase() === (selectedEmployee.farm || '').trim().toLowerCase()) {
      setNotification({ type: 'error', text: 'Destination farm must be different from the employee\'s current farm.' });
      setIsProcessing(false);
      return;
    }

    if (!transferDate) {
      setNotification({ type: 'error', text: 'Please specify a valid Transfer Date.' });
      setIsProcessing(false);
      return;
    }

    if (!onSiteAttendanceDate) {
      setNotification({ type: 'error', text: 'Please select an On-site Attendance Date.' });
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
        transferDate: transferDate,
        onSiteAttendanceDate: onSiteAttendanceDate,
        transferRemarks: transferRemarks.trim() || `Transferred by ${userProfile?.fullName || 'Authorized Staff'} (${userProfile?.role || 'Staff'})`,
        transferredBy: userProfile?.fullName || userProfile?.role || 'Authorized Staff',
        createdDate: now,
      };

      await setDoc(doc(db, 'FarmTransferHistory', transferId), transferRecord);

      // 2. Update Employee profile (farm, designation, transferDate, onSiteAttendanceDate)
      await updateDoc(doc(db, 'Employees', targetEmpDocId), {
        farm: canonicalDestFarmId,
        designation: targetDesig,
        transferDate: transferDate,
        lastTransferDate: transferDate,
        onSiteAttendanceDate: onSiteAttendanceDate,
        lastUpdated: now,
      });
      invalidateDashboardCache('employee-transfer-module');

      setNotification({
        type: 'success',
        text: `Success: Employee ${selectedEmployee.employeeId} (${selectedEmployee.employeeName}) successfully transferred from ${selectedEmployee.farm} to ${canonicalDestFarmId} effective ${transferDate} (On-site Attendance: ${onSiteAttendanceDate}).`,
      });

      // Reset form fields
      setNewFarmId('');
      setNewDesignation('');
      setTransferRemarks('');
      setTransferDate(new Date().toISOString().split('T')[0]);
      setOnSiteAttendanceDate('');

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
            {/* 1. Select Employee */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Select Employee <span className="text-rose-500">*</span>
              </label>
              <select
                value={selectedEmpId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedEmpId(id);
                  const emp = employees.find((x) => x.employeeId === id);
                  if (emp) {
                    setNewDesignation(emp.designation);
                  }
                }}
                disabled={!canTransfer}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium"
              >
                <option value="">Select Employee by ID or Name...</option>
                {employees
                  .filter((e) => (e.employmentStatus || 'Active') === 'Active')
                  .map((emp) => (
                    <option key={emp.employeeId} value={emp.employeeId}>
                      {emp.employeeId} - {emp.employeeName} ({emp.designation} @ {emp.farm})
                    </option>
                  ))}
              </select>
              <p className="text-[10px] text-slate-400 mt-1">Only active employees within your assigned farm scope are eligible for transfer.</p>
            </div>

            {/* 2. Destination Farm */}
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
                {farms
                  .filter((f) => !selectedEmployee || f.farmId.toLowerCase() !== (selectedEmployee.farm || '').trim().toLowerCase())
                  .map((f) => (
                    <option key={f.farmId} value={f.farmId}>
                      {f.farmName} ({f.farmId}) — {f.farmLocation}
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

            {/* 4. Transfer Date */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Transfer Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={transferDate}
                onChange={(e) => setTransferDate(e.target.value)}
                disabled={!canTransfer || !selectedEmpId || isProcessing}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed font-mono"
              />
              <p className="text-[10px] text-slate-400 mt-1">Official effective date on which employee's farm transfer becomes effective.</p>
            </div>

            {/* 5. On-site Attendance Date */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                On-site Attendance Date <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={onSiteAttendanceDate}
                onChange={(e) => setOnSiteAttendanceDate(e.target.value)}
                disabled={!canTransfer || !selectedEmpId || isProcessing}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed font-mono"
              />
              <p className="text-[10px] text-slate-400 mt-1">Effective date from which attendance is considered effective at destination farm (Default: Empty).</p>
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
                disabled={!canTransfer || !selectedEmpId || !newFarmId || !transferDate || !onSiteAttendanceDate || isProcessing}
                className={`px-6 py-2.5 rounded-xl font-semibold text-xs shadow-sm transition flex items-center justify-center gap-2 ${
                  canTransfer && selectedEmpId && newFarmId && transferDate && onSiteAttendanceDate && !isProcessing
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
                    <p className="text-[11px] text-slate-700">Transfer Date: <strong className="font-mono">{transferDate}</strong></p>
                    <p className="text-[11px] text-blue-900">On-site Attendance: <strong className="font-mono">{onSiteAttendanceDate || 'Not Selected'}</strong></p>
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
                    <p className="text-xs font-medium">No transfer history available for this employee.</p>
                  </td>
                </tr>
              ) : (
                selectedEmpTransfers.map((t) => {
                  const spentResult = calculateTimeSpentAtFarm(t, allTransfers, selectedEmployee);
                  return (
                    <tr key={t.transferId} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 font-mono font-bold text-amber-600">{t.transferId}</td>
                      <td className="px-4 py-3 font-medium text-slate-600">{getFarmName(t.previousFarmId)}</td>
                      <td className="px-4 py-3 font-bold text-emerald-700">{getFarmName(t.newFarmId)}</td>
                      <td className="px-4 py-3 font-mono text-slate-700">{formatDate(t.transferDate)}</td>
                      <td className="px-4 py-3 font-mono font-semibold text-blue-900">{formatDate(t.onSiteAttendanceDate || t.transferDate)}</td>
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
          <span>{selectedEmployee ? `Showing ${selectedEmpTransfers.length} transfer record(s) for ${selectedEmployee.employeeName}` : 'Select an employee to view transfer history'}</span>
          <span>K&N's GP Poultry Farm Audit Trail</span>
        </div>
      </div>
    </div>
  );
};
