import React, { useState, useMemo } from 'react';
import {
  doc,
  collection,
  query,
  where,
  getDocs,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { hasSubModulePermission, isInActiveFarmScope } from '../../utils/permissionUtils';
import {
  Employee,
  FinancialYear,
  EmployeeQuota,
  EmployeeQuotaSetup,
  LeaveType,
} from '../../types';
import { removeUndefinedFields } from '../../utils/formUtils';
import {
  AlertTriangle,
  RotateCcw,
  X,
  Loader2,
  ShieldAlert,
  CheckCircle2,
  Calendar,
  User,
  Building2,
  Briefcase,
} from 'lucide-react';

interface ResetQuotaModalProps {
  isOpen: boolean;
  onClose: () => void;
  employee: Employee | null;
  financialYearId: string;
  financialYears: FinancialYear[];
  quotas: EmployeeQuota[];
  quotaSetups: EmployeeQuotaSetup[];
  leaveTypes: LeaveType[];
  userName: string;
  onSuccess: () => Promise<void> | void;
  onResetSuccess?: (
    employeeId: string,
    fyId: string,
    resetQuotas: EmployeeQuota[],
    resetSetup: EmployeeQuotaSetup
  ) => void;
}

export const ResetQuotaModal: React.FC<ResetQuotaModalProps> = ({
  isOpen,
  onClose,
  employee,
  financialYearId,
  financialYears,
  quotas,
  quotaSetups,
  leaveTypes,
  userName,
  onSuccess,
  onResetSuccess,
}) => {
  const { userProfile, selectedFarmId } = useAuth();
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const targetFY = useMemo(() => {
    return financialYears.find((f) => f.id === financialYearId) || null;
  }, [financialYears, financialYearId]);

  // Quota records strictly matching this employee and this financial year
  const affectedQuotas = useMemo(() => {
    if (!employee || !financialYearId) return [];
    return quotas.filter(
      (q) => q.employeeId === employee.employeeId && q.financialYearId === financialYearId
    );
  }, [quotas, employee, financialYearId]);

  const existingSetup = useMemo(() => {
    if (!employee || !financialYearId) return null;
    return (
      quotaSetups.find(
        (s) => s.employeeId === employee.employeeId && s.financialYearId === financialYearId
      ) || null
    );
  }, [quotaSetups, employee, financialYearId]);

  if (!isOpen || !employee) return null;

  const handleConfirmReset = async () => {
    if (
      userProfile &&
      (!hasSubModulePermission(userProfile, 'quotas', 'employee_quota_setup', 'setup') ||
        !isInActiveFarmScope(userProfile, selectedFarmId, employee.farm))
    ) {
      setError('Permission Denied: You are not authorized to reset quota for this employee.');
      return;
    }
    setResetting(true);
    setError(null);

    try {
      const batch = writeBatch(db);
      const now = new Date().toISOString();
      const setupDocId = `${employee.employeeId}_${financialYearId}`;

      // 1. Reset each EmployeeQuotas document for this employee and FY
      // Sets assigned originalQuota to 0, preserves adjustments & carryForward
      const updatedQuotasList: EmployeeQuota[] = [];
      for (const q of affectedQuotas) {
        const qRef = doc(db, 'EmployeeQuotas', q.id);
        const isUnlimited = q.quotaType === 'Unlimited';
        const adjustments = q.adjustments || 0;
        const revisedQuota = 0 + adjustments;
        const carryForward = q.carryForward || 0;
        const used = q.used || 0;
        const remaining = isUnlimited ? 999999 : Math.max(0, revisedQuota + carryForward - used);

        const resetDoc: EmployeeQuota = {
          ...q,
          originalQuota: 0,
          revisedQuota,
          remaining,
          lastUpdated: now,
          lastUpdatedBy: userName || 'Production Manager',
        };
        updatedQuotasList.push(resetDoc);

        batch.set(
          qRef,
          removeUndefinedFields({
            ...resetDoc,
            resetAt: now,
            resetBy: userName || 'Production Manager',
            resetReason: 'Explicit Quota Reset by Authorized User',
          }),
          { merge: true }
        );
      }

      // 2. Reset EmployeeQuotaSetups document
      const setupRef = doc(db, 'EmployeeQuotaSetups', setupDocId);
      const zeroBasicQuotas: Record<string, number> = {};
      if (existingSetup?.basicQuotas) {
        Object.keys(existingSetup.basicQuotas).forEach((k) => {
          zeroBasicQuotas[k] = 0;
        });
      } else {
        leaveTypes
          .filter((lt) => (lt.category || '').toLowerCase().includes('card'))
          .forEach((lt) => {
            zeroBasicQuotas[lt.leaveTypeId] = 0;
          });
      }

      const zeroIslamicConfig: Record<string, { selected: boolean; days: number }> = {};
      if (existingSetup?.islamicHolidays) {
        Object.keys(existingSetup.islamicHolidays).forEach((k) => {
          zeroIslamicConfig[k] = { selected: false, days: 0 };
        });
      }

      const updatedSetupData: EmployeeQuotaSetup = {
        id: setupDocId,
        employeeId: employee.employeeId,
        employeeName: employee.employeeName,
        farmId: employee.farm,
        designation: employee.designation,
        financialYearId,
        isCompleted: false,
        status: 'Pending',
        basicQuotas: zeroBasicQuotas,
        monthlyOffMonths: [],
        gazettedHolidayIds: [],
        islamicHolidays: zeroIslamicConfig,
        totalEntitlementDays: 0,
        createdDate: existingSetup?.createdDate || now,
        createdBy: existingSetup?.createdBy || (userName || 'Production Manager'),
        lastUpdated: now,
        lastUpdatedBy: userName || 'Production Manager',
      };

      batch.set(
        setupRef,
        removeUndefinedFields({
          ...updatedSetupData,
          resetAt: now,
          resetBy: userName || 'Production Manager',
          resetReason: 'Explicit Quota Reset by Authorized User',
        }),
        { merge: true }
      );

      // 3. Reset any matching LeaveBalances documents (to keep legacy mirror synchronized)
      const lbSnap = await getDocs(
        query(
          collection(db, 'LeaveBalances'),
          where('employeeId', '==', employee.employeeId),
          where('financialYearId', '==', financialYearId)
        )
      );
      for (const d of lbSnap.docs) {
        const bData = d.data();
        const isUnlimited = bData.quotaType === 'Unlimited';
        const adjustments = bData.adjustments || 0;
        const revisedQuota = 0 + adjustments;
        const carryForward = bData.carryForward || 0;
        const used = bData.used || 0;
        const remaining = isUnlimited ? 999999 : Math.max(0, revisedQuota + carryForward - used);

        batch.set(
          d.ref,
          removeUndefinedFields({
            totalQuota: 0,
            revisedQuota,
            remaining,
            lastUpdated: now,
            lastUpdatedBy: userName || 'Production Manager',
          }),
          { merge: true }
        );
      }

      await batch.commit();

      if (onResetSuccess) {
        onResetSuccess(employee.employeeId, financialYearId, updatedQuotasList, updatedSetupData);
      }
      if (onSuccess) {
        await onSuccess();
      }
      onClose();
    } catch (err: any) {
      console.error('Failed to reset employee quota:', err);
      setError(err.message || 'An unexpected error occurred while resetting quota.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
      <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-rose-50/70 border-b border-rose-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-rose-100 text-rose-600 rounded-xl">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Reset Employee Quota</h3>
              <p className="text-xs text-rose-700 font-medium">
                Reset assigned quota entitlements to 0 for {financialYearId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={resetting}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-white/80 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-600">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Employee & Financial Year Target Summary */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Target Employee & Scope
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="flex items-center gap-2 text-slate-800">
                <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="font-bold">{employee.employeeName}</span>
                <span className="font-mono text-slate-400 text-[10px]">({employee.employeeId})</span>
              </div>
              <div className="flex items-center gap-2 text-slate-800">
                <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Farm: <strong className="text-slate-700">{employee.farm}</strong></span>
              </div>
              <div className="flex items-center gap-2 text-slate-800">
                <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Designation: <strong className="text-slate-700">{employee.designation}</strong></span>
              </div>
              <div className="flex items-center gap-2 text-slate-800">
                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>Target FY: <strong className="text-blue-700 font-mono">{targetFY?.yearName || financialYearId}</strong></span>
              </div>
            </div>
          </div>

          {/* Affected Quota Records List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                Affected Quota Records ({affectedQuotas.length > 0 ? affectedQuotas.length : 'All configured leave types'})
              </span>
              <span className="text-[10px] text-slate-400">Target FY: {financialYearId} only</span>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden max-h-44 overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200 sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Leave Type</th>
                    <th className="py-2 px-3 text-center">Current Assigned</th>
                    <th className="py-2 px-3 text-center">After Reset</th>
                    <th className="py-2 px-3 text-center">Carry Forward</th>
                    <th className="py-2 px-3 text-center">Leave History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[11px]">
                  {affectedQuotas.length > 0 ? (
                    affectedQuotas.map((q) => (
                      <tr key={q.id} className="hover:bg-slate-50/50">
                        <td className="py-2 px-3 font-semibold text-slate-800">
                          {q.leaveTypeName}
                          <span className="text-[9px] font-mono text-slate-400 ml-1">({q.leaveTypeId})</span>
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-slate-700">
                          {q.quotaType === 'Unlimited' ? 'Unlimited' : `${q.originalQuota ?? 0}d`}
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-rose-600">
                          {q.quotaType === 'Unlimited' ? 'Unlimited' : '0d'}
                        </td>
                        <td className="py-2 px-3 text-center text-slate-500 font-medium">
                          {q.carryForward > 0 ? `${q.carryForward}d (Preserved)` : '0d'}
                        </td>
                        <td className="py-2 px-3 text-center text-slate-500 font-medium">
                          {q.used > 0 ? `${q.used}d used (Preserved)` : '0d'}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="py-4 px-3 text-center text-slate-400 italic">
                        All assigned quota fields for this employee in {financialYearId} will be set to 0.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Safety Guarantees Notice */}
          <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2 text-amber-900">
            <div className="flex items-center gap-2 font-bold text-xs text-amber-800">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Controlled Safe Reset Rules</span>
            </div>
            <ul className="list-disc list-inside space-y-1 text-[11px] text-amber-800/90 pl-1">
              <li>
                <strong>Assigned Quota Values:</strong> Only assigned entitlement values for <strong>{financialYearId}</strong> are reset to <strong>0</strong>.
              </li>
              <li>
                <strong>No Master Record Deletion:</strong> The employee&apos;s master profile and system accounts are NOT deleted.
              </li>
              <li>
                <strong>Preserved Data:</strong> Historical leave transactions, carry-forward records, and quota adjustments are preserved intact.
              </li>
              <li>
                <strong>Isolated Scope:</strong> Other employees and other financial years are strictly untouched.
              </li>
            </ul>
          </div>
        </div>

        {/* Action Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={resetting}
            className="px-4 py-2 border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleConfirmReset}
            disabled={resetting}
            className="flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
          >
            {resetting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Resetting Quota to 0...</span>
              </>
            ) : (
              <>
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Confirm Reset Quota</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
