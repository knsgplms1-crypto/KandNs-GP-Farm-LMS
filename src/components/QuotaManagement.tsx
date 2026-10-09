import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  doc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { canAccessFarm } from '../utils/permissionUtils';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  EmployeeQuotaSetup,
  CarryForwardRecord,
  LeaveRecord,
  Farm,
  Designation,
} from '../types';
import {
  LayoutDashboard,
  Users,
  Coins,
  ArrowRight,
  Calendar,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { INITIAL_DEFAULT_FINANCIAL_YEARS } from './quota/quotaUtils';
import { reconcileEmployeeQuotasList } from '../utils/leaveCalculations';
import { withExponentialBackoff } from '../utils/firestoreUtils';
import { QuotaDashboardTab } from './quota/QuotaDashboardTab';
import { EmployeeQuotaSetupTab } from './quota/EmployeeQuotaSetupTab';
import { BalanceAndHistoryTab } from './quota/BalanceAndHistoryTab';
import { CarryForwardTab } from './quota/CarryForwardTab';
import { FinancialYearTab } from './quota/FinancialYearTab';

export const QuotaManagement: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = false;
  const userFarmId = userProfile?.assignedFarmId || '';
  const userName = userProfile?.fullName || 'System User';

  // EXACT 5 Modules in exact order
  const [activeTab, setActiveTab] = useState<
    'dashboard' | 'setup' | 'balance' | 'carry_forward' | 'fy'
  >('dashboard');

  // Navigation Filter Context
  const [navTargetFilter, setNavTargetFilter] = useState<any>(null);

  // Master Data
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [quotas, setQuotas] = useState<EmployeeQuota[]>([]);
  const [quotaSetups, setQuotaSetups] = useState<EmployeeQuotaSetup[]>([]);
  const [carryForwardRecords, setCarryForwardRecords] = useState<CarryForwardRecord[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [selectedFYId, setSelectedFYId] = useState<string>('');
  const [loading, setLoading] = useState(true);

  // One-time Orphaned Quota Data Cleanup State
  const [cleanupResult, setCleanupResult] = useState<{
    eqDeleted: number;
    eqsDeleted: number;
    qaDeleted: number;
    cfDeleted: number;
    lbDeleted: number;
    success: boolean;
    hasRun: boolean;
  } | null>(null);
  const [cleaningUp, setCleaningUp] = useState(false);

  const runOrphanedCleanup = async () => {
    if (!isPM) return;
    setCleaningUp(true);
    try {
      // 1. Fetch ALL employee documents to get the definitive set of existing employees
      const empSnap = await getDocs(collection(db, 'Employees'));
      const existingEmployeeIds = new Set<string>();
      empSnap.docs.forEach((d) => {
        existingEmployeeIds.add(d.id.trim());
        const data = d.data();
        if (data && typeof data.employeeId === 'string') {
          existingEmployeeIds.add(data.employeeId.trim());
        }
      });

      // 2. Fetch the 5 collections to find orphaned entries
      const eqSnap = await getDocs(collection(db, 'EmployeeQuotas'));
      const eqsSnap = await getDocs(collection(db, 'EmployeeQuotaSetups'));
      const qaSnap = await getDocs(collection(db, 'QuotaAdjustments'));
      const cfSnap = await getDocs(collection(db, 'CarryForwardRecords'));
      const lbSnap = await getDocs(collection(db, 'LeaveBalances'));

      let eqDeleted = 0;
      let eqsDeleted = 0;
      let qaDeleted = 0;
      let cfDeleted = 0;
      let lbDeleted = 0;

      let batch = writeBatch(db);
      let batchCount = 0;

      const deleteRef = async (docRef: any) => {
        batch.delete(docRef);
        batchCount++;
        if (batchCount >= 200) {
          await batch.commit();
          batch = writeBatch(db);
          batchCount = 0;
        }
      };

      // Check EmployeeQuotas
      for (const d of eqSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          eqDeleted++;
        }
      }

      // Check EmployeeQuotaSetups
      for (const d of eqsSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          eqsDeleted++;
        }
      }

      // Check QuotaAdjustments
      for (const d of qaSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          qaDeleted++;
        }
      }

      // Check CarryForwardRecords
      for (const d of cfSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          cfDeleted++;
        }
      }

      // Check LeaveBalances
      for (const d of lbSnap.docs) {
        const empId = d.data().employeeId;
        if (!empId || !existingEmployeeIds.has(String(empId).trim())) {
          await deleteRef(d.ref);
          lbDeleted++;
        }
      }

      if (batchCount > 0) {
        await batch.commit();
      }

      setCleanupResult({
        eqDeleted,
        eqsDeleted,
        qaDeleted,
        cfDeleted,
        lbDeleted,
        success: true,
        hasRun: true,
      });

      // If any records were deleted, reload the master data to ensure the UI is in sync
      if (eqDeleted > 0 || eqsDeleted > 0 || qaDeleted > 0 || cfDeleted > 0 || lbDeleted > 0) {
        await loadMasterData();
      }
    } catch (err) {
      console.error('Error during one-time orphaned quota cleanup:', err);
      setCleanupResult({
        eqDeleted: 0,
        eqsDeleted: 0,
        qaDeleted: 0,
        cfDeleted: 0,
        lbDeleted: 0,
        success: false,
        hasRun: true,
      });
    } finally {
      setCleaningUp(false);
    }
  };

  // Load all required collections
  const loadMasterData = async () => {
    setLoading(true);
    try {
      // 1. Farms
      const farmSnap = await getDocs(collection(db, 'Farms'));
      setFarms(farmSnap.docs.map((d) => d.data() as Farm));

      // 2. Designations
      const desigSnap = await getDocs(collection(db, 'Designations'));
      setDesignations(desigSnap.docs.map((d) => d.data() as Designation));

      // 3. Leave Types (Master source for leave rules)
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const ltList = ltSnap.docs
        .map((d) => d.data() as LeaveType)
        .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(ltList);

      // 4. Employees
      const empSnap = await getDocs(collection(db, 'Employees'));
      let empList = empSnap.docs.map((d) => d.data() as Employee);
      empList = empList.filter((e) => (e.employmentStatus as string) !== 'Inactive');
      if (!isPM) {
        empList = empList.filter((e) => canAccessFarm(userProfile, e.farm));
      }
      setEmployees(empList);

      // 5. Financial Years (Seed defaults if none exist)
      const fySnap = await getDocs(collection(db, 'FinancialYears'));
      let fyList = fySnap.docs.map((d) => d.data() as FinancialYear);

      if (fyList.length === 0) {
        const batch = writeBatch(db);
        for (const defFY of INITIAL_DEFAULT_FINANCIAL_YEARS) {
          batch.set(doc(db, 'FinancialYears', defFY.id), defFY);
        }
        await withExponentialBackoff(() => batch.commit());
        fyList = [...INITIAL_DEFAULT_FINANCIAL_YEARS];
      }

      setFinancialYears(fyList);

      // Active current FY
      const currentFY = fyList.find((f) => f.status === 'Current') || fyList[0];
      if (currentFY && !selectedFYId) {
        setSelectedFYId(currentFY.id);
      }

      // 6. Leave Records
      const recSnap = await getDocs(collection(db, 'LeaveRecords'));
      const recList = recSnap.docs.map((d) => d.data() as LeaveRecord);
      setLeaveRecords(recList);

      // 7. Employee Quota Setups (Master year packages)
      const setupSnap = await getDocs(collection(db, 'EmployeeQuotaSetups'));
      const setupsList = setupSnap.docs.map((d) => d.data() as EmployeeQuotaSetup);
      setQuotaSetups(setupsList);

      // 8. Employee Quotas - Reconcile dynamically with authoritative leave usage engine
      const qSnap = await getDocs(collection(db, 'EmployeeQuotas'));
      let qList = qSnap.docs.map((d) => d.data() as EmployeeQuota);

      const reconciledQuotas = reconcileEmployeeQuotasList({
        quotas: qList,
        employees: empList,
        leaveTypes: ltList,
        financialYears: fyList,
        leaveRecords: recList,
        selectedFYId: selectedFYId || currentFY?.id,
      });
      setQuotas(reconciledQuotas);

      // 9. Carry Forward Records
      const cfSnap = await getDocs(collection(db, 'CarryForwardRecords'));
      setCarryForwardRecords(cfSnap.docs.map((d) => d.data() as CarryForwardRecord));
    } catch (err: any) {
      console.error('Error loading quota master data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMasterData();
  }, [userProfile]);

  useEffect(() => {
    if (!loading && isPM && !cleanupResult?.hasRun && !cleaningUp) {
      runOrphanedCleanup();
    }
  }, [loading, isPM]);

  const currentFY =
    financialYears.find((f) => f.id === selectedFYId) ||
    financialYears.find((f) => f.status === 'Current') ||
    null;

  // Handle Tab Navigation from Dashboard Cards
  const handleDashboardNavigate = (tab: any, filterState?: any) => {
    setActiveTab(tab);
    if (filterState) {
      setNavTargetFilter(filterState);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[400px] flex flex-col items-center justify-center text-slate-500 space-y-3">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        <p className="text-xs uppercase tracking-widest font-semibold">Loading Quota Management...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Banner Navigation */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Coins className="w-6 h-6 text-blue-600" />
            Quota Management System
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Year-based Quota Architecture: Dashboard, Employee Quota Setup Wizard, Quota Balance, Carry Forward, and Financial Year Management.
          </p>
        </div>

        <button
          type="button"
          onClick={loadMasterData}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer self-start md:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Data</span>
        </button>
      </div>

      {/* Cleanup Notification Banner */}
      {isPM && cleanupResult?.hasRun && (
        <div className={`p-4 rounded-2xl border transition-all ${
          cleanupResult.success
            ? 'bg-emerald-50/50 border-emerald-200 text-emerald-800'
            : 'bg-rose-50/50 border-rose-200 text-rose-800'
        } space-y-2`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
              </span>
              <h3 className="text-xs font-bold uppercase tracking-wider">
                Orphaned Quota Cleanup Status: {cleanupResult.success ? 'Successful' : 'Failed'}
              </h3>
            </div>
            <button
              onClick={runOrphanedCleanup}
              disabled={cleaningUp}
              className="text-[10px] font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 px-3 py-1 rounded-xl cursor-pointer transition shadow-xs self-start sm:self-auto"
            >
              {cleaningUp ? 'Running...' : 'Re-Run Cleanup'}
            </button>
          </div>
          <p className="text-xs text-slate-600">
            Automated guard checks resolved. Non-existent employees' quota documents have been purged to prevent configuration desynchronization.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] font-mono pt-1">
            <div className="bg-white p-2 rounded-xl border border-slate-200/60 shadow-xs">
              <span className="text-slate-400 block text-[9px] uppercase font-bold tracking-wider">EmployeeQuotas</span>
              <span className={`font-bold ${cleanupResult.eqDeleted > 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                {cleanupResult.eqDeleted} deleted
              </span>
            </div>
            <div className="bg-white p-2 rounded-xl border border-slate-200/60 shadow-xs">
              <span className="text-slate-400 block text-[9px] uppercase font-bold tracking-wider">EmployeeQuotaSetups</span>
              <span className={`font-bold ${cleanupResult.eqsDeleted > 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                {cleanupResult.eqsDeleted} deleted
              </span>
            </div>
            <div className="bg-white p-2 rounded-xl border border-slate-200/60 shadow-xs">
              <span className="text-slate-400 block text-[9px] uppercase font-bold tracking-wider">QuotaAdjustments</span>
              <span className={`font-bold ${cleanupResult.qaDeleted > 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                {cleanupResult.qaDeleted} deleted
              </span>
            </div>
            <div className="bg-white p-2 rounded-xl border border-slate-200/60 shadow-xs">
              <span className="text-slate-400 block text-[9px] uppercase font-bold tracking-wider">CarryForwardRecords</span>
              <span className={`font-bold ${cleanupResult.cfDeleted > 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                {cleanupResult.cfDeleted} deleted
              </span>
            </div>
            <div className="bg-white p-2 rounded-xl border border-slate-200/60 shadow-xs">
              <span className="text-slate-400 block text-[9px] uppercase font-bold tracking-wider">LeaveBalances</span>
              <span className={`font-bold ${cleanupResult.lbDeleted > 0 ? 'text-emerald-600' : 'text-slate-600'}`}>
                {cleanupResult.lbDeleted} deleted
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Exactly 5 Main Modules Navigation Tabs in Exact Order */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200">
        <button
          onClick={() => {
            setActiveTab('dashboard');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'dashboard'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>1. Dashboard</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('setup');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'setup'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>2. Employee Quota Setup</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('balance');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'balance'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Coins className="w-4 h-4" />
          <span>3. Quota Balance</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('carry_forward');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'carry_forward'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <ArrowRight className="w-4 h-4" />
          <span>4. Carry Forward</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('fy');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'fy'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>5. Financial Year Management</span>
        </button>
      </div>

      {/* Module 1: Dashboard */}
      {activeTab === 'dashboard' && (
        <QuotaDashboardTab
          currentFY={currentFY}
          allFYs={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          employees={employees}
          quotaSetups={quotaSetups}
          carryForwardRecords={carryForwardRecords}
          onNavigateTab={handleDashboardNavigate}
          isPM={isPM}
        />
      )}

      {/* Module 2: Employee Quota Setup (6-Step Wizard) */}
      {activeTab === 'setup' && (
        <EmployeeQuotaSetupTab
          employees={employees}
          farms={farms}
          designations={designations}
          leaveTypes={leaveTypes}
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          quotas={quotas}
          quotaSetups={quotaSetups}
          leaveRecords={leaveRecords}
          isPM={isPM}
          isGuest={isGuest}
          userFarmId={userFarmId}
          userName={userName}
          onRefreshData={loadMasterData}
          preselectedEmpId={navTargetFilter?.empId}
          initialFilterMode={navTargetFilter?.filter}
        />
      )}

      {/* Module 3: Quota Balance */}
      {activeTab === 'balance' && (
        <BalanceAndHistoryTab
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          quotas={quotas}
          quotaSetups={quotaSetups}
          leaveRecords={leaveRecords}
          isPM={isPM}
          userFarmId={userFarmId}
          onRefreshData={loadMasterData}
          userName={userName}
        />
      )}

      {/* Module 4: Carry Forward Wizard */}
      {activeTab === 'carry_forward' && (
        <CarryForwardTab
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          quotas={quotas}
          carryForwardRecords={carryForwardRecords}
          isPM={isPM}
          isGuest={isGuest}
          userFarmId={userFarmId}
          userName={userName}
          onRefreshData={loadMasterData}
        />
      )}

      {/* Module 5: Financial Year Management */}
      {activeTab === 'fy' && (
        <FinancialYearTab
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          quotas={quotas}
          leaveRecords={leaveRecords}
          isPM={isPM}
          isGuest={isGuest}
          userName={userName}
          onRefreshData={loadMasterData}
        />
      )}
    </div>
  );
};
