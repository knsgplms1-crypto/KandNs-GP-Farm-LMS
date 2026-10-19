import React, { useState, useEffect } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../../../firebase';
import { CombinedLeaveTransaction, Employee, LeaveBalance, LeaveRecord, LeaveType } from '../../../types';
import { LeaveBreakdownTable } from '../../LeaveBreakdownTable';
import { formatDate, calculateLeaveEndDate } from '../../../utils/dateUtils';
import {
  X,
  FileText,
  Printer,
  Copy,
  Check,
} from 'lucide-react';

interface ViewLeaveModalProps {
  record: LeaveRecord | CombinedLeaveTransaction | null;
  employees: Employee[];
  leaveTypes: LeaveType[];
  allExtensions?: any[];
  onClose: () => void;
}

export const ViewLeaveModal: React.FC<ViewLeaveModalProps> = ({
  record,
  employees,
  leaveTypes,
  onClose,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [employeeBalances, setEmployeeBalances] = useState<Record<string, LeaveBalance>>({});
  const [loadingBalances, setLoadingBalances] = useState(false);

  useEffect(() => {
    if (!record?.employeeId) return;

    let isMounted = true;
    setLoadingBalances(true);

    getDocs(
      query(collection(db, 'LeaveBalances'), where('employeeId', '==', record.employeeId))
    )
      .then((snap) => {
        if (!isMounted) return;
        const map: Record<string, LeaveBalance> = {};
        snap.docs.forEach((d) => {
          const b = d.data() as LeaveBalance;
          map[b.leaveTypeId] = b;
        });
        setEmployeeBalances(map);
      })
      .catch((err) => {
        console.warn('Could not fetch employee leave balances:', err);
      })
      .finally(() => {
        if (isMounted) setLoadingBalances(false);
      });

    return () => {
      isMounted = false;
    };
  }, [record?.employeeId]);

  if (!record) return null;

  const handleCopy = (text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(text);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const emp = employees.find((e) => e.employeeId === record.employeeId);

  // Extract allocations
  const allocationsList =
    'selectedLeaveTypes' in record && record.selectedLeaveTypes
      ? record.selectedLeaveTypes
      : 'leaveTypes' in record && record.leaveTypes
      ? record.leaveTypes.map((c) => ({
          leaveTypeId: c.leaveTypeId,
          leaveTypeName: c.leaveTypeName,
          days: c.days,
          previousBalance: c.previousBalance,
          deductedDays: c.deductedDays,
          remainingBalance: c.remainingBalance,
          consumedEntitlements: (c as any).consumedEntitlements,
        }))
      : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl max-w-3xl w-full border border-slate-200 overflow-hidden my-8">
        {/* Header */}
        <div className="bg-slate-900 p-5 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-600 flex items-center justify-center font-bold text-white shadow-sm">
              <FileText className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-blue-300 font-medium">Leave Operations Record</span>
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800">
                  {record.leaveId}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(record.leaveId)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 cursor-pointer"
                >
                  {copiedId === record.leaveId ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span className="text-[10px] text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span className="text-[10px]">Copy</span>
                    </>
                  )}
                </button>
              </div>
              <h3 className="text-base font-bold text-white mt-0.5">
                {record.employeeName} ({record.employeeId}) · {('farmId' in record ? record.farmId : record.farm) || emp?.farm}
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
              title="Print Leave Record"
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Status Bar */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-slate-500 block text-[10px]">Leave Status</span>
              <span className="font-bold text-slate-800 mt-0.5 inline-block">{record.status}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px]">Total Leave Duration</span>
              <span className="font-mono font-bold text-blue-700 text-sm">{record.totalLeaveDays} Days</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px]">Relief Status</span>
              <span className="font-medium text-slate-700">{record.relief || 'Relief Arranged'}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px]">Sanction Status</span>
              <span className="font-bold text-emerald-700">{record.sanctioned || 'Sanctioned'}</span>
            </div>
          </div>

          {/* Timeline & Employee Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2 text-xs">
              <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                Employee Profile
              </span>
              <div className="flex justify-between py-1 border-b border-slate-200/60">
                <span className="text-slate-500">Employee ID:</span>
                <span className="font-mono font-bold text-slate-900">{record.employeeId}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200/60">
                <span className="text-slate-500">Employee Name:</span>
                <span className="font-bold text-slate-900">{record.employeeName}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200/60">
                <span className="text-slate-500">Designation:</span>
                <span className="text-slate-800">{record.designation}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500">Assigned Farm:</span>
                <span className="font-semibold text-slate-800">
                  {('farmId' in record ? record.farmId : record.farm)}
                </span>
              </div>
            </div>

            <div className="p-4 bg-blue-50/50 border border-blue-200/70 rounded-2xl space-y-2 text-xs">
              <span className="text-[11px] font-bold text-blue-900 uppercase tracking-wider block">
                Leave Schedule & Timeline
              </span>
              <div className="flex justify-between py-1 border-b border-blue-200/60">
                <span className="text-slate-600">Start Date:</span>
                <span className="font-mono font-bold text-slate-900">{formatDate(record.leaveStartDate)}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-blue-200/60">
                <span className="text-slate-600">Leave End Date:</span>
                <span className="font-mono font-bold text-indigo-700">
                  {formatDate(record.leaveEndDate || calculateLeaveEndDate(record.leaveStartDate, record.totalLeaveDays))}
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-blue-200/60">
                <span className="text-slate-600">Expected Return:</span>
                <span className="font-mono font-bold text-emerald-700">{formatDate(record.expectedReturnDate)}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-blue-200/60">
                <span className="text-slate-600">Actual Return:</span>
                <span className="font-mono font-bold text-slate-900">
                  {record.actualReturnDate ? formatDate(record.actualReturnDate) : '— (Active/Pending)'}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-600">Created / Assigned By:</span>
                <span className="text-slate-800 font-medium">
                  {('createdBy' in record ? record.createdBy : (record as any).assignedBy) || 'Authorized Staff'}
                </span>
              </div>
            </div>
          </div>

          {/* Leave Type Allocations Breakdown with Authoritative Balances */}
          <div className="space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                Leave Types Breakdown & Quota Impact
              </span>
              {loadingBalances && (
                <span className="text-[10px] text-blue-600 animate-pulse font-medium">
                  Refreshing live balance ledger...
                </span>
              )}
            </div>

            <LeaveBreakdownTable
              selectedLeaveTypes={allocationsList}
              leaveTypes={leaveTypes}
              employeeBalances={employeeBalances}
            />
          </div>

          {/* Remarks */}
          {record.remarks && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                Transaction Remarks
              </span>
              <p className="text-slate-800">{record.remarks}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
