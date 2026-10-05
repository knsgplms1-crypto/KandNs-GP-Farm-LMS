import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { hasPermission, canAccessFarm } from '../utils/permissionUtils';
import {
  Employee,
  LeaveType,
  LeaveBalance,
  LeaveRecord,
  LeaveExtension,
  CombinedLeaveTransaction,
  Farm,
} from '../types';
import { AssignLeaveWizard } from './leave/AssignLeaveWizard';
import { ActiveLeavesTable } from './leave/ActiveLeavesTable';
import { LeaveHistoryTable } from './leave/LeaveHistoryTable';
import { LeaveClosureModule } from './leave/LeaveClosureModule';
import { ViewLeaveModal } from './leave/modals/ViewLeaveModal';
import { EditLeaveModal } from './leave/modals/EditLeaveModal';
import { ExtendLeaveModal } from './leave/modals/ExtendLeaveModal';
import { DeleteLeaveModal } from './leave/modals/DeleteLeaveModal';
import {
  CalendarCheck,
  PlusCircle,
  Clock,
  History,
  CheckSquare,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';

export const LeaveManagement: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const isGuest = false;
  const canAssignLeave = hasPermission(userProfile, 'leaves', 'assign');
  const canEditLeave = hasPermission(userProfile, 'leaves', 'edit');
  const canExtendLeave = hasPermission(userProfile, 'leaves', 'extend');
  const canCloseLeave = hasPermission(userProfile, 'leaves', 'close');
  const canDeleteLeave = hasPermission(userProfile, 'leaves', 'delete');
  const userFarmId = userProfile?.assignedFarmId || '';

  // 4 Primary Operational Sub-Modules
  const [activeTab, setActiveTab] = useState<'assign' | 'active_leaves' | 'history' | 'closure'>('assign');

  // Master Data State
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<LeaveRecord[]>([]);
  const [allExtensions, setAllExtensions] = useState<LeaveExtension[]>([]);
  const [loading, setLoading] = useState(true);

  // Global Notification / Toast
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // Row-Level Modal States
  const [viewTarget, setViewTarget] = useState<LeaveRecord | null>(null);
  const [editTarget, setEditTarget] = useState<LeaveRecord | null>(null);
  const [extendTarget, setExtendTarget] = useState<LeaveRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LeaveRecord | null>(null);

  // Closure pre-selection state
  const [closurePreselectId, setClosurePreselectId] = useState<string | undefined>(undefined);

  const loadData = async () => {
    setLoading(true);
    try {
      // 1. Farms
      const fSnap = await getDocs(collection(db, 'Farms'));
      setFarms(fSnap.docs.map((d) => d.data() as Farm));

      // 2. Leave Types with guaranteed minimumServiceDays backfill
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const rawLtDocs = ltSnap.docs.map((d) => ({ ref: d.ref, data: d.data() as LeaveType }));
      const ltList: LeaveType[] = [];
      const pendingUpdates: Promise<any>[] = [];

      for (const item of rawLtDocs) {
        const lt = item.data;
        const needsMinBackfill =
          lt.minimumServiceDays === undefined ||
          lt.minimumServiceDays === null ||
          isNaN(lt.minimumServiceDays);
        const minDays = needsMinBackfill
          ? (lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001' ? 365 : 1)
          : lt.minimumServiceDays;

        const updatedLt: LeaveType = {
          ...lt,
          minimumServiceDays: minDays,
        };
        ltList.push(updatedLt);

        if (isPM && needsMinBackfill) {
          pendingUpdates.push(
            updateDoc(item.ref, {
              minimumServiceDays: minDays,
              lastUpdated: new Date().toISOString(),
              lastUpdatedBy: userProfile?.fullName || 'Production Manager',
            }).catch(() => {})
          );
        }
      }

      if (pendingUpdates.length > 0) {
        await Promise.all(pendingUpdates);
      }

      ltList.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(ltList.filter((lt) => lt.status === 'Active'));

      // 3. Employees
      const empSnap = await getDocs(collection(db, 'Employees'));
      let empList = empSnap.docs.map((d) => d.data() as Employee);
      if (!isPM) {
        empList = empList.filter((e) => canAccessFarm(userProfile, e.farm));
      }
      setEmployees(empList);

      // 4. Leave Records
      const recSnap = await getDocs(collection(db, 'LeaveRecords'));
      let recList = recSnap.docs.map((d) => d.data() as LeaveRecord);
      if (!isPM) {
        recList = recList.filter((r) => canAccessFarm(userProfile, r.farmId));
      }
      recList.sort((a, b) => (b.createdDate || '').localeCompare(a.createdDate || ''));
      setLeaveRecords(recList);

      // 5. Extensions
      const extSnap = await getDocs(collection(db, 'LeaveExtensions'));
      setAllExtensions(extSnap.docs.map((d) => d.data() as LeaveExtension));
    } catch (err: any) {
      console.error('Error loading leave operations data:', err);
      setNotification({ type: 'error', text: 'Error fetching database records: ' + (err.message || '') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [userProfile]);

  const handleSuccess = (msg: string) => {
    setNotification({ type: 'success', text: msg });
    loadData();
  };

  const handleOpenReturnFromRow = (rec: LeaveRecord) => {
    setClosurePreselectId(rec.leaveId);
    setActiveTab('closure');
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm text-white">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400">
            {isPM ? 'Company-wide Operations' : `Assigned Farm: ${userFarmId}`}
          </span>
          <h1 className="text-2xl font-extrabold text-white mt-1 tracking-tight flex items-center gap-2.5">
            <CalendarCheck className="w-6 h-6 text-blue-500" />
            Leave Operations Center
          </h1>
          <p className="text-xs text-slate-300 mt-1 max-w-2xl">
            Unified operational workspace to create, monitor, extend, modify, and close employee leaves. Reporting & analytical views are located in Leave Reports.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl border border-slate-700 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-400' : ''}`} />
            <span>Sync Data</span>
          </button>
        </div>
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

      {/* 4 Primary Sub-Modules Navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-2xl p-1.5 shadow-sm">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveTab('assign');
              setClosurePreselectId(undefined);
            }}
            className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === 'assign'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <PlusCircle className="w-4 h-4" />
            <span>1. Assign Leave</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('active_leaves');
              setClosurePreselectId(undefined);
            }}
            className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === 'active_leaves'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>2. Active Leaves</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              setClosurePreselectId(undefined);
            }}
            className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === 'history'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <History className="w-4 h-4" />
            <span>3. Leave History</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('closure')}
            className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeTab === 'closure'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <CheckSquare className="w-4 h-4" />
            <span>4. Leave Return / Closure</span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 1. ASSIGN LEAVE — MULTI-STEP WIZARD */}
      {/* ========================================================================= */}
      {activeTab === 'assign' && (
        <AssignLeaveWizard
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          allLeaveRecords={leaveRecords}
          isPM={isPM}
          userFarmId={userFarmId}
          onSuccess={handleSuccess}
        />
      )}

      {/* ========================================================================= */}
      {/* 2. ACTIVE LEAVES TABLE (Row-level Actions: View, Edit, Extend, Return, Delete) */}
      {/* ========================================================================= */}
      {activeTab === 'active_leaves' && (
        <ActiveLeavesTable
          leaveRecords={leaveRecords}
          allExtensions={allExtensions}
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          isPM={isPM}
          isGuest={isGuest}
          userFarmId={userFarmId}
          onView={(rec) => setViewTarget(rec)}
          onEdit={(rec) => setEditTarget(rec)}
          onExtend={(rec) => setExtendTarget(rec)}
          onReturn={handleOpenReturnFromRow}
          onDelete={(rec) => setDeleteTarget(rec)}
        />
      )}

      {/* ========================================================================= */}
      {/* 3. LEAVE HISTORY TABLE (Row-level Actions: View, Edit, Extend, Delete) */}
      {/* ========================================================================= */}
      {activeTab === 'history' && (
        <LeaveHistoryTable
          leaveRecords={leaveRecords}
          allExtensions={allExtensions}
          employees={employees}
          farms={farms}
          leaveTypes={leaveTypes}
          isPM={isPM}
          isGuest={isGuest}
          userFarmId={userFarmId}
          onView={(rec) => setViewTarget(rec)}
          onEdit={(rec) => setEditTarget(rec)}
          onExtend={(rec) => setExtendTarget(rec)}
          onDelete={(rec) => setDeleteTarget(rec)}
        />
      )}

      {/* ========================================================================= */}
      {/* 4. LEAVE RETURN / CLOSURE WORKFLOW */}
      {/* ========================================================================= */}
      {activeTab === 'closure' && (
        <LeaveClosureModule
          leaveRecords={leaveRecords}
          isPM={isPM}
          userFarmId={userFarmId}
          onSuccess={handleSuccess}
          preselectedLeaveId={closurePreselectId}
        />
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

      {/* 3. Extend Leave Modal */}
      {extendTarget && (
        <ExtendLeaveModal
          record={extendTarget}
          leaveTypes={leaveTypes}
          employees={employees}
          onClose={() => setExtendTarget(null)}
          onSuccess={handleSuccess}
        />
      )}

      {/* 4. Delete Leave Modal */}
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
