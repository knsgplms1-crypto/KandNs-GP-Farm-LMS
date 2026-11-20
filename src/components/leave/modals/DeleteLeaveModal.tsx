import React, { useState, useEffect } from 'react';
import { doc, getDoc, getDocs, query, collection, where, writeBatch } from 'firebase/firestore';
import { db } from '../../../firebase';
import { useAuth } from '../../../context/AuthContext';
import { hasSubModulePermission, isInActiveFarmScope } from '../../../utils/permissionUtils';
import { resolveEmployeeDocId } from '../../../utils/farmQueryUtils';
import { invalidateDashboardCache } from '../../../utils/dashboardCache';
import { CombinedLeaveTransaction, LeaveBalance, LeaveExtension, LeaveRecord, LeaveType, EmployeeQuota, LeaveClosure, CarryForwardRecord, EmployeeQuotaSetup, Employee } from '../../../types';
import { getFinancialYearFromDate, syncAuthoritativeFirestoreLeaveData } from '../../../utils/leaveCalculations';
import { formatDateRange } from '../../../utils/dateUtils';
import { withExponentialBackoff } from '../../../utils/firestoreUtils';
import { Trash2, X, AlertTriangle, RotateCcw, ShieldAlert } from 'lucide-react';

interface DeleteLeaveModalProps {
  record: LeaveRecord | CombinedLeaveTransaction | null;
  leaveTypes: LeaveType[];
  allLeaveRecords: LeaveRecord[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export const DeleteLeaveModal: React.FC<DeleteLeaveModalProps> = ({
  record,
  leaveTypes,
  allLeaveRecords,
  onClose,
  onSuccess,
}) => {
  const { userProfile, selectedFarmId } = useAuth();
  const canDeleteLeaves =
    hasSubModulePermission(userProfile, 'leaves', 'active_leaves', 'delete') ||
    hasSubModulePermission(userProfile, 'leaves', 'leave_transactions', 'delete');
  const [extensions, setExtensions] = useState<LeaveExtension[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!record) return;
    setFetching(true);
    setError(null);

    // Fetch extensions scoped by employeeId so Firestore security rules static query analyzer approves General User list queries
    getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', record.employeeId)))
      .then((snap) => {
        setExtensions(
          snap.docs
            .map((d) => d.data() as LeaveExtension)
            .filter((ext) => ext.leaveId === record.leaveId)
        );
      })
      .catch((err) => {
        console.warn('Error fetching extensions for delete preview:', err);
        setExtensions([]);
      })
      .finally(() => setFetching(false));
  }, [record]);

  if (!record) return null;

  // Build restoration breakdown map (Original + Extensions) with pool separation
  const restorationMap: Record<string, { leaveTypeId: string; leaveTypeName: string; totalDays: number; isCarriedForward?: boolean }> = {};

  const originalList =
    'selectedLeaveTypes' in record && record.selectedLeaveTypes
      ? record.selectedLeaveTypes
      : 'leaveTypes' in record && record.leaveTypes
      ? record.leaveTypes
      : [];

  originalList.forEach((slt) => {
    if (slt.days > 0) {
      const isCF = (slt as any).isCarriedForward === true ||
        (Array.isArray(slt.consumedEntitlements) && slt.consumedEntitlements.some((tok) => String(tok).startsWith('CF_'))) ||
        slt.leaveTypeName?.includes('Carried Forward');
      const key = isCF ? `CF_${slt.leaveTypeId}` : slt.leaveTypeId;
      const label = slt.leaveTypeName || (isCF ? `${slt.leaveTypeId} (Carried Forward)` : slt.leaveTypeId);

      restorationMap[key] = {
        leaveTypeId: key,
        leaveTypeName: label,
        totalDays: (restorationMap[key]?.totalDays || 0) + slt.days,
        isCarriedForward: isCF,
      };
    }
  });

  extensions.forEach((ext) => {
    const list = ext.extensionLeaveTypes || (ext as any).selectedLeaveTypes || [];
    list.forEach((elt: any) => {
      if (elt.days > 0) {
        restorationMap[elt.leaveTypeId] = {
          leaveTypeId: elt.leaveTypeId,
          leaveTypeName: elt.leaveTypeName || elt.leaveTypeId,
          totalDays: (restorationMap[elt.leaveTypeId]?.totalDays || 0) + elt.days,
        };
      }
    });
  });

  const totalRestoredDays = Object.values(restorationMap).reduce((acc, v) => acc + v.totalDays, 0);

  const handleConfirmDelete = async () => {
    if (loading) return;
    if (!canDeleteLeaves) {
      setError('Permission denied: you do not have permission to delete leave records.');
      return;
    }
    const targetFarmId =
      ('farmId' in record ? record.farmId : undefined) ||
      ('farm' in record ? record.farm : undefined) ||
      '';
    setLoading(true);
    setError(null);
    try {
      const cleanLeaveId = record.leaveId;
      const fyId = getFinancialYearFromDate(record.leaveStartDate);
      const recRef = doc(db, 'LeaveRecords', cleanLeaveId);
      const txnRef = doc(db, 'LeavesTransactions', cleanLeaveId);
      const altTxnRef = doc(db, 'LeaveTransactions', cleanLeaveId);
      const empDocId = await resolveEmployeeDocId(db, record.employeeId);

      // Execute all required read queries concurrently via Promise.all (strictly employeeId-scoped for General User rules)
      const [
        recCheck,
        forfeitureSnap,
        empRecordsSnap,
        empExtensionsSnap,
        empClosuresSnap,
        qSnap,
        balSnap,
        cfSnap,
        setupSnap,
        empSnap,
        holidaySnap,
        txnSnap,
        altTxnSnap,
      ] = await Promise.all([
        getDoc(recRef),
        getDocs(query(collection(db, 'LeaveForfeitures'), where('employeeId', '==', record.employeeId))),
        getDocs(query(collection(db, 'LeaveRecords'), where('employeeId', '==', record.employeeId))),
        getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', record.employeeId))),
        getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', record.employeeId))),
        getDocs(query(collection(db, 'EmployeeQuotas'), where('employeeId', '==', record.employeeId), where('financialYearId', '==', fyId))),
        getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', record.employeeId))),
        getDocs(query(collection(db, 'CarryForwardRecords'), where('employeeId', '==', record.employeeId))),
        getDocs(query(collection(db, 'EmployeeQuotaSetups'), where('employeeId', '==', record.employeeId))),
        getDoc(doc(db, 'Employees', empDocId)),
        getDocs(collection(db, 'GazettedHolidayEvents')),
        getDoc(txnRef),
        getDoc(altTxnRef),
      ]);

      const extDocsToDelete = empExtensionsSnap.docs.filter((d) => d.data()?.leaveId === cleanLeaveId);
      const clsDocsToDelete = empClosuresSnap.docs.filter((d) => d.data()?.leaveId === cleanLeaveId);

      const empDataCheck = empSnap.exists() ? (empSnap.data() as Employee) : undefined;
      if (
        userProfile &&
        !isInActiveFarmScope(userProfile, selectedFarmId, targetFarmId) &&
        !(empDataCheck?.farm && isInActiveFarmScope(userProfile, selectedFarmId, empDataCheck.farm))
      ) {
        setError(`Access denied: you do not have farm-level access to delete leave records for Farm "${targetFarmId}".`);
        setLoading(false);
        return;
      }

      // 1. Idempotency Check
      if (!recCheck.exists()) {
        onSuccess(`Leave record ${cleanLeaveId} was already removed or does not exist.`);
        onClose();
        return;
      }

      const batch = writeBatch(db);

      const remainingRecords = empRecordsSnap.docs
        .map((d) => d.data() as LeaveRecord)
        .filter((r) => r.leaveId !== cleanLeaveId);

      const remainingExtensions = empExtensionsSnap.docs
        .map((d) => d.data() as LeaveExtension)
        .filter((e) => e.leaveId !== cleanLeaveId);

      const remainingClosures = empClosuresSnap.docs
        .map((d) => d.data() as LeaveClosure)
        .filter((c) => c.leaveId !== cleanLeaveId);

      const employeeQuotas = qSnap.docs.map((d) => d.data() as EmployeeQuota);
      const employeeBalances = balSnap.docs.map((d) => d.data() as LeaveBalance);
      const holidayEvents = holidaySnap.docs.map((d) => d.data()) as any;
      const employeeCFRecords = cfSnap.docs.map((d) => d.data() as CarryForwardRecord);
      const matchingSetupDoc =
        setupSnap.docs.find((d) => d.id === `${record.employeeId}_${fyId}`) ||
        setupSnap.docs.find((d) => d.data()?.financialYearId === fyId);
      const employeeQuotaSetup = matchingSetupDoc ? (matchingSetupDoc.data() as EmployeeQuotaSetup) : null;
      const empData = empSnap.exists() ? (empSnap.data() as Employee) : undefined;

      // 2. Central authoritative balance and quota dynamic sync
      syncAuthoritativeFirestoreLeaveData({
        batch,
        db,
        employeeId: record.employeeId,
        employee: empData,
        farmId: empData?.farm || targetFarmId,
        financialYearId: fyId,
        leaveRecords: remainingRecords,
        extensions: remainingExtensions,
        closures: remainingClosures,
        leaveTypes,
        holidayEvents,
        quotas: employeeQuotas,
        userName: userProfile?.fullName || 'Staff',
        balances: employeeBalances,
        quotaSetup: employeeQuotaSetup,
        carryForwardRecords: employeeCFRecords,
      });

      // 3. Delete linked LeaveExtensions
      for (const extDoc of extDocsToDelete) {
        batch.delete(extDoc.ref);
      }

      // 4. Delete linked LeaveClosures
      for (const clsDoc of clsDocsToDelete) {
        batch.delete(clsDoc.ref);
      }

      // 5. Clean up any orphaned LeaveForfeitures explicitly referencing this transaction
      for (const fDoc of forfeitureSnap.docs) {
        const fData = fDoc.data();
        if (fData.leaveId === cleanLeaveId || fData.transactionId === cleanLeaveId) {
          batch.delete(fDoc.ref);
        }
      }

      // 6. Restore Employee status if necessary (evaluated from fresh authoritative LeaveRecords)
      const otherActive = remainingRecords.filter(
        (r) =>
          r.employeeId === record.employeeId &&
          r.leaveId !== cleanLeaveId &&
          (r.status === 'Active' || r.status === 'Overdue' || r.status === 'Scheduled')
      );
      if (otherActive.length === 0 && empSnap.exists()) {
        const empRef = doc(db, 'Employees', empDocId);
        batch.update(empRef, {
          dutyStatus: 'Present on Duty',
          lastUpdated: new Date().toISOString(),
        });
      }

      // 7. Delete LeaveRecord
      batch.delete(recRef);

      // 8. Update LeavesTransactions to Cancelled (scoped by existing doc or explicit ownership on create)
      const cancellationData = {
        status: 'Cancelled',
        sanctioned: 'Cancelled',
        lastUpdated: new Date().toISOString(),
        remarks: `Cancelled & Quota Restored (${totalRestoredDays}d) by ${
          userProfile?.fullName || 'Staff'
        } on ${new Date().toISOString().split('T')[0]}`,
      };
      if (txnSnap.exists()) {
        batch.update(txnRef, cancellationData);
      } else {
        const effectiveFarm = empData?.farm || targetFarmId;
        batch.set(
          txnRef,
          {
            ...cancellationData,
            leaveId: cleanLeaveId,
            employeeId: record.employeeId,
            farm: effectiveFarm,
            farmId: effectiveFarm,
          },
          { merge: true }
        );
      }

      // Also ensure singular LeaveTransactions is cancelled if exists
      if (altTxnSnap.exists()) {
        batch.update(altTxnRef, cancellationData);
      }

      await withExponentialBackoff(() => batch.commit());
      invalidateDashboardCache('delete-leave');
      onSuccess(
        `Leave ${cleanLeaveId} deleted successfully. Restored ${totalRestoredDays} total leave days across ${Object.keys(restorationMap).length} balance buckets.`
      );
      onClose();
    } catch (err: any) {
      console.error('Error deleting leave:', err);
      setError('Failed to delete leave: ' + (err.message || ''));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl max-w-xl w-full border border-slate-200 overflow-hidden my-8">
        {/* Header */}
        <div className="bg-rose-600 p-5 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-700 flex items-center justify-center font-bold text-white shadow-sm">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-rose-100 font-medium">Safe Deletion</span>
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-rose-900/60 text-rose-100 border border-rose-400/40">
                  {record.leaveId}
                </span>
              </div>
              <h3 className="text-base font-bold text-white mt-0.5">Delete & Reverse Leave</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-rose-100 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-700 font-semibold">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 space-y-1">
              <p className="font-bold">Are you sure you want to permanently delete this leave transaction?</p>
              <p className="text-amber-800">
                This will safely restore all deducted leave quota days back to the employee's available leave balance and reset duty status to Present/Active if applicable.
              </p>
            </div>
          </div>

          {/* Record Info */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2 text-xs">
            <div className="flex justify-between py-1 border-b border-slate-200/60">
              <span className="text-slate-500">Employee:</span>
              <span className="font-bold text-slate-900">{record.employeeName} ({record.employeeId})</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-200/60">
              <span className="text-slate-500">Farm / Location:</span>
              <span className="text-slate-800">{('farmId' in record ? record.farmId : record.farm)}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-200/60">
              <span className="text-slate-500">Leave Duration:</span>
              <span className="font-mono font-semibold text-slate-800">
                {formatDateRange(record.leaveStartDate, record.expectedReturnDate)} ({record.totalLeaveDays}d)
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-slate-500">Current Status:</span>
              <span className="font-bold text-slate-800">{record.status}</span>
            </div>
          </div>

          {/* Restoration preview table */}
          <div className="space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Quota Restoration Breakdown
              </span>
              <span className="text-xs font-bold font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                Total Restored: +{totalRestoredDays} Days
              </span>
            </div>

            {fetching ? (
              <p className="text-xs text-slate-400 py-2">Loading linked extensions...</p>
            ) : Object.keys(restorationMap).length === 0 ? (
              <p className="text-xs text-slate-400 italic py-2">No allocated days recorded.</p>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Leave Type</th>
                      <th className="px-3 py-2 text-right">Quota Days to Refund</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {Object.values(restorationMap).map((item, idx) => (
                      <tr key={`${item.leaveTypeId}-${idx}`} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-900">{item.leaveTypeName}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700">
                          +{item.totalDays} Days
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={handleConfirmDelete}
            className="flex items-center gap-1.5 px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{loading ? 'Reversing & Deleting...' : 'Confirm Delete & Restore Balances'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
