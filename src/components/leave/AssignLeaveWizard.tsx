import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  doc,
  writeBatch,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  Employee,
  LeaveType,
  LeaveBalance,
  LeaveRecord,
  CombinedLeaveTransaction,
  ChildLeaveDetail,
  SelectedLeaveTypeAllocation,
  Farm,
  LeaveExtension,
  LeaveClosure,
  IslamicHolidayEvent,
} from '../../types';
import {
  calculateEmployeeIslamicEntitlements,
  IslamicScheduleResult,
  HOLIDAY_KEY_DEFAULTS,
} from '../../utils/islamicLeaveUtils';
import { getFinancialYearFromDate } from '../../utils/leaveCalculations';
import {
  calculateEmployeeServiceDays,
  calculateTotalService,
  checkLeaveServiceEligibility,
  validateLeaveAllocationsServiceEligibility,
} from '../../utils/serviceCalculator';
import {
  calculateEmployeeMonthlyOffTokens,
  validateMonthlyOffTokensSelection,
  MonthlyOffScheduleResult,
  getMonthTokenDisplayName,
} from '../../utils/monthlyOffUtils';
import {
  calculateEmployeeGazettedEntitlements,
  validateGazettedEntitlementsSelection,
  getGazettedEntitlementToken,
  GazettedScheduleResult,
  GazettedEntitlementInfo,
} from '../../utils/gazettedLeaveUtils';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import { formatDate } from '../../utils/dateUtils';
import { DateInput } from '../common/DateInput';
import { removeUndefinedFields } from '../../utils/formUtils';
import {
  User,
  Calendar,
  Layers,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ShieldCheck,
  Building2,
  FileCheck,
  RotateCcw,
  Check,
  Lock,
} from 'lucide-react';

interface AssignLeaveWizardProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  allLeaveRecords: LeaveRecord[];
  isPM: boolean;
  userFarmId: string;
  onSuccess: (msg: string) => void;
  onNavigateToActive?: () => void;
}

export const AssignLeaveWizard: React.FC<AssignLeaveWizardProps> = ({
  employees,
  farms,
  leaveTypes,
  allLeaveRecords,
  isPM,
  userFarmId,
  onSuccess,
}) => {
  const { userProfile } = useAuth();

  // Wizard Step: 1 to 6
  const [currentStep, setCurrentStep] = useState<number>(1);

  // Form State (Preserved across all Back/Next transitions)
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [employeeBalances, setEmployeeBalances] = useState<{ [ltId: string]: LeaveBalance }>({});
  const [leaveStartDate, setLeaveStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [remarks, setRemarks] = useState('');
  const [allocatedDays, setAllocatedDays] = useState<{ [ltId: string]: number }>({});
  const [selectedMonthlyOffTokens, setSelectedMonthlyOffTokens] = useState<string[]>([]);
  const [selectedGazettedTokens, setSelectedGazettedTokens] = useState<string[]>([]);
  const [employeeExtensions, setEmployeeExtensions] = useState<LeaveExtension[]>([]);
  const [employeeClosures, setEmployeeClosures] = useState<LeaveClosure[]>([]);
  const [holidayEvents, setHolidayEvents] = useState<any[]>([]);
  const [islamicHolidayEvents, setIslamicHolidayEvents] = useState<IslamicHolidayEvent[]>([]);

  // Employee search filter inside Step 1
  const [empSearchFilter, setEmpSearchFilter] = useState('');

  // Policy warning alert (Early repeat / Same month multiple leave)
  const [policyWarning, setPolicyWarning] = useState<string | null>(null);
  const [warningConfirmed, setWarningConfirmed] = useState(false);

  // Validation / Submission state
  const [submitting, setSubmitting] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);

  // Fetch holiday events on mount
  useEffect(() => {
    getDocs(collection(db, 'GazettedHolidayEvents'))
      .then((snap) => setHolidayEvents(snap.docs.map((d) => d.data())))
      .catch((err) => console.warn('Could not load gazetted holiday events:', err));

    getDocs(collection(db, 'IslamicHolidayEvents'))
      .then((snap) => setIslamicHolidayEvents(snap.docs.map((d) => d.data() as IslamicHolidayEvent)))
      .catch((err) => console.warn('Could not load islamic holiday events:', err));
  }, []);

  // Fetch balances and history docs when selected employee changes
  useEffect(() => {
    if (!selectedEmpId) {
      setSelectedEmployee(null);
      setEmployeeBalances({});
      setSelectedMonthlyOffTokens([]);
      setSelectedGazettedTokens([]);
      setEmployeeExtensions([]);
      setEmployeeClosures([]);
      return;
    }

    const emp = employees.find((e) => e.employeeId === selectedEmpId);
    setSelectedEmployee(emp || null);
    setSelectedMonthlyOffTokens([]);
    setSelectedGazettedTokens([]);

    if (emp) {
      getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', emp.employeeId))).then((snap) => {
        const map: { [ltId: string]: LeaveBalance } = {};
        snap.docs.forEach((d) => {
          const bal = d.data() as LeaveBalance;
          map[bal.leaveTypeId] = bal;
        });
        setEmployeeBalances(map);
      });

      getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', emp.employeeId)))
        .then((snap) => setEmployeeExtensions(snap.docs.map((d) => d.data() as LeaveExtension)))
        .catch(() => setEmployeeExtensions([]));

      getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', emp.employeeId)))
        .then((snap) => setEmployeeClosures(snap.docs.map((d) => d.data() as LeaveClosure)))
        .catch(() => setEmployeeClosures([]));
    }
  }, [selectedEmpId, employees]);

  // Authoritative dynamic Monthly Off schedule for selected employee & FY
  const monthlyOffSchedule: MonthlyOffScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    const moLt = leaveTypes.find((l) => l.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID);
    const fyId = getFinancialYearFromDate(leaveStartDate);
    return calculateEmployeeMonthlyOffTokens({
      employee: selectedEmployee,
      financialYearId: fyId,
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
      minimumServiceDays: moLt?.minimumServiceDays ?? 1,
    });
  }, [selectedEmployee, leaveStartDate, allLeaveRecords, employeeExtensions, employeeClosures, leaveTypes]);

  // Authoritative dynamic Gazetted Holidays schedule for selected employee & FY
  const gazettedSchedule: GazettedScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    const fyId = getFinancialYearFromDate(leaveStartDate);
    const gazettedTypes = leaveTypes.filter((lt) => {
      const c = (lt.category || '').toLowerCase();
      return c.includes('gazetted') || c === 'gazetted leaves';
    });
    return calculateEmployeeGazettedEntitlements({
      employee: selectedEmployee,
      financialYearId: fyId,
      gazettedLeaveTypes: gazettedTypes,
      holidayEvents,
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
      referenceDate: leaveStartDate,
    });
  }, [selectedEmployee, leaveStartDate, leaveTypes, holidayEvents, allLeaveRecords, employeeExtensions, employeeClosures]);

  // Authoritative dynamic Islamic Holidays schedule for selected employee & FY
  const islamicSchedule: IslamicScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    const fyId = getFinancialYearFromDate(leaveStartDate);
    return calculateEmployeeIslamicEntitlements({
      employeeId: selectedEmployee.employeeId,
      financialYearId: fyId,
      eventsList: islamicHolidayEvents,
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
    });
  }, [selectedEmployee, leaveStartDate, islamicHolidayEvents, allLeaveRecords, employeeExtensions, employeeClosures]);

  // Dynamic Categorization of Leave Types
  const isCardCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('card');
  };
  const isMonthlyCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('monthly');
  };
  const isGazettedCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('gazetted') || c === 'gazetted leaves';
  };
  const isEidIslamicCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('islamic') || c.includes('eid');
  };

  const cardLeaves = leaveTypes.filter(isCardCategory);
  const monthlyLeaves = leaveTypes.filter(isMonthlyCategory);
  const gazettedLeaves = leaveTypes.filter(isGazettedCategory);
  const eidLeaves = leaveTypes.filter(isEidIslamicCategory);

  // Total days calculations
  const totalAssignedDays = Object.values(allocatedDays).reduce((sum, d) => sum + (d || 0), 0);

  const calculateSubtotal = (typesList: LeaveType[]) => {
    return typesList.reduce((sum, lt) => sum + (allocatedDays[lt.leaveTypeId] || 0), 0);
  };

  const calculateExpectedReturn = (startStr: string, days: number): string => {
    if (!startStr || days <= 0) return startStr;
    const date = new Date(startStr);
    date.setDate(date.getDate() + days);
    return date.toISOString().split('T')[0];
  };

  const expectedReturnDate = calculateExpectedReturn(leaveStartDate, totalAssignedDays);

  // Helper for sequential Leave ID generation
  const generateNextLeaveId = (existingRecords: LeaveRecord[]): string => {
    const currentYear = new Date().getFullYear();
    const prefix = `LV-${currentYear}-`;
    let maxSeq = 0;

    existingRecords.forEach((rec) => {
      if (rec.leaveId && rec.leaveId.startsWith(prefix)) {
        const numPart = parseInt(rec.leaveId.replace(prefix, ''), 10);
        if (!isNaN(numPart) && numPart > maxSeq) {
          maxSeq = numPart;
        }
      }
    });

    const nextSeq = maxSeq + 1;
    return `${prefix}${String(nextSeq).padStart(6, '0')}`;
  };

  // Toggle Monthly Off token selection and sync allocatedDays
  const toggleMonthlyOffToken = (token: string) => {
    const current = new Set(selectedMonthlyOffTokens);
    if (current.has(token)) {
      current.delete(token);
    } else {
      current.add(token);
    }
    const nextList = Array.from(current).sort();
    setSelectedMonthlyOffTokens(nextList);
    setAllocatedDays((prev) => ({
      ...prev,
      [MONTHLY_OFF_LEAVE_TYPE_ID]: nextList.length,
    }));
  };

  // Toggle Gazetted Holiday token selection and sync allocatedDays
  const toggleGazettedHoliday = (lt: LeaveType, ent: GazettedEntitlementInfo) => {
    const current = new Set(selectedGazettedTokens);
    const token = ent.token;
    const isCurrentlySelected = current.has(token);

    if (isCurrentlySelected) {
      current.delete(token);
      setSelectedGazettedTokens(Array.from(current));
      setAllocatedDays((prev) => ({
        ...prev,
        [lt.leaveTypeId]: 0,
      }));
    } else {
      current.add(token);
      setSelectedGazettedTokens(Array.from(current));
      setAllocatedDays((prev) => ({
        ...prev,
        [lt.leaveTypeId]: 1,
      }));
    }
  };

  // Step 1 Validation
  const validateStep1 = () => {
    if (!selectedEmployee) {
      setStepError('Please select an employee to assign leave.');
      return false;
    }
    if (!leaveStartDate) {
      setStepError('Please select a valid leave start date.');
      return false;
    }
    setStepError(null);
    return true;
  };

  // Category Step Validation
  const validateCategoryStep = (typesList: LeaveType[]) => {
    // 1. Enforce Minimum Service Days requirement for any entered leave type
    for (const lt of typesList) {
      const days = allocatedDays[lt.leaveTypeId] || 0;
      if (days > 0) {
        const serviceCheck = checkLeaveServiceEligibility(selectedEmployee, lt);
        if (!serviceCheck.eligible) {
          setStepError(
            `Eligibility Requirement Blocked: Employee "${selectedEmployee?.employeeName}" does not meet the Minimum Service Days requirement for "${lt.leaveTypeName}". Required: ${serviceCheck.requiredDays} days of service, but employee currently has ${serviceCheck.currentServiceDays} day${serviceCheck.currentServiceDays === 1 ? '' : 's'} (Joining Date: ${selectedEmployee?.joiningDate || 'N/A'}). Please clear or remove the entered days (${days}) for "${lt.leaveTypeName}" to continue.`
          );
          return false;
        }
      }
    }

    // 2. Validate Quota and Max Allowed Per Request
    for (const lt of typesList) {
      const days = allocatedDays[lt.leaveTypeId] || 0;
      if (days > 0) {
        const bal = employeeBalances[lt.leaveTypeId];
        const isUnlimited = lt.quotaType === 'Unlimited';
        const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID;
        const isGaz = isGazettedCategory(lt);
        const gazEnt = isGaz && gazettedSchedule ? gazettedSchedule.entitlements.find((e) => e.leaveTypeId === lt.leaveTypeId) : null;
        const gazAvailable = gazEnt && gazEnt.state === 'EARNED_AVAILABLE' ? 1 : 0;

        const remaining = isUnlimited
          ? 999999
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalAvailable
          : isGaz && gazettedSchedule
          ? gazAvailable
          : bal
          ? bal.remaining
          : 0;

        if (!isUnlimited && days > remaining) {
          setStepError(`Requested days (${days}) for ${lt.leaveTypeName} exceed available balance (${remaining}).`);
          return false;
        }
        if (!isUnlimited && lt.maxAllowedPerRequest && days > lt.maxAllowedPerRequest) {
          setStepError(`Maximum allowed days per request for ${lt.leaveTypeName} is ${lt.maxAllowedPerRequest} days.`);
          return false;
        }
      }
    }

    // 3. Validate Monthly Off Entitlement Tokens Selection
    if (typesList.some((lt) => lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID)) {
      const moDays = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
      if (moDays > 0 || selectedMonthlyOffTokens.length > 0) {
        if (!monthlyOffSchedule) {
          setStepError('Monthly Off schedule could not be computed for this employee.');
          return false;
        }
        const tokenVal = validateMonthlyOffTokensSelection({
          requestedTokens: selectedMonthlyOffTokens,
          schedule: monthlyOffSchedule,
          requestedDays: moDays,
        });
        if (!tokenVal.valid) {
          setStepError(tokenVal.errorMessage || 'Invalid Monthly Off entitlement month selection.');
          return false;
        }
      }
    }

    // 4. Validate Gazetted Holiday Entitlements Selection
    const hasGazettedInStep = typesList.some(isGazettedCategory);
    if (hasGazettedInStep && gazettedSchedule) {
      const gazDays = calculateSubtotal(gazettedLeaves);
      const gazVal = validateGazettedEntitlementsSelection({
        requestedTokens: selectedGazettedTokens,
        schedule: gazettedSchedule,
        requestedDays: gazDays,
      });
      if (!gazVal.valid) {
        setStepError(gazVal.errorMessage || 'Invalid Gazetted holiday entitlement selection.');
        return false;
      }
    }

    // 5. Validate Islamic / Eid Holiday Entitlements Selection
    const hasIslamicInStep = typesList.some(isEidIslamicCategory);
    if (hasIslamicInStep && islamicSchedule) {
      for (const ev of islamicSchedule.events) {
        const matchingLt = eidLeaves.find(
          (l) => l.leaveTypeName.toLowerCase().includes(ev.eventName.toLowerCase()) || l.leaveTypeId.includes(ev.holidayKey)
        );
        const ltId = matchingLt?.leaveTypeId || `LT-ISL-${ev.holidayKey}`;
        const requested = allocatedDays[ltId] || 0;
        if (requested > ev.remainingDays) {
          setStepError(
            `Requested ${requested} day(s) for "${ev.eventName}" exceeds remaining company-approved entitlement (${ev.remainingDays} days available).`
          );
          return false;
        }
      }
    }

    setStepError(null);
    return true;
  };

  // Full Assignment Pre-check
  const validateFullAssignment = async (): Promise<{ ok: boolean; message?: string; isWarning?: boolean }> => {
    if (!selectedEmployee) return { ok: false, message: 'Please select an employee.' };
    if (!leaveStartDate) return { ok: false, message: 'Please select a leave start date.' };
    if (totalAssignedDays <= 0) {
      return { ok: false, message: 'Please allocate at least 1 leave day across the categories.' };
    }

    // Central Minimum Service Days Validation for all entered leave allocations
    const serviceVal = validateLeaveAllocationsServiceEligibility(
      selectedEmployee,
      allocatedDays,
      leaveTypes
    );
    if (!serviceVal.valid) {
      return {
        ok: false,
        message: serviceVal.errorMessage || 'Employee does not meet Minimum Service Days requirement.',
      };
    }

    // Validate Monthly Off Entitlement Tokens
    const moDays = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
    if (moDays > 0 || selectedMonthlyOffTokens.length > 0) {
      if (monthlyOffSchedule) {
        const tokenVal = validateMonthlyOffTokensSelection({
          requestedTokens: selectedMonthlyOffTokens,
          schedule: monthlyOffSchedule,
          requestedDays: moDays,
        });
        if (!tokenVal.valid) {
          return { ok: false, message: tokenVal.errorMessage };
        }
      }
    }

    // Validate Gazetted Holiday Entitlement Tokens
    const gazDays = calculateSubtotal(gazettedLeaves);
    if ((gazDays > 0 || selectedGazettedTokens.length > 0) && gazettedSchedule) {
      const gazVal = validateGazettedEntitlementsSelection({
        requestedTokens: selectedGazettedTokens,
        schedule: gazettedSchedule,
        requestedDays: gazDays,
      });
      if (!gazVal.valid) {
        return { ok: false, message: gazVal.errorMessage };
      }
    }

    const activeAllocatedTypes = Object.entries(allocatedDays).filter(([_, days]) => days > 0);
    const isCombined = activeAllocatedTypes.length > 1;

    for (const [ltId, days] of activeAllocatedTypes) {
      const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
      if (isCombined && lt && lt.allowCombinedLeave === false) {
        return {
          ok: false,
          message: `Combined Leave is not permitted for leave type "${lt.leaveTypeName}".`,
        };
      }
      if (lt && lt.quotaType !== 'Unlimited' && lt.maxAllowedPerRequest && days > lt.maxAllowedPerRequest) {
        return {
          ok: false,
          message: `Maximum allowed per request for ${lt.leaveTypeName} is ${lt.maxAllowedPerRequest} days (requested: ${days}).`,
        };
      }
      if (lt?.quotaType !== 'Unlimited') {
        const bal = employeeBalances[ltId];
        const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
        const isGaz = lt && isGazettedCategory(lt);
        const isIsl = (lt && isEidIslamicCategory(lt)) || ltId.includes('ISL') || ltId.includes('EID');
        const gazEnt = isGaz ? gazettedSchedule?.entitlements.find((e) => e.leaveTypeId === ltId) : null;
        const islEnt = isIsl && islamicSchedule ? islamicSchedule.events.find((e) => e.eventId === ltId || ltId.includes(e.holidayKey) || (lt && e.eventName.toLowerCase().includes(lt.leaveTypeName.toLowerCase()))) : null;

        const remaining = isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalAvailable
          : isGaz && gazEnt
          ? (gazEnt.state === 'EARNED_AVAILABLE' ? 1 : 0)
          : isIsl && islEnt
          ? islEnt.remainingDays
          : bal
          ? bal.remaining
          : 0;

        if (days > remaining) {
          return {
            ok: false,
            message: `Insufficient leave balance for ${lt?.leaveTypeName || islEnt?.eventName || ltId}. Available: ${remaining}, Requested: ${days}.`,
          };
        }
      }
    }

    // Check Overlap with active records
    const recSnap = await getDocs(
      query(collection(db, 'LeaveRecords'), where('employeeId', '==', selectedEmployee.employeeId))
    );
    const existingRecords = recSnap.docs.map((d) => d.data() as LeaveRecord);

    const newStart = new Date(leaveStartDate).getTime();
    const newEnd = new Date(expectedReturnDate).getTime();

    for (const rec of existingRecords) {
      if (rec.status === 'Returned' || (rec.status as string) === 'Cancelled') continue;
      const recStart = new Date(rec.leaveStartDate).getTime();
      const recEnd = new Date(rec.expectedReturnDate).getTime();
      if (newStart <= recEnd && newEnd >= recStart) {
        return {
          ok: false,
          message: `Dates overlap with an existing active leave record (${rec.leaveId}: ${formatDate(rec.leaveStartDate)} to ${formatDate(rec.expectedReturnDate)}).`,
        };
      }
    }

    // Policy warnings
    const thirtyDaysAgo = new Date(newStart);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const thirtyDaysAgoTime = thirtyDaysAgo.getTime();

    const recentLeave = existingRecords.find((rec) => {
      if (rec.status === 'Returned') return false;
      const recEnd = new Date(rec.expectedReturnDate).getTime();
      return recEnd >= thirtyDaysAgoTime && recEnd < newStart;
    });

    if (recentLeave && !warningConfirmed) {
      return {
        ok: true,
        isWarning: true,
        message: 'Early Repeat Leave Notice: This employee has taken leave within the previous 30 days.',
      };
    }

    const currentMonth = leaveStartDate.substring(0, 7);
    const sameMonthLeave = existingRecords.find(
      (rec) => rec.status !== 'Returned' && (rec.status as string) !== 'Cancelled' && rec.leaveStartDate.startsWith(currentMonth)
    );
    if (sameMonthLeave && !warningConfirmed) {
      return {
        ok: true,
        isWarning: true,
        message: 'Same Month Multiple Leave Notice: This employee already has another registered leave in this month.',
      };
    }

    return { ok: true };
  };

  // Step Navigation Handlers
  const handleNext = () => {
    setStepError(null);
    if (currentStep === 1) {
      if (!validateStep1()) return;
    } else if (currentStep === 2) {
      if (!validateCategoryStep(cardLeaves)) return;
    } else if (currentStep === 3) {
      if (!validateCategoryStep(monthlyLeaves)) return;
    } else if (currentStep === 4) {
      if (!validateCategoryStep(gazettedLeaves)) return;
    } else if (currentStep === 5) {
      if (!validateCategoryStep(eidLeaves)) return;
      if (totalAssignedDays <= 0) {
        setStepError('Please allocate at least 1 day in at least one category before proceeding to summary.');
        return;
      }
      // Re-verify all entered leave types across all categories for minimum service days
      const allCheck = validateLeaveAllocationsServiceEligibility(selectedEmployee, allocatedDays, leaveTypes);
      if (!allCheck.valid) {
        setStepError(allCheck.errorMessage || 'Minimum service days validation failed.');
        return;
      }
    }
    setCurrentStep((prev) => Math.min(6, prev + 1));
  };

  const handleBack = () => {
    setStepError(null);
    setCurrentStep((prev) => Math.max(1, prev - 1));
  };

  // Final Safe Atomic Submission
  const handleConfirmAndAssign = async () => {
    setStepError(null);
    setSubmitting(true);

    try {
      const val = await validateFullAssignment();
      if (!val.ok) {
        setStepError(val.message || 'Validation failed.');
        setSubmitting(false);
        return;
      }

      if (val.isWarning && !warningConfirmed) {
        setPolicyWarning(val.message || 'Policy warning detected.');
        setSubmitting(false);
        return;
      }

      if (!selectedEmployee) return;

      const now = new Date().toISOString();
      const todayStr = now.split('T')[0];
      const nowTimeStr = new Date().toLocaleTimeString('en-US', { hour12: true });

      // Fetch fresh existing records to compute unique sequence
      const latestRecSnap = await getDocs(collection(db, 'LeaveRecords'));
      const freshExisting = latestRecSnap.docs.map((d) => d.data() as LeaveRecord);
      const leaveId = generateNextLeaveId(freshExisting);

      const isFuture = leaveStartDate > todayStr;
      const leaveStatus = isFuture ? 'Scheduled' : 'Active';
      const targetFYId = getFinancialYearFromDate(leaveStartDate);

      const childLeaveDetails: ChildLeaveDetail[] = [];
      const selectedList: SelectedLeaveTypeAllocation[] = Object.entries(allocatedDays)
        .filter(([_, days]) => days > 0)
        .map(([ltId, days]) => {
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const bal = employeeBalances[ltId];
          const isUnlimited = lt?.quotaType === 'Unlimited';
          const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
          const isGaz = lt ? isGazettedCategory(lt) : false;
          const gazEnt = isGaz && gazettedSchedule ? gazettedSchedule.entitlements.find((e) => e.leaveTypeId === ltId) : null;

          const prevTotal = isMonthlyOff && monthlyOffSchedule
            ? monthlyOffSchedule.totalEarned
            : isGaz && gazEnt
            ? (gazEnt.state === 'EARNED_AVAILABLE' || gazEnt.state === 'CONSUMED' ? 1 : 0)
            : bal
            ? bal.totalQuota
            : 0;

          const prevRemaining = isUnlimited
            ? 'Unlimited'
            : isMonthlyOff && monthlyOffSchedule
            ? monthlyOffSchedule.totalAvailable
            : isGaz && gazEnt
            ? (gazEnt.state === 'EARNED_AVAILABLE' ? 1 : 0)
            : bal
            ? bal.remaining
            : 0;

          const prevUsed = isMonthlyOff && monthlyOffSchedule
            ? monthlyOffSchedule.totalConsumed
            : isGaz && gazEnt
            ? (gazEnt.state === 'CONSUMED' ? 1 : 0)
            : bal
            ? bal.used
            : 0;

          const newUsed = prevUsed + days;
          const newRemaining = isUnlimited
            ? 'Unlimited'
            : isMonthlyOff && monthlyOffSchedule
            ? Math.max(0, monthlyOffSchedule.totalAvailable - days)
            : isGaz
            ? 0
            : Math.max(0, prevTotal - newUsed);

          const detailObj: ChildLeaveDetail = {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
            previousBalance: prevRemaining,
            deductedDays: days,
            remainingBalance: newRemaining,
          };
          if (isMonthlyOff && selectedMonthlyOffTokens.length > 0) {
            detailObj.consumedEntitlements = [...selectedMonthlyOffTokens];
          } else if (isGaz) {
            const token = getGazettedEntitlementToken(targetFYId, ltId);
            detailObj.consumedEntitlements = [token];
          }

          childLeaveDetails.push(detailObj);

          const allocObj: SelectedLeaveTypeAllocation = {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
            previousBalance: prevRemaining,
            deductedDays: days,
            remainingBalance: newRemaining,
          };
          if (isMonthlyOff && selectedMonthlyOffTokens.length > 0) {
            allocObj.consumedEntitlements = [...selectedMonthlyOffTokens];
          } else if (isGaz) {
            const token = getGazettedEntitlementToken(targetFYId, ltId);
            allocObj.consumedEntitlements = [token];
          }

          return allocObj;
        });

      const batch = writeBatch(db);

      // 1. LeaveRecord document
      const leaveRef = doc(db, 'LeaveRecords', leaveId);
      const newRecord: LeaveRecord = {
        leaveId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        leaveStartDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        selectedLeaveTypes: selectedList,
        status: leaveStatus,
        remarks: remarks || '',
        createdBy: userProfile?.fullName || 'Authorized Staff',
        createdDate: now,
        transactionTime: nowTimeStr,
      };
      batch.set(leaveRef, removeUndefinedFields(newRecord));

      // 2. LeavesTransactions document
      const combinedTxnRef = doc(db, 'LeavesTransactions', leaveId);
      const combinedTxnData: CombinedLeaveTransaction = {
        leaveId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farm: selectedEmployee.farm,
        designation: selectedEmployee.designation,
        leaveStartDate,
        leaveEndDate: expectedReturnDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        leaveTypes: childLeaveDetails,
        status: leaveStatus,
        assignedBy: userProfile?.fullName || 'Authorized Staff',
        transactionDate: todayStr,
        transactionTime: nowTimeStr,
        createdDate: now,
        remarks: remarks || '',
      };
      batch.set(combinedTxnRef, removeUndefinedFields(combinedTxnData));

      // 3. Deduct Quotas in LeaveBalances and EmployeeQuotas
      for (const [ltId, days] of Object.entries(allocatedDays)) {
        if (days > 0) {
          const bal = employeeBalances[ltId];
          const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
          const isUnlimited = lt?.quotaType === 'Unlimited';
          const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
          const isGaz = lt ? isGazettedCategory(lt) : false;
          const gazEnt = isGaz && gazettedSchedule ? gazettedSchedule.entitlements.find((e) => e.leaveTypeId === ltId) : null;
          const balRef = doc(db, 'LeaveBalances', `${selectedEmployee.employeeId}_${ltId}`);

          const prevUsed = isMonthlyOff && monthlyOffSchedule
            ? monthlyOffSchedule.totalConsumed
            : isGaz && gazEnt
            ? (gazEnt.state === 'CONSUMED' ? 1 : 0)
            : bal
            ? bal.used
            : 0;

          const prevTotal = isMonthlyOff && monthlyOffSchedule
            ? monthlyOffSchedule.totalEarned
            : isGaz && gazEnt
            ? (gazEnt.state === 'EARNED_AVAILABLE' || gazEnt.state === 'CONSUMED' ? 1 : 0)
            : bal
            ? bal.totalQuota
            : 0;

          const newUsed = prevUsed + days;
          const newRemaining = isUnlimited
            ? 999999
            : isMonthlyOff && monthlyOffSchedule
            ? Math.max(0, monthlyOffSchedule.totalAvailable - days)
            : isGaz
            ? 0
            : Math.max(0, prevTotal - newUsed);

          batch.set(
            balRef,
            removeUndefinedFields({
              employeeId: selectedEmployee.employeeId,
              leaveTypeId: ltId,
              totalQuota: isUnlimited ? 999999 : prevTotal,
              used: newUsed,
              remaining: newRemaining,
            }),
            { merge: true }
          );

          // Also update or seed EmployeeQuotas document
          const quotaDocId = `${selectedEmployee.employeeId}_${targetFYId}_${ltId}`;
          const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);
          batch.set(
            quotaRef,
            removeUndefinedFields({
              id: quotaDocId,
              employeeId: selectedEmployee.employeeId,
              employeeName: selectedEmployee.employeeName,
              farmId: selectedEmployee.farm,
              designation: selectedEmployee.designation,
              financialYearId: targetFYId,
              financialYearName: targetFYId.replace('-', ' '),
              leaveTypeId: ltId,
              leaveTypeName: lt?.leaveTypeName || ltId,
              category: lt?.category || (isMonthlyOff ? 'Monthly Off Leaves' : isGaz ? 'Gazetted Leaves' : 'Card Leaves'),
              quotaType: lt?.quotaType || 'Standard',
              originalQuota: isUnlimited ? 0 : prevTotal,
              adjustments: 0,
              revisedQuota: isUnlimited ? 0 : prevTotal,
              carryForward: 0,
              used: newUsed,
              remaining: newRemaining,
              lastUpdated: now,
              lastUpdatedBy: userProfile?.fullName || 'Staff',
            }),
            { merge: true }
          );
        }
      }

      // 4. Update employee duty status if active today or past
      if (!isFuture) {
        const empRef = doc(db, 'Employees', selectedEmployee.employeeId);
        batch.update(empRef, {
          employeeStatus: 'On Leave',
          lastUpdated: now,
        });
      }

      await batch.commit();

      onSuccess(`Leave successfully assigned! Leave ID: ${leaveId} (${totalAssignedDays} Days). Status: ${leaveStatus}.`);

      // Reset Wizard state completely
      setCurrentStep(1);
      setSelectedEmpId('');
      setSelectedEmployee(null);
      setAllocatedDays({});
      setSelectedMonthlyOffTokens([]);
      setRemarks('');
      setPolicyWarning(null);
      setWarningConfirmed(false);
    } catch (err: any) {
      console.error('Error assigning leave:', err);
      setStepError('Failed to assign leave: ' + (err.message || ''));
    } finally {
      setSubmitting(false);
    }
  };

  // Filtered employees for Step 1
  const filteredEmployees = employees.filter((e) => {
    if (!isPM && userFarmId && e.farm !== userFarmId) return false;
    if (empSearchFilter.trim()) {
      const q = empSearchFilter.toLowerCase();
      return (
        e.employeeName.toLowerCase().includes(q) ||
        e.employeeId.toLowerCase().includes(q) ||
        e.designation?.toLowerCase().includes(q) ||
        e.farm?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Reusable Step Header
  const stepItems = [
    { num: 1, label: 'Employee & Info' },
    { num: 2, label: 'Card Leaves' },
    { num: 3, label: 'Monthly Off' },
    { num: 4, label: 'Gazetted' },
    { num: 5, label: 'Eid / Islamic' },
    { num: 6, label: 'Summary & Confirm' },
  ];

  // Helper to render Leave Type Card
  const renderLeaveTypeCard = (lt: LeaveType) => {
    const bal = employeeBalances[lt.leaveTypeId];
    const isUnlimited = lt.quotaType === 'Unlimited';
    const remaining = isUnlimited ? 999999 : (bal ? bal.remaining : 0);
    const currentAlloc = allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0 ? allocatedDays[lt.leaveTypeId] : '';
    const assignedNumber = allocatedDays[lt.leaveTypeId] || 0;
    const remainingAfterAlloc = isUnlimited ? 'Unlimited' : (!selectedEmployee ? '—' : Math.max(0, remaining - assignedNumber));

    // Service Days Eligibility Check
    const serviceEligibility = checkLeaveServiceEligibility(selectedEmployee, lt);
    const isServiceIneligible = !serviceEligibility.eligible;
    const hasEnteredValue = assignedNumber > 0;

    return (
      <div
        key={lt.leaveTypeId}
        className={`p-3 rounded-2xl border transition ${
          hasEnteredValue && isServiceIneligible
            ? 'bg-rose-50/80 border-rose-400 ring-2 ring-rose-400/40'
            : assignedNumber > 0
            ? 'bg-blue-50/70 border-blue-300 ring-1 ring-blue-400/30'
            : 'bg-slate-50/80 border-slate-200/90 hover:bg-slate-100/70'
        } space-y-2`}
      >
        <div className="flex justify-between items-start">
          <div>
            <span className="font-bold text-slate-900 text-xs block leading-tight">{lt.leaveTypeName}</span>
            <span className="text-[10px] text-slate-500 font-mono">{lt.leaveCode || lt.leaveTypeId}</span>
          </div>
          <span
            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
              isUnlimited
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : remaining > 0
                ? 'bg-slate-100 text-slate-700 border-slate-300'
                : 'bg-rose-50 text-rose-700 border-rose-200'
            }`}
          >
            {isUnlimited ? 'Unlimited' : `Bal: ${remaining}d`}
          </span>
        </div>

        {/* Input Allocation */}
        <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200/80">
          <label className="text-[10px] font-semibold text-slate-700 whitespace-nowrap">Assign:</label>
          <input
            type="number"
            min={0}
            max={isUnlimited ? 365 : remaining}
            value={currentAlloc}
            placeholder="0"
            disabled={!selectedEmployee || (!isUnlimited && remaining <= 0)}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') {
                setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: 0 });
                return;
              }
              let val = parseInt(raw, 10);
              if (isNaN(val) || val < 0) val = 0;
              if (!isUnlimited && val > remaining) val = remaining;
              setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: val });
            }}
            className={`w-full px-2 py-1 bg-white border rounded-lg text-xs text-right font-mono font-bold focus:outline-none focus:ring-2 disabled:opacity-40 disabled:bg-slate-100 ${
              hasEnteredValue && isServiceIneligible
                ? 'border-rose-400 text-rose-700 focus:ring-rose-500/20 focus:border-rose-500'
                : 'border-slate-300 text-blue-600 focus:ring-blue-500/20 focus:border-blue-500'
            }`}
          />
        </div>

        {/* Entry Feedback: Warning if user enters a value for a leave type where employee is not eligible */}
        {hasEnteredValue && isServiceIneligible && (
          <div className="p-2.5 bg-rose-100/90 border border-rose-300 rounded-xl text-[11px] text-rose-900 space-y-1">
            <div className="flex items-center gap-1 font-bold text-rose-800">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
              <span>Service Requirement Not Met</span>
            </div>
            <div className="leading-tight text-[11px] space-y-0.5">
              <div>Leave Type: <strong>{lt.leaveTypeName}</strong></div>
              <div>Required Minimum Service: <strong>{serviceEligibility.requiredDays} Days</strong></div>
              <div>Employee Current Service: <strong>{serviceEligibility.currentServiceDays} Day{serviceEligibility.currentServiceDays === 1 ? '' : 's'}</strong></div>
            </div>
            <p className="text-[10px] text-rose-700 font-medium pt-1 border-t border-rose-200">
              The Next button will block progression until this value is removed or adjusted.
            </p>
          </div>
        )}

        {/* Real-time Balances & Minimum Service Info */}
        <div className="pt-1 border-t border-slate-200/60 space-y-1">
          <div className="flex justify-between items-center text-[10px] text-slate-500 font-mono">
            <span>Used: {bal ? bal.used : 0}</span>
            <span>
              Rem:{' '}
              <strong className={isUnlimited ? 'text-emerald-700' : Number(remainingAfterAlloc) > 0 ? 'text-emerald-700' : 'text-slate-500'}>
                {remainingAfterAlloc}
              </strong>
            </span>
          </div>
          <div className="flex justify-between items-center text-[10px]">
            <span className="text-slate-400">Min Service:</span>
            <span
              className={`font-semibold font-mono text-[10px] px-1.5 py-0.2 rounded ${
                isServiceIneligible
                  ? 'text-amber-800 bg-amber-50 border border-amber-200'
                  : 'text-slate-600 bg-slate-100 border border-slate-200'
              }`}
            >
              {serviceEligibility.requiredDays}d {isServiceIneligible ? `(Emp: ${serviceEligibility.currentServiceDays}d)` : ''}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Wizard Progress Indicator */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {stepItems.map((step) => {
            const isCompleted = currentStep > step.num;
            const isCurrent = currentStep === step.num;

            return (
              <button
                key={step.num}
                type="button"
                onClick={() => {
                  // Only allow jumping back to previous completed steps or validated progression
                  if (step.num < currentStep) {
                    setCurrentStep(step.num);
                  }
                }}
                disabled={step.num > currentStep}
                className={`p-2 rounded-xl text-left transition flex items-center gap-2 ${
                  isCurrent
                    ? 'bg-blue-600 text-white shadow-xs font-semibold'
                    : isCompleted
                    ? 'bg-blue-50 text-blue-900 border border-blue-200 hover:bg-blue-100 cursor-pointer'
                    : 'bg-slate-50 text-slate-400 border border-slate-200/60 cursor-not-allowed opacity-60'
                }`}
              >
                <div
                  className={`w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${
                    isCurrent
                      ? 'bg-white/20 text-white'
                      : isCompleted
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {isCompleted ? <Check className="w-3.5 h-3.5" /> : step.num}
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] truncate block leading-tight">{step.label}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Error / Warning Alert Banner */}
      {stepError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-xs text-rose-700">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1 font-semibold">{stepError}</div>
        </div>
      )}

      {policyWarning && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl space-y-2 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <span>Policy Warning Notice</span>
          </div>
          <p>{policyWarning}</p>
          <div className="flex items-center gap-2 pt-2">
            <label className="flex items-center gap-2 cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={warningConfirmed}
                onChange={(e) => setWarningConfirmed(e.target.checked)}
                className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
              />
              <span>I acknowledge and confirm this exception leave request.</span>
            </label>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 1: EMPLOYEE & BASIC LEAVE INFORMATION */}
      {/* ========================================================================= */}
      {currentStep === 1 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
          <div className="border-b border-slate-200 pb-3">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <User className="w-4 h-4 text-blue-600" />
              Step 1 — Employee & Basic Leave Information
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Select the employee and specify starting dates and authorization parameters.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Employee Selection */}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Search & Select Employee <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={empSearchFilter}
                  onChange={(e) => setEmpSearchFilter(e.target.value)}
                  placeholder="Filter by Name, ID, Farm..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 mb-2 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />

                <select
                  value={selectedEmpId}
                  onChange={(e) => setSelectedEmpId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                >
                  <option value="">-- Choose Employee ({filteredEmployees.length} Available) --</option>
                  {filteredEmployees.map((e) => (
                    <option key={e.employeeId} value={e.employeeId}>
                      {e.employeeName} ({e.employeeId}) · {e.farm} · {e.designation} [{e.employeeStatus}]
                    </option>
                  ))}
                </select>
              </div>

              {/* Selected Employee Card */}
              {selectedEmployee ? (
                <div className="p-4 bg-blue-50/60 border border-blue-200 rounded-2xl space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-blue-900 text-sm">{selectedEmployee.employeeName}</span>
                    <span className="font-mono font-bold text-blue-700 bg-white px-2 py-0.5 rounded-md border border-blue-200">
                      {selectedEmployee.employeeId}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-blue-200/60 text-slate-700">
                    <div>
                      <span className="text-slate-500 block text-[10px]">Assigned Farm:</span>
                      <strong className="text-slate-900">{selectedEmployee.farm}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Designation:</span>
                      <strong className="text-slate-900">{selectedEmployee.designation}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Duty Status:</span>
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          selectedEmployee.employeeStatus === 'Present/Active'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {selectedEmployee.employeeStatus}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Joining Date:</span>
                      <span className="font-mono">{selectedEmployee.joiningDate || '—'}</span>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-blue-200/40 flex items-center justify-between">
                      <span className="text-slate-500 text-[10px]">Total Service Tenure:</span>
                      <span className="font-mono font-semibold text-blue-900">
                        {calculateEmployeeServiceDays(selectedEmployee.joiningDate)} Days{' '}
                        <span className="text-[10px] text-slate-500 font-normal">
                          ({calculateTotalService(selectedEmployee.joiningDate)})
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-6 bg-slate-50 border border-dashed border-slate-300 rounded-2xl text-center text-xs text-slate-400">
                  Select an employee from the dropdown above to load live quota balances.
                </div>
              )}
            </div>

            {/* Leave Parameters */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Leave Start Date <span className="text-rose-500">*</span>
                </label>
                <DateInput
                  required
                  value={leaveStartDate}
                  onChange={(e) => setLeaveStartDate(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Remarks (Optional)</label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Reason, destination address or emergency contact..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 2: CARD LEAVES */}
      {/* ========================================================================= */}
      {currentStep === 2 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-blue-600" />
                Step 2 — Card Leaves
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Annual (AL), Casual (CL), Sick (SL), Leave Without Pay (LWP), and other card categories.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Subtotal: {calculateSubtotal(cardLeaves)} Days
            </div>
          </div>

          {cardLeaves.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center italic">No Leave Types configured under Card category.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {cardLeaves.map(renderLeaveTypeCard)}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 3: MONTHLY OFF */}
      {/* ========================================================================= */}
      {currentStep === 3 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                Step 3 — Monthly Off Leaves
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Unified system Monthly Off (1 day/month auto-earned) and legacy monthly rest entitlements.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Subtotal: {calculateSubtotal(monthlyLeaves)} Days
            </div>
          </div>

          {/* Unified System-Managed Monthly Off Card */}
          {monthlyLeaves.some((lt) => lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID) && (
            <div className="p-4 bg-gradient-to-br from-blue-50/80 via-white to-indigo-50/50 border-2 border-blue-200 rounded-2xl space-y-4 shadow-2xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-blue-200/60 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-blue-600 text-white rounded-xl shadow-xs">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-slate-900">Monthly Off</h4>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-300">
                        System Protected
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-100 text-slate-700">
                        LT-MO
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Auto-Earned: 1 day/eligible month • Rollover in FY ({getFinancialYearFromDate(leaveStartDate)}) • Future months locked
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <div className="px-3 py-1.5 bg-white border border-blue-200 rounded-xl font-mono text-center">
                    <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-sans">Earned</span>
                    <strong className="text-slate-800 font-bold">{monthlyOffSchedule?.totalEarned || 0}d</strong>
                  </div>
                  <div className="px-3 py-1.5 bg-white border border-emerald-200 rounded-xl font-mono text-center">
                    <span className="text-[10px] text-emerald-600 block uppercase tracking-wider font-sans">Available</span>
                    <strong className="text-emerald-700 font-bold">{monthlyOffSchedule?.totalAvailable || 0}d</strong>
                  </div>
                  <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl font-mono text-center">
                    <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-sans">Consumed</span>
                    <strong className="text-slate-700 font-bold">{monthlyOffSchedule?.totalConsumed || 0}d</strong>
                  </div>
                  <div className="px-3 py-1.5 bg-blue-600 text-white rounded-xl font-mono text-center shadow-xs">
                    <span className="text-[10px] text-blue-100 block uppercase tracking-wider font-sans">Selected</span>
                    <strong className="font-bold">{selectedMonthlyOffTokens.length}d</strong>
                  </div>
                </div>
              </div>

              {/* Monthly Entitlement Tokens Grid */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                  Select Entitlement Month(s) to Consume:
                </span>

                {!selectedEmployee ? (
                  <p className="text-xs text-slate-400 py-3 text-center italic">
                    Please select an employee in Step 1 to calculate the Monthly Off schedule.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
                    {monthlyOffSchedule?.tokens.map((tokInfo) => {
                      const isSelected = selectedMonthlyOffTokens.includes(tokInfo.token);
                      const isAvailable = tokInfo.state === 'EARNED_AVAILABLE';
                      const isConsumed = tokInfo.state === 'CONSUMED';

                      return (
                        <div
                          key={tokInfo.token}
                          onClick={() => {
                            if (isAvailable) toggleMonthlyOffToken(tokInfo.token);
                          }}
                          className={`p-3 rounded-xl border text-xs transition relative select-none ${
                            isAvailable
                              ? isSelected
                                ? 'bg-blue-600 text-white border-blue-600 shadow-xs cursor-pointer ring-2 ring-blue-400/40'
                                : 'bg-white hover:bg-blue-50/60 border-blue-200 text-slate-800 cursor-pointer'
                              : isConsumed
                              ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                              : 'bg-amber-50/50 border-amber-200 text-slate-400 cursor-not-allowed opacity-70'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1">
                            <div>
                              <span
                                className={`font-bold block text-xs leading-tight ${
                                  isSelected ? 'text-white' : 'text-slate-900'
                                }`}
                              >
                                {tokInfo.monthName}
                              </span>
                              <span
                                className={`text-[10px] font-mono block ${
                                  isSelected ? 'text-blue-100' : 'text-slate-400'
                                }`}
                              >
                                {tokInfo.token}
                              </span>
                            </div>

                            {isAvailable && (
                              <input
                                type="checkbox"
                                readOnly
                                checked={isSelected}
                                className="rounded text-blue-600 focus:ring-blue-500 w-4 h-4 mt-0.5 pointer-events-none"
                              />
                            )}
                          </div>

                          <div className="mt-2 pt-1.5 border-t border-slate-200/50 text-[10px]">
                            {isAvailable ? (
                              <span
                                className={`font-semibold inline-flex items-center gap-1 ${
                                  isSelected ? 'text-blue-100' : 'text-emerald-700'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {isSelected ? 'Selected' : 'Available'}
                              </span>
                            ) : isConsumed ? (
                              <span className="text-slate-500 block truncate" title={`Consumed in ${tokInfo.consumedInLeaveId || 'Leave'}`}>
                                Consumed ({tokInfo.consumedInLeaveId?.slice(0, 10) || 'Used'})
                              </span>
                            ) : (
                              <span
                                className="text-amber-800 block truncate font-medium"
                                title={tokInfo.lockReason || 'Locked month'}
                              >
                                {tokInfo.isFuture ? 'Future (Locked)' : 'Tenure Locked'}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Legacy Monthly Off Leaves (Preserved Untouched) */}
          {monthlyLeaves.filter((lt) => lt.leaveTypeId !== MONTHLY_OFF_LEAVE_TYPE_ID).length > 0 && (
            <div className="space-y-3 pt-3 border-t border-slate-200">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Legacy Monthly Off Leaves ({monthlyLeaves.filter((lt) => lt.leaveTypeId !== MONTHLY_OFF_LEAVE_TYPE_ID).length})
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Jan Off through Dec Off leave types preserved untouched for historical compatibility.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {monthlyLeaves
                  .filter((lt) => lt.leaveTypeId !== MONTHLY_OFF_LEAVE_TYPE_ID)
                  .map(renderLeaveTypeCard)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 4: GAZETTED HOLIDAYS */}
      {/* ========================================================================= */}
      {currentStep === 4 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-600" />
                Step 4 — Gazetted Public Holidays
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Annual system-entitlement-driven Gazetted public holidays ({getFinancialYearFromDate(leaveStartDate)}). Future holidays remain locked until the holiday date is reached.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Subtotal: {calculateSubtotal(gazettedLeaves)} Days
            </div>
          </div>

          {/* Unified System-Managed Gazetted Holidays Card */}
          <div className="p-4 bg-gradient-to-br from-indigo-50/80 via-white to-purple-50/50 border-2 border-indigo-200 rounded-2xl space-y-4 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-indigo-200/60 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-xs">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-900">Annual Gazetted Entitlements</h4>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-300">
                      System Managed
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    1 Day per Eligible Holiday Event • Tenure-validated • No advance consumption for future dates
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <div className="px-3 py-1.5 bg-white border border-indigo-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-sans">Earned</span>
                  <strong className="text-slate-800 font-bold">{gazettedSchedule?.totalEarned || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-white border border-emerald-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-emerald-600 block uppercase tracking-wider font-sans">Available</span>
                  <strong className="text-emerald-700 font-bold">{gazettedSchedule?.totalAvailable || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-slate-400 block uppercase tracking-wider font-sans">Consumed</span>
                  <strong className="text-slate-700 font-bold">{gazettedSchedule?.totalConsumed || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-indigo-600 text-white rounded-xl font-mono text-center shadow-xs">
                  <span className="text-[10px] text-indigo-100 block uppercase tracking-wider font-sans">Selected</span>
                  <strong className="font-bold">{selectedGazettedTokens.length}d</strong>
                </div>
              </div>
            </div>

            {/* Gazetted Entitlement Tokens Grid */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                Select Gazetted Holiday(s) to Consume:
              </span>

              {!selectedEmployee ? (
                <p className="text-xs text-slate-400 py-3 text-center italic">
                  Please select an employee in Step 1 to calculate Gazetted holiday entitlements.
                </p>
              ) : !gazettedSchedule || gazettedSchedule.entitlements.length === 0 ? (
                <p className="text-xs text-slate-400 py-3 text-center italic">
                  No Gazetted Leave Types configured in system.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                  {gazettedSchedule.entitlements.map((ent) => {
                    const isSelected = selectedGazettedTokens.includes(ent.token);
                    const isAvailable = ent.state === 'EARNED_AVAILABLE';
                    const isConsumed = ent.state === 'CONSUMED';
                    const lt = gazettedLeaves.find((l) => l.leaveTypeId === ent.leaveTypeId);

                    return (
                      <div
                        key={ent.token}
                        onClick={() => {
                          if (isAvailable && lt) toggleGazettedHoliday(lt, ent);
                        }}
                        className={`p-3.5 rounded-2xl border text-xs transition relative select-none ${
                          isAvailable
                            ? isSelected
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs cursor-pointer ring-2 ring-indigo-400/40'
                              : 'bg-white hover:bg-indigo-50/60 border-indigo-200 text-slate-800 cursor-pointer'
                            : isConsumed
                            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                            : 'bg-amber-50/60 border-amber-200 text-slate-400 cursor-not-allowed opacity-75'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0 flex-1">
                            <span
                              className={`font-bold block text-xs leading-tight truncate ${
                                isSelected ? 'text-white' : 'text-slate-900'
                              }`}
                              title={ent.leaveTypeName}
                            >
                              {ent.leaveTypeName}
                            </span>
                            <span
                              className={`text-[10px] font-mono block mt-0.5 ${
                                isSelected ? 'text-indigo-100' : 'text-slate-500'
                              }`}
                            >
                              Date: {formatDate(ent.eventDate)}
                            </span>
                          </div>

                          {isAvailable && (
                            <input
                              type="checkbox"
                              readOnly
                              checked={isSelected}
                              className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 mt-0.5 pointer-events-none shrink-0"
                            />
                          )}
                          {!isAvailable && ent.isFuture && (
                            <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                          )}
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-slate-200/50 text-[10px]">
                          {isAvailable ? (
                            <span
                              className={`font-semibold inline-flex items-center gap-1 ${
                                isSelected ? 'text-indigo-100' : 'text-emerald-700'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              {isSelected ? 'Selected (1 Day)' : 'Available (1 Day)'}
                            </span>
                          ) : isConsumed ? (
                            <span className="text-slate-500 block truncate" title={`Consumed in ${ent.consumedInLeaveId || 'Leave'}`}>
                              Consumed ({ent.consumedInLeaveId?.slice(0, 10) || 'Used'})
                            </span>
                          ) : (
                            <span
                              className="text-amber-800 block truncate font-medium"
                              title={ent.lockReason || 'Holiday Locked'}
                            >
                              {ent.isFuture ? 'Future (Locked)' : 'Tenure Ineligible'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 5: EID / ISLAMIC HOLIDAYS */}
      {/* ========================================================================= */}
      {currentStep === 5 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-600" />
                Step 5 — Eid & Islamic Holidays
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Religious festival days configured for {getFinancialYearFromDate(leaveStartDate)}.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-purple-700 bg-purple-50 px-3 py-1 rounded-xl border border-purple-200">
              Subtotal: {calculateSubtotal(eidLeaves)} Days
            </div>
          </div>

          {/* FY-Based Islamic Holiday Events Cards */}
          <div className="p-4 bg-gradient-to-br from-purple-50/80 via-white to-indigo-50/50 border-2 border-purple-200 rounded-2xl space-y-4 shadow-2xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-purple-200/60 pb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Company Islamic Holiday Entitlements</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  FY {getFinancialYearFromDate(leaveStartDate)} Company Allowed Days & Authoritative Gregorian Dates
                </p>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <div className="px-3 py-1.5 bg-white border border-purple-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-slate-400 block uppercase font-sans">Company Allowed</span>
                  <strong className="text-purple-800 font-bold">{islamicSchedule?.totalDeclared || 0}d</strong>
                </div>
                <div className="px-3 py-1.5 bg-white border border-emerald-200 rounded-xl font-mono text-center">
                  <span className="text-[10px] text-emerald-600 block uppercase font-sans">Available</span>
                  <strong className="text-emerald-700 font-bold">{islamicSchedule?.totalRemaining || 0}d</strong>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {!selectedEmployee ? (
                <p className="text-xs text-slate-400 py-3 text-center italic col-span-2">
                  Please select an employee in Step 1 to view Islamic Holiday entitlements.
                </p>
              ) : !islamicSchedule || islamicSchedule.events.length === 0 ? (
                <p className="text-xs text-slate-400 py-3 text-center italic col-span-2">
                  No Islamic Holiday Events configured for {getFinancialYearFromDate(leaveStartDate)}.
                </p>
              ) : (
                islamicSchedule.events.map((ev) => {
                  // Find corresponding leaveType if exists
                  const matchingLt = eidLeaves.find(
                    (l) => l.leaveTypeName.toLowerCase().includes(ev.eventName.toLowerCase()) || l.leaveTypeId.includes(ev.holidayKey)
                  ) || eidLeaves[0] || {
                    leaveTypeId: `LT-ISL-${ev.holidayKey}`,
                    leaveTypeName: ev.eventName,
                    category: 'Islamic Holidays',
                    quotaType: 'Standard',
                    maximumQuota: ev.declaredDays,
                    status: 'Active',
                    createdDate: '',
                    displayOrder: 1,
                  };

                  const ltId = matchingLt.leaveTypeId;
                  const currentAlloc = allocatedDays[ltId] !== undefined && allocatedDays[ltId] !== 0 ? allocatedDays[ltId] : '';
                  const assignedNum = allocatedDays[ltId] || 0;
                  const remainingAfter = Math.max(0, ev.remainingDays - assignedNum);

                  return (
                    <div
                      key={ev.eventId}
                      className={`p-4 rounded-2xl border transition space-y-2.5 ${
                        assignedNum > 0
                          ? 'bg-purple-50/90 border-purple-400 ring-2 ring-purple-300/40'
                          : 'bg-white border-purple-200/80 hover:border-purple-300'
                      }`}
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <span className="font-bold text-slate-900 text-xs block">{ev.eventName}</span>
                          <span className="text-[10px] text-purple-700 font-mono font-semibold">
                            Company Entitled: {ev.declaredDays} Day{ev.declaredDays === 1 ? '' : 's'}
                          </span>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold font-mono border ${
                          ev.remainingDays > 0 ? 'bg-purple-100 text-purple-800 border-purple-200' : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}>
                          Avail: {ev.remainingDays}d
                        </span>
                      </div>

                      {ev.eventDates && ev.eventDates.length > 0 && (
                        <div className="p-2 bg-slate-50 border border-slate-200/80 rounded-xl text-[10px] font-mono text-slate-600 flex justify-between items-center">
                          <span>Gregorian Dates:</span>
                          <span className="font-bold text-slate-800">
                            {ev.startDate} {ev.endDate && ev.endDate !== ev.startDate ? `→ ${ev.endDate}` : ''}
                          </span>
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-1 border-t border-purple-100">
                        <label className="text-xs font-bold text-slate-700 whitespace-nowrap">Assign Days:</label>
                        <input
                          type="number"
                          min={0}
                          max={ev.remainingDays}
                          value={currentAlloc}
                          placeholder={ev.remainingDays <= 0 ? '0 (Limit reached)' : '0'}
                          disabled={ev.remainingDays <= 0}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setAllocatedDays({ ...allocatedDays, [ltId]: 0 });
                              return;
                            }
                            let val = parseInt(raw, 10);
                            if (isNaN(val) || val < 0) val = 0;
                            if (val > ev.remainingDays) val = ev.remainingDays;
                            setAllocatedDays({ ...allocatedDays, [ltId]: val });
                          }}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-right text-purple-800 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 disabled:opacity-50 disabled:bg-slate-50"
                        />
                      </div>

                      <div className="flex justify-between items-center text-[10px] font-mono text-slate-500 pt-0.5">
                        <span>Used this FY: {ev.usedDays}d</span>
                        <span>Rem after allocation: <strong className="text-emerald-700 font-bold">{remainingAfter}d</strong></span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Any additional Islamic LeaveTypes configured in LeaveTypes table */}
          {eidLeaves.length > 0 && (
            <div className="space-y-3 pt-3 border-t border-slate-200">
              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Configured Islamic Leave Types ({eidLeaves.length})
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {eidLeaves.map(renderLeaveTypeCard)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 6: FINAL LEAVE ASSIGNMENT SUMMARY & CONFIRMATION */}
      {/* ========================================================================= */}
      {currentStep === 6 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
          <div className="border-b border-slate-200 pb-3 flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-emerald-600" />
                Step 6 — Final Leave Assignment Summary
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Review all allocations, calculated dates, and balance impacts before committing.
              </p>
            </div>
            <span className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Total Duration: {totalAssignedDays} Days
            </span>
          </div>

          {/* Overview Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-2 text-xs">
              <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">Employee Details</span>
              <div className="flex justify-between py-1 border-b border-slate-200/60">
                <span className="text-slate-500">Employee ID:</span>
                <span className="font-mono font-bold text-slate-900">{selectedEmployee?.employeeId}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200/60">
                <span className="text-slate-500">Employee Name:</span>
                <span className="font-bold text-slate-900">{selectedEmployee?.employeeName}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-200/60">
                <span className="text-slate-500">Assigned Farm:</span>
                <span className="text-slate-800">{selectedEmployee?.farm}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-500">Designation:</span>
                <span className="text-slate-800">{selectedEmployee?.designation}</span>
              </div>
            </div>

            <div className="p-4 bg-blue-50/50 border border-blue-200/70 rounded-2xl space-y-2 text-xs">
              <span className="text-[11px] font-bold text-blue-900 uppercase tracking-wider block">Leave Parameters</span>
              <div className="flex justify-between py-1 border-b border-blue-200/60">
                <span className="text-slate-600">Start Date:</span>
                <span className="font-mono font-bold text-slate-900">{formatDate(leaveStartDate)}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-blue-200/60">
                <span className="text-slate-600">Expected Return Date:</span>
                <span className="font-mono font-bold text-emerald-700">{formatDate(expectedReturnDate)}</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-600">Remarks:</span>
                <span className="text-slate-700 italic truncate max-w-[200px]">{remarks || '—'}</span>
              </div>
            </div>
          </div>

          {/* Allocation Table */}
          <div>
            <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block mb-2">
              Selected Leave Types & Quota Deduction Impact
            </span>
            <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Leave Type</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5 text-right">Previous Balance</th>
                    <th className="px-4 py-2.5 text-right text-blue-700">Assigned Days</th>
                    <th className="px-4 py-2.5 text-right text-emerald-700">Remaining After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-sans">
                  {Object.entries(allocatedDays)
                    .filter(([_, days]) => days > 0)
                    .map(([ltId, days]) => {
                      const lt = leaveTypes.find((l) => l.leaveTypeId === ltId);
                      const bal = employeeBalances[ltId];
                      const isUnlimited = lt?.quotaType === 'Unlimited';
                      const prevRemaining = isUnlimited ? 'Unlimited' : (bal ? bal.remaining : 0);
                      const newRemaining = isUnlimited ? 'Unlimited' : Math.max(0, (bal ? bal.remaining : 0) - days);

                      return (
                        <tr key={ltId} className="hover:bg-slate-50/80">
                          <td className="px-4 py-2 font-bold text-slate-900">{lt?.leaveTypeName || ltId}</td>
                          <td className="px-4 py-2 text-slate-500">{lt?.category}</td>
                          <td className="px-4 py-2 text-right font-mono text-slate-600">{prevRemaining}</td>
                          <td className="px-4 py-2 text-right font-mono font-bold text-blue-700">+{days}d</td>
                          <td className="px-4 py-2 text-right font-mono font-bold text-emerald-700">{newRemaining}</td>
                        </tr>
                      );
                    })}
                  {totalAssignedDays === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400 italic">
                        No leave days allocated. Please go back to step 2-5 to assign leave days.
                      </td>
                    </tr>
                  )}
                  {totalAssignedDays > 0 && (
                    <tr className="bg-slate-50/90 font-bold border-t border-slate-200">
                      <td colSpan={3} className="px-4 py-2.5 text-slate-900 uppercase text-[11px]">
                        Grand Total Leave Duration
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-sm text-blue-700">
                        {totalAssignedDays} Days
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-emerald-700">—</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Wizard Bottom Controls (Back & Next / Confirm) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
        <div>
          {currentStep > 1 && (
            <button
              type="button"
              onClick={handleBack}
              disabled={submitting}
              className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="text-right hidden sm:block">
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">Total Allocated</span>
            <span className="text-sm font-mono font-bold text-blue-600">{totalAssignedDays} Days</span>
          </div>

          {currentStep < 6 ? (
            <button
              type="button"
              onClick={handleNext}
              className="flex items-center gap-1.5 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
            >
              <span>Next Step</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || totalAssignedDays <= 0 || !selectedEmployee}
              onClick={handleConfirmAndAssign}
              className="flex items-center gap-2 px-7 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-xs rounded-xl shadow-sm transition cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{submitting ? 'Committing Leave...' : 'Confirm & Assign Leave'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
