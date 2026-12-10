import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import {
  hasSubModulePermission,
  getAccessibleFarms,
  getEffectiveFarmScopeIds,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../utils/permissionUtils';
import {
  queryByActiveFarmScope,
  queryByFarmScopeWithTransfers,
} from '../utils/farmQueryUtils';
import { invalidateDashboardCache } from '../utils/dashboardCache';
import {
  Employee,
  LeaveType,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  Farm,
} from '../types';
import { AssignLeaveWizard } from './leave/AssignLeaveWizard';
import { ActiveLeavesTable } from './leave/ActiveLeavesTable';
import { LeavesTransactionsTable } from './leave/LeavesTransactionsTable';
import { LeaveBalancesModule } from './leave/LeaveBalancesModule';
import { LeaveReturnClosureSubmodule } from './leave/LeaveReturnClosureSubmodule';
import { IslamicHolidayEventsSubmodule } from './leave/IslamicHolidayEventsSubmodule';
import { MonthlyOffConfigurationSubmodule } from './leave/MonthlyOffConfigurationSubmodule';
import { DutyStatusSubmodule } from './leave/DutyStatusSubmodule';
import { ViewLeaveModal } from './leave/modals/ViewLeaveModal';
import { EditLeaveModal } from './leave/modals/EditLeaveModal';
import { DeleteLeaveModal } from './leave/modals/DeleteLeaveModal';
import {
  CalendarCheck,
  PlusCircle,
  Clock,
  History,
  Scale,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Moon,
  UserCheck,
  Sliders,
  ShieldAlert,
} from 'lucide-react';

interface LeaveManagementProps {
  initialTab?: 'duty_status' | 'balance' | 'assign' | 'active_leaves' | 'transactions' | 'closure' | 'islamic_events' | 'monthly_off_config';
  initialStatusFilter?: string;
  navTrigger?: number;
}

export const LeaveManagement: React.FC<LeaveManagementProps> = ({
  initialTab = 'duty_status',
  initialStatusFilter = 'ALL',
  navTrigger = 0,
}) => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);
  const isAllFarms = effectiveScope === 'ALL';
  const isGuest = false;
  const userFarmId = effectiveScope === 'ALL' ? '' : (effectiveScope[0] || '');

  const canViewDutyStatus = hasSubModulePermission(userProfile, 'leaves', 'duty_status', 'view');
  const canAssignLeaves = hasSubModulePermission(userProfile, 'leaves', 'assign_leave', 'assign');
  const canViewBalances = hasSubModulePermission(userProfile, 'leaves', 'leave_balances', 'view');
  const canViewActiveLeaves = hasSubModulePermission(userProfile, 'leaves', 'active_leaves', 'view');
  const canEditLeaves = hasSubModulePermission(userProfile, 'leaves', 'active_leaves', 'edit');
  const canCloseActiveLeaves = hasSubModulePermission(userProfile, 'leaves', 'active_leaves', 'close');
  const canDeleteActiveLeaves = hasSubModulePermission(userProfile, 'leaves', 'active_leaves', 'delete');
  const canViewTransactions = hasSubModulePermission(userProfile, 'leaves', 'leave_transactions', 'view');
  const canCloseTransactions = hasSubModulePermission(userProfile, 'leaves', 'leave_transactions', 'close');
  const canDeleteTransactions = hasSubModulePermission(userProfile, 'leaves', 'leave_transactions', 'delete');
  const canCloseDirect = hasSubModulePermission(userProfile, 'leaves', 'leave_closure', 'close');
  const canCloseLeaves = canCloseDirect || canCloseActiveLeaves || canCloseTransactions;
  const canManageIslamic = hasSubModulePermission(userProfile, 'leaves', 'islamic_holidays', 'manage_islamic_holidays');
  const canManageMonthlyOff = hasSubModulePermission(userProfile, 'leaves', 'monthly_off_config', 'manage_monthly_off');

  const canAccessActiveLeaves = canViewActiveLeaves || canEditLeaves || canCloseActiveLeaves || canDeleteActiveLeaves;
  const canAccessTransactions = canViewTransactions || canCloseTransactions || canDeleteTransactions;

  const [activeTab, setActiveTab] = useState<
    'duty_status' | 'balance' | 'assign' | 'active_leaves' | 'transactions' | 'closure' | 'islamic_events' | 'monthly_off_config'
  >(initialTab);

  const [assignPreselectEmpId, setAssignPreselectEmpId] = useState<string | undefined>(undefined);
  const [assignSourceTab, setAssignSourceTab] = useState<
    'duty_status' | 'balance' | 'active_leaves' | 'transactions' | 'islamic_events' | 'monthly_off_config' | null
  >(null);

  const [activeLeavesInitialStatus, setActiveLeavesInitialStatus] = useState<string>(initialStatusFilter || 'ALL');
  const [activeLeavesFilterSyncKey, setActiveLeavesFilterSyncKey] = useState<number>(navTrigger);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
      if (initialTab !== 'assign') {
        setAssignSourceTab(null);
      }
    }
  }, [initialTab, navTrigger]);

  useEffect(() => {
    setActiveLeavesInitialStatus(initialStatusFilter || 'ALL');
    setActiveLeavesFilterSyncKey((k) => k + 1);
  }, [initialStatusFilter, initialTab, navTrigger]);

  // Master Data State
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [allExtensions, setAllExtensions] = useState<LeaveExtension[]>([]);
  const [allClosures, setAllClosures] = useState<LeaveClosure[]>([]);
  const [loading, setLoading] = useState(true);

  // Global Notification / Toast
  const [notification, setNotification] = useState<{
    type: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  // Row-Level Modal States
  const [viewTarget, setViewTarget] = useState<LeaveRecord | null>(null);
  const [editTarget, setEditTarget] = useState<LeaveRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LeaveRecord | null>(null);

  // Closure pre-selection state
  const [closurePreselectId, setClosurePreselectId] = useState<string | undefined>(undefined);
  const [closureSourceTab, setClosureSourceTab] = useState<'transactions' | 'active_leaves' | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const needsEmployees =
        canViewDutyStatus ||
        canAssignLeaves ||
        canViewBalances ||
        canAccessActiveLeaves ||
        canAccessTransactions ||
        canCloseLeaves ||
        canManageMonthlyOff;

      const needsLeaves =
        canViewDutyStatus ||
        canAssignLeaves ||
        canViewBalances ||
        canAccessActiveLeaves ||
        canAccessTransactions ||
        canCloseLeaves;

      const needsLeaveTypes = needsLeaves || canManageIslamic || canManageMonthlyOff;

      const tagErr = (col: string) => (err: any) => {
        const tagged = new Error(`[${col}] ${err?.message || err}`);
        (tagged as any).code = err?.code;
        throw tagged;
      };

      const [fSnap, ltSnap, rawEmps] = await Promise.all([
        getDocs(collection(db, 'Farms')).catch(tagErr('Farms')),
        needsLeaveTypes
          ? getDocs(collection(db, 'LeaveTypes')).catch(tagErr('LeaveTypes'))
          : Promise.resolve({ docs: [] } as any),
        needsEmployees
          ? queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId).catch(tagErr('Employees'))
          : Promise.resolve([] as Employee[]),
      ]);

      // 1. Farms (scoped to user's accessible farms + active farm selection)
      const allFarmsList = fSnap.docs.map((d: any) => {
        const fd = d.data() as Farm;
        return { ...fd, farmId: fd.farmId || d.id };
      });
      const accessibleFarms = getAccessibleFarms(userProfile, allFarmsList);
      setFarms(filterByActiveFarmScope(accessibleFarms, userProfile, selectedFarmId, (f) => f.farmId));

      // 2. Leave Types with guaranteed minimumServiceDays backfill
      const ltList: LeaveType[] = [];
      for (const d of ltSnap.docs) {
        const lt = d.data() as LeaveType;
        const needsMinBackfill =
          lt.minimumServiceDays === undefined ||
          lt.minimumServiceDays === null ||
          isNaN(lt.minimumServiceDays);
        const isMO = lt.category?.toLowerCase().includes('monthly') || lt.leaveTypeId.startsWith('LT-MO') || lt.leaveTypeName?.toLowerCase().includes('monthly');
        const minDays = needsMinBackfill
          ? lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001'
            ? 365
            : isMO
            ? 30
            : 1
          : lt.minimumServiceDays;

        ltList.push({
          ...lt,
          minimumServiceDays: minDays,
        });
      }

      // Deduplicate leave types by leaveTypeId to guarantee unique keys across all submodules
      const seenLtIds = new Set<string>();
      const uniqueLtList: LeaveType[] = [];
      for (const lt of ltList) {
        const tid = (lt.leaveTypeId || '').trim();
        if (tid && !seenLtIds.has(tid)) {
          seenLtIds.add(tid);
          uniqueLtList.push(lt);
        }
      }

      uniqueLtList.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(uniqueLtList.filter((lt) => lt.status === 'Active'));

      // 3. Employees
      const empList = needsEmployees
        ? filterByActiveFarmScope(
            rawEmps.map((data: any) => ({
              ...data,
              farm: data.farm || data.farmId || '',
            })) as Employee[],
            userProfile,
            selectedFarmId,
            (e) => e.farm
          )
        : [];
      setEmployees(empList);
      const accessibleEmpIds = new Set(empList.map((e) => (e.employeeId || '').trim().toLowerCase()));

      if (!needsLeaves) {
        setLeaveRecords([]);
        setAllExtensions([]);
        setAllClosures([]);
        return;
      }

      // 4. Leave Records, Extensions & Closures (strictly scoped by Employees' CURRENT Farm ID; PM keeps ALL access)
      const [rawRecs, rawExts, rawCls] = await Promise.all([
        queryByFarmScopeWithTransfers<LeaveRecord>('LeaveRecords', 'farmId', userProfile, selectedFarmId, empList, { currentEmployeeFarmOnly: true }).catch(tagErr('LeaveRecords')),
        queryByFarmScopeWithTransfers<LeaveExtension>('LeaveExtensions', 'farmId', userProfile, selectedFarmId, empList, { currentEmployeeFarmOnly: true }).catch(tagErr('LeaveExtensions')),
        queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures', 'farmId', userProfile, selectedFarmId, empList, { currentEmployeeFarmOnly: true }).catch(tagErr('LeaveClosures')),
      ]);

      const recList = rawRecs.filter((r) => {
        if (isAllFarms) return true;
        if (r.employeeId && accessibleEmpIds.has(r.employeeId.trim().toLowerCase())) return true;
        return false;
      });
      recList.sort((a, b) => (b.createdDate || '').localeCompare(a.createdDate || ''));
      setLeaveRecords(recList);
      const accessibleLeaveIds = new Set(recList.map((r) => r.leaveId));

      // 5. Extensions & Closures (scoped strictly to active-farm employees / PM ALL scope)
      const extList = rawExts.filter((ext) => {
        if (isAllFarms) return true;
        if (ext.employeeId && accessibleEmpIds.has(ext.employeeId.trim().toLowerCase())) return true;
        if (ext.leaveId && accessibleLeaveIds.has(ext.leaveId)) return true;
        return false;
      });
      setAllExtensions(extList);

      const clsList = rawCls.filter((cls) => {
        if (isAllFarms) return true;
        if (cls.employeeId && accessibleEmpIds.has(cls.employeeId.trim().toLowerCase())) return true;
        if (cls.leaveId && accessibleLeaveIds.has(cls.leaveId)) return true;
        return false;
      });
      setAllClosures(clsList);
    } catch (err: any) {
      console.error('Error loading leave operations data:', err);
      setNotification({
        type: 'error',
        text: 'Error fetching database records: ' + (err.message || ''),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setViewTarget(null);
    setEditTarget(null);
    setDeleteTarget(null);
    setClosurePreselectId(undefined);
    setClosureSourceTab(null);
    setAssignPreselectEmpId(undefined);
    setAssignSourceTab(null);
    if (!userProfile) return;
    loadData();
  }, [userProfile, selectedFarmId, farmContextVersion]);

  const handleSuccess = (msg: string, options?: { silentBanner?: boolean }) => {
    invalidateDashboardCache('leave-management-success');
    if (!options?.silentBanner) {
      setNotification({ type: 'success', text: msg });
    }
    loadData();
  };

  const isLeaveRecordAccessible = (rec: LeaveRecord) => {
    if (isAllFarms) return true;
    const ownerEmp = employees.find(
      (e) => (e.employeeId || '').trim().toLowerCase() === (rec.employeeId || '').trim().toLowerCase()
    );
    return Boolean(ownerEmp && isInActiveFarmScope(userProfile, selectedFarmId, ownerEmp.farm));
  };

  const handleOpenReturnFromRow = (
    rec: LeaveRecord,
    source: 'transactions' | 'active_leaves' = 'active_leaves'
  ) => {
    const canCloseForSource =
      source === 'active_leaves'
        ? canCloseActiveLeaves || canCloseDirect
        : canCloseTransactions || canCloseDirect;
    if (!canCloseForSource || !isLeaveRecordAccessible(rec)) {
      setNotification({
        type: 'error',
        text: 'Access denied: you do not have permission to process leave return closure for this record.',
      });
      return;
    }
    setClosurePreselectId(rec.leaveId);
    setClosureSourceTab(source);
    setActiveTab('closure');
  };

  const handleAssignLeaveForEmployee = (employeeId: string, farmId: string) => {
    if (!canAssignLeaves || (farmId && !isInActiveFarmScope(userProfile, selectedFarmId, farmId))) {
      setNotification({
        type: 'error',
        text: 'Access denied: you do not have permission to assign leave for this employee.',
      });
      return;
    }
    if (activeTab !== 'assign' && activeTab !== 'closure') {
      setAssignSourceTab(activeTab);
    }
    setAssignPreselectEmpId(employeeId);
    setActiveTab('assign');
  };

  // Submodule definitions in exact specified order, filtered by Granular Permission Matrix
  const ALL_SUBMODULES = [
    { id: 'duty_status' as const, label: 'Duty Status', icon: UserCheck, allowed: canViewDutyStatus },
    { id: 'assign' as const, label: 'Assign Leave', icon: PlusCircle, allowed: canAssignLeaves },
    { id: 'balance' as const, label: 'Leave Balances', icon: Scale, allowed: canViewBalances },
    { id: 'active_leaves' as const, label: 'Leave Without Closure', icon: Clock, allowed: canAccessActiveLeaves },
    { id: 'transactions' as const, label: 'Leave Transactions', icon: History, allowed: canAccessTransactions },
    { id: 'islamic_events' as const, label: 'Islamic Holiday Events', icon: Moon, allowed: canManageIslamic },
    { id: 'monthly_off_config' as const, label: 'Monthly Off Configuration', icon: Sliders, allowed: canManageMonthlyOff },
  ];
  const SUBMODULES = ALL_SUBMODULES.filter((sub) => sub.allowed);

  useEffect(() => {
    const isTabAllowed =
      activeTab === 'closure'
        ? canCloseLeaves
        : SUBMODULES.some((s) => s.id === activeTab);
    if (!isTabAllowed) {
      if (SUBMODULES.length > 0) {
        setActiveTab(SUBMODULES[0].id);
      } else if (canCloseLeaves) {
        setActiveTab('closure');
      }
    }
  }, [
    activeTab,
    canCloseLeaves,
    canViewDutyStatus,
    canAssignLeaves,
    canViewBalances,
    canAccessActiveLeaves,
    canAccessTransactions,
    canManageIslamic,
    canManageMonthlyOff,
  ]);

  return (
    <div className="space-y-6">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarCheck className="w-5 h-5 text-[#000000] shrink-0" />
          <h1 className="text-[20px] leading-tight font-bold text-[#000000] tracking-tight">
            Leave Management
          </h1>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="flex items-center gap-1.5 sm:gap-2 px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-[#E52B2B] text-xs font-bold rounded-xl shadow-xs transition cursor-pointer disabled:opacity-80 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#E52B2B] ${loading ? 'animate-spin' : ''}`} />
          <span>Synchronize Data</span>
        </button>
      </div>

      {/* Global Notification Banner */}
      {notification && (
        <div
          className={`p-4 rounded-2xl flex items-center justify-between gap-3 text-xs shadow-xs border ${
            notification.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : notification.type === 'warning'
              ? 'bg-amber-50 text-amber-900 border-amber-200'
              : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="font-semibold">{notification.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="text-xs font-bold underline opacity-70 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-Modules Navigation Tabs */}
      {SUBMODULES.length === 0 && !canCloseLeaves ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-8 text-center">
          <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto mb-2" />
          <h3 className="text-sm font-bold text-slate-900">Access Restricted</h3>
          <p className="text-xs text-slate-600 mt-1">
            You do not have explicit permission to view or operate any Leave Management submodules.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-1.5 shadow-sm">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-1.5">
            {SUBMODULES.map((sub) => {
              const Icon = sub.icon;
              const isActive = activeTab === sub.id;

              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => {
                    if (sub.id === 'assign' && activeTab !== 'assign' && activeTab !== 'closure') {
                      setAssignSourceTab(activeTab);
                    } else if (sub.id !== 'assign') {
                      setAssignSourceTab(null);
                    }
                    setActiveLeavesInitialStatus('ALL');
                    setActiveLeavesFilterSyncKey((k) => k + 1);
                    setActiveTab(sub.id);
                    setClosurePreselectId(undefined);
                    setClosureSourceTab(null);
                  }}
                  className={`flex items-center justify-center gap-2 py-3 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{sub.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 0. SUBMODULE 0: DUTY STATUS */}
      {/* ========================================================================= */}
      {activeTab === 'duty_status' && canViewDutyStatus && (
        <DutyStatusSubmodule
          employees={employees}
          farms={farms}
          leaveRecords={leaveRecords}
          allClosures={allClosures}
          allExtensions={allExtensions}
          leaveTypes={leaveTypes}
          isPM={isAllFarms}
          isGuest={isGuest}
          userFarmId={userFarmId}
        />
      )}

      {/* ========================================================================= */}
      {/* 1. SUBMODULE 1: LEAVE BALANCES */}
      {/* ========================================================================= */}
      {activeTab === 'balance' && canViewBalances && (
        <LeaveBalancesModule
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          leaveRecords={leaveRecords}
          allExtensions={allExtensions}
          allClosures={allClosures}
          isPM={isAllFarms}
          isGuest={isGuest}
          userFarmId={userFarmId}
          onAssignLeave={handleAssignLeaveForEmployee}
        />
      )}

      {/* ========================================================================= */}
      {/* 2. SUBMODULE 2: ASSIGN LEAVE */}
      {/* ========================================================================= */}
      {activeTab === 'assign' && canAssignLeaves && (
        <AssignLeaveWizard
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          allLeaveRecords={leaveRecords}
          isPM={isAllFarms}
          userFarmId={userFarmId}
          onSuccess={handleSuccess}
          onCancel={() => {
            setAssignPreselectEmpId(undefined);
            const fallbackTab =
              assignSourceTab && SUBMODULES.some((s) => s.id === assignSourceTab)
                ? assignSourceTab
                : SUBMODULES.find((s) => s.id === 'duty_status')?.id ||
                  SUBMODULES.find((s) => s.id !== 'assign')?.id;
            setAssignSourceTab(null);
            if (fallbackTab) {
              setActiveTab(fallbackTab);
            }
          }}
          preselectedEmployeeId={assignPreselectEmpId}
        />
      )}

      {/* ========================================================================= */}
      {/* 3. SUBMODULE 3: ACTIVE LEAVES */}
      {/* ========================================================================= */}
      {activeTab === 'active_leaves' && canAccessActiveLeaves && (
        <ActiveLeavesTable
          leaveRecords={leaveRecords}
          allExtensions={allExtensions}
          allClosures={allClosures}
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          isPM={isAllFarms}
          isGuest={isGuest}
          userFarmId={userFarmId}
          initialStatusFilter={activeLeavesInitialStatus}
          filterSyncKey={activeLeavesFilterSyncKey}
          onView={(rec) => setViewTarget(rec)}
          onEdit={(rec) => {
            if (canEditLeaves && isLeaveRecordAccessible(rec)) setEditTarget(rec);
          }}
          onReturn={(rec) => handleOpenReturnFromRow(rec, 'active_leaves')}
          onDelete={(rec) => {
            if (canDeleteActiveLeaves && isLeaveRecordAccessible(rec)) setDeleteTarget(rec);
          }}
        />
      )}

      {/* ========================================================================= */}
      {/* 4. SUBMODULE 4: LEAVES TRANSACTIONS */}
      {/* ========================================================================= */}
      {activeTab === 'transactions' && canAccessTransactions && (
        <LeavesTransactionsTable
          leaveRecords={leaveRecords}
          allExtensions={allExtensions}
          allClosures={allClosures}
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          isPM={isAllFarms}
          isGuest={isGuest}
          userFarmId={userFarmId}
          onView={(rec) => setViewTarget(rec)}
          onReturn={(rec) => handleOpenReturnFromRow(rec, 'transactions')}
          onDelete={(rec) => {
            if (canDeleteTransactions && isLeaveRecordAccessible(rec)) setDeleteTarget(rec);
          }}
        />
      )}

      {/* ========================================================================= */}
      {/* 5. SUBMODULE 5: LEAVE RETURN CLOSURE */}
      {/* ========================================================================= */}
      {activeTab === 'closure' && canCloseLeaves && (
        <LeaveReturnClosureSubmodule
          leaveRecords={leaveRecords}
          allExtensions={allExtensions}
          allClosures={allClosures}
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          isPM={isAllFarms}
          userFarmId={userFarmId}
          onSuccess={(msg) => {
            const returnTab = closureSourceTab;
            handleSuccess(msg);
            if (returnTab) {
              setActiveTab(returnTab);
              setClosureSourceTab(null);
              setClosurePreselectId(undefined);
            }
          }}
          onCancel={() => {
            const returnTab = closureSourceTab;
            if (returnTab) {
              setActiveTab(returnTab);
            }
            setClosureSourceTab(null);
            setClosurePreselectId(undefined);
          }}
          preselectedLeaveId={closurePreselectId}
          sourceTab={closureSourceTab}
        />
      )}

      {/* ========================================================================= */}
      {/* 6. SUBMODULE 6: ISLAMIC HOLIDAY EVENTS */}
      {/* ========================================================================= */}
      {activeTab === 'islamic_events' && canManageIslamic && (
        <IslamicHolidayEventsSubmodule />
      )}

      {/* ========================================================================= */}
      {/* 7. SUBMODULE 7: MONTHLY OFF CONFIGURATION */}
      {/* ========================================================================= */}
      {activeTab === 'monthly_off_config' && canManageMonthlyOff && (
        <MonthlyOffConfigurationSubmodule />
      )}

      {/* ========================================================================= */}
      {/* ROW-LEVEL OPERATION MODALS */}
      {/* ========================================================================= */}

      {/* 1. View Leave Modal */}
      {viewTarget && (
        <ViewLeaveModal
          record={viewTarget}
          employees={employees}
          leaveTypes={leaveTypes}
          allExtensions={allExtensions}
          onClose={() => setViewTarget(null)}
        />
      )}

      {/* 2. Edit Leave Modal */}
      {editTarget && (
        <EditLeaveModal
          record={editTarget}
          leaveTypes={leaveTypes}
          employees={employees}
          onClose={() => setEditTarget(null)}
          onSuccess={handleSuccess}
        />
      )}

      {/* 3. Delete Leave Modal */}
      {deleteTarget && (
        <DeleteLeaveModal
          record={deleteTarget}
          leaveTypes={leaveTypes}
          allLeaveRecords={leaveRecords}
          onClose={() => setDeleteTarget(null)}
          onSuccess={handleSuccess}
        />
      )}
    </div>
  );
};
