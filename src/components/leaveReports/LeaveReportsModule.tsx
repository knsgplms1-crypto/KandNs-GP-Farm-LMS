import React, { useState, useEffect, useCallback, useRef } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  Employee,
  Farm,
  Designation,
  LeaveType,
  LeaveRecord,
  FinancialYear,
  EmployeeQuota,
  CombinedLeaveTransaction,
  LeaveClosure,
  LeaveExtension,
} from '../../types';
import { INITIAL_DEFAULT_FINANCIAL_YEARS } from '../quota/quotaUtils';
import { reconcileEmployeeQuotasList } from '../../utils/leaveCalculations';
import { LeaveTransactionsReport } from './tabs/LeaveTransactionsReport';
import { EmployeeLeaveSummaryReport } from './tabs/EmployeeLeaveSummaryReport';
import { LeaveBalanceReport } from './tabs/LeaveBalanceReport';
import { LeaveUsageAnalysisReport } from './tabs/LeaveUsageAnalysisReport';
import { ActiveLeavesReport } from './tabs/ActiveLeavesReport';
import { LeaveTypeAnalysisReport } from './tabs/LeaveTypeAnalysisReport';
import { FarmWiseLeaveReport } from './tabs/FarmWiseLeaveReport';
import { MonthlyLeaveReport } from './tabs/MonthlyLeaveReport';
import { FinancialYearLeaveReport } from './tabs/FinancialYearLeaveReport';
import { LeaveClosureReturnReport } from './tabs/LeaveClosureReturnReport';
import { EmployeeLeaveHistoryReport } from './tabs/EmployeeLeaveHistoryReport';
import {
  FileSpreadsheet,
  FileText,
  Users,
  Layers,
  TrendingUp,
  Clock,
  Building2,
  Calendar,
  CheckCircle2,
  History,
  Loader2,
  RefreshCw,
  Printer,
} from 'lucide-react';

export type LeaveReportTabId =
  | 'transactions'
  | 'summary'
  | 'balance'
  | 'usage'
  | 'active'
  | 'leave_type'
  | 'farm_wise'
  | 'monthly'
  | 'financial_year'
  | 'closure'
  | 'history';

interface ReportSubModuleConfig {
  id: LeaveReportTabId;
  title: string;
  shortNumber: string;
  icon: React.FC<{ className?: string }>;
  description: string;
}

export const LeaveReportsModule: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const userFarmId = userProfile?.assignedFarmId || '';

  const [activeTab, setActiveTab] = useState<LeaveReportTabId>('transactions');

  // Master Metadata State (Farms, Designations, LeaveTypes, Employees, FinancialYears)
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>(INITIAL_DEFAULT_FINANCIAL_YEARS);
  const [metadataLoading, setMetadataLoading] = useState(true);

  // Company-wide Transaction State (Loaded lazily ONLY for multi-employee / company-wide reports)
  const [quotas, setQuotas] = useState<EmployeeQuota[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [transactions, setTransactions] = useState<CombinedLeaveTransaction[]>([]);
  const [leaveClosures, setLeaveClosures] = useState<LeaveClosure[]>([]);
  const [companyDataLoading, setCompanyDataLoading] = useState(false);
  const companyDataLoadedRef = useRef(false);

  // 1. Load Master Metadata (lightweight & required for dropdowns/search across all reports)
  const loadMasterMetadata = useCallback(async () => {
    setMetadataLoading(true);
    try {
      // Farms
      const farmSnap = await getDocs(collection(db, 'Farms'));
      setFarms(farmSnap.docs.map((d) => d.data() as Farm));

      // Designations
      const desigSnap = await getDocs(collection(db, 'Designations'));
      setDesignations(desigSnap.docs.map((d) => d.data() as Designation));

      // Leave Types
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const ltList = ltSnap.docs
        .map((d) => d.data() as LeaveType)
        .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(ltList);

      // Employees (scoped by farm if not PM)
      const empSnap = await getDocs(collection(db, 'Employees'));
      let empList = empSnap.docs.map((d) => d.data() as Employee);
      if (!isPM && userFarmId) {
        empList = empList.filter((e) => e.farm === userFarmId);
      }
      setEmployees(empList);

      // Financial Years
      const fySnap = await getDocs(collection(db, 'FinancialYears'));
      const fyList = fySnap.docs.map((d) => d.data() as FinancialYear);
      if (fyList.length > 0) {
        setFinancialYears(fyList);
      }
    } catch (err) {
      console.error('Failed to load master metadata:', err);
    } finally {
      setMetadataLoading(false);
    }
  }, [isPM, userFarmId]);

  // 2. Load Company-wide Transaction Collections (ONLY for company-wide reports; skipped for Reports 3 & 9)
  const loadCompanyTransactions = useCallback(async () => {
    if (companyDataLoadedRef.current) return;
    setCompanyDataLoading(true);

    try {
      // Leave Records
      const recSnap = await getDocs(collection(db, 'LeaveRecords'));
      let recList = recSnap.docs.map((d) => d.data() as LeaveRecord);
      if (!isPM && userFarmId) {
        recList = recList.filter((r) => r.farmId === userFarmId);
      }
      recList.sort((a, b) => (b.leaveStartDate || '').localeCompare(a.leaveStartDate || ''));
      setLeaveRecords(recList);

      // Extensions
      const extSnap = await getDocs(collection(db, 'LeaveExtensions'));
      const extList = extSnap.docs.map((d) => d.data() as LeaveExtension);

      // Closures
      const clSnap = await getDocs(collection(db, 'LeaveClosures'));
      const closureList = clSnap.docs.map((d) => d.data() as LeaveClosure);
      setLeaveClosures(closureList);

      // Quotas - Reconcile dynamically with authoritative leave usage engine
      const quotaSnap = await getDocs(collection(db, 'EmployeeQuotas'));
      let quotaList = quotaSnap.docs.map((d) => d.data() as EmployeeQuota);
      if (!isPM && userFarmId) {
        quotaList = quotaList.filter((q) => q.farmId === userFarmId);
      }

      const reconciledQuotas = reconcileEmployeeQuotasList({
        quotas: quotaList,
        employees,
        leaveTypes,
        financialYears,
        leaveRecords: recList,
        extensions: extList,
        closures: closureList,
      });
      setQuotas(reconciledQuotas);

      // Combined Transactions
      const txnSnap = await getDocs(collection(db, 'LeavesTransactions'));
      const storedMap = new Map<string, CombinedLeaveTransaction>();
      txnSnap.docs.forEach((d) => {
        const t = d.data() as CombinedLeaveTransaction;
        storedMap.set(t.leaveId, t);
      });

      const combinedList: CombinedLeaveTransaction[] = recList.map((rec) => {
        const stored = storedMap.get(rec.leaveId);
        const childTypes =
          rec.selectedLeaveTypes?.map((slt) => ({
            leaveTypeId: slt.leaveTypeId,
            leaveTypeName: slt.leaveTypeName,
            days: slt.days,
            previousBalance: slt.previousBalance ?? '—',
            deductedDays: slt.deductedDays ?? slt.days,
            remainingBalance: slt.remainingBalance ?? '—',
          })) || [];

        return {
          leaveId: rec.leaveId,
          employeeId: rec.employeeId,
          employeeName: rec.employeeName,
          farm: rec.farmId,
          designation: rec.designation,
          leaveStartDate: rec.leaveStartDate,
          leaveEndDate: rec.expectedReturnDate,
          expectedReturnDate: rec.expectedReturnDate,
          actualReturnDate: rec.actualReturnDate,
          totalLeaveDays: rec.totalLeaveDays,
          leaveTypes: childTypes,
          relief: rec.relief || stored?.relief || 'Relief Arranged',
          sanctioned: rec.sanctioned || stored?.sanctioned || 'Sanctioned',
          status: (rec.status as any) || stored?.status || 'Active',
          assignedBy: rec.createdBy || stored?.assignedBy || 'Staff',
          transactionDate: rec.createdDate?.split('T')[0] || rec.leaveStartDate,
          transactionTime: rec.transactionTime || stored?.transactionTime || '09:00:00',
          createdDate: rec.createdDate || new Date().toISOString(),
          remarks: rec.remarks || stored?.remarks || '',
          returnDetails: stored?.returnDetails,
        };
      });

      setTransactions(combinedList);
      companyDataLoadedRef.current = true;
    } catch (err) {
      console.error('Failed to load company transactions:', err);
    } finally {
      setCompanyDataLoading(false);
    }
  }, [isPM, userFarmId, employees, leaveTypes, financialYears]);

  // Initial metadata load
  useEffect(() => {
    loadMasterMetadata();
  }, [loadMasterMetadata]);

  // If active tab is a company-wide report (NOT Report #3 Balance and NOT Report #9 FY Leave), ensure company data is loaded
  useEffect(() => {
    if (activeTab !== 'balance' && activeTab !== 'financial_year' && !metadataLoading) {
      loadCompanyTransactions();
    }
  }, [activeTab, metadataLoading, loadCompanyTransactions]);

  const handleRefresh = async () => {
    companyDataLoadedRef.current = false;
    await loadMasterMetadata();
    if (activeTab !== 'balance' && activeTab !== 'financial_year') {
      await loadCompanyTransactions();
    }
  };

  // Exactly 11 sub-modules as requested
  const subModules: ReportSubModuleConfig[] = [
    {
      id: 'transactions',
      shortNumber: '1',
      title: 'Leave Transactions',
      icon: FileText,
      description: 'Transaction-level report with multi-type allocation, dates, and return status',
    },
    {
      id: 'summary',
      shortNumber: '2',
      title: 'Employee Leave Summary',
      icon: Users,
      description: 'Consolidated employee summaries showing quotas, usage, active leaves, and balances',
    },
    {
      id: 'balance',
      shortNumber: '3',
      title: 'Leave Balance',
      icon: Layers,
      description: 'Single-employee FY quota ledger with opening quota, carry forward, adjustments, and closing pool',
    },
    {
      id: 'usage',
      shortNumber: '4',
      title: 'Leave Usage Analysis',
      icon: TrendingUp,
      description: 'Multi-dimensional leave consumption and quota utilization analysis',
    },
    {
      id: 'active',
      shortNumber: '5',
      title: 'Active Leaves',
      icon: Clock,
      description: 'Real-time roster of employees currently on sanctioned leave with elapsed and overdue tracking',
    },
    {
      id: 'leave_type',
      shortNumber: '6',
      title: 'Leave Type Analysis',
      icon: Layers,
      description: 'Comparative category and leave-type breakdown across card, monthly off, and gazetted leaves',
    },
    {
      id: 'farm_wise',
      shortNumber: '7',
      title: 'Farm-wise Leave',
      icon: Building2,
      description: 'Farm-level headcounts, on-duty vs on-leave ratios, and farm quota balances',
    },
    {
      id: 'monthly',
      shortNumber: '8',
      title: 'Monthly Leave',
      icon: Calendar,
      description: 'Monthly leave distribution, absenteeism trends, and monthly off utilization',
    },
    {
      id: 'financial_year',
      shortNumber: '9',
      title: 'Financial Year Leave',
      icon: Calendar,
      description: 'Single-employee annual statutory leave report for 1 July to 30 June with strict financial year segregation',
    },
    {
      id: 'closure',
      shortNumber: '10',
      title: 'Leave Closure / Return',
      icon: CheckCircle2,
      description: 'Duty resumes, early returns with balance restoration, on-time arrivals, and overdue days',
    },
    {
      id: 'history',
      shortNumber: '11',
      title: 'Employee Leave History',
      icon: History,
      description: 'Complete career chronological dossier for an individual employee',
    },
  ];

  const isCurrentTabLoading =
    metadataLoading || (activeTab !== 'balance' && activeTab !== 'financial_year' && companyDataLoading);

  return (
    <div className="space-y-6">
      {/* Top Main Module Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-9 h-9 rounded-2xl bg-blue-600 flex items-center justify-center text-white shadow-sm">
              <FileSpreadsheet className="w-5 h-5 text-white" />
            </span>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">Leave Reports</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Authoritative institutional leave analytics, balance audits, active leave tracking, and Excel reporting.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isCurrentTabLoading}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCurrentTabLoading ? 'animate-spin text-blue-600' : 'text-slate-600'}`} />
            <span>Refresh Data</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-semibold shadow-sm transition cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-600" />
            <span>Print View</span>
          </button>
        </div>
      </div>

      {/* 11 Sub-Modules Horizontal Grid Navigation Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 xl:grid-cols-11 gap-2">
        {subModules.map((sub) => {
          const Icon = sub.icon;
          const isActive = activeTab === sub.id;

          return (
            <button
              key={sub.id}
              type="button"
              onClick={() => setActiveTab(sub.id)}
              className={`p-3 rounded-2xl border text-left transition flex flex-col justify-between cursor-pointer ${
                isActive
                  ? 'bg-blue-600 border-blue-600 text-white shadow-sm font-semibold'
                  : 'bg-white border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-50 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-blue-600'}`} />
                <span
                  className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                    isActive ? 'bg-blue-700 text-blue-100' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  #{sub.shortNumber}
                </span>
              </div>
              <span className="text-xs font-bold leading-tight line-clamp-2">{sub.title}</span>
            </button>
          );
        })}
      </div>

      {/* Loading Overlay */}
      {isCurrentTabLoading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-16 flex flex-col items-center justify-center text-slate-500 shadow-sm">
          <Loader2 className="w-8 h-8 text-blue-600 animate-spin mb-3" />
          <p className="text-xs uppercase tracking-widest font-bold text-slate-600">
            Loading Report Data...
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            Retrieving master structures and parameters.
          </p>
        </div>
      ) : (
        /* Report View Body */
        <div className="transition-all duration-150">
          {activeTab === 'transactions' && (
            <LeaveTransactionsReport
              transactions={transactions}
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {activeTab === 'summary' && (
            <EmployeeLeaveSummaryReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              quotas={quotas}
              leaveRecords={leaveRecords}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {/* REPORT #3: LEAVE BALANCE (Optimized Search-First Single Employee) */}
          {activeTab === 'balance' && (
            <LeaveBalanceReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {activeTab === 'usage' && (
            <LeaveUsageAnalysisReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              quotas={quotas}
              leaveRecords={leaveRecords}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {activeTab === 'active' && (
            <ActiveLeavesReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              leaveRecords={leaveRecords}
              transactions={transactions}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {activeTab === 'leave_type' && (
            <LeaveTypeAnalysisReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              quotas={quotas}
              leaveRecords={leaveRecords}
              leaveClosures={leaveClosures}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {activeTab === 'farm_wise' && (
            <FarmWiseLeaveReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              quotas={quotas}
              leaveRecords={leaveRecords}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {activeTab === 'monthly' && (
            <MonthlyLeaveReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              transactions={transactions}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {/* REPORT #9: FINANCIAL YEAR LEAVE (Optimized Search-First Single Employee) */}
          {activeTab === 'financial_year' && (
            <FinancialYearLeaveReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {activeTab === 'closure' && (
            <LeaveClosureReturnReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              leaveClosures={leaveClosures}
              leaveRecords={leaveRecords}
              transactions={transactions}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}

          {activeTab === 'history' && (
            <EmployeeLeaveHistoryReport
              employees={employees}
              farms={farms}
              designations={designations}
              leaveTypes={leaveTypes}
              financialYears={financialYears}
              quotas={quotas}
              transactions={transactions}
              leaveClosures={leaveClosures}
              isPM={isPM}
              userFarmId={userFarmId}
            />
          )}
        </div>
      )}
    </div>
  );
};
