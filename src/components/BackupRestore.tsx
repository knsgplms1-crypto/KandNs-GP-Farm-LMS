import React, { useState } from 'react';
import { collection, getDocs, doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth, invalidateAuthFarmsCache } from '../context/AuthContext';
import { hasPermission, hasAllFarmsAccess, isInActiveFarmScope } from '../utils/permissionUtils';
import { queryByActiveFarmScope, queryByFarmScopeWithTransfers } from '../utils/farmQueryUtils';
import { invalidateDashboardCache } from '../utils/dashboardCache';
import { withExponentialBackoff } from '../utils/firestoreUtils';
import { Database, Download, Upload, AlertTriangle, Shield, CheckCircle2 } from 'lucide-react';

export const BackupRestore: React.FC = () => {
  const { userProfile, selectedFarmId, refreshAuth } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const hasAllFarms = hasAllFarmsAccess(userProfile);
  const canExportBackup = hasPermission(userProfile, 'backup_restore', 'export');
  const canRestoreBackup = hasPermission(userProfile, 'backup_restore', 'restore');

  const [backupJson, setBackupJson] = useState<string>('');
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [restoreFileContent, setRestoreFileContent] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 1. DATABASE BACKUP HANDLER
  const handleExportBackup = async () => {
    if (!canExportBackup) return;
    setLoading(true);
    setNotification(null);
    try {
      const backupData: { [collectionName: string]: any[] } = {};
      const colNames = [
        'Employees',
        'LeaveBalances',
        'LeaveRecords',
        'LeaveExtensions',
        'LeaveClosures',
        'FarmTransferHistory',
        'Designations',
        'LeaveTypes',
        'GazettedHolidayEvents',
        'IslamicHolidayEvents',
        'Farms',
        'Users',
        'WebsiteSystemSettings',
        'AttendanceSettings',
        'DesignationMonthlyOffConfigs',
        'FinancialYears',
        'EmployeeQuotas',
        'EmployeeQuotaSetups',
        'QuotaAdjustments',
        'CarryForwardRecords',
        'LeavesTransactions',
        'LeaveTransactions',
        'AttendanceRecords',
        'LeaveEncashments',
        'LeaveForfeitures',
      ];

      const farmFieldMap: Record<string, string> = {
        Employees: 'farm',
        LeavesTransactions: 'farm',
        LeaveTransactions: 'farmId',
        LeaveRecords: 'farmId',
        LeaveExtensions: 'farmId',
        LeaveClosures: 'farmId',
        EmployeeQuotas: 'farmId',
        EmployeeQuotaSetups: 'farmId',
        QuotaAdjustments: 'farmId',
        CarryForwardRecords: 'farmId',
        LeaveBalances: 'farmId',
        AttendanceRecords: 'farmId',
        LeaveEncashments: 'farmId',
        LeaveForfeitures: 'farmId',
      };

      // Load Employees first so farm-scoped exports also include historical records of transferred staff
      let scopedEmployees: any[] = [];
      if (!hasAllFarms) {
        scopedEmployees = await queryByActiveFarmScope<any>('Employees', 'farm', userProfile, selectedFarmId);
      } else {
        const empSnap = await getDocs(collection(db, 'Employees'));
        scopedEmployees = empSnap.docs.map((d) => ({ ...d.data(), docId: d.id }));
      }
      backupData.Employees = scopedEmployees;
      const scopedEmpIds = new Set(scopedEmployees.map((e) => e.employeeId).filter(Boolean));

      for (const col of colNames) {
        if (col === 'Employees') continue;
        if (col === 'Users' && !isPM) {
          backupData[col] = [];
          continue;
        }

        const farmField = farmFieldMap[col];
        if (col === 'LeaveTransactions') {
          // Legacy alias collection; preserve non-fatal handling if unused or absent
          if (farmField && !hasAllFarms) {
            backupData[col] = await queryByFarmScopeWithTransfers<any>(col, farmField, userProfile, selectedFarmId, scopedEmployees).catch(() => []);
          } else {
            const snap = await getDocs(collection(db, col)).catch(() => ({ docs: [] as any[] }));
            backupData[col] = snap.docs.map((d) => d.data());
          }
          continue;
        }

        if (farmField && !hasAllFarms) {
          backupData[col] = await queryByFarmScopeWithTransfers<any>(
            col,
            farmField,
            userProfile,
            selectedFarmId,
            scopedEmployees
          );
        } else {
          const snap = await getDocs(collection(db, col));
          let items = snap.docs.map((d) => ({ ...d.data(), docId: d.id }));
          if (!hasAllFarms) {
            if (col === 'LeaveExtensions' || col === 'LeaveClosures') {
              items = items.filter((item: any) =>
                item.farmId
                  ? isInActiveFarmScope(userProfile, selectedFarmId, item.farmId) || scopedEmpIds.has(item.employeeId)
                  : scopedEmpIds.has(item.employeeId)
              );
            } else if (col === 'FarmTransferHistory') {
              items = items.filter(
                (t: any) =>
                  scopedEmpIds.has(t.employeeId) ||
                  isInActiveFarmScope(userProfile, selectedFarmId, t.previousFarmId) ||
                  isInActiveFarmScope(userProfile, selectedFarmId, t.newFarmId)
              );
            }
          }
          backupData[col] = items;
        }
      }

      const jsonStr = JSON.stringify(backupData, null, 2);
      setBackupJson(jsonStr);

      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `KNS_GP_LMS_Backup_${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);

      setNotification({ type: 'success', text: 'Complete database snapshot exported successfully.' });
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Backup failed: ' + (err.message || '') });
    } finally {
      setLoading(false);
    }
  };

  // 2. DATABASE RESTORE HANDLER
  const handleRestoreDatabase = async () => {
    if (!canRestoreBackup || !restoreFileContent) return;

    setLoading(true);
    setNotification(null);
    try {
      const parsed = JSON.parse(restoreFileContent);
      if (!parsed.Employees || !parsed.LeaveTypes || !parsed.Farms) {
        setNotification({ type: 'error', text: 'Invalid backup file structure. Missing core collections.' });
        setLoading(false);
        return;
      }

      const farmScopedCollections = new Set([
        'Employees',
        'LeaveBalances',
        'LeaveRecords',
        'EmployeeQuotas',
        'EmployeeQuotaSetups',
        'QuotaAdjustments',
        'CarryForwardRecords',
        'LeavesTransactions',
        'LeaveTransactions',
        'AttendanceRecords',
        'LeaveEncashments',
        'LeaveForfeitures',
      ]);

      for (const [colName, docs] of Object.entries(parsed)) {
        // Security Safeguard: Non-Production Managers cannot overwrite Users collection via backup restore
        if (colName === 'Users' && !isPM) {
          continue;
        }
        if (Array.isArray(docs)) {
          for (const rawItem of docs) {
            const item = rawItem as Record<string, any>;
            if (!hasAllFarms) {
              if (farmScopedCollections.has(colName)) {
                const recordFarm = item.farmId || item.farm || '';
                if (recordFarm && !isInActiveFarmScope(userProfile, selectedFarmId, recordFarm)) {
                  continue;
                }
              } else if (colName === 'FarmTransferHistory') {
                const inScope =
                  isInActiveFarmScope(userProfile, selectedFarmId, item.newFarmId) ||
                  isInActiveFarmScope(userProfile, selectedFarmId, item.previousFarmId);
                if (!inScope) continue;
              } else if (colName === 'LeaveExtensions' || colName === 'LeaveClosures') {
                if (item.farmId && !isInActiveFarmScope(userProfile, selectedFarmId, item.farmId)) {
                  continue;
                }
              }
            }

            const docId =
              item.docId ||
              item.id ||
              item.employeeId ||
              item.leaveId ||
              item.extensionId ||
              item.returnId ||
              item.transferId ||
              item.designationId ||
              item.leaveTypeId ||
              item.eventId ||
              item.adjustmentId ||
              item.quotaId ||
              item.setupId ||
              item.cfId ||
              item.forfeitId ||
              item.encashmentId ||
              item.financialYearId ||
              item.yearId ||
              item.configId ||
              item.farmId ||
              item.userId ||
              (colName === 'WebsiteSystemSettings' || colName === 'AttendanceSettings' ? 'main' : '');

            if (docId) {
              const payload = { ...item };
              delete payload.docId;
              await withExponentialBackoff(() => setDoc(doc(db, colName, String(docId)), payload, { merge: true }));
              await new Promise((res) => setTimeout(res, 50));
            }
          }
        }
      }

      invalidateAuthFarmsCache();
      invalidateDashboardCache('backup-restore');
      setNotification({ type: 'success', text: 'Database restore completed successfully!' });
      setRestoreConfirmOpen(false);
      setRestoreFileContent('');
      await refreshAuth();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Restore failed: ' + (err.message || '') });
    } finally {
      setLoading(false);
    }
  };

  if (!canExportBackup && !canRestoreBackup) {
    return (
      <div className="p-8 text-center bg-white border border-slate-200 rounded-2xl max-w-md mx-auto space-y-3 shadow-sm">
        <Shield className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
        <p className="text-xs text-slate-500">
          You do not have permission to access Database Backup & Restore.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Database className="w-5 h-5 text-blue-600" />
            Backup & Restore Master
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Export complete system database snapshots in JSON format or restore verified system backups.
          </p>
        </div>
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-2 shadow-sm ${
            notification.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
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
            className="text-xs opacity-70 hover:opacity-100 font-bold ml-2 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Export Card */}
        {canExportBackup && (
          <div className="p-6 bg-white border border-slate-200 rounded-2xl space-y-4 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Export Complete Database Backup</h3>
                <p className="text-xs text-slate-500">Creates an offline JSON snapshot of all system collections</p>
              </div>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 space-y-2">
              <p className="font-semibold text-slate-700">Backed Up Collections (Scoped to Active Farm Access):</p>
              <p className="text-[11px] leading-relaxed">
                Employees, LeaveBalances, LeaveRecords, LeaveExtensions, LeaveClosures, FarmTransferHistory, EmployeeQuotas, EmployeeQuotaSetups, QuotaAdjustments, CarryForwardRecords, LeavesTransactions, AttendanceRecords, LeaveEncashments, LeaveForfeitures, Designations, LeaveTypes, GazettedHolidayEvents, IslamicHolidayEvents, AttendanceSettings, DesignationMonthlyOffConfigs, FinancialYears, Farms, WebsiteSystemSettings{isPM ? ', and Users' : ''}.
              </p>
            </div>

            <button
              disabled={loading}
              onClick={handleExportBackup}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{loading ? 'Exporting...' : 'Export Complete Backup (JSON)'}</span>
            </button>
          </div>
        )}

        {/* Restore Card */}
        {canRestoreBackup && (
          <div className="p-6 bg-white border border-slate-200 rounded-2xl space-y-4 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Restore Database from Backup</h3>
                <p className="text-xs text-slate-500">Imports and merges collections from an authorized JSON snapshot</p>
              </div>
            </div>

            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 space-y-1">
              <p className="font-semibold">Important Restore Guidelines:</p>
              <p className="text-[11px] leading-relaxed">
                Restoring overwrites conflicting record IDs. Ensure the selected JSON file is an authoritative backup generated by this system.
              </p>
            </div>

            <input
              type="file"
              accept=".json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  const reader = new FileReader();
                  reader.onload = (event) => {
                    setRestoreFileContent((event.target?.result as string) || '');
                  };
                  reader.readAsText(file);
                }
              }}
              className="w-full text-xs text-slate-500 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-800 hover:file:bg-slate-200 cursor-pointer"
            />

            <button
              disabled={!restoreFileContent || loading}
              onClick={() => setRestoreConfirmOpen(true)}
              className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
            >
              Verify & Prepare Restore
            </button>
          </div>
        )}
      </div>

      {/* RESTORE CONFIRMATION MODAL */}
      {restoreConfirmOpen && canRestoreBackup && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              Confirm Database Restore Operation
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Warning: Restoring the database will overwrite conflicting records with the snapshot data. Ensure this
              operation has been authorized by the Production Manager.
            </p>
            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                onClick={() => setRestoreConfirmOpen(false)}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={loading}
                onClick={handleRestoreDatabase}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer"
              >
                {loading ? 'Restoring...' : 'Yes, Restore Database'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
