import React, { useState, useEffect, useMemo } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../../../firebase';
import {
  CombinedLeaveTransaction,
  Employee,
  LeaveBalance,
  LeaveClosure,
  LeaveRecord,
  LeaveType,
} from '../../../types';
import { LeaveBreakdownTable } from '../../LeaveBreakdownTable';
import { formatDate, calculateLeaveEndDate } from '../../../utils/dateUtils';
import { getFinancialYearFromDate } from '../../../utils/leaveCalculations';
import {
  buildSavedRecordBalanceDetails,
  buildSavedRecordBreakdownGroup,
  getLastReturnDateForSavedRecord,
} from '../../../utils/leavePassUtils';
import { LeavePassDocument } from '../LeavePassDocument';
import { downloadLeavePassPdf } from '../../../utils/leavePassPdf';
import {
  X,
  FileText,
  Download,
  Copy,
  Check,
  AlertTriangle,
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
  const [employeeClosures, setEmployeeClosures] = useState<LeaveClosure[]>([]);
  const [loadingBalances, setLoadingBalances] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    if (!record?.employeeId) return;

    let isMounted = true;
    setLoadingBalances(true);

    Promise.all([
      getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', record.employeeId))),
      getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', record.employeeId))),
    ])
      .then(([balSnap, closuresSnap]) => {
        if (!isMounted) return;
        const map: Record<string, LeaveBalance> = {};
        balSnap.docs.forEach((d) => {
          const b = d.data() as LeaveBalance;
          map[b.leaveTypeId] = b;
        });
        setEmployeeBalances(map);
        setEmployeeClosures(closuresSnap.docs.map((d) => d.data() as LeaveClosure));
      })
      .catch((err) => {
        console.warn('Could not fetch employee leave pass dependencies:', err);
      })
      .finally(() => {
        if (isMounted) setLoadingBalances(false);
      });

    return () => {
      isMounted = false;
    };
  }, [record?.employeeId]);

  const savedBreakdown = useMemo(() => {
    if (!record) {
      return {
        cardLeaves: { totalDays: 0, items: [] },
        monthlyOff: { totalDays: 0, items: [] },
        gazetted: { totalDays: 0, items: [] },
        islamic: { totalDays: 0, items: [] },
      };
    }
    return buildSavedRecordBreakdownGroup(record, leaveTypes);
  }, [record, leaveTypes]);

  const savedBalanceDetails = useMemo(() => {
    if (!record) return [];
    return buildSavedRecordBalanceDetails({
      record,
      leaveTypes,
      employeeBalances,
    });
  }, [record, leaveTypes, employeeBalances]);

  const resolvedLastReturnDate = useMemo(() => {
    if (!record) return '';
    return getLastReturnDateForSavedRecord(record, employeeClosures);
  }, [record, employeeClosures]);

  if (!record) return null;

  const handleCopy = (text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(text);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const emp = employees.find((e) => e.employeeId === record.employeeId);
  const farmValue = ('farmId' in record ? record.farmId : record.farm) || emp?.farm || '';
  const resolvedLeaveEndDate =
    record.leaveEndDate || calculateLeaveEndDate(record.leaveStartDate, record.totalLeaveDays);
  const resolvedFinancialYear = getFinancialYearFromDate(record.leaveStartDate || '');
  const resolvedBookNo = record.bookNo || '';
  const resolvedSerialNo = record.serialNo || '';

  const handleDownloadPdf = () => {
    try {
      setPdfError(null);
      downloadLeavePassPdf({
        employeeId: record.employeeId,
        employeeName: record.employeeName,
        farm: farmValue,
        designation: record.designation || emp?.designation || '',
        financialYearId: resolvedFinancialYear,
        lastReturnDate: resolvedLastReturnDate,
        leaveStartDate: record.leaveStartDate,
        leaveEndDate: resolvedLeaveEndDate,
        expectedReturnDate: record.expectedReturnDate,
        totalDurationDays: record.totalLeaveDays,
        remarks: record.remarks,
        bookNo: resolvedBookNo,
        serialNo: resolvedSerialNo,
        breakdown: savedBreakdown,
        balanceDetails: savedBalanceDetails,
      });
    } catch (err: any) {
      console.error('Failed to download Leave Pass PDF:', err);
      setPdfError(
        err?.message
          ? `Failed to generate Leave Pass PDF: ${err.message}`
          : 'Failed to generate Leave Pass PDF. Please try again.'
      );
    }
  };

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
      <div className="bg-white rounded-3xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden my-8">
        {/* Header */}
        <div className="bg-slate-900 p-5 text-white flex items-center justify-between print:hidden">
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
                {record.employeeName} ({record.employeeId}) · {farmValue}
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs transition cursor-pointer"
              title="Download Leave Pass PDF"
            >
              <Download className="w-4 h-4" />
              <span>Download PDF</span>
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
        <div className="p-6 space-y-5 max-h-[78vh] overflow-y-auto">
          {pdfError && (
            <div className="px-4 py-3 bg-rose-50 border border-rose-300 rounded-xl flex items-center gap-2.5 text-xs text-rose-900">
              <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
              <span className="font-semibold">{pdfError}</span>
            </div>
          )}

          {/* Reopened Leave Pass Document (Includes Book No, Serial No, Last Return Date, Balance Details) */}
          <LeavePassDocument
            employeeId={record.employeeId}
            employeeName={record.employeeName}
            farm={farmValue}
            designation={record.designation || emp?.designation || ''}
            financialYearId={resolvedFinancialYear}
            lastReturnDate={resolvedLastReturnDate}
            leaveStartDate={record.leaveStartDate}
            leaveEndDate={resolvedLeaveEndDate}
            expectedReturnDate={record.expectedReturnDate}
            totalDurationDays={record.totalLeaveDays}
            remarks={record.remarks}
            bookNo={resolvedBookNo}
            serialNo={resolvedSerialNo}
            readOnlyBookSerial
            onDownloadPdf={handleDownloadPdf}
            breakdown={savedBreakdown}
            balanceDetails={savedBalanceDetails}
          />

          {/* Status & Closure Metadata */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs print:hidden">
            <div>
              <span className="text-slate-600 font-semibold block text-[11px]">Leave Status</span>
              <span className="font-bold text-slate-900 mt-0.5 inline-block">{record.status}</span>
            </div>
            <div>
              <span className="text-slate-600 font-semibold block text-[11px]">Actual Return (This Leave)</span>
              <span className="font-mono font-bold text-slate-900 mt-0.5 inline-block">
                {record.actualReturnDate ? formatDate(record.actualReturnDate) : '— (Active/Pending)'}
              </span>
            </div>
            <div>
              <span className="text-slate-600 font-semibold block text-[11px]">Created / Assigned By</span>
              <span className="font-semibold text-slate-900 mt-0.5 inline-block">
                {('createdBy' in record ? record.createdBy : (record as any).assignedBy) || 'Authorized Staff'}
              </span>
            </div>
          </div>

          {/* Leave Type Allocations Breakdown with Authoritative Balances */}
          <div className="space-y-2 print:hidden">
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
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end print:hidden">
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
