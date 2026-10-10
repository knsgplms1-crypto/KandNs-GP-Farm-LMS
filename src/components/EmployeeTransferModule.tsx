import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc, updateDoc, query, where, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { hasPermission, canAccessFarm } from '../utils/permissionUtils';
import { Employee, Farm, FarmTransferRecord } from '../types';
import { formatDate } from '../utils/validation';
import {
  ArrowRightLeft,
  Building2,
  Briefcase,
  History,
  Calendar,
  Search,
  Filter,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  User,
  Shield,
  FileSpreadsheet,
} from 'lucide-react';

export const EmployeeTransferModule: React.FC = () => {
  const { userProfile, assignedFarm } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const userFarmId = userProfile?.assignedFarmId || '';
  const canTransfer = hasPermission(userProfile, 'employees', 'transfer');

  const [activeTab, setActiveTab] = useState<'transfer' | 'history'>('transfer');

  // Master Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [allTransfers, setAllTransfers] = useState<FarmTransferRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Transfer Form State
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [newFarmId, setNewFarmId] = useState('');
  const [newDesignation, setNewDesignation] = useState('');
  const [transferDate, setTransferDate] = useState(new Date().toISOString().split('T')[0]);
  const [transferRemarks, setTransferRemarks] = useState('');

  // History Filters & Search
  const [historySearch, setHistorySearch] = useState('');
  const [historyFarmFilter, setHistoryFarmFilter] = useState('ALL');

  // Notification Banner
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      // 1. Farms
      const farmSnap = await getDocs(collection(db, 'Farms'));
      setFarms(farmSnap.docs.map((d) => d.data() as Farm));

      // 2. Employees
      const empSnap = await getDocs(collection(db, 'Employees'));
      let empList = empSnap.docs.map((d) => d.data() as Employee);
      if (!isPM) {
        empList = empList.filter((e) => canAccessFarm(userProfile, e.farm));
      }
      setEmployees(empList);

      // 3. FarmTransferHistory
      const tfSnap = await getDocs(collection(db, 'FarmTransferHistory'));
      const tfList = tfSnap.docs.map((d) => d.data() as FarmTransferRecord);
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
  }, [userProfile]);

  const getFarmName = (farmId: string) => {
    const f = farms.find((x) => x.farmId?.toLowerCase() === farmId?.toLowerCase());
    return f ? `${f.farmName} (${f.farmId})` : farmId;
  };

  const selectedEmployee = employees.find((e) => e.employeeId === selectedEmpId);

  // Handle Transfer Submission
  const handleExecuteTransfer = async () => {
    setNotification(null);

    if (!isPM) {
      setNotification({ type: 'error', text: 'Only Production Managers have permission to execute employee farm transfers.' });
      return;
    }

    if (!selectedEmpId) {
      setNotification({ type: 'error', text: 'Please select an employee to transfer.' });
      return;
    }

    if (!selectedEmployee) {
      setNotification({ type: 'error', text: 'Selected employee record not found.' });
      return;
    }

    if (!newFarmId) {
      setNotification({ type: 'error', text: 'Please select a destination GP Farm.' });
      return;
    }

    if (newFarmId === selectedEmployee.farm) {
      setNotification({ type: 'error', text: 'Destination farm must be different from the employee\'s current farm.' });
      return;
    }

    if (!transferDate) {
      setNotification({ type: 'error', text: 'Please specify a valid transfer date.' });
      return;
    }

    try {
      const now = new Date().toISOString();
      const transferId = `TF-${Date.now()}`;
      const targetDesig = newDesignation || selectedEmployee.designation;

      // 1. Save FarmTransferHistory record
      const transferRecord: FarmTransferRecord = {
        transferId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        previousFarmId: selectedEmployee.farm,
        newFarmId: newFarmId,
        previousDesignation: selectedEmployee.designation,
        newDesignation: targetDesig,
        transferDate: transferDate,
        transferRemarks: transferRemarks.trim() || 'Transferred by Production Manager',
        transferredBy: userProfile?.fullName || 'Production Manager',
        createdDate: now,
      };

      await setDoc(doc(db, 'FarmTransferHistory', transferId), transferRecord);

      // 2. Update Employee profile (farm, designation, lastTransferDate/transferDate)
      await updateDoc(doc(db, 'Employees', selectedEmployee.employeeId), {
        farm: newFarmId,
        designation: targetDesig,
        transferDate: transferDate,
        lastTransferDate: transferDate,
        lastUpdated: now,
      });

      setNotification({
        type: 'success',
        text: `Success: Employee ${selectedEmployee.employeeId} (${selectedEmployee.employeeName}) successfully transferred from ${selectedEmployee.farm} to ${newFarmId} effective ${transferDate}.`,
      });

      // Reset form
      setSelectedEmpId('');
      setNewFarmId('');
      setNewDesignation('');
      setTransferRemarks('');
      setTransferDate(new Date().toISOString().split('T')[0]);

      await loadData();
      setActiveTab('history');
    } catch (err: any) {
      console.error('Error executing farm transfer:', err);
      setNotification({ type: 'error', text: 'Failed to execute transfer: ' + (err.message || '') });
    }
  };

  const filteredTransfers = allTransfers.filter((t) => {
    const matchesSearch =
      !historySearch.trim() ||
      t.employeeId.toLowerCase().includes(historySearch.toLowerCase()) ||
      t.employeeName.toLowerCase().includes(historySearch.toLowerCase()) ||
      t.transferId.toLowerCase().includes(historySearch.toLowerCase());

    const matchesFarm =
      historyFarmFilter === 'ALL' ||
      t.previousFarmId === historyFarmFilter ||
      t.newFarmId === historyFarmFilter;

    return matchesSearch && matchesFarm;
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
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

        {/* Sub-tab Switcher */}
        <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('transfer')}
            className={`px-4 py-2 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'transfer' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            <span>Initiate Transfer</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-4 py-2 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'history' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Transfer History ({allTransfers.length})</span>
          </button>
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

      {!isPM && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Notice: Employee Farm Transfers can only be executed by users with the <strong className="font-bold">Production Manager</strong> role. You are currently viewing transfer history in read-only mode.
          </span>
        </div>
      )}

      {/* TAB 1: INITIATE TRANSFER */}
      {activeTab === 'transfer' && (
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
                  disabled={!isPM}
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
                <p className="text-[10px] text-slate-400 mt-1">Only active employees are eligible for transfer.</p>
              </div>

              {/* 2. Destination Farm */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Destination Farm <span className="text-rose-500">*</span>
                </label>
                <select
                  value={newFarmId}
                  onChange={(e) => setNewFarmId(e.target.value)}
                  disabled={!isPM || !selectedEmpId}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium"
                >
                  <option value="">Select Destination GP Farm...</option>
                  {farms
                    .filter((f) => !selectedEmployee || f.farmId !== selectedEmployee.farm)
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
                <input
                  type="text"
                  value={newDesignation}
                  onChange={(e) => setNewDesignation(e.target.value)}
                  disabled={!isPM || !selectedEmpId}
                  placeholder="e.g. Senior Poultry Farm Manager"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed"
                />
                <p className="text-[10px] text-slate-400 mt-1">Defaults to current designation if left unchanged.</p>
              </div>

              {/* 4. Transfer Date */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Transfer Effective Date <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  disabled={!isPM || !selectedEmpId}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed font-mono"
                />
                <p className="text-[10px] text-slate-400 mt-1">Effective date of transfer recorded in audit history.</p>
              </div>

              {/* 5. Transfer Remarks */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Transfer Remarks / Order Reference <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <textarea
                  rows={3}
                  value={transferRemarks}
                  onChange={(e) => setTransferRemarks(e.target.value)}
                  disabled={!isPM || !selectedEmpId}
                  placeholder="e.g. Administrative transfer per annual rotation policy..."
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:cursor-not-allowed"
                />
              </div>

              {/* Submit Button */}
              <div className="pt-4 border-t border-slate-100 flex justify-end">
                <button
                  type="button"
                  onClick={handleExecuteTransfer}
                  disabled={!isPM || !selectedEmpId || !newFarmId}
                  className={`px-6 py-2.5 rounded-xl font-semibold text-xs shadow-sm transition flex items-center gap-2 ${
                    isPM && selectedEmpId && newFarmId
                      ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer'
                      : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                  }`}
                >
                  <ArrowRightLeft className="w-4 h-4" />
                  <span>Execute Farm Transfer</span>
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
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
                      <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">Transfer Destination</span>
                      <p className="font-bold text-slate-900">{getFarmName(newFarmId)}</p>
                      <p className="text-[11px] text-slate-600">Effective: {transferDate}</p>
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
      )}

      {/* TAB 2: TRANSFER HISTORY */}
      {activeTab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden space-y-4">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50">
            <div>
              <h2 className="text-base font-bold text-slate-900">Farm Transfer History & Audit Trail</h2>
              <p className="text-xs text-slate-500">
                Complete audit history of all employee farm transfers across K&N's Grand Parent poultry farms.
              </p>
            </div>

            {/* Search & Filter */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search ID, Name..."
                  className="pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <select
                value={historyFarmFilter}
                onChange={(e) => setHistoryFarmFilter(e.target.value)}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="ALL">All Farms</option>
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>
                    {f.farmName} ({f.farmId})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[11px] border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Transfer ID</th>
                  <th className="px-4 py-3 font-semibold">Employee ID & Name</th>
                  <th className="px-4 py-3 font-semibold">Previous Farm</th>
                  <th className="px-4 py-3 font-semibold">Destination Farm</th>
                  <th className="px-4 py-3 font-semibold">Designation</th>
                  <th className="px-4 py-3 font-semibold">Transfer Date</th>
                  <th className="px-4 py-3 font-semibold">Authorized By</th>
                  <th className="px-4 py-3 font-semibold">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                      Loading transfer history...
                    </td>
                  </tr>
                ) : filteredTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                      No farm transfer records found matching the specified criteria.
                    </td>
                  </tr>
                ) : (
                  filteredTransfers.map((t) => (
                    <tr key={t.transferId} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 font-mono font-bold text-amber-600">{t.transferId}</td>
                      <td className="px-4 py-3">
                        <span className="font-bold text-slate-900 block">{t.employeeName}</span>
                        <span className="font-mono text-blue-600 text-[11px]">{t.employeeId}</span>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-600">{getFarmName(t.previousFarmId)}</td>
                      <td className="px-4 py-3 font-bold text-emerald-700">{getFarmName(t.newFarmId)}</td>
                      <td className="px-4 py-3 text-slate-600">{t.newDesignation || t.previousDesignation}</td>
                      <td className="px-4 py-3 font-mono text-slate-700">{formatDate(t.transferDate)}</td>
                      <td className="px-4 py-3 text-slate-600">{t.transferredBy}</td>
                      <td className="px-4 py-3 text-slate-500 italic max-w-xs truncate" title={t.transferRemarks}>
                        {t.transferRemarks || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
            <span>Showing {filteredTransfers.length} of {allTransfers.length} transfer records</span>
            <span>K&N's GP Poultry Farm Audit Trail</span>
          </div>
        </div>
      )}
    </div>
  );
};
