import React, { useState, useEffect, useMemo } from 'react';
import {
  doc,
  getDocs,
  query,
  collection,
  where,
  writeBatch,
  getDoc,
} from 'firebase/firestore';
import { db } from '../../../firebase';
import { useAuth } from '../../../context/AuthContext';
import { hasSubModulePermission, isInActiveFarmScope } from '../../../utils/permissionUtils';
import { resolveEmployeeDocId } from '../../../utils/farmQueryUtils';
import { invalidateDashboardCache } from '../../../utils/dashboardCache';
import {
  CombinedLeaveTransaction,
  LeaveBalance,
  LeaveRecord,
  LeaveType,
  ReliefStatus,
  SanctionStatus,
  Employee,
  EmployeeQuota,
  LeaveClosure,
  LeaveExtension,
  IslamicHolidayEvent,
  CarryForwardRecord,
} from '../../../types';
import {
  getFinancialYearFromDate,
  syncAuthoritativeFirestoreLeaveData,
} from '../../../utils/leaveCalculations';
import {
  calculateTotalService,
  checkLeaveServiceEligibility,
} from '../../../utils/serviceCalculator';
import {
  calculateEmployeeMonthlyOffTokens,
  getMonthTokenDisplayName,
} from '../../../utils/monthlyOffUtils';
import {
  calculateEmployeeGazettedEntitlements,
  isGazettedCategory,
} from '../../../utils/gazettedLeaveUtils';
import {
  calculateEmployeeIslamicSchedule,
} from '../../../utils/islamicLeaveUtils';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../../constants';
import { formatDate, calculateLeaveEndDate } from '../../../utils/dateUtils';
import { DateInput } from '../../common/DateInput';
import { removeUndefinedFields } from '../../../utils/formUtils';
import { withExponentialBackoff } from '../../../utils/firestoreUtils';
import {
  Edit3,
  X,
  AlertCircle,
  Save,
  User,
  Calendar,
  Layers,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Building2,
  FileCheck,
  RotateCcw,
  Check,
  Ticket,
} from 'lucide-react';

interface EditLeaveModalProps {
  record: LeaveRecord | CombinedLeaveTransaction | null;
  leaveTypes: LeaveType[];
  employees?: Employee[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export const EditLeaveModal: React.FC<EditLeaveModalProps> = ({
  record,
  leaveTypes,
  employees,
  onClose,
  onSuccess,
}) => {
  const { userProfile, selectedFarmId } = useAuth();
  const canEditLeaves = hasSubModulePermission(userProfile, 'leaves', 'active_leaves', 'edit');

  // Wizard Step inside Edit Studio: 1 to 6
  const [currentStep, setCurrentStep] = useState<number>(1);

  // Form State
  const [employeeData, setEmployeeData] = useState<Employee | null>(null);
  const [employeeBalances, setEmployeeBalances] = useState<{ [ltId: string]: LeaveBalance }>({});
  const [employeeQuotas, setEmployeeQuotas] = useState<EmployeeQuota[]>([]);
  const [employeeCFRecords, setEmployeeCFRecords] = useState<CarryForwardRecord[]>([]);
  const [allEmpRecords, setAllEmpRecords] = useState<LeaveRecord[]>([]);
  const [allEmpExtensions, setAllEmpExtensions] = useState<LeaveExtension[]>([]);
  const [allEmpClosures, setAllEmpClosures] = useState<LeaveClosure[]>([]);
  const [employeeQuotaSetup, setEmployeeQuotaSetup] = useState<any | null>(null);
  const [employeeEncashments, setEmployeeEncashments] = useState<any[]>([]);
  const [holidayEvents, setHolidayEvents] = useState<any[]>([]);
  const [islamicHolidayEvents, setIslamicHolidayEvents] = useState<IslamicHolidayEvent[]>([]);

  const [leaveStartDate, setLeaveStartDate] = useState('');
  const [reliefStatus, setReliefStatus] = useState<ReliefStatus>('Relief Arranged');
  const [sanctionStatus, setSanctionStatus] = useState<SanctionStatus>('Sanctioned');
  const [remarks, setRemarks] = useState('');
  const [bookNo, setBookNo] = useState('');
  const [serialNo, setSerialNo] = useState('');

  // Day allocations for Card Leaves & Islamic Holidays
  const [allocations, setAllocations] = useState<{ [ltId: string]: number }>({});
  const [editingAllocations, setEditingAllocations] = useState<Record<string, string>>({});

  // Token selections
  const [selectedMonthlyOffTokens, setSelectedMonthlyOffTokens] = useState<string[]>([]);
  const [selectedGazettedTokens, setSelectedGazettedTokens] = useState<string[]>([]);

  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Initial values stored for this leave record to compute restored available pool
  const originalAllocations = useMemo(() => {
    const map: { [ltId: string]: number } = {};
    if (!record) return map;
    const existingList =
      'selectedLeaveTypes' in record && record.selectedLeaveTypes
        ? record.selectedLeaveTypes
        : 'leaveTypes' in record && record.leaveTypes
        ? record.leaveTypes
        : [];
    existingList.forEach((item) => {
      map[item.leaveTypeId] = item.days || 0;
    });
    return map;
  }, [record]);

  const originalConsumedTokens = useMemo(() => {
    const tokens: string[] = [];
    if (!record) return tokens;
    const existingList =
      'selectedLeaveTypes' in record && record.selectedLeaveTypes
        ? record.selectedLeaveTypes
        : 'leaveTypes' in record && record.leaveTypes
        ? record.leaveTypes
        : [];
    existingList.forEach((item) => {
      if (item.consumedEntitlements && Array.isArray(item.consumedEntitlements)) {
        tokens.push(...item.consumedEntitlements);
      }
    });
    return tokens;
  }, [record]);

  // Load initial record data and employee master data
  useEffect(() => {
    if (!record) return;
    setFetching(true);
    setLeaveStartDate(record.leaveStartDate || '');
    setReliefStatus((record.relief as ReliefStatus) || 'Relief Arranged');
    setSanctionStatus((record.sanctioned as SanctionStatus) || 'Sanctioned');
    setRemarks(record.remarks || '');
    setBookNo(record.bookNo || '');
    setSerialNo(record.serialNo || '');
    setError(null);

    // Initial allocations map
    const initialAlloc: { [ltId: string]: number } = {};
    const existingList =
      'selectedLeaveTypes' in record && record.selectedLeaveTypes
        ? record.selectedLeaveTypes
        : 'leaveTypes' in record && record.leaveTypes
        ? record.leaveTypes
        : [];

    const moTokens: string[] = [];
    const gazTokens: string[] = [];

    existingList.forEach((item) => {
      initialAlloc[item.leaveTypeId] = item.days || 0;
      if (item.consumedEntitlements && Array.isArray(item.consumedEntitlements)) {
        if (item.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || item.leaveTypeId?.startsWith('LT-MO')) {
          moTokens.push(...item.consumedEntitlements);
        } else if (item.category === 'Gazetted Leaves' || item.leaveTypeId?.startsWith('LT-GZ') || item.leaveTypeId?.startsWith('GZ-')) {
          gazTokens.push(...item.consumedEntitlements);
        }
      }
    });

    setAllocations(initialAlloc);
    setSelectedMonthlyOffTokens(moTokens);
    setSelectedGazettedTokens(gazTokens);

    const fyId = getFinancialYearFromDate(record.leaveStartDate || '');

    // Fetch dependencies in parallel
    Promise.all([
      getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', record.employeeId))),
      getDocs(
        query(
          collection(db, 'EmployeeQuotas'),
          where('employeeId', '==', record.employeeId),
          where('financialYearId', '==', fyId)
        )
      ),
      getDocs(
        query(
          collection(db, 'CarryForwardRecords'),
          where('employeeId', '==', record.employeeId),
          where('newFinancialYearId', '==', fyId),
          where('status', '==', 'Completed')
        )
      ),
      getDocs(query(collection(db, 'LeaveRecords'), where('employeeId', '==', record.employeeId))),
      getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', record.employeeId))),
      getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', record.employeeId))),
      getDocs(query(collection(db, 'EmployeeQuotaSetups'), where('employeeId', '==', record.employeeId))),
      getDocs(query(collection(db, 'LeaveEncashments'), where('employeeId', '==', record.employeeId))),
      getDocs(collection(db, 'GazettedHolidayEvents')),
      getDocs(collection(db, 'IslamicHolidayEvents')),
    ])
      .then(([balSnap, qSnap, cfSnap, recSnap, extSnap, clsSnap, setupSnap, encSnap, holSnap, islSnap]) => {
        const balMap: { [ltId: string]: LeaveBalance } = {};
        balSnap.docs.forEach((d) => {
          const b = d.data() as LeaveBalance;
          balMap[b.leaveTypeId] = b;
        });
        setEmployeeBalances(balMap);
        setEmployeeQuotas(qSnap.docs.map((d) => d.data() as EmployeeQuota));
        setEmployeeCFRecords(cfSnap.docs.map((d) => d.data() as CarryForwardRecord));
        setAllEmpRecords(recSnap.docs.map((d) => d.data() as LeaveRecord));
        setAllEmpExtensions(extSnap.docs.map((d) => d.data() as LeaveExtension));
        setAllEmpClosures(clsSnap.docs.map((d) => d.data() as LeaveClosure));
        const matchingSetupDoc =
          setupSnap.docs.find((d) => d.id === `${record.employeeId}_${fyId}`) ||
          setupSnap.docs.find((d) => d.data()?.financialYearId === fyId);
        setEmployeeQuotaSetup(matchingSetupDoc ? matchingSetupDoc.data() : null);
        setEmployeeEncashments(encSnap.docs.map((d) => d.data()));
        setHolidayEvents(holSnap.docs.map((d) => d.data()));
        setIslamicHolidayEvents(islSnap.docs.map((d) => d.data() as IslamicHolidayEvent));
      })
      .catch((err) => {
        console.error('Error fetching edit leave dependencies:', err);
        setError(
          'Unable to load required leave balance dependencies (' +
            (err?.message || 'Permission or network error') +
            '). Editing is blocked to preserve balance integrity.'
        );
      })
      .finally(() => {
        setFetching(false);
      });

    // Employee profile
    const foundEmp = employees?.find((e) => e.employeeId === record.employeeId);
    if (foundEmp) {
      setEmployeeData(foundEmp);
    } else {
      resolveEmployeeDocId(db, record.employeeId)
        .then((resolvedId) => getDoc(doc(db, 'Employees', resolvedId)))
        .then((snap) => {
          if (snap.exists()) {
            setEmployeeData({ ...(snap.data() as Employee), docId: snap.id });
          }
        })
        .catch(() => {});
    }
  }, [record, employees]);

  if (!record) return null;

  const fyId = getFinancialYearFromDate(leaveStartDate || record.leaveStartDate || '');

  // Calculate Total Days across all active allocations
  const totalAssignedDays = useMemo(() => {
    let sum = 0;
    // Card leaves and Islamic holidays days in allocations state
    Object.entries(allocations).forEach(([ltId, days]) => {
      if (ltId !== MONTHLY_OFF_LEAVE_TYPE_ID) {
        sum += days || 0;
      }
    });
    // Monthly off days
    sum += selectedMonthlyOffTokens.length;
    return sum;
  }, [allocations, selectedMonthlyOffTokens]);

  const calculateExpectedReturn = (startStr: string, days: number): string => {
    if (!startStr || days <= 0) return startStr;
    const date = new Date(startStr);
    date.setDate(date.getDate() + days);
    return date.toISOString().split('T')[0];
  };

  const expectedReturnDate = calculateExpectedReturn(leaveStartDate, totalAssignedDays);
  const leaveEndDate = calculateLeaveEndDate(leaveStartDate, totalAssignedDays);

  // Group leave types by category
  const cardLeaves = useMemo(() => {
    return leaveTypes.filter(
      (lt) =>
        lt.leaveTypeId !== MONTHLY_OFF_LEAVE_TYPE_ID &&
        (lt.category === 'Card Leaves' || (!lt.category && !isGazettedCategory(lt) && lt.category !== 'Islamic Holidays'))
    );
  }, [leaveTypes]);

  const islamicHolidays = useMemo(() => {
    return leaveTypes.filter((lt) => lt.category === 'Islamic Holidays');
  }, [leaveTypes]);

  const gazettedLeaves = useMemo(() => {
    return leaveTypes.filter((lt) => isGazettedCategory(lt));
  }, [leaveTypes]);

  // Compute Monthly Off Schedule
  const monthlyOffSchedule = useMemo(() => {
    if (!record.employeeId) return null;
    const moLT = leaveTypes.find((lt) => lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
    return calculateEmployeeMonthlyOffTokens({
      employee: employeeData || { employeeId: record.employeeId, employeeName: record.employeeName },
      financialYearId: fyId,
      leaveRecords: allEmpRecords,
      extensions: [],
      closures: allEmpClosures,
      minimumServiceDays: moLT?.minimumServiceDays ?? 1,
      excludeLeaveId: record.leaveId,
    });
  }, [record, employeeData, fyId, allEmpRecords, allEmpClosures, leaveTypes]);

  // Compute Gazetted Schedule
  const gazettedSchedule = useMemo(() => {
    if (!record.employeeId) return null;
    return calculateEmployeeGazettedEntitlements({
      employee: employeeData
        ? employeeData
        : {
            employeeId: record.employeeId,
            employeeName: record.employeeName,
          },
      financialYearId: fyId,
      gazettedLeaveTypes: gazettedLeaves,
      holidayEvents,
      leaveRecords: allEmpRecords,
      extensions: [],
      closures: allEmpClosures,
      carryForwardRecords: employeeCFRecords,
      employeeQuotas,
      excludeLeaveId: record.leaveId,
    });
  }, [record, employeeData, fyId, gazettedLeaves, holidayEvents, allEmpRecords, allEmpClosures, employeeCFRecords, employeeQuotas]);

  // Compute Islamic Schedule
  const islamicSchedule = useMemo(() => {
    if (!record.employeeId) return null;
    return calculateEmployeeIslamicSchedule({
      employee: employeeData
        ? employeeData
        : {
            employeeId: record.employeeId,
            employeeName: record.employeeName,
          },
      financialYearId: fyId,
      islamicLeaveTypes: islamicHolidays,
      holidayEvents: islamicHolidayEvents,
      leaveRecords: allEmpRecords,
      closures: allEmpClosures,
      employeeQuotas,
      carryForwardRecords: employeeCFRecords,
      excludeLeaveId: record.leaveId,
    });
  }, [record, employeeData, fyId, islamicHolidays, islamicHolidayEvents, allEmpRecords, allEmpClosures, employeeQuotas, employeeCFRecords]);

  // Calculate Authoritative Card Leave Fields for an item
  const getCardLeaveFields = (lt: LeaveType) => {
    const quotaDoc = employeeQuotas.find((q) => q.leaveTypeId === lt.leaveTypeId);
    const matchedCF = employeeCFRecords.find((r) => r.leaveTypeId === lt.leaveTypeId);
    const balObj = employeeBalances[lt.leaveTypeId];
    const isUnlimited = lt.quotaType === 'Unlimited';

    const originalInThis = originalAllocations[lt.leaveTypeId] || 0;

    const previousFYCarryForward = isUnlimited
      ? 0
      : matchedCF !== undefined
      ? Math.max(0, matchedCF.actualCarryForward ?? 0)
      : Math.max(0, quotaDoc?.carryForward ?? 0);

    const currentYearQuota = isUnlimited
      ? 0
      : quotaDoc?.revisedQuota !== undefined
      ? quotaDoc.revisedQuota
      : quotaDoc?.originalQuota !== undefined
      ? quotaDoc.originalQuota
      : (lt.maximumQuota ?? 0);

    // Live remaining + what was held in this record = available before this record was applied
    const availableBalanceBefore = isUnlimited
      ? 999999
      : (balObj ? balObj.remaining : (currentYearQuota + previousFYCarryForward)) + originalInThis;

    const currentlyAssigned = allocations[lt.leaveTypeId] || 0;

    const alreadyUsedExcluding = isUnlimited
      ? 0
      : Math.max(0, (balObj ? balObj.used : 0) - originalInThis);

    const remainingBalance = isUnlimited
      ? 'Unlimited'
      : Math.max(0, availableBalanceBefore - currentlyAssigned);

    return {
      previousFYCarryForward,
      currentYearQuota,
      alreadyUsedExcluding,
      availableBalanceBefore,
      currentlyAssigned,
      remainingBalance,
      isUnlimited,
    };
  };

  // Submission handler
  const handleSaveEdit = async () => {
    setError(null);
    if (!canEditLeaves) {
      setError('Permission denied: you do not have permission to edit leave records.');
      return;
    }
    const targetFarmId = 'farmId' in record ? record.farmId : record.farm;
    if (userProfile && !isInActiveFarmScope(userProfile, selectedFarmId, targetFarmId)) {
      setError(`Access denied: you do not have farm-level access to edit leave records for Farm "${targetFarmId}".`);
      return;
    }
    if (!leaveStartDate) {
      setError('Please select a valid leave start date.');
      return;
    }
    if (totalAssignedDays <= 0) {
      setError('Please allocate at least 1 leave day across leave categories.');
      return;
    }

    // Service tenure eligibility checks for newly allocated leave types
    if (employeeData) {
      for (const [ltId, days] of Object.entries(allocations)) {
        if (days > 0) {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          if (lt) {
            const serviceRes = checkLeaveServiceEligibility(employeeData, lt, leaveStartDate);
            if (!serviceRes.eligible) {
              setError(
                `Eligibility Block: Employee is not eligible for "${lt.leaveTypeName}". Minimum service required is ${serviceRes.requiredDays} days, but employee currently has ${serviceRes.currentServiceDays} day${serviceRes.currentServiceDays === 1 ? '' : 's'}.`
              );
              return;
            }
          }
        }
      }
    }

    setLoading(true);
    try {
      const now = new Date().toISOString();
      const batch = writeBatch(db);

      // 1. Build updated selectedLeaveTypes with precise Opening Balance, Deducted Days, and Closing Balance
      const updatedSelectedList: any[] = [];

      // Card Leaves & Islamic Holidays
      for (const [ltId, days] of Object.entries(allocations)) {
        if (days <= 0 || ltId === MONTHLY_OFF_LEAVE_TYPE_ID) continue;
        const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
        const balObj = employeeBalances[ltId];
        const originalInThis = originalAllocations[ltId] || 0;
        const isUnlimited = lt?.quotaType === 'Unlimited';

        const openBal = isUnlimited
          ? 'Unlimited'
          : (balObj ? balObj.remaining : 0) + originalInThis;
        const closeBal = isUnlimited
          ? 'Unlimited'
          : Math.max(0, (typeof openBal === 'number' ? openBal : 0) - days);

        const itemObj: any = {
          leaveTypeId: ltId,
          leaveTypeName: lt?.leaveTypeName || ltId,
          days,
          deductedDays: days,
          previousBalance: openBal,
          remainingBalance: closeBal,
        };

        if (lt?.category === 'Islamic Holidays') {
          itemObj.consumedEntitlements = [`${fyId}_${ltId}`];
        }

        updatedSelectedList.push(itemObj);
      }

      // Monthly Off
      if (selectedMonthlyOffTokens.length > 0) {
        const moLT = leaveTypes.find((l) => l.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
        const moOriginalInThis = originalAllocations[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
        const balObj = employeeBalances[MONTHLY_OFF_LEAVE_TYPE_ID];
        const openBal = (balObj ? balObj.remaining : 0) + moOriginalInThis;
        const closeBal = Math.max(0, openBal - selectedMonthlyOffTokens.length);

        updatedSelectedList.push({
          leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
          leaveTypeName: moLT?.leaveTypeName || 'Monthly Off',
          days: selectedMonthlyOffTokens.length,
          deductedDays: selectedMonthlyOffTokens.length,
          previousBalance: openBal,
          remainingBalance: closeBal,
          consumedEntitlements: [...selectedMonthlyOffTokens],
        });
      }

      // Gazetted Leaves
      if (selectedGazettedTokens.length > 0) {
        // Group tokens by leaveTypeId
        const gazTokensByLT: Record<string, string[]> = {};
        selectedGazettedTokens.forEach((tok) => {
          const matchLT = gazettedLeaves.find((g) => tok.includes(g.leaveTypeId));
          const ltId = matchLT ? matchLT.leaveTypeId : tok.split('_')[1] || gazettedLeaves[0]?.leaveTypeId;
          if (ltId) {
            gazTokensByLT[ltId] = gazTokensByLT[ltId] || [];
            gazTokensByLT[ltId].push(tok);
          }
        });

        for (const [ltId, tokens] of Object.entries(gazTokensByLT)) {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const originalInThis = originalAllocations[ltId] || 0;
          const balObj = employeeBalances[ltId];
          const openBal = (balObj ? balObj.remaining : 0) + originalInThis;
          const closeBal = Math.max(0, openBal - tokens.length);

          updatedSelectedList.push({
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days: tokens.length,
            deductedDays: tokens.length,
            previousBalance: openBal,
            remainingBalance: closeBal,
            consumedEntitlements: [...tokens],
          });
        }
      }

      // 2. Updated LeaveRecord
      const editedRecord: LeaveRecord = {
        ...record,
        leaveStartDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        selectedLeaveTypes: updatedSelectedList,
        relief: reliefStatus,
        sanctioned: sanctionStatus,
        remarks: remarks || '',
      } as any;

      // 3. Central authoritative balance and quota dynamic sync
      const freshRecords = allEmpRecords.map((r) =>
        r.leaveId === record.leaveId ? editedRecord : r
      );
      if (!freshRecords.some((r) => r.leaveId === record.leaveId)) {
        freshRecords.push(editedRecord);
      }

      syncAuthoritativeFirestoreLeaveData({
        batch,
        db,
        employeeId: record.employeeId,
        employee: employeeData || undefined,
        farmId: employeeData?.farm || targetFarmId,
        financialYearId: fyId,
        leaveRecords: freshRecords,
        extensions: allEmpExtensions,
        closures: allEmpClosures,
        leaveTypes,
        holidayEvents,
        quotas: employeeQuotas,
        userName: userProfile?.fullName || 'Authorized Staff',
        quotaSetup: employeeQuotaSetup,
        balances: Object.values(employeeBalances),
        carryForwardRecords: employeeCFRecords,
        encashmentRecords: employeeEncashments,
      });

      // 4. Update LeaveRecords document
      const cleanBookNo = bookNo.trim();
      const cleanSerialNo = serialNo.trim();
      const leaveRef = doc(db, 'LeaveRecords', record.leaveId);
      batch.update(
        leaveRef,
        removeUndefinedFields({
          leaveStartDate,
          leaveEndDate,
          expectedReturnDate,
          totalLeaveDays: totalAssignedDays,
          selectedLeaveTypes: updatedSelectedList,
          relief: reliefStatus,
          sanctioned: sanctionStatus,
          remarks: remarks || '',
          bookNo: cleanBookNo,
          serialNo: cleanSerialNo,
          lastUpdated: now,
          lastUpdatedBy: userProfile?.fullName || 'Staff',
        })
      );

      // 5. Update LeavesTransactions document with matching ledger fields
      const txnRef = doc(db, 'LeavesTransactions', record.leaveId);
      batch.set(
        txnRef,
        removeUndefinedFields({
          leaveStartDate,
          leaveEndDate,
          expectedReturnDate,
          totalLeaveDays: totalAssignedDays,
          leaveTypes: updatedSelectedList.map((u) => ({
            leaveTypeId: u.leaveTypeId,
            leaveTypeName: u.leaveTypeName,
            days: u.days,
            previousBalance: u.previousBalance,
            deductedDays: u.days,
            remainingBalance: u.remainingBalance,
          })),
          relief: reliefStatus,
          sanctioned: sanctionStatus,
          remarks: remarks || '',
          bookNo: cleanBookNo,
          serialNo: cleanSerialNo,
        }),
        { merge: true }
      );

      await withExponentialBackoff(() => batch.commit());
      invalidateDashboardCache('edit-leave');
      onSuccess(`Active Leave ${record.leaveId} updated successfully! New Total Duration: ${totalAssignedDays} Days.`);
      onClose();
    } catch (err: any) {
      console.error('Error updating leave record:', err);
      setError('Failed to update leave: ' + (err.message || ''));
    } finally {
      setLoading(false);
    }
  };

  const stepsList = [
    { num: 1, label: '1. Schedule' },
    { num: 2, label: '2. Card Leaves' },
    { num: 3, label: '3. Monthly Off' },
    { num: 4, label: '4. Gazetted' },
    { num: 5, label: '5. Islamic' },
    { num: 6, label: '6. Review & Save' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl max-w-4xl w-full border border-indigo-200 overflow-hidden my-6 flex flex-col max-h-[92vh]">
        {/* DISTINCT EDIT HEADER - Deep Indigo / Violet Theme */}
        <div className="bg-indigo-900 p-5 text-white flex items-center justify-between shrink-0 border-b border-indigo-800">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-indigo-600 flex items-center justify-center font-bold text-white shadow-md ring-2 ring-indigo-400/40">
              <Edit3 className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
                  Active Leave Revision Studio
                </span>
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-indigo-950 text-indigo-200 border border-indigo-700">
                  {record.leaveId}
                </span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  Active
                </span>
              </div>
              <h3 className="text-base font-extrabold text-white mt-0.5 tracking-tight">
                Modify Leave · {record.employeeName} ({record.employeeId})
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-indigo-800 hover:bg-indigo-700 text-indigo-200 hover:text-white transition cursor-pointer"
              title="Close Edit Studio"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Informative Revision Banner */}
        <div className="bg-indigo-50 border-b border-indigo-100 px-5 py-2.5 flex items-center justify-between text-xs text-indigo-900 shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="font-medium">
              Modifying active leave for Financial Year <strong className="font-mono">{fyId}</strong>. Real-time quota deductions and ledger balances will be synchronized upon saving.
            </span>
          </div>
          <span className="font-mono font-bold text-indigo-700 bg-white px-2.5 py-0.5 rounded-md border border-indigo-200">
            Total: {totalAssignedDays}d
          </span>
        </div>

        {/* Stepper Navigation Bar */}
        <div className="bg-white border-b border-slate-200 px-5 py-2.5 flex items-center justify-between overflow-x-auto shrink-0 gap-2">
          <div className="flex items-center gap-1.5 min-w-max">
            {stepsList.map((st) => (
              <button
                key={st.num}
                type="button"
                onClick={() => setCurrentStep(st.num)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  currentStep === st.num
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <span>{st.label}</span>
              </button>
            ))}
          </div>

          <span className="text-[11px] font-mono font-semibold text-slate-500 whitespace-nowrap">
            Step {currentStep} of 6
          </span>
        </div>

        {/* Scrollable Content Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-center gap-2 text-xs text-rose-800 font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {fetching ? (
            <div className="py-12 text-center text-xs text-slate-500">
              <div className="animate-spin w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full mx-auto mb-2" />
              Loading employee quota balance ledger...
            </div>
          ) : (
            <>
              {/* STEP 1: SCHEDULE & EMPLOYEE PROFILE */}
              {currentStep === 1 && (
                <div className="space-y-4">
                  {/* Pre-Selected Employee Card */}
                  <div className="p-4 bg-indigo-50/50 border border-indigo-200 rounded-2xl grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block text-[10px]">Employee</span>
                      <strong className="text-slate-900 block font-bold mt-0.5">
                        {record.employeeName}
                      </strong>
                      <span className="font-mono text-slate-600">{record.employeeId}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Farm Assignment</span>
                      <strong className="text-slate-900 block font-bold mt-0.5">
                        {('farmId' in record ? record.farmId : (record as any).farm) || ''}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Designation</span>
                      <strong className="text-slate-900 block font-bold mt-0.5">
                        {record.designation}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Total Service Tenure</span>
                      <strong className="text-indigo-700 block font-bold mt-0.5">
                        {employeeData?.joiningDate
                          ? calculateTotalService(employeeData.joiningDate)
                          : '—'}
                      </strong>
                    </div>
                  </div>

                  {/* Schedule Details */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Leave Start Date <span className="text-rose-500">*</span>
                      </label>
                      <DateInput
                        required
                        value={leaveStartDate}
                        onChange={(e) => setLeaveStartDate(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Relief Status
                      </label>
                      <select
                        value={reliefStatus}
                        onChange={(e) => setReliefStatus(e.target.value as ReliefStatus)}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      >
                        <option value="Relief Arranged">Relief Arranged</option>
                        <option value="Relief Required">Relief Required</option>
                        <option value="Relief Not Required">Relief Not Required</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Sanction Status
                      </label>
                      <select
                        value={sanctionStatus}
                        onChange={(e) => setSanctionStatus(e.target.value as SanctionStatus)}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      >
                        <option value="Sanctioned">Sanctioned</option>
                        <option value="Pending">Pending</option>
                        <option value="Rejected">Rejected</option>
                      </select>
                    </div>
                  </div>

                  {/* Remarks */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Reason / Revision Remarks
                    </label>
                    <input
                      type="text"
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      placeholder="Add an operational reason or explanation for this revision..."
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}

              {/* STEP 2: STANDARDIZED CARD LEAVES WITH THE 6 ESSENTIAL FIELDS */}
              {currentStep === 2 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                        Step 2: Card Leaves Allocation
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Six essential balance fields with prominent Remaining Balance. Enter new days to allocate.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {cardLeaves.map((lt, idx) => {
                      const fields = getCardLeaveFields(lt);
                      const isSelected = fields.currentlyAssigned > 0;
                      const currentVal =
                        editingAllocations[lt.leaveTypeId] !== undefined
                          ? editingAllocations[lt.leaveTypeId]
                          : fields.currentlyAssigned !== 0
                          ? String(fields.currentlyAssigned)
                          : '';

                      return (
                        <div
                          key={`${lt.leaveTypeId}-${idx}`}
                          className={`rounded-2xl border p-4 transition space-y-3 ${
                            isSelected
                              ? 'bg-indigo-50/40 border-indigo-400 shadow-xs'
                              : 'bg-white border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          {/* Card Header */}
                          <div className="flex justify-between items-start">
                            <div>
                              <h5 className="text-sm font-bold text-slate-900">
                                {lt.leaveTypeName}
                              </h5>
                              <span className="text-[10px] text-slate-500 font-mono">
                                {lt.leaveTypeId}
                              </span>
                            </div>
                            {isSelected && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-600 text-white">
                                {fields.currentlyAssigned}d Allocated
                              </span>
                            )}
                          </div>

                          {/* Six Essential Balance Fields */}
                          <div className="space-y-1.5 pt-2 border-t border-slate-100 text-xs">
                            {/* 1. PY Carry Forward */}
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 text-[11px]">
                                Previous FY Carry Forward
                              </span>
                              <span className="font-mono font-bold text-slate-900">
                                {fields.isUnlimited ? '—' : `${fields.previousFYCarryForward}d`}
                              </span>
                            </div>

                            {/* 2. Current Year Quota */}
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 text-[11px]">Current Year Quota</span>
                              <span className="font-mono font-bold text-slate-900">
                                {fields.isUnlimited ? 'Unlimited' : `${fields.currentYearQuota}d`}
                              </span>
                            </div>

                            {/* 3. Already Used */}
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 text-[11px]">Already Used</span>
                              <span className="font-mono font-bold text-slate-900">
                                {fields.isUnlimited ? '—' : `${fields.alreadyUsedExcluding}d`}
                              </span>
                            </div>

                            {/* 4. Available Balance */}
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 text-[11px]">Available Balance</span>
                              <span className="font-mono font-bold text-blue-700">
                                {fields.isUnlimited ? 'Unlimited' : `${fields.availableBalanceBefore}d`}
                              </span>
                            </div>

                            {/* 5. Currently Assigned */}
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 text-[11px]">Currently Assigned</span>
                              <span className="font-mono font-bold text-indigo-700">
                                {fields.currentlyAssigned}d
                              </span>
                            </div>

                            {/* 6. Remaining Balance (Prominently Placed Above Input) */}
                            <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200 flex justify-between items-center my-2">
                              <span className="text-xs font-bold text-indigo-900">
                                Remaining Balance
                              </span>
                              <span className="font-mono font-extrabold text-indigo-900 text-sm">
                                {fields.isUnlimited
                                  ? 'Unlimited'
                                  : `${fields.remainingBalance}d`}
                              </span>
                            </div>
                          </div>

                          {/* Allocation Input with Clear Button */}
                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={currentVal}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value.replace(/[^0-9]/g, '');
                                let cleaned = raw;
                                if (raw.length > 1 && raw.startsWith('0')) {
                                  cleaned = raw.replace(/^0+/, '');
                                }
                                setEditingAllocations({
                                  ...editingAllocations,
                                  [lt.leaveTypeId]: cleaned,
                                });

                                const parsed = parseInt(cleaned, 10) || 0;
                                const maxAllowed = fields.isUnlimited
                                  ? 999999
                                  : fields.availableBalanceBefore;
                                const clamped = Math.min(maxAllowed, parsed);
                                setAllocations({ ...allocations, [lt.leaveTypeId]: clamped });
                              }}
                              onBlur={() => {
                                setEditingAllocations((prev) => {
                                  const copy = { ...prev };
                                  delete copy[lt.leaveTypeId];
                                  return copy;
                                });
                              }}
                              className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-right font-mono font-bold text-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                            />
                            {fields.currentlyAssigned > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const copy = { ...allocations };
                                  delete copy[lt.leaveTypeId];
                                  setAllocations(copy);
                                  const edCopy = { ...editingAllocations };
                                  delete edCopy[lt.leaveTypeId];
                                  setEditingAllocations(edCopy);
                                }}
                                className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-rose-600 bg-slate-100 hover:bg-rose-50 rounded-xl transition cursor-pointer font-semibold"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* STEP 3: MONTHLY OFF TOKENS */}
              {currentStep === 3 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                        Step 3: Monthly Off Entitlements ({fyId})
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Select specific month tokens for Monthly Off. Tokens already held by this leave are pre-selected.
                      </p>
                    </div>
                    <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-xl">
                      Selected: {selectedMonthlyOffTokens.length} Month(s)
                    </span>
                  </div>

                  {monthlyOffSchedule && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                      {monthlyOffSchedule.tokens.map((tok) => {
                        const isHeldInThisRecord = originalConsumedTokens.includes(tok.token);
                        const isAvailableInPool = monthlyOffSchedule.availableTokens.includes(tok.token);
                        const isEligibleToSelect = isHeldInThisRecord || isAvailableInPool;
                        const isChecked = selectedMonthlyOffTokens.includes(tok.token);

                        return (
                          <label
                            key={tok.token}
                            className={`p-3 rounded-2xl border text-xs flex flex-col justify-between transition cursor-pointer ${
                              !isEligibleToSelect
                                ? 'bg-slate-100/60 border-slate-200 opacity-50 cursor-not-allowed'
                                : isChecked
                                ? 'bg-indigo-50 border-indigo-500 shadow-xs'
                                : 'bg-white border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="font-mono font-bold text-slate-900">
                                {getMonthTokenDisplayName(tok.token)}
                              </span>
                              <input
                                type="checkbox"
                                disabled={!isEligibleToSelect}
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedMonthlyOffTokens([
                                      ...selectedMonthlyOffTokens,
                                      tok.token,
                                    ]);
                                  } else {
                                    setSelectedMonthlyOffTokens(
                                      selectedMonthlyOffTokens.filter((t) => t !== tok.token)
                                    );
                                  }
                                }}
                                className="w-4 h-4 text-indigo-600 rounded-md focus:ring-indigo-500 border-slate-300"
                              />
                            </div>
                            <span className="text-[10px] text-slate-500">
                              {isChecked
                                ? 'Selected for Leave'
                                : isEligibleToSelect
                                ? 'Available to Take'
                                : 'Unavailable / Consumed'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 4: GAZETTED HOLIDAYS */}
              {currentStep === 4 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                        Step 4: Gazetted Holidays ({fyId})
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Select eligible gazetted holiday entitlements for this employee.
                      </p>
                    </div>
                    <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-xl">
                      Selected: {selectedGazettedTokens.length} Holiday(s)
                    </span>
                  </div>

                  {gazettedSchedule && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                      {gazettedSchedule.entitlements.map((ent) => {
                        const tokenKey = ent.token || `${fyId}_${ent.leaveTypeId}`;
                        const isHeldInThis = originalConsumedTokens.includes(tokenKey);
                        const isAvail = gazettedSchedule.availableTokens.includes(tokenKey);
                        const canToggle = isHeldInThis || isAvail;
                        const isChecked = selectedGazettedTokens.includes(tokenKey);

                        return (
                          <label
                            key={tokenKey}
                            className={`p-3.5 rounded-2xl border text-xs flex flex-col justify-between transition cursor-pointer ${
                              !canToggle
                                ? 'bg-slate-100/60 border-slate-200 opacity-50 cursor-not-allowed'
                                : isChecked
                                ? 'bg-indigo-50 border-indigo-500 shadow-xs'
                                : 'bg-white border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-2">
                              <div>
                                <span className="font-bold text-slate-900 block">
                                  {ent.leaveTypeName}
                                </span>
                                <span className="text-[10px] text-slate-500 font-mono">
                                  {ent.eventDate || 'National Gazetted Event'}
                                </span>
                              </div>
                              <input
                                type="checkbox"
                                disabled={!canToggle}
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedGazettedTokens([...selectedGazettedTokens, tokenKey]);
                                  } else {
                                    setSelectedGazettedTokens(
                                      selectedGazettedTokens.filter((t) => t !== tokenKey)
                                    );
                                  }
                                }}
                                className="w-4 h-4 text-indigo-600 rounded-md focus:ring-indigo-500 border-slate-300"
                              />
                            </div>
                            <span className="text-[10px] text-slate-600">
                              {isChecked
                                ? 'Included in Leave'
                                : canToggle
                                ? 'Eligible & Available'
                                : 'Already Consumed / Ineligible'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 5: ISLAMIC HOLIDAYS */}
              {currentStep === 5 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                        Step 5: Islamic Holidays ({fyId})
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Authoritative Islamic holiday quotas and day allocations.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {islamicHolidays.map((lt, idx) => {
                      const fields = getCardLeaveFields(lt);
                      const isSelected = fields.currentlyAssigned > 0;
                      const currentVal =
                        editingAllocations[lt.leaveTypeId] !== undefined
                          ? editingAllocations[lt.leaveTypeId]
                          : fields.currentlyAssigned !== 0
                          ? String(fields.currentlyAssigned)
                          : '';

                      return (
                        <div
                          key={`${lt.leaveTypeId}-${idx}`}
                          className={`rounded-2xl border p-4 transition space-y-3 ${
                            isSelected
                              ? 'bg-indigo-50/40 border-indigo-400 shadow-xs'
                              : 'bg-white border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div>
                            <h5 className="text-sm font-bold text-slate-900">{lt.leaveTypeName}</h5>
                            <span className="text-[10px] text-slate-500 font-mono">
                              {lt.leaveTypeId}
                            </span>
                          </div>

                          <div className="space-y-1.5 pt-2 border-t border-slate-100 text-xs">
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 text-[11px]">Already Used</span>
                              <span className="font-mono font-bold text-slate-900">
                                {fields.alreadyUsedExcluding}d
                              </span>
                            </div>
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 text-[11px]">Available Balance</span>
                              <span className="font-mono font-bold text-blue-700">
                                {fields.availableBalanceBefore}d
                              </span>
                            </div>
                            <div className="flex justify-between items-center py-0.5">
                              <span className="text-slate-600 text-[11px]">Currently Assigned</span>
                              <span className="font-mono font-bold text-indigo-700">
                                {fields.currentlyAssigned}d
                              </span>
                            </div>
                            <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200 flex justify-between items-center my-1.5">
                              <span className="text-xs font-bold text-indigo-900">
                                Remaining Balance
                              </span>
                              <span className="font-mono font-extrabold text-indigo-900 text-sm">
                                {fields.remainingBalance}d
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={currentVal}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value.replace(/[^0-9]/g, '');
                                let cleaned = raw;
                                if (raw.length > 1 && raw.startsWith('0')) {
                                  cleaned = raw.replace(/^0+/, '');
                                }
                                setEditingAllocations({
                                  ...editingAllocations,
                                  [lt.leaveTypeId]: cleaned,
                                });

                                const parsed = parseInt(cleaned, 10) || 0;
                                const clamped = Math.min(fields.availableBalanceBefore, parsed);
                                setAllocations({ ...allocations, [lt.leaveTypeId]: clamped });
                              }}
                              onBlur={() => {
                                setEditingAllocations((prev) => {
                                  const copy = { ...prev };
                                  delete copy[lt.leaveTypeId];
                                  return copy;
                                });
                              }}
                              className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-right font-mono font-bold text-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                            />
                            {fields.currentlyAssigned > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const copy = { ...allocations };
                                  delete copy[lt.leaveTypeId];
                                  setAllocations(copy);
                                }}
                                className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-rose-600 bg-slate-100 hover:bg-rose-50 rounded-xl transition cursor-pointer font-semibold"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* STEP 6: REVIEW & UPDATE LEAVE PASS */}
              {currentStep === 6 && (
                <div className="space-y-5">
                  <div className="p-4 bg-indigo-900 text-white rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                      <span className="text-xs font-bold text-indigo-300 uppercase tracking-wider">
                        Active Leave Pass Summary
                      </span>
                      <h4 className="text-lg font-extrabold mt-0.5">
                        {record.employeeName} ({record.employeeId}) · {('farmId' in record ? record.farmId : (record as any).farm) || ''}
                      </h4>
                      <p className="text-xs text-indigo-200 mt-1">
                        Please review the updated schedule, breakdown of leave deductions, and updated balances before saving.
                      </p>
                    </div>

                    <div className="bg-indigo-950/80 border border-indigo-700 p-3 rounded-xl flex gap-4 text-xs font-mono">
                      <div>
                        <span className="text-indigo-400 block text-[10px]">Total Leave Duration</span>
                        <strong className="text-base text-white font-bold">{totalAssignedDays} Days</strong>
                      </div>
                      <div>
                        <span className="text-indigo-400 block text-[10px]">Expected Return</span>
                        <strong className="text-base text-emerald-400 font-bold">
                          {formatDate(expectedReturnDate)}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* Book No & Serial No (Optional Transaction Fields) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-2xl p-4">
                    <div>
                      <label className="block text-xs font-bold text-[#0F2C59] mb-1">
                        Book No
                      </label>
                      <input
                        type="text"
                        value={bookNo}
                        onChange={(e) => setBookNo(e.target.value)}
                        aria-label="Book No"
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-black focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-[#0F2C59] mb-1">
                        Serial No
                      </label>
                      <input
                        type="text"
                        value={serialNo}
                        onChange={(e) => setSerialNo(e.target.value)}
                        aria-label="Serial No"
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-black focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  {/* Allocations Summary Table */}
                  <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-[10px] uppercase tracking-wider font-bold">
                        <tr>
                          <th className="px-3.5 py-2.5">Leave Type</th>
                          <th className="px-3.5 py-2.5 text-right">Opening Balance</th>
                          <th className="px-3.5 py-2.5 text-right text-indigo-700">Assigned Days</th>
                          <th className="px-3.5 py-2.5 text-right text-emerald-700">Closing Balance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {/* Card Leaves & Islamic */}
                        {Object.entries(allocations).map(([ltId, days]) => {
                          if (days <= 0 || ltId === MONTHLY_OFF_LEAVE_TYPE_ID) return null;
                          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
                          const balObj = employeeBalances[ltId];
                          const originalInThis = originalAllocations[ltId] || 0;
                          const isUnlimited = lt?.quotaType === 'Unlimited';
                          const openBal = isUnlimited
                            ? 'Unlimited'
                            : (balObj ? balObj.remaining : 0) + originalInThis;
                          const closeBal = isUnlimited
                            ? 'Unlimited'
                            : Math.max(0, (typeof openBal === 'number' ? openBal : 0) - days);

                          return (
                            <tr key={ltId} className="hover:bg-slate-50/80">
                              <td className="px-3.5 py-2.5 font-semibold text-slate-900">
                                {lt?.leaveTypeName || ltId}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono text-slate-700">
                                {typeof openBal === 'number' ? `${openBal}d` : openBal}
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono font-bold text-indigo-700">
                                {days}d
                              </td>
                              <td className="px-3.5 py-2.5 text-right font-mono font-bold text-emerald-700 bg-emerald-50/30">
                                {typeof closeBal === 'number' ? `${closeBal}d` : closeBal}
                              </td>
                            </tr>
                          );
                        })}

                        {/* Monthly Off */}
                        {selectedMonthlyOffTokens.length > 0 && (
                          <tr className="hover:bg-slate-50/80">
                            <td className="px-3.5 py-2.5">
                              <span className="font-semibold text-slate-900 block">Monthly Off</span>
                              <div className="flex flex-wrap gap-1 mt-1">
                                {selectedMonthlyOffTokens.map((tok) => (
                                  <span
                                    key={tok}
                                    className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-200"
                                  >
                                    {getMonthTokenDisplayName(tok)}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-slate-700">
                              {(employeeBalances[MONTHLY_OFF_LEAVE_TYPE_ID]?.remaining || 0) +
                                (originalAllocations[MONTHLY_OFF_LEAVE_TYPE_ID] || 0)}
                              d
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono font-bold text-indigo-700">
                              {selectedMonthlyOffTokens.length}d
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono font-bold text-emerald-700 bg-emerald-50/30">
                              {Math.max(
                                0,
                                (employeeBalances[MONTHLY_OFF_LEAVE_TYPE_ID]?.remaining || 0) +
                                  (originalAllocations[MONTHLY_OFF_LEAVE_TYPE_ID] || 0) -
                                  selectedMonthlyOffTokens.length
                              )}
                              d
                            </td>
                          </tr>
                        )}

                        {/* Gazetted */}
                        {selectedGazettedTokens.length > 0 && (
                          <tr className="hover:bg-slate-50/80">
                            <td className="px-3.5 py-2.5">
                              <span className="font-semibold text-slate-900 block">Gazetted Holidays</span>
                              <span className="text-[10px] text-slate-500 font-mono">
                                {selectedGazettedTokens.join(', ')}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono text-slate-700">—</td>
                            <td className="px-3.5 py-2.5 text-right font-mono font-bold text-indigo-700">
                              {selectedGazettedTokens.length}d
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-mono font-bold text-emerald-700 bg-emerald-50/30">
                              —
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Navigation Bar */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            {currentStep > 1 && (
              <button
                type="button"
                onClick={() => setCurrentStep((s) => Math.max(1, s - 1))}
                className="inline-flex items-center gap-1 px-4 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 transition cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="flex items-center gap-2">
            {currentStep < 6 ? (
              <button
                type="button"
                onClick={() => setCurrentStep((s) => Math.min(6, s + 1))}
                className="inline-flex items-center gap-1.5 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
              >
                <span>Continue to Step {currentStep + 1}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={loading || totalAssignedDays <= 0}
                onClick={handleSaveEdit}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-xl text-xs font-extrabold shadow-sm transition cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{loading ? 'Synchronizing Quotas & Updating...' : 'Save & Update Active Leave'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
