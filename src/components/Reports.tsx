import React, { useState, useEffect } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Employee, Farm, Designation, LeaveType, LeaveRecord, LeaveBalance, LeaveExtension } from '../types';
import { LeaveBreakdownTable } from './LeaveBreakdownTable';
import { calculateTotalService } from '../utils/serviceCalculator';
import {
  FileBarChart,
  Printer,
  Download,
  Filter,
  Users,
  Building2,
  Calendar,
  Layers,
  Clock,
  UserCheck,
} from 'lucide-react';

export const Reports: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = userProfile?.role === 'Guest';
  const userFarmId = userProfile?.assignedFarmId || '';

  // Exactly 6 Final Reports per Requirement 21:
  // 1. All Employees Bio Data
  // 2. Quantity Reports
  // 3. All Employees Leave Balance
  // 4. Employees On Duty
  // 5. Employees On Leave
  // 6. Employee Leave Record (Guest does NOT have access)
  const [selectedReportId, setSelectedReportId] = useState<number>(1);

  // Master Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [leaveBalances, setLeaveBalances] = useState<LeaveBalance[]>([]);
  const [leaveExtensions, setLeaveExtensions] = useState<LeaveExtension[]>([]);
  const [loading, setLoading] = useState(true);

  // Common Filters
  const [filterFarm, setFilterFarm] = useState(isPM ? 'ALL' : userFarmId);
  const [filterDesignation, setFilterDesignation] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterEmpId, setFilterEmpId] = useState('');
  const [filterEmpName, setFilterEmpName] = useState('');
  const [joiningFrom, setJoiningFrom] = useState('');
  const [joiningTo, setJoiningTo] = useState('');

  // Report 6 Employee Leave Record Specific Filters
  const [r6EmpId, setR6EmpId] = useState('');
  const [r6DateRangeMode, setR6DateRangeMode] = useState<'Weekly' | 'Monthly' | 'Yearly' | 'Custom'>('Monthly');
  const [r6CustomStart, setR6CustomStart] = useState('');
  const [r6CustomEnd, setR6CustomEnd] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const fSnap = await getDocs(collection(db, 'Farms'));
      setFarms(fSnap.docs.map((d) => d.data() as Farm));

      const dSnap = await getDocs(collection(db, 'Designations'));
      setDesignations(dSnap.docs.map((d) => d.data() as Designation));

      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      setLeaveTypes(ltSnap.docs.map((d) => d.data() as LeaveType));

      const eSnap = await getDocs(collection(db, 'Employees'));
      let empList = eSnap.docs.map((d) => d.data() as Employee);
      if (!isPM) {
        empList = empList.filter((e) => e.farm === userFarmId);
      }
      setEmployees(empList);

      const rSnap = await getDocs(collection(db, 'LeaveRecords'));
      let recList = rSnap.docs.map((d) => d.data() as LeaveRecord);
      if (!isPM) {
        recList = recList.filter((r) => r.farmId === userFarmId);
      }
      setLeaveRecords(recList);

      const bSnap = await getDocs(collection(db, 'LeaveBalances'));
      setLeaveBalances(bSnap.docs.map((d) => d.data() as LeaveBalance));

      const extSnap = await getDocs(collection(db, 'LeaveExtensions'));
      setLeaveExtensions(extSnap.docs.map((d) => d.data() as LeaveExtension));
    } catch (err: any) {
      console.error('Failed to load report data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [userProfile]);

  const handlePrint = () => {
    window.print();
  };

  const handleExportCSV = (filename: string, rows: string[][]) => {
    const csvContent =
      'data:text/csv;charset=utf-8,' + rows.map((e) => e.map((x) => `"${x}"`).join(',')).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `${filename}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Title & Print Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <FileBarChart className="w-5 h-5 text-blue-600" />
            Official Reports & Statements
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            View, filter, print, and export authoritative institutional reports.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-600" />
            Print Report
          </button>
        </div>
      </div>

      {/* 6 Report Selector Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {[
          { id: 1, title: '1. All Employees', icon: Users },
          { id: 2, title: '2. Employees Quantity', icon: Building2 },
          { id: 3, title: '3. Leave Balances', icon: Layers },
          { id: 4, title: '4. On Duty', icon: UserCheck },
          { id: 5, title: '5. On Leave', icon: Clock },
          { id: 6, title: '6. Leave Record', icon: Calendar, restrictedForGuest: true },
        ].map((r) => {
          if (r.restrictedForGuest && isGuest) return null;
          const Icon = r.icon;
          const isActive = selectedReportId === r.id;

          return (
            <button
              key={r.id}
              onClick={() => setSelectedReportId(r.id)}
              className={`p-3 rounded-xl border text-left transition flex flex-col justify-between cursor-pointer ${
                isActive
                  ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 hover:border-slate-300'
              }`}
            >
              <Icon className={`w-4 h-4 mb-2 ${isActive ? 'text-white' : 'text-slate-400'}`} />
              <span className="text-xs font-bold leading-tight">{r.title}</span>
            </button>
          );
        })}
      </div>

      {/* ============================================================= */}
      {/* REPORT 1: ALL EMPLOYEES BIO DATA */}
      {/* ============================================================= */}
      {selectedReportId === 1 && (() => {
        const filtered = employees.filter((e) => {
          const matchFarm = filterFarm === 'ALL' || e.farm === filterFarm;
          const matchDesig = filterDesignation === 'ALL' || e.designation === filterDesignation;
          const matchStatus = filterStatus === 'ALL' || e.employeeStatus === filterStatus;
          const matchId = !filterEmpId || e.employeeId.toLowerCase().includes(filterEmpId.toLowerCase());
          const matchName = !filterEmpName || e.employeeName.toLowerCase().includes(filterEmpName.toLowerCase());
          const matchFrom = !joiningFrom || e.joiningDate >= joiningFrom;
          const matchTo = !joiningTo || e.joiningDate <= joiningTo;
          return matchFarm && matchDesig && matchStatus && matchId && matchName && matchFrom && matchTo;
        });

        return (
          <div className="space-y-4">
            {/* Filters */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs shadow-sm">
              <input
                type="text"
                placeholder="Search Employee ID..."
                value={filterEmpId}
                onChange={(e) => setFilterEmpId(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <input
                type="text"
                placeholder="Search Employee Name..."
                value={filterEmpName}
                onChange={(e) => setFilterEmpName(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <select
                value={filterFarm}
                onChange={(e) => setFilterFarm(e.target.value)}
                disabled={!isPM}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                {isPM && <option value="ALL">All Farms</option>}
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>{f.farmName}</option>
                ))}
              </select>
              <select
                value={filterDesignation}
                onChange={(e) => setFilterDesignation(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="ALL">All Designations</option>
                {designations.map((d) => (
                  <option key={d.designationId} value={d.designationName}>{d.designationName}</option>
                ))}
              </select>
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => {
                  const headers = ['Employee ID', 'Name', 'Designation', 'Farm', 'Joining Date', 'Total Service', 'Last Transfer Date', 'Employment Status', 'Leave Status'];
                  const rows = [
                    headers,
                    ...filtered.map((e) => [
                      e.employeeId,
                      e.employeeName,
                      e.designation,
                      e.farm,
                      e.joiningDate,
                      calculateTotalService(e.joiningDate),
                      e.lastTransferDate || '—',
                      e.employmentStatus || 'Active',
                      e.employeeStatus,
                    ]),
                  ];
                  handleExportCSV('All_Employees_Bio_Data', rows);
                }}
                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-600" />
                Export CSV
              </button>
            </div>

            {/* Table */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[11px] border-b border-slate-200 font-semibold">
                  <tr>
                    <th className="px-4 py-3.5">Employee ID</th>
                    <th className="px-4 py-3.5">Name</th>
                    <th className="px-4 py-3.5">Designation</th>
                    <th className="px-4 py-3.5">Farm</th>
                    <th className="px-4 py-3.5">Joining Date</th>
                    <th className="px-4 py-3.5">Total Service</th>
                    <th className="px-4 py-3.5">Last Transfer Date</th>
                    <th className="px-4 py-3.5">Employment Status</th>
                    <th className="px-4 py-3.5">Leave Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((e) => (
                    <tr key={e.employeeId} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-2.5 font-mono font-bold text-blue-700">{e.employeeId}</td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{e.employeeName}</td>
                      <td className="px-4 py-2.5 text-slate-600">{e.designation}</td>
                      <td className="px-4 py-2.5 text-slate-600">{e.farm}</td>
                      <td className="px-4 py-2.5 text-slate-600">{e.joiningDate}</td>
                      <td className="px-4 py-2.5 text-slate-800 font-medium whitespace-nowrap">{calculateTotalService(e.joiningDate)}</td>
                      <td className="px-4 py-2.5 text-slate-600 font-mono text-[11px]">{e.lastTransferDate || '—'}</td>
                      <td className="px-4 py-2.5 font-medium">
                        <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          (e.employmentStatus || 'Active') === 'Active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-300'
                        }`}>
                          {e.employmentStatus || 'Active'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-medium">
                        <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          e.employeeStatus === 'Present/Active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : e.employeeStatus === 'On Leave'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}>
                          {e.employeeStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">No records found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* ============================================================= */}
      {/* REPORT 2: QUANTITY REPORTS (Counts only) */}
      {/* ============================================================= */}
      {selectedReportId === 2 && (() => {
        const farmListToUse = isPM ? farms : farms.filter((f) => f.farmId === userFarmId);

        return (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900 mb-4">Quantity Statistics (Counts Farm-wise)</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[11px] border-b border-slate-200 font-semibold">
                    <tr>
                      <th className="px-4 py-3.5">Farm ID</th>
                      <th className="px-4 py-3.5">Farm Name</th>
                      <th className="px-4 py-3.5 text-right">Total Employees</th>
                      <th className="px-4 py-3.5 text-right">Employees On Duty</th>
                      <th className="px-4 py-3.5 text-right">Employees On Leave</th>
                      <th className="px-4 py-3.5 text-right">Employees Overdue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {farmListToUse.map((f) => {
                      const empOfFarm = employees.filter((e) => e.farm === f.farmId);
                      const onDuty = empOfFarm.filter((e) => e.employeeStatus === 'Present/Active').length;
                      const onLeave = empOfFarm.filter((e) => e.employeeStatus === 'On Leave').length;
                      const overdue = empOfFarm.filter((e) => e.employeeStatus === 'Overdue').length;

                      return (
                        <tr key={f.farmId} className="hover:bg-slate-50/80 transition">
                          <td className="px-4 py-3 font-mono font-bold text-blue-700">{f.farmId}</td>
                          <td className="px-4 py-3 font-semibold text-slate-900">{f.farmName}</td>
                          <td className="px-4 py-3 text-right font-bold text-slate-900">{empOfFarm.length}</td>
                          <td className="px-4 py-3 text-right font-bold text-emerald-600">{onDuty}</td>
                          <td className="px-4 py-3 text-right font-bold text-amber-600">{onLeave}</td>
                          <td className="px-4 py-3 text-right font-bold text-rose-600">{overdue}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ============================================================= */}
      {/* REPORT 3: ALL EMPLOYEES LEAVE BALANCE */}
      {/* ============================================================= */}
      {selectedReportId === 3 && (() => {
        const filtered = employees.filter((e) => {
          const matchFarm = filterFarm === 'ALL' || e.farm === filterFarm;
          const matchDesig = filterDesignation === 'ALL' || e.designation === filterDesignation;
          const matchId = !filterEmpId || e.employeeId.toLowerCase().includes(filterEmpId.toLowerCase());
          return matchFarm && matchDesig && matchId;
        });

        return (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs shadow-sm">
              <input
                type="text"
                placeholder="Search Employee ID..."
                value={filterEmpId}
                onChange={(e) => setFilterEmpId(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <select
                value={filterFarm}
                onChange={(e) => setFilterFarm(e.target.value)}
                disabled={!isPM}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                {isPM && <option value="ALL">All Farms</option>}
                {farms.map((f) => (
                  <option key={f.farmId} value={f.farmId}>{f.farmName}</option>
                ))}
              </select>
              <select
                value={filterDesignation}
                onChange={(e) => setFilterDesignation(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="ALL">All Designations</option>
                {designations.map((d) => (
                  <option key={d.designationId} value={d.designationName}>{d.designationName}</option>
                ))}
              </select>
            </div>

            <div className="space-y-3">
              {filtered.map((emp) => {
                const bals = leaveBalances.filter((b) => b.employeeId === emp.employeeId);
                return (
                  <div key={emp.employeeId} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-sm">
                    <div className="flex justify-between items-center text-xs">
                      <div>
                        <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">{emp.employeeId}</span>
                        <span className="mx-2 text-slate-300">|</span>
                        <span className="font-bold text-slate-900">{emp.employeeName}</span>
                        <span className="mx-2 text-slate-300">|</span>
                        <span className="text-slate-500">{emp.designation}</span>
                      </div>
                      <span className="text-slate-500 text-xs font-medium bg-slate-100 px-2 py-0.5 rounded border border-slate-200">Farm: {emp.farm}</span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px]">
                      {leaveTypes.map((lt) => {
                        const b = bals.find((x) => x.leaveTypeId === lt.leaveTypeId);
                        const isUnlimited = lt.quotaType === 'Unlimited';
                        const total = isUnlimited ? '∞' : b?.totalQuota ?? lt.totalQuota;
                        const used = b?.used ?? 0;
                        const remaining = isUnlimited ? '∞' : b?.remaining ?? lt.totalQuota;

                        return (
                          <div key={lt.leaveTypeId} className="p-2 bg-slate-50 rounded-lg border border-slate-200">
                            <span className="font-semibold text-slate-800 block truncate">{lt.leaveTypeName}</span>
                            <div className="flex justify-between text-[10px] mt-1 text-slate-500 font-mono">
                              <span>T:{total}</span>
                              <span className="text-amber-600 font-semibold">U:{used}</span>
                              <span className="text-emerald-600 font-bold">R:{remaining}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* ============================================================= */}
      {/* REPORT 4: EMPLOYEES ON DUTY */}
      {/* ============================================================= */}
      {selectedReportId === 4 && (() => {
        const filtered = employees.filter((e) => {
          const isDuty = e.employeeStatus === 'Present/Active';
          const matchFarm = filterFarm === 'ALL' || e.farm === filterFarm;
          const matchDesig = filterDesignation === 'ALL' || e.designation === filterDesignation;
          return isDuty && matchFarm && matchDesig;
        });

        return (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[11px] border-b border-slate-200 font-semibold">
                  <tr>
                    <th className="px-4 py-3.5">Employee ID</th>
                    <th className="px-4 py-3.5">Name</th>
                    <th className="px-4 py-3.5">Designation</th>
                    <th className="px-4 py-3.5">Farm</th>
                    <th className="px-4 py-3.5">Joining Date</th>
                    <th className="px-4 py-3.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((e) => (
                    <tr key={e.employeeId} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-2.5 font-mono font-bold text-blue-700">{e.employeeId}</td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{e.employeeName}</td>
                      <td className="px-4 py-2.5 text-slate-600">{e.designation}</td>
                      <td className="px-4 py-2.5 text-slate-600">{e.farm}</td>
                      <td className="px-4 py-2.5 text-slate-600">{e.joiningDate}</td>
                      <td className="px-4 py-2.5">
                        <span className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {e.employeeStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">No on-duty employees found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* ============================================================= */}
      {/* REPORT 5: EMPLOYEES ON LEAVE */}
      {/* ============================================================= */}
      {selectedReportId === 5 && (() => {
        const filtered = leaveRecords.filter((r) => {
          const matchFarm = filterFarm === 'ALL' || r.farmId === filterFarm;
          const matchDesig = filterDesignation === 'ALL' || r.designation === filterDesignation;
          const isNotReturned = r.status === 'Active' || r.status === 'Overdue' || r.status === 'Scheduled';
          return matchFarm && matchDesig && isNotReturned;
        });

        return (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs text-slate-700">
                <thead className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[11px] border-b border-slate-200 font-semibold">
                  <tr>
                    <th className="px-4 py-3.5">Leave ID</th>
                    <th className="px-4 py-3.5">Employee</th>
                    <th className="px-4 py-3.5">Farm</th>
                    <th className="px-4 py-3.5">Leave Start</th>
                    <th className="px-4 py-3.5">Expected Return</th>
                    <th className="px-4 py-3.5">Days</th>
                    <th className="px-4 py-3.5">Leave Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((r) => (
                    <tr key={r.leaveId} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-2.5 font-mono font-bold text-blue-700">{r.leaveId}</td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{r.employeeName} ({r.employeeId})</td>
                      <td className="px-4 py-2.5 text-slate-600">{r.farmId}</td>
                      <td className="px-4 py-2.5 text-slate-600">{r.leaveStartDate}</td>
                      <td className="px-4 py-2.5 text-slate-800 font-medium">{r.expectedReturnDate}</td>
                      <td className="px-4 py-2.5 font-bold text-slate-900">{r.totalLeaveDays}d</td>
                      <td className="px-4 py-2.5">
                        <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold border ${
                          r.status === 'Overdue'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}>
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">No active/overdue leaves currently found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* ============================================================= */}
      {/* REPORT 6: EMPLOYEE LEAVE RECORD (Guest does NOT have access) */}
      {/* ============================================================= */}
      {selectedReportId === 6 && !isGuest && (() => {
        const emp = employees.find((e) => e.employeeId === r6EmpId);
        const empLeaves = leaveRecords.filter((r) => r.employeeId === r6EmpId);

        return (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                Employee Leave Record (Individual Dossier)
              </h3>
              <p className="text-xs text-slate-500">
                Rule: Each Leave ID must appear as ONE transaction row with all leave-type details consolidated.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Select Employee</label>
                  <select
                    value={r6EmpId}
                    onChange={(e) => setR6EmpId(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="">-- Choose Employee --</option>
                    {employees.map((e) => (
                      <option key={e.employeeId} value={e.employeeId}>
                        {e.employeeId} - {e.employeeName} ({e.farm})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Date Range Mode</label>
                  <select
                    value={r6DateRangeMode}
                    onChange={(e) => setR6DateRangeMode(e.target.value as any)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="Weekly">Weekly</option>
                    <option value="Monthly">Monthly</option>
                    <option value="Yearly">Yearly</option>
                    <option value="Custom">Custom Date Range</option>
                  </select>
                </div>
              </div>

              {emp && (
                <div className="pt-4 border-t border-slate-200 space-y-4">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 text-xs gap-3">
                    <div>
                      <span className="text-slate-500 block">Employee ID:</span>
                      <span className="font-mono font-bold text-blue-700">{emp.employeeId}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Name:</span>
                      <span className="font-bold text-slate-900">{emp.employeeName}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Farm:</span>
                      <span className="text-slate-800 font-medium">{emp.farm}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Designation:</span>
                      <span className="text-slate-800 font-medium">{emp.designation}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Joining Date:</span>
                      <span className="text-slate-800 font-medium">{emp.joiningDate}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Daily-Wage Date:</span>
                      <span className="text-slate-800">{emp.dailyWageHiringDate || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Date of Birth:</span>
                      <span className="text-slate-800">{emp.dateOfBirth || 'N/A'}</span>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white shadow-sm">
                    <table className="w-full text-left text-xs text-slate-700">
                      <thead className="bg-slate-50 text-slate-700 uppercase tracking-wider text-[11px] border-b border-slate-200 font-semibold">
                        <tr>
                          <th className="px-4 py-3.5">Leave ID</th>
                          <th className="px-4 py-3.5">Start Date</th>
                          <th className="px-4 py-3.5">Expected Return</th>
                          <th className="px-4 py-3.5">Leave Type Details</th>
                          <th className="px-4 py-3.5">Total Days</th>
                          <th className="px-4 py-3.5">Current Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {empLeaves.map((l) => (
                          <tr key={l.leaveId} className="hover:bg-slate-50/80 transition">
                            <td className="px-4 py-3 font-mono font-bold text-blue-700">{l.leaveId}</td>
                            <td className="px-4 py-3 text-slate-600">{l.leaveStartDate}</td>
                            <td className="px-4 py-3 font-semibold text-slate-800">{l.expectedReturnDate}</td>
                            <td className="px-4 py-3 min-w-[320px]">
                              <LeaveBreakdownTable
                                selectedLeaveTypes={l.selectedLeaveTypes}
                                extensions={leaveExtensions.filter((e) => e.leaveId === l.leaveId)}
                                leaveTypes={leaveTypes}
                                employeeBalances={leaveBalances.filter((b) => b.employeeId === l.employeeId)}
                              />
                            </td>
                            <td className="px-4 py-3 font-bold text-slate-900">{l.totalLeaveDays}d</td>
                            <td className="px-4 py-3 font-semibold text-slate-700">
                              <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                l.status === 'Returned'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : l.status === 'Overdue'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}>
                                {l.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                        {empLeaves.length === 0 && (
                          <tr>
                            <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                              No leave records found for this employee.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};
