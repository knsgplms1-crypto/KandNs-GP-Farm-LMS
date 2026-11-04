import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { hasPermission, canAccessFarm } from '../../utils/permissionUtils';
import {
  Employee,
  FinancialYear,
  AttendanceRecord,
  LeaveRecord,
  CombinedLeaveTransaction,
  LeaveType,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  EmployeeQuotaSetup,
  Farm,
} from '../../types';
import { AttendanceDashboard } from './AttendanceDashboard';
import { CreateViewAttendance } from './CreateViewAttendance';
import { getCurrentAttendancePeriod } from '../../utils/attendanceUtils';
import {
  LayoutDashboard,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';

export const AttendanceManagement: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const userFarmId = userProfile?.assignedFarmId || '';

  // Tab State: Dashboard and Attendance Records
  const [activeTab, setActiveTab] = useState<'dashboard' | 'create_view'>('dashboard');

  // Deep linking / filter transfer states
  const [initialFiltersForRecords, setInitialFiltersForRecords] = useState<{
    fy?: string;
    month?: string;
    status?: string;
  }>({});
  const [initialWizardTrigger, setInitialWizardTrigger] = useState<{
    fyId: string;
    month: string;
  } | null>(null);

  // Data Collections
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [combinedTransactions, setCombinedTransactions] = useState<CombinedLeaveTransaction[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [holidayEvents, setHolidayEvents] = useState<GazettedHolidayEvent[]>([]);
  const [islamicEvents, setIslamicEvents] = useState<IslamicHolidayEvent[]>([]);
  const [quotaSetups, setQuotaSetups] = useState<EmployeeQuotaSetup[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Permissions
  const canView = hasPermission(userProfile, 'attendance', 'view');
  const canCreate = hasPermission(userProfile, 'attendance', 'create');
  const canEdit = hasPermission(userProfile, 'attendance', 'edit');
  const canFinalize = hasPermission(userProfile, 'attendance', 'finalize');
  const canDelete = hasPermission(userProfile, 'attendance', 'delete');
  const canExport = hasPermission(userProfile, 'attendance', 'export');

  // Load all foundational data
  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      // 1. Employees
      const empSnap = await getDocs(collection(db, 'Employees'));
      let eList = empSnap.docs.map((d) => d.data() as Employee);
      if (!isPM) {
        eList = eList.filter((e) => canAccessFarm(userProfile, e.farm));
      }
      setEmployees(eList);

      // 2. Farms
      const farmSnap = await getDocs(collection(db, 'Farms'));
      let fList = farmSnap.docs.map((d) => d.data() as Farm);
      if (!isPM) {
        fList = fList.filter((f) => canAccessFarm(userProfile, f.farmId));
      }
      setFarms(fList);

      // 3. Financial Years
      const fySnap = await getDocs(collection(db, 'FinancialYears'));
      const fyList = fySnap.docs.map((d) => d.data() as FinancialYear);
      setFinancialYears(fyList);

      // 4. Leave Types
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const ltList = ltSnap.docs.map((d) => d.data() as LeaveType);
      setLeaveTypes(ltList);

      // 5. Gazetted Holiday Events
      const gazSnap = await getDocs(collection(db, 'GazettedHolidayEvents'));
      setHolidayEvents(gazSnap.docs.map((d) => d.data() as GazettedHolidayEvent));

      // 6. Islamic Holiday Events
      const islSnap = await getDocs(collection(db, 'IslamicHolidayEvents'));
      setIslamicEvents(islSnap.docs.map((d) => d.data() as IslamicHolidayEvent));

      // 7. Quota Setups
      const setupSnap = await getDocs(collection(db, 'EmployeeQuotaSetups'));
      setQuotaSetups(setupSnap.docs.map((d) => d.data() as EmployeeQuotaSetup));

      // 8. Leave Records
      const recSnap = await getDocs(collection(db, 'LeaveRecords'));
      let rList = recSnap.docs.map((d) => d.data() as LeaveRecord);
      if (!isPM) {
        rList = rList.filter((r) => canAccessFarm(userProfile, r.farmId));
      }
      setLeaveRecords(rList);

      // 9. LeavesTransactions
      const txnSnap = await getDocs(collection(db, 'LeavesTransactions'));
      let tList = txnSnap.docs.map((d) => d.data() as CombinedLeaveTransaction);
      if (!isPM) {
        tList = tList.filter((t) => canAccessFarm(userProfile, t.farm));
      }
      setCombinedTransactions(tList);

      // 10. Attendance Records
      const attSnap = await getDocs(collection(db, 'AttendanceRecords'));
      let aList = attSnap.docs.map((d) => d.data() as AttendanceRecord);
      if (!isPM) {
        aList = aList.filter((a) => canAccessFarm(userProfile, a.farmId));
      }
      setAttendanceRecords(aList);
    } catch (err: any) {
      console.error('Error fetching Attendance module foundational data:', err);
      setError(err?.message || 'Failed to load Attendance data from server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [userProfile]);

  // Current Financial Year ID determined dynamically from current date (1 July - 30 June)
  const currentFYId = useMemo(() => {
    return getCurrentAttendancePeriod(new Date(), financialYears).financialYearId;
  }, [financialYears]);

  // Persistence handler for Attendance Record
  const handleSaveAttendanceRecord = async (record: AttendanceRecord) => {
    const docRef = doc(db, 'AttendanceRecords', record.id);
    await setDoc(docRef, record, { merge: true });

    // Update local state smoothly
    setAttendanceRecords((prev) => {
      const idx = prev.findIndex((r) => r.id === record.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = record;
        return copy;
      }
      return [record, ...prev];
    });
  };

  // Delete handler for Attendance Record
  const handleDeleteAttendanceRecord = async (recordId: string) => {
    const docRef = doc(db, 'AttendanceRecords', recordId);
    await deleteDoc(docRef);

    setAttendanceRecords((prev) => prev.filter((r) => r.id !== recordId));
  };

  // Tab navigation from Dashboard
  const handleDashboardNavigate = (
    tab: 'create_view',
    filterFY?: string,
    filterMonth?: string,
    filterStatus?: string
  ) => {
    setInitialFiltersForRecords({
      fy: filterFY,
      month: filterMonth,
      status: filterStatus,
    });
    setActiveTab('create_view');
  };

  // Launcher wizard directly from Dashboard
  const handleOpenCreateWizard = (fyId: string, month: string) => {
    setInitialWizardTrigger({ fyId, month });
    setActiveTab('create_view');
  };

  if (!canView) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-md mx-auto space-y-3">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
        <h3 className="text-base font-bold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-500">
          You do not have permission to access the Attendance Management module. Please contact your system administrator.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[350px] space-y-3 text-slate-500">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        <span className="text-xs font-semibold tracking-wider uppercase">
          Loading Attendance Management...
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Module Title Banner & Tab Navigation Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto p-1 bg-slate-100 rounded-xl">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
              activeTab === 'dashboard'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
            <span>Attendance Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('create_view')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
              activeTab === 'create_view'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Attendance Records</span>
          </button>
        </div>

        {/* Refresh button */}
        <button
          type="button"
          onClick={fetchData}
          className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer self-end sm:self-center"
          title="Refresh attendance data"
        >
          <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between text-xs text-rose-800">
          <span>{error}</span>
          <button onClick={fetchData} className="font-bold underline cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* TAB 1: ATTENDANCE DASHBOARD */}
      {activeTab === 'dashboard' && (
        <AttendanceDashboard
          employees={employees}
          financialYears={financialYears}
          attendanceRecords={attendanceRecords}
          currentFYId={currentFYId}
          onNavigateToTab={handleDashboardNavigate}
          onOpenCreateWizard={handleOpenCreateWizard}
        />
      )}

      {/* TAB 2: ATTENDANCE RECORDS */}
      {activeTab === 'create_view' && (
        <CreateViewAttendance
          employees={employees}
          farms={farms}
          financialYears={financialYears}
          attendanceRecords={attendanceRecords}
          leaveRecords={leaveRecords}
          combinedTransactions={combinedTransactions}
          leaveTypes={leaveTypes}
          holidayEvents={holidayEvents}
          islamicEvents={islamicEvents}
          quotaSetups={quotaSetups}
          currentFYId={currentFYId}
          userName={userProfile?.fullName || 'Staff'}
          canCreate={canCreate}
          canEdit={canEdit}
          canFinalize={canFinalize}
          canDelete={canDelete}
          canExport={canExport}
          onSaveAttendanceRecord={handleSaveAttendanceRecord}
          onDeleteAttendanceRecord={handleDeleteAttendanceRecord}
          initialWizardState={initialWizardTrigger}
          onClearInitialWizard={() => setInitialWizardTrigger(null)}
          initialFilters={initialFiltersForRecords}
        />
      )}
    </div>
  );
};

