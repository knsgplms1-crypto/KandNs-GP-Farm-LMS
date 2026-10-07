import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { hasPermission, canAccessFarm } from '../utils/permissionUtils';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  QuotaAdjustment,
  CarryForwardRecord,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  Farm,
  Designation,
} from '../types';
import {
  LayoutDashboard,
  Users,
  TrendingUp,
  FileText,
  ArrowRight,
  Calendar,
  FileSpreadsheet,
  Coins,
  Loader2,
  RefreshCw,
  Sparkles,
  Moon,
} from 'lucide-react';
import { INITIAL_DEFAULT_FINANCIAL_YEARS, calculateUsedLeaveInYear } from './quota/quotaUtils';
import { reconcileEmployeeQuotasList } from '../utils/leaveCalculations';
import { QuotaDashboardTab } from './quota/QuotaDashboardTab';
import { EmployeeQuotaSetupTab } from './quota/EmployeeQuotaSetupTab';
import { GazettedEntitlementSetupTab } from './quota/GazettedEntitlementSetupTab';
import { IslamicEntitlementSetupTab } from './quota/IslamicEntitlementSetupTab';
import { QuotaAdjustmentTab } from './quota/QuotaAdjustmentTab';
import { BalanceAndHistoryTab } from './quota/BalanceAndHistoryTab';
import { CarryForwardTab } from './quota/CarryForwardTab';
import { FinancialYearTab } from './quota/FinancialYearTab';
import { QuotaReportsTab } from './quota/QuotaReportsTab';

export const QuotaManagement: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = false;
  const canSetupQuotas = hasPermission(userProfile, 'quotas', 'setup');
  const canAdjustQuotas = hasPermission(userProfile, 'quotas', 'adjust');
  const canProcessCarryForward = hasPermission(userProfile, 'quotas', 'carry_forward');
  const canManageFinancialYears = hasPermission(userProfile, 'quotas', 'manage_fy');
  const userFarmId = userProfile?.assignedFarmId || '';
  const userName = userProfile?.fullName || 'System User';

  const [activeTab, setActiveTab] = useState<
    'dashboard' | 'setup' | 'gazetted_setup' | 'islamic_setup' | 'adjustment' | 'balance' | 'carry_forward' | 'fy' | 'reports'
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
  const [adjustments, setAdjustments] = useState<QuotaAdjustment[]>([]);
  const [carryForwardRecords, setCarryForwardRecords] = useState<CarryForwardRecord[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [selectedFYId, setSelectedFYId] = useState<string>('');
  const [loading, setLoading] = useState(true);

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
        // Auto-seed default financial years into Firestore
        const batch = writeBatch(db);
        for (const defFY of INITIAL_DEFAULT_FINANCIAL_YEARS) {
          batch.set(doc(db, 'FinancialYears', defFY.id), defFY);
        }
        await batch.commit();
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

      // 7. Extensions & Closures
      const extSnap = await getDocs(collection(db, 'LeaveExtensions'));
      const extList = extSnap.docs.map((d) => d.data() as LeaveExtension);

      const clsSnap = await getDocs(collection(db, 'LeaveClosures'));
      const clsList = clsSnap.docs.map((d) => d.data() as LeaveClosure);

      // 8. Employee Quotas - Reconcile dynamically with authoritative leave usage engine
      const qSnap = await getDocs(collection(db, 'EmployeeQuotas'));
      let qList = qSnap.docs.map((d) => d.data() as EmployeeQuota);

      const reconciledQuotas = reconcileEmployeeQuotasList({
        quotas: qList,
        employees: empList,
        leaveTypes: ltList,
        financialYears: fyList,
        leaveRecords: recList,
        extensions: extList,
        closures: clsList,
        selectedFYId: selectedFYId || currentFY?.id,
      });
      setQuotas(reconciledQuotas);

      // 9. Quota Adjustments
      const adjSnap = await getDocs(collection(db, 'QuotaAdjustments'));
      const adjList = adjSnap.docs.map((d) => d.data() as QuotaAdjustment);
      adjList.sort((a, b) => (b.adjustmentDate || '').localeCompare(a.adjustmentDate || ''));
      setAdjustments(adjList);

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

  // Compute Dashboard Metrics dynamically from actual Firestore data
  const currentFY = financialYears.find((f) => f.id === selectedFYId) || financialYears.find((f) => f.status === 'Current') || null;

  // Farm-scoped active employees
  const scopedEmployees = employees.filter((e) => isPM || !userFarmId || e.farm === userFarmId);
  const totalActiveEmployees = scopedEmployees.length;

  const activeLeaveTypes = leaveTypes.filter((lt) => lt.status === 'Active');

  // Employee quota stats in selected FY
  const quotasInSelectedFY = quotas.filter((q) => {
    if (q.financialYearId !== selectedFYId) return false;
    if (!isPM && userFarmId && q.farmId !== userFarmId) return false;
    return true;
  });

  const employeeIdsWithQuota = new Set(quotasInSelectedFY.map((q) => q.employeeId));
  const employeesWithQuotaCount = employeeIdsWithQuota.size;

  let employeesWithCompleteQuotaCount = 0;
  scopedEmployees.forEach((emp) => {
    const empQuotas = quotasInSelectedFY.filter((q) => q.employeeId === emp.employeeId);
    if (empQuotas.length >= activeLeaveTypes.length && activeLeaveTypes.length > 0) {
      employeesWithCompleteQuotaCount++;
    }
  });

  const employeesWithoutQuotaCount = Math.max(0, totalActiveEmployees - employeesWithQuotaCount);

  // Totals
  const totalAllocatedQuota = quotasInSelectedFY
    .filter((q) => q.quotaType !== 'Unlimited')
    .reduce((sum, q) => sum + (q.revisedQuota || q.originalQuota || 0), 0);

  const adjustmentsInFY = adjustments.filter((a) => {
    if (a.financialYearId !== selectedFYId) return false;
    if (!isPM && userFarmId && a.farmId !== userFarmId) return false;
    return true;
  });

  const totalAdjustmentsCount = adjustmentsInFY.length;
  const totalAdjustmentsNet = adjustmentsInFY.reduce((sum, a) => sum + (a.adjustmentQuantity || 0), 0);

  const totalUsed = quotasInSelectedFY.reduce((sum, q) => sum + (q.used || 0), 0);

  const totalRemaining = quotasInSelectedFY
    .filter((q) => q.quotaType !== 'Unlimited')
    .reduce((sum, q) => sum + (q.remaining || 0), 0);

  const totalCarryForward = quotasInSelectedFY.reduce((sum, q) => sum + (q.carryForward || 0), 0);

  const cfInFY = carryForwardRecords.filter((cf) => {
    if (cf.newFinancialYearId !== selectedFYId) return false;
    if (!isPM && userFarmId && cf.farmId !== userFarmId) return false;
    return true;
  });

  const carryForwardCompletedCount = cfInFY.filter((cf) => cf.status === 'Completed').length;
  // Pending eligible carry forward count (employees with carry forward eligible leave types like AL who have closing balance but no completed transfer)
  const carryForwardPendingCount = cfInFY.filter((cf) => cf.status === 'Pending').length;

  // Quota Exceptions list
  const exceptionsList: {
    employeeId: string;
    employeeName: string;
    farmId: string;
    issue: string;
    severity: 'high' | 'medium';
  }[] = [];

  scopedEmployees.forEach((emp) => {
    const empQuotas = quotasInSelectedFY.filter((q) => q.employeeId === emp.employeeId);
    if (empQuotas.length === 0) {
      exceptionsList.push({
        employeeId: emp.employeeId,
        employeeName: emp.employeeName,
        farmId: emp.farm,
        issue: 'No quota initialized for this Financial Year',
        severity: 'high',
      });
    } else if (empQuotas.length < activeLeaveTypes.length) {
      exceptionsList.push({
        employeeId: emp.employeeId,
        employeeName: emp.employeeName,
        farmId: emp.farm,
        issue: `Incomplete quota configuration (${empQuotas.length}/${activeLeaveTypes.length} types)`,
        severity: 'medium',
      });
    }
  });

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
            Centralized Leave Quotas, Financial Year Governance, Audit Logs, and Carry Forward for K&N's GP Farms.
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

      {/* 7 Functional Areas Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200">
        <button
          onClick={() => {
            setActiveTab('dashboard');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'dashboard'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>1. Quota Dashboard</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('setup');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'setup'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>2. Employee Quota Setup</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('gazetted_setup');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'gazetted_setup'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          <span>3. Gazetted Setup</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('islamic_setup');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'islamic_setup'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Moon className="w-4 h-4" />
          <span>4. Islamic Holidays Setup</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('adjustment');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'adjustment'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>3. Quota Adjustment</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('balance');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'balance'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>4. Balance & History</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('carry_forward');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'carry_forward'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <ArrowRight className="w-4 h-4" />
          <span>5. Carry Forward</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('fy');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'fy'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>6. Financial Year</span>
        </button>

        <button
          onClick={() => {
            setActiveTab('reports');
            setNavTargetFilter(null);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap cursor-pointer ${
            activeTab === 'reports'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>7. Quota Reports</span>
        </button>
      </div>

      {/* Tab Contents */}
      {activeTab === 'dashboard' && (
        <QuotaDashboardTab
          currentFY={currentFY}
          allFYs={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          totalActiveEmployees={totalActiveEmployees}
          employeesWithQuotaCount={employeesWithQuotaCount}
          employeesWithCompleteQuotaCount={employeesWithCompleteQuotaCount}
          employeesWithoutQuotaCount={employeesWithoutQuotaCount}
          totalAllocatedQuota={totalAllocatedQuota}
          totalAdjustmentsCount={totalAdjustmentsCount}
          totalAdjustmentsNet={totalAdjustmentsNet}
          totalUsed={totalUsed}
          totalRemaining={totalRemaining}
          totalCarryForward={totalCarryForward}
          carryForwardPendingCount={carryForwardPendingCount}
          carryForwardCompletedCount={carryForwardCompletedCount}
          exceptionsList={exceptionsList}
          onNavigateTab={handleDashboardNavigate}
          isPM={isPM}
        />
      )}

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
          isPM={isPM}
          isGuest={isGuest}
          userFarmId={userFarmId}
          userName={userName}
          onRefreshData={loadMasterData}
          preselectedEmpId={navTargetFilter?.empId}
          initialFilterMode={navTargetFilter?.filter}
        />
      )}

      {activeTab === 'gazetted_setup' && (
        <GazettedEntitlementSetupTab
          employees={employees}
          farms={farms}
          designations={designations}
          leaveTypes={leaveTypes}
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          quotas={quotas}
          leaveRecords={leaveRecords}
          isPM={isPM}
          isGuest={isGuest}
          userFarmId={userFarmId}
          userName={userName}
          onRefreshData={loadMasterData}
        />
      )}

      {activeTab === 'islamic_setup' && (
        <IslamicEntitlementSetupTab
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          isPM={isPM}
          isGuest={isGuest}
          userName={userName}
          onRefreshData={loadMasterData}
        />
      )}

      {activeTab === 'adjustment' && (
        <QuotaAdjustmentTab
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          quotas={quotas}
          adjustments={adjustments}
          isPM={isPM}
          isGuest={isGuest}
          userFarmId={userFarmId}
          userName={userName}
          onRefreshData={loadMasterData}
        />
      )}

      {activeTab === 'balance' && (
        <BalanceAndHistoryTab
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          quotas={quotas}
          adjustments={adjustments}
          carryForwardRecords={carryForwardRecords}
          leaveRecords={leaveRecords}
          isPM={isPM}
          userFarmId={userFarmId}
        />
      )}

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

      {activeTab === 'reports' && (
        <QuotaReportsTab
          employees={employees}
          farms={farms}
          designations={designations}
          leaveTypes={leaveTypes}
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          quotas={quotas}
          isPM={isPM}
          userFarmId={userFarmId}
        />
      )}
    </div>
  );
};
