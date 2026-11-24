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
      <div
        className="bg-white rounded-3xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden my-4 sm:my-8"
        style={{ position: 'relative' }}
      >
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1 rounded-lg hover:brightness-95 text-xs font-bold shadow-xs transition cursor-pointer print:hidden"
          style={{
            position: 'absolute',
            top: '10px',
            right: '10px',
            zIndex: 50,
            backgroundColor: '#E31B23',
            color: '#FFFFFF',
          }}
        >
          Close
        </button>

        {/* Content */}
        <div className="p-6 pt-12 space-y-5 max-h-[88vh] overflow-y-auto">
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
      </div>
    </div>
  );
};
