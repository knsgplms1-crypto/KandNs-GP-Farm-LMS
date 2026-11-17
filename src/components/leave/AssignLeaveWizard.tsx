import React, { useState, useEffect } from 'react';
import {
  collection,
  getDocs,
  getDoc,
  doc,
  setDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
} from 'firebase/firestore';
import { auth, db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { hasSubModulePermission, isInActiveFarmScope } from '../../utils/permissionUtils';
import { queryByActiveFarmScope, resolveCanonicalFarmId, resolveEmployeeDocId } from '../../utils/farmQueryUtils';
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
  EmployeeQuotaSetup,
  EmployeeQuota,
  CarryForwardRecord,
  LeaveForfeitureRecord,
  LeaveEncashmentRecord,
  IslamicHolidayKey,
  DesignationMonthlyOffConfig,
} from '../../types';
import {
  getFinancialYearFromDate,
  getFinancialYearDateRange,
  calculateAuthoritativeLeaveUsage,
  syncAuthoritativeFirestoreLeaveData,
  isQuotaBasedLeaveType,
  getAuthoritativeLeaveStatus,
} from '../../utils/leaveCalculations';
import {
  calculateOverdueDays,
  getAuthoritativeDaysOnDuty,
  getAuthoritativeEmployeeCategory,
} from '../../utils/employeeStatusUtils';
import {
  calculateEmployeeServiceDays,
  calculateTotalService,
  checkLeaveServiceEligibility,
  validateLeaveAllocationsServiceEligibility,
} from '../../utils/serviceCalculator';
import {
  calculateEmployeeMonthlyOffTokens,
  getMultiFYMonthlyOffSchedule,
  getFinancialYearFromToken,
  getFinancialYearMonths,
  validateMonthlyOffTokensSelection,
  MonthlyOffScheduleResult,
  MonthlyOffTokenInfo,
  getMonthTokenDisplayName,
  getMonthlyOffDisplayName,
  isMonthlyOffLeaveType,
  isMonthlyOffCategory,
  getMonthlyOffMinimumServiceDays,
  getMonthTokenEndDate,
  getDesignationMonthlyOffAllowance,
  getMonthlyOffTokensForQuantity,
} from '../../utils/monthlyOffUtils';
import {
  calculateEmployeeIslamicSchedule,
  getPreviousFinancialYearId,
  IslamicEntitlementInfo,
  IslamicHolidaysScheduleResult,
  getSuggestedIslamicHolidayDate,
  HOLIDAY_KEY_DEFAULTS,
  ISLAMIC_HOLIDAY_KEYS,
  getPreviousAndCurrentHijriYears,
  getHijriYearNumber,
  getFinancialYearIdForHijriYear,
  getCanonicalIslamicHolidayKey,
  isIslamicCategory,
  isEidIslamicCategory,
  getIslamicEventToken,
  parseIslamicEventToken,
  isRecordMatchForIslamicEvent,
  getHijriYearFromRecord,
} from '../../utils/islamicLeaveUtils';
import { LeaveBreakdownTable } from '../LeaveBreakdownTable';
import {
  calculateEmployeeGazettedEntitlements,
  getMultiFYGazettedSchedule,
  validateGazettedEntitlementsSelection,
  getGazettedEntitlementToken,
  GazettedScheduleResult,
  GazettedEntitlementInfo,
  deriveGazettedEventDate,
  isGazettedCategory,
} from '../../utils/gazettedLeaveUtils';
import { MONTHLY_OFF_LEAVE_TYPE_ID } from '../../constants';
import {
  formatDate,
  calculateLeaveEndDate,
  formatDateToDDMonYYYY,
  parseDateToISO,
  findConflictingLeaveRecord,
  getActiveOrLatestScheduledLeaveEndDate,
  checkComprehensiveLeaveOverlap,
  formatPeriodDate,
  getNextCalendarDay,
  getPreviousCalendarDay,
  getRecordActualLeaveEndDate,
  calculateSmartDefaultLeaveStartDate,
} from '../../utils/dateUtils';
import { DateInput } from '../common/DateInput';
import { removeUndefinedFields } from '../../utils/formUtils';
import { withExponentialBackoff, logFirestoreError, OperationType } from '../../utils/firestoreUtils';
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
  X,
  Lock,
  Ticket,
  FileText,
  Printer,
  MoreVertical,
  Ban,
  Trash2,
  HelpCircle,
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
  preselectedEmployeeId?: string;
}

export const AssignLeaveWizard: React.FC<AssignLeaveWizardProps> = ({
  employees,
  farms,
  leaveTypes,
  allLeaveRecords,
  isPM,
  userFarmId,
  onSuccess,
  preselectedEmployeeId,
}) => {
  const { userProfile, selectedFarmId } = useAuth();
  const canAssignLeaves = hasSubModulePermission(userProfile, 'leaves', 'assign_leave', 'assign');

  // Wizard Step: 1 to 6
  const [currentStep, setCurrentStep] = useState<number>(1);

  // Smart auto-scroll refs and effect for Steps 3, 4, and 5 Section B
  const step3SectionBRef = React.useRef<HTMLDivElement>(null);
  const step4SectionBRef = React.useRef<HTMLDivElement>(null);
  const step5SectionBRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (currentStep === 3 || currentStep === 4 || currentStep === 5) {
      const timer = setTimeout(() => {
        const target =
          currentStep === 3
            ? step3SectionBRef.current
            : currentStep === 4
            ? step4SectionBRef.current
            : step5SectionBRef.current;
        if (target) {
          try {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          } catch {
            target.scrollIntoView();
          }
        }
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [currentStep]);

  // Form State (Preserved across all Back/Next transitions)
  const [selectedEmpId, setSelectedEmpId] = useState(preselectedEmployeeId || '');
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(() => {
    if (preselectedEmployeeId && employees.length > 0) {
      return employees.find((e) => e.employeeId === preselectedEmployeeId) || null;
    }
    return null;
  });

  const lastProcessedPreselectIdRef = React.useRef<string | undefined>(preselectedEmployeeId);

  useEffect(() => {
    if (preselectedEmployeeId && preselectedEmployeeId !== lastProcessedPreselectIdRef.current) {
      lastProcessedPreselectIdRef.current = preselectedEmployeeId;
      const emp = employees.find((e) => e.employeeId === preselectedEmployeeId);
      if (emp) {
        setSelectedEmpId(emp.employeeId);
        setSelectedEmployee(emp);
        setEmpSearchFilter(`${emp.employeeName} (${emp.employeeId})`);
        setStepError(null);
      }
    } else if (preselectedEmployeeId && employees.length > 0 && (!selectedEmpId || !selectedEmployee)) {
      const emp = employees.find((e) => e.employeeId === preselectedEmployeeId);
      if (emp) {
        lastProcessedPreselectIdRef.current = preselectedEmployeeId;
        setSelectedEmpId(emp.employeeId);
        setSelectedEmployee(emp);
        setEmpSearchFilter(`${emp.employeeName} (${emp.employeeId})`);
        setStepError(null);
      }
    }
  }, [preselectedEmployeeId, employees, selectedEmpId, selectedEmployee]);
  const [employeeBalances, setEmployeeBalances] = useState<{ [ltId: string]: LeaveBalance }>({});
  const [leaveStartDate, setLeaveStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [remarks, setRemarks] = useState('');
  const [allocatedDays, setAllocatedDays] = useState<{ [ltId: string]: number }>({});
  const [editingAllocatedDays, setEditingAllocatedDays] = useState<Record<string, string>>({});
  const [selectedMonthlyOffTokens, setSelectedMonthlyOffTokens] = useState<string[]>([]);
  const [selectedGazettedTokens, setSelectedGazettedTokens] = useState<string[]>([]);
  const [employeeExtensions, setEmployeeExtensions] = useState<LeaveExtension[]>([]);
  const [employeeClosures, setEmployeeClosures] = useState<LeaveClosure[]>([]);
  const [holidayEvents, setHolidayEvents] = useState<any[]>([]);
  const [islamicHolidayEvents, setIslamicHolidayEvents] = useState<IslamicHolidayEvent[]>([]);
  const [lastReturnFromLastLeaveDate, setLastReturnFromLastLeaveDate] = useState('');
  const [employeeTransactions, setEmployeeTransactions] = useState<any[]>([]);

  // Authoritative Forfeitures & 3-dot actions menu state
  const [employeeForfeitures, setEmployeeForfeitures] = useState<Record<string, LeaveForfeitureRecord>>({});
  const [activeMenuToken, setActiveMenuToken] = useState<string | null>(null);
  const [forfeitTarget, setForfeitTarget] = useState<{
    category: 'Card Leaves' | 'Monthly Off Leaves' | 'Gazetted Leaves' | 'Islamic Holidays';
    opportunityId: string;
    leaveTypeName: string;
    leaveTypeId?: string;
    financialYearId: string;
    eventDateOrMonth?: string;
  } | null>(null);
  const [unforfeitTarget, setUnforfeitTarget] = useState<{
    opportunityId: string;
    category: string;
    leaveTypeName: string;
    financialYearId: string;
    leaveTypeId?: string;
    extraEventId?: string;
    holidayKey?: string;
    hNum?: number;
  } | null>(null);
  const [forfeiting, setForfeiting] = useState(false);
  const [unforfeiting, setUnforfeiting] = useState(false);
  const [stepSuccess, setStepSuccess] = useState<string | null>(null);

  // Authoritative Annual Leave Encashment state
  const [employeeEncashments, setEmployeeEncashments] = useState<Record<string, LeaveEncashmentRecord>>({});

  // Designation-Based Monthly Off Configuration
  const [designationMonthlyOffConfigs, setDesignationMonthlyOffConfigs] = useState<DesignationMonthlyOffConfig[]>([]);

  // Independent Islamic Holiday requested day-count state per opportunity
  const [islamicDayCounts, setIslamicDayCounts] = useState<Record<string, number>>({});

  // Input string state and validation error state for Monthly Off Assign textboxes
  const [moInputValues, setMoInputValues] = useState<Record<string, string>>({});
  const [moInputErrors, setMoInputErrors] = useState<Record<string, string>>({});

  // Close 3-dot dropdown menu on outside click
  useEffect(() => {
    const handleOutsideClick = () => {
      setActiveMenuToken(null);
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, []);

  // Handle permanent, manual forfeiture of a leave opportunity
  const handleConfirmForfeit = async (reason?: string) => {
    if (!selectedEmployee || !forfeitTarget) return;
    if (!canAssignLeaves || !isInActiveFarmScope(userProfile, selectedFarmId, selectedEmployee.farm)) {
      setStepError('Access denied: you do not have permission or farm access to modify leave opportunities for this employee.');
      return;
    }
    setForfeiting(true);
    setStepError(null);
    setStepSuccess(null);
    try {
      const docId = `${selectedEmployee.employeeId}_${forfeitTarget.opportunityId}`;
      const rec: LeaveForfeitureRecord = {
        id: docId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: selectedEmployee.farm || userFarmId || '',
        opportunityId: forfeitTarget.opportunityId,
        category: forfeitTarget.category as any,
        financialYearId: forfeitTarget.financialYearId,
        leaveTypeId: forfeitTarget.leaveTypeId || '',
        leaveTypeName: forfeitTarget.leaveTypeName,
        eventDateOrMonth: forfeitTarget.eventDateOrMonth || '',
        forfeitedDate: new Date().toISOString(),
        forfeitedBy: userProfile?.email || 'Authorized User',
        status: 'Forfeited',
        remarks: reason || 'Manual administrative permanent forfeiture',
      };
      await setDoc(doc(db, 'LeaveForfeitures', docId), removeUndefinedFields(rec));

      setEmployeeForfeitures((prev) => ({
        ...prev,
        [forfeitTarget.opportunityId]: rec,
        [docId]: rec,
      }));

      // Deselect immediately if currently selected (all tokens for the forfeited month)
      if (forfeitTarget.category === 'Monthly Off Leaves') {
        setSelectedMonthlyOffTokens((prev) => {
          const baseMonth = forfeitTarget.opportunityId.replace(/^CF_/, '').split('_')[0];
          const next = prev.filter(
            (t) => t !== forfeitTarget.opportunityId && !t.replace(/^CF_/, '').startsWith(`${baseMonth}_`)
          );
          setAllocatedDays((ad) => ({ ...ad, [MONTHLY_OFF_LEAVE_TYPE_ID]: next.length }));
          return next;
        });
      } else if (forfeitTarget.category === 'Gazetted Leaves') {
        setSelectedGazettedTokens((prev) => {
          const next = prev.filter((t) => t !== forfeitTarget.opportunityId);
          if (forfeitTarget.leaveTypeId) {
            const count = next.filter((tok) => {
              const e = gazettedSchedule?.entitlements.find((x) => x.token === tok);
              return e ? e.leaveTypeId === forfeitTarget.leaveTypeId : tok.includes(forfeitTarget.leaveTypeId!);
            }).length;
            setAllocatedDays((ad) => ({ ...ad, [forfeitTarget.leaveTypeId!]: count }));
          }
          return next;
        });
      } else if (forfeitTarget.category === 'Islamic Holidays') {
        const key = forfeitTarget.opportunityId;
        setAllocatedDays((ad) => {
          const copy = { ...ad };
          delete copy[key];
          return copy;
        });
        setIslamicDayCounts((idc) => {
          const copy = { ...idc };
          delete copy[key];
          return copy;
        });
      }

      const successMsg = `Leave opportunity "${forfeitTarget.leaveTypeName}" successfully forfeited.`;
      setStepSuccess(successMsg);
      if (onSuccess) {
        onSuccess(successMsg);
      }
      setForfeitTarget(null);
    } catch (err: any) {
      console.error('Error recording forfeiture:', err);
      setStepError(`Failed to forfeit opportunity: ${err.message || 'Unknown error'}`);
    } finally {
      setForfeiting(false);
    }
  };

  // Handle un-forfeit / restoring a forfeited leave opportunity (Steps 3, 4, 5)
  // Note: handleUnforfeit(lt.leaveTypeId, 'Card Leaves') was replaced with Annual Leave Encashment for Step 2 Card Leaves
  const handleUnforfeit = async (
    targetId?: string,
    category?: string,
    name?: string,
    fy?: string,
    leaveTypeId?: string,
    extraEventId?: string,
    holidayKey?: string,
    hNum?: number
  ) => {
    if (!selectedEmployee || !targetId) {
      setStepError('Cannot un-forfeit: missing employee or opportunity reference.');
      return;
    }
    if (!canAssignLeaves || !isInActiveFarmScope(userProfile, selectedFarmId, selectedEmployee.farm)) {
      setStepError('Access denied: you do not have permission or farm access to restore leave opportunities for this employee.');
      return;
    }
    if (unforfeiting || forfeiting) return;

    setUnforfeiting(true);
    setStepError(null);
    setStepSuccess(null);

    const docId = `${selectedEmployee.employeeId}_${targetId}`;
    try {
      const existingRec = employeeForfeitures[targetId] || (leaveTypeId ? employeeForfeitures[leaveTypeId] : undefined);
      const knownDocId = existingRec?.id;

      // Collect all candidate document IDs in Firestore
      const candidateDocIds = new Set<string>();
      candidateDocIds.add(docId);
      candidateDocIds.add(targetId);
      if (knownDocId) candidateDocIds.add(knownDocId);
      if (extraEventId) {
        candidateDocIds.add(`${selectedEmployee.employeeId}_${extraEventId}`);
        candidateDocIds.add(extraEventId);
      }
      if (leaveTypeId && leaveTypeId !== targetId) {
        candidateDocIds.add(`${selectedEmployee.employeeId}_${leaveTypeId}`);
      }

      for (const cDocId of candidateDocIds) {
        try {
          const ref = doc(db, 'LeaveForfeitures', cDocId);
          await withExponentialBackoff(() => deleteDoc(ref));
        } catch {
          // ignore if document does not exist
        }
      }

      // If Islamic Holidays, also query Firestore collection to delete any lingering forfeiture record for this employee and holiday
      if (category === 'Islamic Holidays') {
        try {
          const q = query(
            collection(db, 'LeaveForfeitures'),
            where('employeeId', '==', selectedEmployee.employeeId),
            where('category', '==', 'Islamic Holidays')
          );
          const snap = await getDocs(q);
          for (const d of snap.docs) {
            const data = d.data() as LeaveForfeitureRecord;
            const dFY = String(data.financialYearId || '');
            const dHNum = getHijriYearNumber(dFY) || parseInt(dFY.replace(/[^0-9]/g, ''), 10);
            const matchHNum = hNum ? dHNum === hNum : (fy ? dFY === fy : true);
            const matchTarget =
              data.opportunityId === targetId ||
              data.opportunityId === extraEventId ||
              d.id === docId ||
              (holidayKey && (data.opportunityId?.includes(holidayKey) || data.leaveTypeName?.includes(holidayKey)));

            if (matchHNum && matchTarget) {
              await withExponentialBackoff(() => deleteDoc(d.ref));
            }
          }
        } catch (err) {
          console.warn('Error querying Firestore for Islamic forfeiture cleanup:', err);
        }
      }

      // Immediately update local state so card becomes selectable without requiring page refresh
      setEmployeeForfeitures((prev) => {
        const next = { ...prev };
        for (const cDocId of candidateDocIds) {
          delete next[cDocId];
        }
        delete next[targetId];
        delete next[docId];
        if (knownDocId) delete next[knownDocId];
        if (extraEventId) {
          delete next[extraEventId];
          delete next[`${selectedEmployee.employeeId}_${extraEventId}`];
        }
        if (leaveTypeId) {
          delete next[leaveTypeId];
          delete next[`${selectedEmployee.employeeId}_${leaveTypeId}`];
        }

        // For Islamic Holidays, also purge all keys related to this specific Hijri Year and holidayKey
        if (category === 'Islamic Holidays') {
          Object.keys(next).forEach((k) => {
            const rec = next[k];
            if (rec && rec.category === 'Islamic Holidays') {
              const rFY = String(rec.financialYearId || '');
              const rHNum = getHijriYearNumber(rFY) || parseInt(rFY.replace(/[^0-9]/g, ''), 10);
              const matchHNum = hNum ? rHNum === hNum : (fy ? rFY === fy : true);
              const matchTarget =
                rec.opportunityId === targetId ||
                rec.opportunityId === extraEventId ||
                rec.id === docId ||
                (holidayKey && (rec.opportunityId?.includes(holidayKey) || rec.leaveTypeName?.includes(holidayKey)));
              if (matchHNum && matchTarget) {
                delete next[k];
              }
            }
          });
        }

        return next;
      });

      const displayName = name || targetId;
      const successMsg = `Leave opportunity "${displayName}" successfully un-forfeited! It is now restored and available for assignment.`;
      setStepSuccess(successMsg);
      if (onSuccess) {
        onSuccess(successMsg);
      }
    } catch (err: any) {
      console.error('Error removing forfeiture:', err);
      setStepError(`Failed to un-forfeit opportunity: ${err.message || 'Unknown error'}`);
    } finally {
      setUnforfeiting(false);
    }
  };




  // Employee search filter & autocomplete inside Step 1
  const [empSearchFilter, setEmpSearchFilter] = useState(() =>
    selectedEmployee ? `${selectedEmployee.employeeName} (${selectedEmployee.employeeId})` : preselectedEmployeeId || ''
  );
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchContainerRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const suggestionListRef = React.useRef<HTMLUListElement>(null);

  // Clear selected employee if active farm switches away from that employee's farm
  useEffect(() => {
    if (selectedEmployee && userProfile && !isInActiveFarmScope(userProfile, selectedFarmId, selectedEmployee.farm)) {
      setSelectedEmpId('');
      setSelectedEmployee(null);
      setEmpSearchFilter('');
      setCurrentStep(1);
    }
  }, [selectedFarmId, selectedEmployee, userProfile]);

  // Close suggestions panel on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setIsSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Ensure highlighted suggestion scrolls into view during keyboard navigation
  useEffect(() => {
    if (highlightedIndex >= 0 && suggestionListRef.current) {
      const items = suggestionListRef.current.querySelectorAll('li');
      if (items[highlightedIndex]) {
        items[highlightedIndex].scrollIntoView({ block: 'nearest' });
      }
    }
  }, [highlightedIndex]);

  // Handle employee selection from suggestions
  const handleSelectEmployee = (emp: Employee) => {
    setSelectedEmpId(emp.employeeId);
    setSelectedEmployee(emp);
    setEmpSearchFilter(`${emp.employeeName} (${emp.employeeId})`);
    setIsSuggestionsOpen(false);
    setHighlightedIndex(-1);
    setStepError(null);
    setPendingClosureError(null);
  };

  // Handle clearing selected employee & search query
  const handleClearEmployee = () => {
    setSelectedEmpId('');
    setSelectedEmployee(null);
    setEmpSearchFilter('');
    setIsSuggestionsOpen(false);
    setHighlightedIndex(-1);
    setStepError(null);
    setPendingClosureError(null);
    searchInputRef.current?.focus();
  };

  // Keyboard navigation for suggestions
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isSuggestionsOpen || matchingEmployees.length === 0) {
      if (e.key === 'ArrowDown' && empSearchFilter.trim().length > 0) {
        setIsSuggestionsOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < matchingEmployees.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : matchingEmployees.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < matchingEmployees.length) {
        handleSelectEmployee(matchingEmployees[highlightedIndex]);
      } else if (matchingEmployees.length === 1) {
        handleSelectEmployee(matchingEmployees[0]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsSuggestionsOpen(false);
      setHighlightedIndex(-1);
    }
  };

  // Validation / Submission state
  const [submitting, setSubmitting] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);
  const [verifyingClosures, setVerifyingClosures] = useState(false);
  const [pendingClosureError, setPendingClosureError] = useState<{
    title: string;
    message: string;
    records: Array<{
      leaveId: string;
      leaveStartDate: string;
      leaveEndDate?: string;
      expectedReturnDate: string;
      status: string;
    }>;
  } | null>(null);

  // Fetch holiday events and designation monthly off configs on mount
  useEffect(() => {
    getDocs(collection(db, 'GazettedHolidayEvents'))
      .then((snap) => setHolidayEvents(snap.docs.map((d) => d.data())))
      .catch((err) => console.warn('Could not load gazetted holiday events:', err));

    getDocs(collection(db, 'IslamicHolidayEvents'))
      .then((snap) => setIslamicHolidayEvents(snap.docs.map((d) => d.data() as IslamicHolidayEvent)))
      .catch((err) => console.warn('Could not load islamic holiday events:', err));

    getDocs(collection(db, 'DesignationMonthlyOffConfigs'))
      .then((snap) =>
        setDesignationMonthlyOffConfigs(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as DesignationMonthlyOffConfig))
        )
      )
      .catch((err) => console.warn('Could not load designation monthly off configs:', err));
  }, []);

  // Quota Setup & FY Quotas for selected employee
  const [employeeQuotaSetup, setEmployeeQuotaSetup] = useState<EmployeeQuotaSetup | null>(null);
  const [employeeFYQuotas, setEmployeeFYQuotas] = useState<{ [ltId: string]: EmployeeQuota }>({});
  const [employeeCarryForwardRecords, setEmployeeCarryForwardRecords] = useState<CarryForwardRecord[]>([]);
  const [quotaSetupChecked, setQuotaSetupChecked] = useState(false);

  // Dynamic Current Financial Year derived from today's date (for Step 1 minimum date boundary)
  const todayDateStr = React.useMemo(() => new Date().toISOString().split('T')[0], []);
  const currentFYId = React.useMemo(() => getFinancialYearFromDate(todayDateStr), [todayDateStr]);
  const { startDate: currentFYStartDate } = React.useMemo(() => getFinancialYearDateRange(currentFYId), [currentFYId]);

  // Target Financial Year and Previous Financial Year derived directly from the selected Leave Start Date
  const targetFYId = React.useMemo(
    () => getFinancialYearFromDate(leaveStartDate || todayDateStr),
    [leaveStartDate, todayDateStr]
  );
  const prevFYId = React.useMemo(() => getPreviousFinancialYearId(targetFYId), [targetFYId]);
  const { prevHijriYear, curHijriYear, prevHijriNum, curHijriNum } = React.useMemo(
    () => getPreviousAndCurrentHijriYears(),
    []
  );

  // When Leave Start Date changes, clear stale selection data but preserve Step 5 Islamic Holiday selections
  const prevLeaveStartDateRef = React.useRef(leaveStartDate);
  useEffect(() => {
    if (prevLeaveStartDateRef.current !== leaveStartDate) {
      prevLeaveStartDateRef.current = leaveStartDate;
      setSelectedMonthlyOffTokens([]);
      setSelectedGazettedTokens([]);
      setMoInputValues({});
      setMoInputErrors({});
      setAllocatedDays((prev) => {
        const next: Record<string, number> = {};
        Object.entries(prev).forEach(([k, v]) => {
          if (isIslamicAllocationKey(k)) {
            next[k] = v;
          }
        });
        return next;
      });
      setEditingAllocatedDays({});
      setStepError(null);
      setPendingClosureError(null);
    }
  }, [leaveStartDate]);

  // Fetch balances, quota setup, and history docs for current financial year when selected employee changes
  const prevSelectedEmpIdRef = React.useRef(selectedEmpId);
  const prevTargetFYIdRef = React.useRef(targetFYId);

  useEffect(() => {
    let isCancelled = false;
    const empChanged = prevSelectedEmpIdRef.current !== selectedEmpId;
    const fyChanged = prevTargetFYIdRef.current !== targetFYId;

    if (empChanged || fyChanged) {
      prevSelectedEmpIdRef.current = selectedEmpId;
      prevTargetFYIdRef.current = targetFYId;
      setSelectedMonthlyOffTokens([]);
      setSelectedGazettedTokens([]);
      setMoInputValues({});
      setMoInputErrors({});
      if (empChanged) {
        setAllocatedDays({});
        setEditingAllocatedDays({});
        setIslamicDayCounts({});
      } else {
        // Step 1 date change only: preserve Step 5 Islamic Holiday selections
        setAllocatedDays((prev) => {
          const next: Record<string, number> = {};
          Object.entries(prev).forEach(([k, v]) => {
            if (isIslamicAllocationKey(k)) {
              next[k] = v;
            }
          });
          return next;
        });
        setEditingAllocatedDays({});
      }
      setStepError(null);
      setPendingClosureError(null);
    }

    if (!selectedEmpId) {
      setSelectedEmployee(null);
      setEmployeeBalances({});
      setSelectedMonthlyOffTokens([]);
      setSelectedGazettedTokens([]);
      setMoInputValues({});
      setMoInputErrors({});
      setEmployeeExtensions([]);
      setEmployeeClosures([]);
      setEmployeeQuotaSetup(null);
      setEmployeeFYQuotas({});
      setEmployeeCarryForwardRecords([]);
      setEmployeeForfeitures({});
      setEmployeeEncashments({});
      setQuotaSetupChecked(false);
      setLastReturnFromLastLeaveDate('');
      setEmployeeTransactions([]);
      setAllocatedDays({});
      setEditingAllocatedDays({});
      setIslamicDayCounts({});
      setStepError(null);
      return () => {
        isCancelled = true;
      };
    }


    const emp = employees.find((e) => e.employeeId === selectedEmpId);
    setSelectedEmployee(emp || null);
    setSelectedMonthlyOffTokens([]);
    setSelectedGazettedTokens([]);
    setMoInputValues({});
    setMoInputErrors({});

    if (emp) {
      const setupDocId = `${emp.employeeId}_${targetFYId}`;
      const handleDependencyError = (colName: string, err: any, isCritical: boolean) => {
        if (isCancelled) return;
        logFirestoreError(err, OperationType.GET, `${colName}/${emp.employeeId}`, auth.currentUser);
        if (isCritical) {
          setStepError(
            `Unable to load required ${colName} data (${err?.code || 'error'}: ${err?.message || 'Permission or network failure'}). Leave balance calculation cannot proceed safely.`
          );
        }
      };

      // 1. Fetch EmployeeQuotaSetup for the target FY
      getDoc(doc(db, 'EmployeeQuotaSetups', setupDocId))
        .then((snap) => {
          if (isCancelled) return;
          if (snap.exists()) {
            setEmployeeQuotaSetup(snap.data() as EmployeeQuotaSetup);
          } else {
            setEmployeeQuotaSetup(null);
          }
          setQuotaSetupChecked(true);
        })
        .catch((err) => {
          if (isCancelled) return;
          setEmployeeQuotaSetup(null);
          setQuotaSetupChecked(true);
          handleDependencyError('EmployeeQuotaSetups', err, true);
        });

      // 2. Fetch EmployeeQuotas for the target FY
      getDocs(
        query(
          collection(db, 'EmployeeQuotas'),
          where('employeeId', '==', emp.employeeId),
          where('financialYearId', '==', targetFYId)
        )
      )
        .then((qSnap) => {
          if (isCancelled) return;
          const qMap: { [ltId: string]: EmployeeQuota } = {};
          qSnap.docs.forEach((d) => {
            const q = d.data() as EmployeeQuota;
            qMap[q.leaveTypeId] = q;
          });
          setEmployeeFYQuotas(qMap);
        })
        .catch((err) => {
          if (!isCancelled) setEmployeeFYQuotas({});
          handleDependencyError('EmployeeQuotas', err, true);
        });

      // 2b. Fetch CarryForwardRecords for this employee
      getDocs(
        query(
          collection(db, 'CarryForwardRecords'),
          where('employeeId', '==', emp.employeeId)
        )
      )
        .then((cfSnap) => {
          if (isCancelled) return;
          const allCf = cfSnap.docs.map((d) => d.data() as CarryForwardRecord);
          const relevant = allCf.filter(
            (r) =>
              (r.newFinancialYearId === targetFYId ||
               r.previousFinancialYearId === prevFYId ||
               !r.newFinancialYearId) &&
              (!r.status || r.status === 'Completed' || String(r.status).toLowerCase() === 'completed')
          );
          setEmployeeCarryForwardRecords(relevant);
        })
        .catch((err) => {
          if (!isCancelled) setEmployeeCarryForwardRecords([]);
          handleDependencyError('CarryForwardRecords', err, true);
        });

      // 3. Fallback / supplementary LeaveBalances
      getDocs(query(collection(db, 'LeaveBalances'), where('employeeId', '==', emp.employeeId)))
        .then((snap) => {
          if (isCancelled) return;
          const map: { [ltId: string]: LeaveBalance } = {};
          snap.docs.forEach((d) => {
            const bal = d.data() as LeaveBalance;
            map[bal.leaveTypeId] = bal;
          });
          setEmployeeBalances(map);
        })
        .catch((err) => {
          if (!isCancelled) setEmployeeBalances({});
          handleDependencyError('LeaveBalances', err, false);
        });

      getDocs(query(collection(db, 'LeaveExtensions'), where('employeeId', '==', emp.employeeId)))
        .then((snap) => {
          if (!isCancelled) setEmployeeExtensions(snap.docs.map((d) => d.data() as LeaveExtension));
        })
        .catch((err) => {
          if (!isCancelled) setEmployeeExtensions([]);
          handleDependencyError('LeaveExtensions', err, true);
        });

      getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', emp.employeeId)))
        .then((snap) => {
          if (!isCancelled) setEmployeeClosures(snap.docs.map((d) => d.data() as LeaveClosure));
        })
        .catch((err) => {
          if (!isCancelled) setEmployeeClosures([]);
          handleDependencyError('LeaveClosures', err, true);
        });

      // 4. Authoritative LeaveForfeitures for this employee (optional)
      getDocs(query(collection(db, 'LeaveForfeitures'), where('employeeId', '==', emp.employeeId)))
        .then((fSnap) => {
          if (isCancelled) return;
          const fMap: Record<string, LeaveForfeitureRecord> = {};
          fSnap.docs.forEach((d) => {
            const f = d.data() as LeaveForfeitureRecord;
            if (f.opportunityId) fMap[f.opportunityId] = f;
            if (f.id) fMap[f.id] = f;
          });
          setEmployeeForfeitures(fMap);
        })
        .catch((err) => {
          if (!isCancelled) setEmployeeForfeitures({});
          handleDependencyError('LeaveForfeitures', err, false);
        });

      // 4b. Authoritative LeaveEncashments for this employee (mandatory for accurate AL balance)
      getDocs(query(collection(db, 'LeaveEncashments'), where('employeeId', '==', emp.employeeId)))
        .then((encSnap) => {
          if (isCancelled) return;
          const encMap: Record<string, LeaveEncashmentRecord> = {};
          encSnap.docs.forEach((d) => {
            const enc = d.data() as LeaveEncashmentRecord;
            if (enc.id) encMap[enc.id] = enc;
            if (enc.financialYearId) encMap[enc.financialYearId] = enc;
            const key = `${enc.financialYearId}_${enc.leaveTypeId}`;
            encMap[key] = enc;
            if (enc.employeeId && enc.financialYearId) {
              encMap[`${enc.employeeId}_${enc.financialYearId}`] = enc;
            }
          });
          setEmployeeEncashments(encMap);
        })
        .catch((err) => {
          if (!isCancelled) setEmployeeEncashments({});
          handleDependencyError('LeaveEncashments', err, true);
        });

      // 5. Authoritative completed / historical leave transactions (optional fallback ledger)
      getDocs(query(collection(db, 'LeavesTransactions'), where('employeeId', '==', emp.employeeId)))
        .then((tSnap) => {
          if (isCancelled) return;
          const txns = tSnap.docs.map((d) => d.data());
          if (txns.length > 0) {
            setEmployeeTransactions(txns);
          } else {
            getDocs(query(collection(db, 'LeaveTransactions'), where('employeeId', '==', emp.employeeId)))
              .then((altSnap) => {
                if (!isCancelled) setEmployeeTransactions(altSnap.docs.map((d) => d.data()));
              })
              .catch((err) => {
                if (!isCancelled) setEmployeeTransactions([]);
                handleDependencyError('LeaveTransactions', err, false);
              });
          }
        })
        .catch((err) => {
          if (!isCancelled) setEmployeeTransactions([]);
          handleDependencyError('LeavesTransactions', err, false);
        });
    }

    return () => {
      isCancelled = true;
    };
  }, [selectedEmpId, employees, targetFYId, prevFYId]);

  // Authoritative dynamic Monthly Off schedule for selected employee across Previous FY and Current FY
  const monthlyOffSchedule: MonthlyOffScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    const moMinService = getMonthlyOffMinimumServiceDays(leaveTypes);
    const targetFY = targetFYId;
    const prevFY = prevFYId;
    return getMultiFYMonthlyOffSchedule({
      employee: selectedEmployee,
      financialYearIds: [prevFY, targetFY],
      monthlyLeaveTypes: leaveTypes.filter(isMonthlyOffLeaveType),
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
      minimumServiceDays: moMinService,
      referenceDate: leaveStartDate,
      carryForwardRecords: employeeCarryForwardRecords,
      employeeQuotas: Object.values(employeeFYQuotas),
      designationMonthlyOffConfigs,
      forfeitureRecords: Object.values(employeeForfeitures),
    });
  }, [
    selectedEmployee,
    targetFYId,
    prevFYId,
    leaveStartDate,
    allLeaveRecords,
    employeeExtensions,
    employeeClosures,
    leaveTypes,
    employeeCarryForwardRecords,
    employeeFYQuotas,
    designationMonthlyOffConfigs,
    employeeForfeitures,
  ]);

  // Authoritative dynamic Gazetted Holidays schedule for selected employee across Previous FY and Current FY
  const gazettedSchedule: GazettedScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    const targetFY = targetFYId;
    const prevFY = prevFYId;
    const gazettedTypes = leaveTypes.filter((lt) => {
      const c = (lt.category || '').toLowerCase();
      return c.includes('gazetted') || c === 'gazetted leaves';
    });
    return getMultiFYGazettedSchedule({
      employee: selectedEmployee,
      financialYearIds: [prevFY, targetFY],
      gazettedLeaveTypes: gazettedTypes,
      holidayEvents,
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
      referenceDate: leaveStartDate,
      carryForwardRecords: employeeCarryForwardRecords,
      employeeQuotas: Object.values(employeeFYQuotas),
    });
  }, [
    selectedEmployee,
    targetFYId,
    prevFYId,
    leaveStartDate,
    leaveTypes,
    holidayEvents,
    allLeaveRecords,
    employeeExtensions,
    employeeClosures,
    employeeCarryForwardRecords,
    employeeFYQuotas,
  ]);

  // Authoritative balance calculation for card/standard leaves
  const getCardLeaveRemainingBalance = (lt?: LeaveType): number => {
    if (!lt) return 0;
    const isUnlimited = lt.quotaType === 'Unlimited';
    if (isUnlimited) return 999999;

    const quotaDoc = employeeFYQuotas[lt.leaveTypeId];
    const setupQuota = employeeQuotaSetup?.basicQuotas?.[lt.leaveTypeId];
    const bal = employeeBalances[lt.leaveTypeId];

    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFYId);

    const usage = selectedEmployee
      ? calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: targetFYId,
          fyStartDate: fyStart,
          fyEndDate: fyEnd,
          leaveRecords: allLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
        })
      : { netUsedDays: 0 };

    const hasConfig = quotaDoc !== undefined || setupQuota !== undefined;
    const totalEffectiveQuota = quotaDoc
      ? (quotaDoc.revisedQuota || quotaDoc.originalQuota || 0) + (quotaDoc.carryForward || 0)
      : setupQuota !== undefined
      ? setupQuota
      : bal?.totalQuota ?? 0;

    const isAL =
      (lt.leaveCode || '').toUpperCase() === 'AL' ||
      (lt.leaveTypeName || '').toLowerCase().includes('annual') ||
      lt.leaveTypeId === 'LT-001';

    let encashedDays = 0;
    if (isAL && selectedEmployee) {
      const encRec =
        employeeEncashments[targetFYId] ||
        employeeEncashments[`${selectedEmployee.employeeId}_${targetFYId}`] ||
        employeeEncashments[`${targetFYId}_${lt.leaveTypeId}`] ||
        employeeEncashments[`${selectedEmployee.employeeId}_${targetFYId}_${lt.leaveTypeId}`];
      encashedDays = quotaDoc?.encashed ?? encRec?.encashedDays ?? encRec?.annualLeaveEncash ?? 0;
    }

    const usedDays = hasConfig ? usage.netUsedDays : (bal ? bal.used : 0);
    return hasConfig
      ? Math.max(0, totalEffectiveQuota - usedDays - (isAL ? encashedDays : 0))
      : bal
      ? Math.max(0, (bal.remaining ?? 0) - (isAL ? encashedDays : 0))
      : 0;
  };


  // Dynamic Categorization of Leave Types
  const isCardCategory = (lt?: LeaveType | null) => {
    if (!lt) return false;
    const c = (lt.category || '').toLowerCase();
    return c.includes('card');
  };
  const isMonthlyCategory = (lt?: LeaveType | null) => {
    if (!lt) return false;
    return isMonthlyOffLeaveType(lt) || isMonthlyOffCategory(lt.category);
  };
  const isEidIslamicCategoryLocal = (lt?: LeaveType | null) => {
    if (!lt) return false;
    return isEidIslamicCategory(lt.category) || isEidIslamicCategory(lt);
  };

  const cardLeaves = leaveTypes.filter(isCardCategory);
  const monthlyLeaves = leaveTypes.filter(isMonthlyCategory);
  const gazettedLeaves = leaveTypes.filter((lt) => isGazettedCategory(lt));

  // Authoritative dynamic list of eligible Islamic Leave Types from Leave Type Management
  const eligibleIslamicLeaveTypes = React.useMemo(() => {
    const map = new Map<string, LeaveType>();
    (leaveTypes || []).forEach((lt) => {
      if (lt && lt.status === 'Active' && isEidIslamicCategory(lt)) {
        if (!map.has(lt.leaveTypeId)) {
          map.set(lt.leaveTypeId, lt);
        }
      }
    });
    return Array.from(map.values()).sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
  }, [leaveTypes]);
  const eidLeaves = eligibleIslamicLeaveTypes;

  // Authoritative dynamic two-pool Islamic Holidays schedule for selected employee & FY
  const islamicSchedule: IslamicHolidaysScheduleResult | null = React.useMemo(() => {
    if (!selectedEmployee) return null;
    return calculateEmployeeIslamicSchedule({
      employee: selectedEmployee,
      financialYearId: targetFYId,
      islamicLeaveTypes: eidLeaves,
      holidayEvents: islamicHolidayEvents,
      leaveRecords: allLeaveRecords,
      extensions: employeeExtensions,
      closures: employeeClosures,
      carryForwardRecords: employeeCarryForwardRecords,
      employeeQuotas: Object.values(employeeFYQuotas),
      quotaSetup: employeeQuotaSetup,
      balances: employeeBalances,
    });
  }, [
    selectedEmployee,
    targetFYId,
    eidLeaves,
    islamicHolidayEvents,
    allLeaveRecords,
    employeeExtensions,
    employeeClosures,
    employeeCarryForwardRecords,
    employeeFYQuotas,
    employeeQuotaSetup,
    employeeBalances,
  ]);

  // Authoritative resolver for Islamic Holiday events, LeaveTypes, and keys across ALL Islamic holiday types
  const resolveIslamicEventInfo = (rawKey: string, targetFinancialYearId?: string) => {
    if (!rawKey) {
      return { isIslamic: false, event: undefined, canonicalKey: null, leaveType: undefined, isCarriedForward: false, sourceFinancialYearId: targetFinancialYearId || targetFYId, keyWithoutCF: '', hNum: undefined };
    }

    const isExplicitCF = rawKey.startsWith('CF_');
    const keyWithoutCF = isExplicitCF ? rawKey.split('_').slice(3).join('_') : rawKey;
    const cleanKeyUpper = keyWithoutCF.toUpperCase().trim();

    // STRICT GUARD: Immediately reject Card Leaves, Monthly Off, and Gazetted Leaves from Islamic event resolution
    if (
      cleanKeyUpper === 'LT-001' ||
      cleanKeyUpper === 'LT-002' ||
      cleanKeyUpper === 'LT-003' ||
      cleanKeyUpper === 'LT-004' ||
      cleanKeyUpper === 'LT-005' ||
      cleanKeyUpper === 'AL' ||
      cleanKeyUpper === 'CL' ||
      cleanKeyUpper === 'SL' ||
      cleanKeyUpper === 'LWP' ||
      cleanKeyUpper.startsWith('LT-MO') ||
      cleanKeyUpper.startsWith('LT-GZ') ||
      cleanKeyUpper.startsWith('MO-') ||
      cleanKeyUpper.startsWith('GZ-')
    ) {
      const nonIslLt = leaveTypes.find((l) => l.leaveTypeId === keyWithoutCF || l.leaveCode?.toUpperCase() === cleanKeyUpper || l.leaveTypeName?.toUpperCase() === cleanKeyUpper);
      return {
        isIslamic: false,
        event: undefined,
        canonicalKey: null,
        leaveType: nonIslLt,
        isCarriedForward: false,
        sourceFinancialYearId: targetFinancialYearId || targetFYId,
        keyWithoutCF,
        hNum: undefined,
      };
    }

    // 1. Check if token is formatted as {hNum}_{holidayKey} (e.g. 1447_MUHARRAM or 1448_MUHARRAM)
    const parsedToken = parseIslamicEventToken(rawKey);

    // Determine target hNum from token, if available
    const tokenHNum = parsedToken ? parsedToken.hijriNum : undefined;
    const tokenHolidayKey = parsedToken ? parsedToken.holidayKey : undefined;

    // 2. Direct event match in islamicHolidayEvents
    let event = (islamicHolidayEvents || []).find((ev) => {
      if (ev.eventId === rawKey || ev.eventId === keyWithoutCF) return true;
      if (tokenHNum && ev.holidayKey === tokenHolidayKey) {
        const evHNum = ev.hijriYear ? getHijriYearNumber(ev.hijriYear) : (ev.startDate ? getHijriYearNumber(ev.startDate) : undefined);
        if (evHNum === tokenHNum) return true;
        const evH = ev.financialYearId ? getHijriYearNumber(ev.financialYearId) : undefined;
        if (evH && evH === tokenHNum) return true;
        if (tokenHNum === prevHijriNum && (ev.financialYearId === prevFYId || ev.financialYearId === getFinancialYearIdForHijriYear(prevHijriNum))) return true;
        if (tokenHNum === curHijriNum && (ev.financialYearId === (targetFinancialYearId || targetFYId) || ev.financialYearId === getFinancialYearIdForHijriYear(curHijriNum))) return true;
      }
      return false;
    });

    if (!event) {
      // Secondary search
      event = (islamicHolidayEvents || []).find((ev) => {
        if (!tokenHNum && ev.eventId && cleanKeyUpper.includes(ev.eventId.toUpperCase())) return true;
        if (ev.relatedLeaveTypeId && (ev.relatedLeaveTypeId === keyWithoutCF || cleanKeyUpper.includes(ev.relatedLeaveTypeId.toUpperCase()))) {
          if (tokenHNum) {
            const evHNum = ev.hijriYear ? getHijriYearNumber(ev.hijriYear) : (ev.startDate ? getHijriYearNumber(ev.startDate) : undefined);
            if (evHNum === tokenHNum) return true;
            const evH = ev.financialYearId ? getHijriYearNumber(ev.financialYearId) : undefined;
            if (evH && evH === tokenHNum) return true;
          }
          return true;
        }
        return false;
      });
    }

    // 3. Resolve canonical holiday key
    const canonicalKey = (
      tokenHolidayKey ||
      event?.holidayKey ||
      ISLAMIC_HOLIDAY_KEYS.find((k) => cleanKeyUpper.includes(k.toUpperCase())) ||
      (cleanKeyUpper.includes('MUHARRAM') ? 'MUHARRAM' :
       cleanKeyUpper.includes('RABI') ? 'RABI_UL_AWWAL' :
       cleanKeyUpper.includes('FITR') ? 'EID_UL_FITR' :
       cleanKeyUpper.includes('ADHA') ? 'EID_UL_ADHA' : null)
    ) as IslamicHolidayKey | null;

    // If still no event, look up event by canonicalKey and hNum/FY
    if (!event && canonicalKey) {
      event = (islamicHolidayEvents || []).find((ev) => {
        if (ev.holidayKey !== canonicalKey) return false;
        if (tokenHNum) {
          const evHNum = ev.hijriYear ? getHijriYearNumber(ev.hijriYear) : (ev.startDate ? getHijriYearNumber(ev.startDate) : undefined);
          if (evHNum === tokenHNum) return true;
          const evH = ev.financialYearId ? getHijriYearNumber(ev.financialYearId) : undefined;
          if (evH && evH === tokenHNum) return true;
          if (tokenHNum === prevHijriNum && (ev.financialYearId === prevFYId || ev.financialYearId === getFinancialYearIdForHijriYear(prevHijriNum))) return true;
          if (tokenHNum === curHijriNum && (ev.financialYearId === (targetFinancialYearId || targetFYId) || ev.financialYearId === getFinancialYearIdForHijriYear(curHijriNum))) return true;
          return false;
        }
        return true;
      });
    }

    // Determine resolved hNum: from tokenHNum, or event, or fallback based on CF
    const resolvedHNum = tokenHNum || (event?.hijriYear ? getHijriYearNumber(event.hijriYear) : undefined) || (event?.startDate ? getHijriYearNumber(event.startDate) : undefined) || (isExplicitCF ? prevHijriNum : curHijriNum);
    const isCarriedForward = isExplicitCF || (resolvedHNum === prevHijriNum);
    const sourceFY = isCarriedForward
      ? (event?.financialYearId || (isExplicitCF ? rawKey.split('_')[1] : (prevFYId || getFinancialYearIdForHijriYear(prevHijriNum))))
      : (event?.financialYearId || (targetFYId || getFinancialYearIdForHijriYear(curHijriNum)));

    // 4. Resolve LeaveType
    let lt = leaveTypes.find((l) => l.leaveTypeId === keyWithoutCF || l.leaveTypeId === rawKey);
    if (!lt && (canonicalKey || event)) {
      lt = leaveTypes.find((l) => {
        if (!isEidIslamicCategory(l)) return false;
        const code = (l.leaveCode || '').toUpperCase();
        const cKey = (canonicalKey || event?.holidayKey || '').toUpperCase();
        return code === cKey || cKey.includes(code) || code.includes(cKey) ||
          (l.leaveTypeName && event?.eventName && l.leaveTypeName.toLowerCase().includes(event.eventName.toLowerCase()));
      }) || undefined;
    }
    if (!lt && (event || canonicalKey)) {
      const defaultName = canonicalKey ? HOLIDAY_KEY_DEFAULTS[canonicalKey]?.eventName : keyWithoutCF;
      lt = {
        leaveTypeId: event?.eventId || keyWithoutCF,
        leaveTypeName: event?.eventName || defaultName || keyWithoutCF,
        leaveCode: event?.holidayKey || canonicalKey || keyWithoutCF,
        category: 'Islamic Holidays',
        quotaType: 'Standard',
        maximumQuota: event?.approvedDays || event?.declaredDays || (canonicalKey ? HOLIDAY_KEY_DEFAULTS[canonicalKey]?.defaultDays : 2),
        status: 'Active',
        displayOrder: 99,
        createdDate: '',
      };
    }

    const isIslamic = Boolean(
      parsedToken ||
      (lt && isEidIslamicCategory(lt)) ||
      event ||
      canonicalKey ||
      rawKey.includes('ISL') ||
      rawKey.includes('EID') ||
      keyWithoutCF.includes('ISL') ||
      keyWithoutCF.includes('EID')
    );

    return {
      isIslamic,
      event,
      canonicalKey,
      leaveType: lt,
      isCarriedForward,
      sourceFinancialYearId: sourceFY,
      keyWithoutCF,
      hNum: resolvedHNum,
      hijriYear: resolvedHNum ? `${resolvedHNum} AH` : (isCarriedForward ? prevHijriYear : curHijriYear),
      token: (resolvedHNum && canonicalKey) ? getIslamicEventToken(resolvedHNum, canonicalKey) : rawKey,
    };
  };

  // Authoritative balance calculation for Islamic holidays based on authoritative event configuration
  const getIslamicLeaveRemainingBalance = (ltOrKey?: LeaveType | string): number => {
    if (!ltOrKey) return 0;
    if ((selectedEmployee as any)?.islamicEligible === false) return 0;

    const rawKey = typeof ltOrKey === 'string' ? ltOrKey : ltOrKey.leaveTypeId;
    const islInfo = resolveIslamicEventInfo(rawKey, targetFYId);
    if (!islInfo.isIslamic) return 0;

    const lt = typeof ltOrKey === 'object' ? ltOrKey : islInfo.leaveType;
    if (lt?.quotaType === 'Unlimited') return 999999;

    const hNum = islInfo.hNum;
    const holidayKey = islInfo.canonicalKey;

    // 1. Authoritative check via islamicSchedule
    if (islamicSchedule) {
      if (islInfo.isCarriedForward || hNum === prevHijriNum) {
        const cfEnt = islamicSchedule.cfEntitlements?.find((e) => {
          if (hNum && holidayKey && e.hNum === hNum && e.holidayKey === holidayKey) return true;
          if (e.token === rawKey || e.leaveTypeId === rawKey) return true;
          if (e.matchingEvent && e.matchingEvent.eventId === rawKey) return true;
          return false;
        });
        if (cfEnt) {
          return cfEnt.remainingDays;
        }
      } else {
        const curEnt = islamicSchedule.currentFyEntitlements?.find((e) => {
          if (hNum && holidayKey && e.hNum === hNum && e.holidayKey === holidayKey) return true;
          if (e.leaveTypeId === rawKey || e.token === rawKey) return true;
          if (e.matchingEvent && (e.matchingEvent.eventId === rawKey || (islInfo.event && e.matchingEvent.eventId === islInfo.event.eventId))) return true;
          return false;
        });
        if (curEnt) {
          return curEnt.remainingDays;
        }
      }
    }

    // 2. Direct event entitlement fallback using authoritative IslamicHolidayEvents configuration
    const event = islInfo.event;
    if (event) {
      if (event.status === 'Inactive') return 0;
      const approvedDuration = event.approvedDays || event.declaredDays || (event.eventDates ? event.eventDates.length : 0) || (holidayKey ? HOLIDAY_KEY_DEFAULTS[holidayKey]?.defaultDays : 2);
      if (!selectedEmployee) return approvedDuration;

      let usedDays = 0;
      (allLeaveRecords || []).forEach((rec) => {
        if (!rec || rec.employeeId !== selectedEmployee.employeeId) return;
        const st = String(rec.status || '').toLowerCase();
        if (st === 'cancelled' || st === 'rejected') return;
        const types = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
        types.forEach((slt: any) => {
          if (!slt) return;
          const sltId = String(slt.leaveTypeId || '').toUpperCase().trim();
          if (
            sltId === 'LT-001' ||
            sltId === 'LT-002' ||
            sltId === 'LT-003' ||
            sltId === 'LT-004' ||
            sltId === 'LT-005' ||
            sltId === 'AL' ||
            sltId === 'CL' ||
            sltId === 'SL' ||
            sltId === 'LWP' ||
            sltId.startsWith('LT-MO') ||
            sltId.startsWith('LT-GZ') ||
            sltId.startsWith('MO-') ||
            sltId.startsWith('GZ-')
          ) {
            return;
          }
          const sltCat = String(slt.category || '').toLowerCase();
          if (sltCat.includes('card') || sltCat.includes('monthly') || sltCat.includes('gazetted')) return;
          if (isRecordMatchForIslamicEvent(slt, event, hNum, holidayKey || undefined)) {
            usedDays += Number(slt.days || 0);
          }
        });
      });
      return Math.max(0, approvedDuration - usedDays);
    }

    // Strictly 0 if no authoritative entitlement exists - NEVER fall back to standard quota or balances
    return 0;
  };

  const isIslamicAllocationKey = (key: string): boolean => {
    if (!key) return false;
    const cleanKeyUpper = key.toUpperCase().trim();
    if (
      cleanKeyUpper === 'LT-001' ||
      cleanKeyUpper === 'LT-002' ||
      cleanKeyUpper === 'LT-003' ||
      cleanKeyUpper === 'LT-004' ||
      cleanKeyUpper === 'LT-005' ||
      cleanKeyUpper === 'AL' ||
      cleanKeyUpper === 'CL' ||
      cleanKeyUpper === 'SL' ||
      cleanKeyUpper === 'LWP' ||
      cleanKeyUpper.startsWith('LT-MO') ||
      cleanKeyUpper.startsWith('LT-GZ') ||
      cleanKeyUpper.startsWith('MO-') ||
      cleanKeyUpper.startsWith('GZ-')
    ) {
      return false;
    }
    if (parseIslamicEventToken(key) !== null) return true;
    const isCF = key.startsWith('CF_');
    const keyWithoutCF = isCF ? key.split('_').slice(3).join('_') : key;
    const cleanUpperWithoutCF = keyWithoutCF.toUpperCase().trim();
    if (
      cleanUpperWithoutCF === 'LT-001' ||
      cleanUpperWithoutCF === 'LT-002' ||
      cleanUpperWithoutCF === 'LT-003' ||
      cleanUpperWithoutCF === 'LT-004' ||
      cleanUpperWithoutCF === 'LT-005' ||
      cleanUpperWithoutCF === 'AL' ||
      cleanUpperWithoutCF === 'CL' ||
      cleanUpperWithoutCF === 'SL' ||
      cleanUpperWithoutCF === 'LWP' ||
      cleanUpperWithoutCF.startsWith('LT-MO') ||
      cleanUpperWithoutCF.startsWith('LT-GZ')
    ) {
      return false;
    }
    if (cleanUpperWithoutCF.includes('ISL') || cleanUpperWithoutCF.includes('EID')) return true;
    if (ISLAMIC_HOLIDAY_KEYS.some((k) => cleanUpperWithoutCF.includes(k))) return true;
    if ((islamicHolidayEvents || []).some((ev) => ev.eventId === key || ev.eventId === keyWithoutCF)) return true;
    if (eidLeaves.some((lt) => lt.leaveTypeId === key || lt.leaveTypeId === keyWithoutCF)) return true;
    return false;
  };

  // Total days calculations
  const totalAssignedDays = Object.values(allocatedDays).reduce((sum, d) => sum + (d || 0), 0);

  const calculateSubtotal = (typesList: LeaveType[]) => {
    let sum = 0;
    const isTypesListIslamic = typesList.length > 0 && typesList.every(isEidIslamicCategory);
    for (const [key, d] of Object.entries(allocatedDays)) {
      if (!d || d <= 0) continue;
      const baseId = key.startsWith('CF_') ? key.split('_').slice(3).join('_') : key;
      if (typesList.some((lt) => lt.leaveTypeId === key || lt.leaveTypeId === baseId)) {
        sum += d;
      } else if (isTypesListIslamic && isIslamicAllocationKey(key)) {
        sum += d;
      }
    }
    return sum;
  };

  const calculateExpectedReturn = (startStr: string, days: number): string => {
    if (!startStr || days <= 0) return startStr;
    const date = new Date(startStr);
    date.setDate(date.getDate() + days);
    return date.toISOString().split('T')[0];
  };

  const expectedReturnDate = calculateExpectedReturn(leaveStartDate, totalAssignedDays);
  const leaveEndDate = calculateLeaveEndDate(leaveStartDate, totalAssignedDays);

  // Active Leave End Date for selected employee (Requirement 1)
  const activeLeaveEndDate = React.useMemo(() => {
    if (!selectedEmpId) return '';
    return getActiveOrLatestScheduledLeaveEndDate({
      employeeId: selectedEmpId,
      records: allLeaveRecords,
      closures: employeeClosures,
      extensions: employeeExtensions,
    });
  }, [selectedEmpId, allLeaveRecords, employeeClosures, employeeExtensions]);

  // Authoritative Duty Status & Return Info calculation for selected employee
  const dutyStatusInfo = React.useMemo(() => {
    if (!selectedEmpId) {
      return {
        isOnLeave: false,
        isOverdue: false,
        lastReturnDateDisplay: 'N/A',
        daysOnDutyDisplay: '0 Days',
        expectedReturnDateDisplay: 'N/A',
        remainingLeaveDays: 0,
        overdueDays: 0,
      };
    }

    const normEmpId = selectedEmpId.trim().toLowerCase();
    const todayIso = new Date().toISOString().split('T')[0];

    const closedLeaveIds = new Set<string>();
    (employeeClosures || []).forEach((c) => {
      if (c?.leaveId && c.employeeId && String(c.employeeId).trim().toLowerCase() === normEmpId) {
        closedLeaveIds.add(String(c.leaveId));
      }
    });

    // 1. Gather all UNCLOSED leave assignments for this employee
    const candidateLeaves: {
      leaveId: string;
      startDate: string;
      endDate: string;
      rawRec: any;
    }[] = [];

    const processRec = (rec: any) => {
      if (!rec) return;
      const emp = String(rec.employeeId || '').trim().toLowerCase();
      if (emp !== normEmpId) return;

      const st = String(rec.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'rejected' || st === 'deleted' || st === 'voided') return;
      if (st === 'returned' || st === 'closed') return;
      if (rec.leaveId && closedLeaveIds.has(String(rec.leaveId))) return;
      if (rec.actualReturnDate) return;

      const startDate = parseDateToISO(rec.leaveStartDate);
      if (!startDate) return;

      let endDate = '';

      // Check extensions for new expected return date / end date
      const matchingExts = (employeeExtensions || []).filter(
        (e) => (e?.leaveId && e.leaveId === rec.leaveId) || (rec.leaveId && e?.extensionId?.startsWith(rec.leaveId))
      );
      if (matchingExts.length > 0) {
        const sortedExts = [...matchingExts].sort((a, b) =>
          String(b.newExpectedReturnDate || '').localeCompare(String(a.newExpectedReturnDate || ''))
        );
        if (sortedExts[0]?.newExpectedReturnDate) {
          const extRetIso = parseDateToISO(sortedExts[0].newExpectedReturnDate);
          if (extRetIso) {
            endDate = getPreviousCalendarDay(extRetIso);
          }
        }
      }

      if (!endDate) {
        endDate = getRecordActualLeaveEndDate(rec);
      }
      if (!endDate && rec.expectedReturnDate) {
        const expRetIso = parseDateToISO(rec.expectedReturnDate);
        if (expRetIso) {
          endDate = getPreviousCalendarDay(expRetIso);
        }
      }
      if (!endDate) {
        endDate = startDate;
      }

      candidateLeaves.push({
        leaveId: rec.leaveId || '',
        startDate,
        endDate,
        rawRec: rec,
      });
    };

    const processedIds = new Set<string>();
    const processUnique = (rec: any) => {
      const id = rec?.leaveId;
      if (id) {
        if (processedIds.has(id)) return;
        processedIds.add(id);
      }
      processRec(rec);
    };

    (allLeaveRecords || []).forEach(processUnique);
    (employeeTransactions || []).forEach(processUnique);

    // 1. Check for ACTIVE leaves: leave has started (startDate <= todayIso) AND current date <= endDate
    const activeLeaves = candidateLeaves.filter(
      (l) => l.startDate <= todayIso && todayIso <= l.endDate
    );

    if (activeLeaves.length > 0) {
      activeLeaves.sort((a, b) => b.endDate.localeCompare(a.endDate));
      const activeLeave = activeLeaves[0];
      const rec = activeLeave.rawRec;

      const dateForDisplay = rec?.leaveEndDate || rec?.expectedReturnDate || activeLeave.endDate;
      const expectedReturnDateDisplay = formatDateToDDMonYYYY(dateForDisplay) || formatDate(dateForDisplay) || activeLeave.endDate;

      // Remaining Leave Days calculation (inclusive of current date)
      const endObj = new Date(activeLeave.endDate);
      const todayObj = new Date(todayIso);
      const diffTime = endObj.getTime() - todayObj.getTime();
      const diffDays = Math.floor(diffTime / (1000 * 3600 * 24));
      const remainingLeaveDays = Math.max(0, diffDays + 1);

      return {
        isOnLeave: true,
        isOverdue: false,
        lastReturnDateDisplay: 'N/A',
        daysOnDutyDisplay: '0 Days',
        expectedReturnDateDisplay,
        remainingLeaveDays,
        overdueDays: 0,
      };
    }

    // 2. Check for OVERDUE leaves: leave started (startDate <= todayIso), endDate < todayIso, and NO valid closure record exists
    const overdueLeaves = candidateLeaves.filter(
      (l) => l.startDate <= todayIso && todayIso > l.endDate
    );

    if (overdueLeaves.length > 0) {
      overdueLeaves.sort((a, b) => b.endDate.localeCompare(a.endDate));
      const overdueLeave = overdueLeaves[0];
      const rec = overdueLeave.rawRec;

      const dateForDisplay = rec?.expectedReturnDate || rec?.leaveEndDate || overdueLeave.endDate;
      const expectedReturnDateDisplay = formatDateToDDMonYYYY(dateForDisplay) || formatDate(dateForDisplay) || overdueLeave.endDate;

      // Section 4 Overdue Days calculation: Current Date - Expected Return Date (excluding Expected Return Date)
      const overdueDays = calculateOverdueDays(rec?.expectedReturnDate || overdueLeave.endDate, todayIso);

      return {
        isOnLeave: false,
        isOverdue: true,
        lastReturnDateDisplay: 'N/A',
        daysOnDutyDisplay: '0 Days',
        expectedReturnDateDisplay,
        remainingLeaveDays: 0,
        overdueDays,
      };
    }

    // 3. Present on Duty (No active or overdue unclosed leaves exist)
    const closedReturnDates: string[] = [];

    const processClosedRec = (rec: any) => {
      if (!rec) return;
      const emp = String(rec.employeeId || '').trim().toLowerCase();
      if (emp !== normEmpId) return;

      if (rec.actualReturnDate) {
        const st = String(rec.status || '').toLowerCase();
        if (st === 'returned' || st === 'closed' || closedLeaveIds.has(String(rec.leaveId))) {
          closedReturnDates.push(rec.actualReturnDate);
        }
      }
    };

    (allLeaveRecords || []).forEach(processClosedRec);
    (employeeTransactions || []).forEach(processClosedRec);
    (employeeClosures || []).forEach((c) => {
      if (c.employeeId && String(c.employeeId).trim().toLowerCase() === normEmpId && c.actualReturnDate) {
        closedReturnDates.push(c.actualReturnDate);
      }
    });

    let lastReturnDateDisplay = 'N/A';
    if (closedReturnDates.length > 0) {
      closedReturnDates.sort((a, b) => {
        const isoA = parseDateToISO(a) || a;
        const isoB = parseDateToISO(b) || b;
        return isoB.localeCompare(isoA);
      });

      const lastReturnIso = parseDateToISO(closedReturnDates[0]) || closedReturnDates[0];
      lastReturnDateDisplay = formatDateToDDMonYYYY(lastReturnIso) || lastReturnIso;
    }

    // Section 1.2: Calculate Days on Duty using Actual Return Date through Current Date inclusive
    const daysOnDuty = selectedEmployee
      ? getAuthoritativeDaysOnDuty(selectedEmployee, allLeaveRecords, employeeClosures, todayIso)
      : 0;

    return {
      isOnLeave: false,
      isOverdue: false,
      lastReturnDateDisplay,
      daysOnDutyDisplay: `${daysOnDuty} Days`,
      expectedReturnDateDisplay: 'N/A',
      remainingLeaveDays: 0,
      overdueDays: 0,
    };
  }, [selectedEmpId, selectedEmployee, allLeaveRecords, employeeTransactions, employeeClosures, employeeExtensions]);

  // Keep lastReturnInfo alias for compatibility
  const lastReturnInfo = React.useMemo(() => ({
    formatted: dutyStatusInfo.isOnLeave
      ? `On Leave (Expected Return: ${dutyStatusInfo.expectedReturnDateDisplay})`
      : dutyStatusInfo.isOverdue
      ? `Overdue (Expected Return: ${dutyStatusInfo.expectedReturnDateDisplay})`
      : dutyStatusInfo.lastReturnDateDisplay !== 'N/A'
      ? `${dutyStatusInfo.lastReturnDateDisplay} (${dutyStatusInfo.daysOnDutyDisplay} on Duty)`
      : 'N/A',
    daysOnDuty: parseInt(dutyStatusInfo.daysOnDutyDisplay, 10) || 0,
    rawDate: dutyStatusInfo.lastReturnDateDisplay,
  }), [dutyStatusInfo]);

  // Smart Default Leave Start Date calculation (Part 1, Change 2)
  const calculatedSmartDefaultDate = React.useMemo(() => {
    const todayIso = new Date().toISOString().split('T')[0];
    return calculateSmartDefaultLeaveStartDate(selectedEmpId, allLeaveRecords, employeeTransactions, todayIso);
  }, [selectedEmpId, allLeaveRecords, employeeTransactions]);

  const lastAutoSetEmpIdRef = React.useRef<string | null>(null);
  const lastAutoSetDateRef = React.useRef<string | null>(null);

  useEffect(() => {
    if (!selectedEmpId) {
      lastAutoSetEmpIdRef.current = null;
      lastAutoSetDateRef.current = null;
      const todayIso = new Date().toISOString().split('T')[0];
      setLeaveStartDate(getNextCalendarDay(todayIso));
    } else {
      if (lastAutoSetEmpIdRef.current !== selectedEmpId || lastAutoSetDateRef.current !== calculatedSmartDefaultDate) {
        lastAutoSetEmpIdRef.current = selectedEmpId;
        lastAutoSetDateRef.current = calculatedSmartDefaultDate;
        setLeaveStartDate(calculatedSmartDefaultDate);
      }
    }
  }, [selectedEmpId, calculatedSmartDefaultDate]);


  // Comprehensive Overlap Check for selected employee and proposed leaveStartDate (Requirement 2)
  const comprehensiveOverlap = React.useMemo(() => {
    if (!selectedEmpId || !leaveStartDate) return null;
    return checkComprehensiveLeaveOverlap({
      employeeId: selectedEmpId,
      leaveStartDate,
      totalDays: totalAssignedDays,
      records: allLeaveRecords,
      closures: employeeClosures,
      extensions: employeeExtensions,
      transactions: employeeTransactions,
      leaveTypes,
    });
  }, [
    selectedEmpId,
    leaveStartDate,
    totalAssignedDays,
    allLeaveRecords,
    employeeClosures,
    employeeExtensions,
    employeeTransactions,
    leaveTypes,
  ]);

  // Helper for sequential Leave ID generation with cross-farm collision avoidance
  const generateNextLeaveId = async (existingRecords: LeaveRecord[]): Promise<string> => {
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

    for (let offset = 1; offset <= 25; offset++) {
      const candidate = `${prefix}${String(maxSeq + offset).padStart(6, '0')}`;
      try {
        const snap = await getDoc(doc(db, 'LeaveRecords', candidate));
        if (!snap.exists()) {
          return candidate;
        }
      } catch {
        // Cross-farm document exists or cannot be read -> try next candidate sequence
      }
    }

    return `${prefix}${Date.now().toString().slice(-6)}`;
  };

  // Authoritative Leave Pass allocations calculated directly from the NEW Architecture:
  // (New Leave Types Master + Employee Quota Setup + Central Quota Balance + Selected Financial Year + Current selections)
  const leavePassAllocations = React.useMemo(() => {
    if (!selectedEmployee) return [];
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFYId);

    return Object.entries(allocatedDays)
      .filter(([_, days]) => days > 0)
      .map(([rawLtId, days]) => {
        const islInfo = resolveIslamicEventInfo(rawLtId, targetFYId);
        const isIsl = islInfo.isIslamic;
        const isCF = isIsl ? islInfo.isCarriedForward : rawLtId.startsWith('CF_');
        const ltId = rawLtId.startsWith('CF_') ? rawLtId.split('_').slice(3).join('_') : rawLtId;
        const sourceFYIdFromToken = isIsl ? islInfo.sourceFinancialYearId : (rawLtId.startsWith('CF_') ? rawLtId.split('_')[1] : targetFYId);
        const lt = islInfo.leaveType || leaveTypes.find((l) => l.leaveTypeId === ltId);
        const isUnlimited = !isCF && lt?.quotaType === 'Unlimited';
        const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
        const isGaz = lt ? isGazettedCategory(lt) : false;

        const cfIslamicEnt = isCF && isIsl && islamicSchedule ? islamicSchedule.cfEntitlements.find((e) =>
          (islInfo.hNum && islInfo.canonicalKey && e.hNum === islInfo.hNum && e.holidayKey === islInfo.canonicalKey) ||
          e.token === rawLtId ||
          e.leaveTypeId === ltId ||
          (e.matchingEvent && e.matchingEvent.eventId === rawLtId)
        ) : null;

        const currentFyIslamicEnt = !isCF && isIsl && islamicSchedule ? islamicSchedule.currentFyEntitlements.find((e) =>
          (islInfo.hNum && islInfo.canonicalKey && e.hNum === islInfo.hNum && e.holidayKey === islInfo.canonicalKey) ||
          e.leaveTypeId === ltId ||
          e.token === rawLtId ||
          (e.matchingEvent && (e.matchingEvent.eventId === rawLtId || (islInfo.event && e.matchingEvent.eventId === islInfo.event.eventId)))
        ) : null;

        const gazEnts = isGaz && gazettedSchedule ? gazettedSchedule.entitlements.filter((e) => e.leaveTypeId === ltId) : [];
        const gazEarnedCount = gazEnts.filter((e) => e.state !== 'LOCKED').length;
        const gazConsumedCount = gazEnts.filter((e) => e.state === 'CONSUMED').length;
        const gazAvailableCount = gazEnts.filter((e) => e.state === 'EARNED_AVAILABLE' || e.state === 'CARRIED_FORWARD').length;

        const quotaDoc = employeeFYQuotas[ltId];
        const setupQuota = employeeQuotaSetup?.basicQuotas?.[ltId];
        const bal = employeeBalances[ltId];
        const matchedCF = employeeCarryForwardRecords.find(
          (r) => r.leaveTypeId === ltId && r.status === 'Completed' && r.newFinancialYearId === targetFYId
        );
        const cf = quotaDoc?.carryForward !== undefined && quotaDoc.carryForward !== null
          ? quotaDoc.carryForward
          : (matchedCF?.actualCarryForward ?? 0);

        const usage = calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: ltId,
          financialYearId: targetFYId,
          fyStartDate: fyStart,
          fyEndDate: fyEnd,
          leaveRecords: allLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
        });

        // 1. Assigned Entitlement (Effective Quota from NEW Architecture)
        const assignedEntitlement = isCF && cfIslamicEnt
          ? cfIslamicEnt.entitledDays
          : !isCF && currentFyIslamicEnt
          ? (isUnlimited ? 'Unlimited' : currentFyIslamicEnt.entitledDays)
          : isUnlimited
          ? 'Unlimited'
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalEarned
          : isGaz && gazettedSchedule
          ? gazEarnedCount
          : isIsl
          ? (islInfo.event?.approvedDays || islInfo.event?.declaredDays || (islInfo.canonicalKey ? HOLIDAY_KEY_DEFAULTS[islInfo.canonicalKey]?.defaultDays : 2))
          : quotaDoc
          ? (quotaDoc.revisedQuota || quotaDoc.originalQuota || 0) + (quotaDoc.carryForward || 0)
          : setupQuota !== undefined
          ? setupQuota
          : (bal?.totalQuota ?? 0);

        // 2. Previously Used (Net used days from central usage ledger)
        const previouslyUsed = isCF && cfIslamicEnt
          ? cfIslamicEnt.usedDays
          : !isCF && currentFyIslamicEnt
          ? currentFyIslamicEnt.usedDays
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalConsumed
          : isGaz && gazettedSchedule
          ? gazConsumedCount
          : isIsl
          ? (typeof assignedEntitlement === 'number' ? Math.max(0, assignedEntitlement - getIslamicLeaveRemainingBalance(rawLtId)) : 0)
          : (quotaDoc !== undefined || setupQuota !== undefined)
          ? usage.netUsedDays
          : (bal?.used ?? 0);

        const isAL =
          (lt?.leaveCode || '').toUpperCase() === 'AL' ||
          (lt?.leaveTypeName || '').toLowerCase().includes('annual') ||
          rawLtId === 'LT-001' ||
          ltId === 'LT-001';

        let alEncashed = 0;
        if (isAL && selectedEmployee) {
          const encRec =
            employeeEncashments[targetFYId] ||
            employeeEncashments[`${selectedEmployee.employeeId}_${targetFYId}`] ||
            employeeEncashments[`${targetFYId}_${ltId}`] ||
            employeeEncashments[`${selectedEmployee.employeeId}_${targetFYId}_${ltId}`];
          alEncashed = quotaDoc?.encashed ?? encRec?.encashedDays ?? encRec?.annualLeaveEncash ?? 0;
        }

        // 3. Available Balance Before Assignment
        const availableBefore = isCF && cfIslamicEnt
          ? cfIslamicEnt.remainingDays
          : !isCF && currentFyIslamicEnt
          ? (isUnlimited ? 'Unlimited' : currentFyIslamicEnt.remainingDays)
          : isUnlimited
          ? 'Unlimited'
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalAvailable
          : isGaz && gazettedSchedule
          ? gazAvailableCount
          : isIsl
          ? getIslamicLeaveRemainingBalance(rawLtId)
          : typeof assignedEntitlement === 'number'
          ? Math.max(0, assignedEntitlement - (typeof previouslyUsed === 'number' ? previouslyUsed : 0) - (isAL ? alEncashed : 0))
          : Math.max(0, (bal?.remaining ?? 0) - (isAL ? alEncashed : 0));

        // 4. Remaining Balance After Assignment
        const remainingAfter = isUnlimited
          ? 'Unlimited'
          : typeof availableBefore === 'number'
          ? Math.max(0, availableBefore - days)
          : 0;

        return {
          ltId: rawLtId,
          leaveTypeName: isIsl
            ? `${islInfo.event?.eventName || lt?.leaveTypeName || islInfo.canonicalKey || ltId} (${islInfo.hijriYear || (isCF ? prevHijriYear : curHijriYear)})`
            : isCF
            ? `${lt?.leaveTypeName || ltId} (Carried Forward from ${sourceFYIdFromToken})`
            : (lt?.leaveTypeName || ltId),
          leaveCode: lt?.leaveCode || islInfo.canonicalKey || ltId,
          category: isIsl ? 'Islamic Holidays' : (lt?.category || (isMonthlyOff ? 'Monthly Off Leaves' : isGaz ? 'Gazetted Leaves' : 'Card Leaves')),
          assignedEntitlement,
          previouslyUsed,
          availableBefore,
          requestedDays: days,
          remainingAfter,
          isUnlimited,
          isCarriedForward: isCF,
          sourceFinancialYearId: sourceFYIdFromToken,
          maxAllowedPerRequest: lt?.maxAllowedPerRequest || islInfo.event?.approvedDays || islInfo.event?.declaredDays,
        };
      });
  }, [
    selectedEmployee,
    targetFYId,
    allocatedDays,
    leaveTypes,
    monthlyOffSchedule,
    gazettedSchedule,
    islamicSchedule,
    employeeFYQuotas,
    employeeQuotaSetup,
    employeeBalances,
    employeeCarryForwardRecords,
    allLeaveRecords,
    employeeExtensions,
    employeeClosures,
  ]);

  // Live Comprehensive Validation for Leave Pass according to NEW architecture rules
  const leavePassValidation = React.useMemo(() => {
    if (!selectedEmployee) {
      return { valid: false, error: 'Employee is not selected or invalid.' };
    }
    if (!targetFYId) {
      return { valid: false, error: 'Target Financial Year is invalid.' };
    }
    if (totalAssignedDays <= 0 || leavePassAllocations.length === 0) {
      return { valid: false, error: 'Requested leave duration must be at least 1 day.' };
    }

    // Active Record Overlap Check
    const overlapResult = findConflictingLeaveRecord(
      leaveStartDate,
      leaveEndDate,
      allLeaveRecords,
      selectedEmployee.employeeId
    );
    if (overlapResult) {
      return {
        valid: false,
        error: overlapResult.errorMessage,
      };
    }
    if (comprehensiveOverlap) {
      return {
        valid: false,
        error: comprehensiveOverlap.errorMessage,
      };
    }

    // Minimum Service Required rule check
    const serviceVal = validateLeaveAllocationsServiceEligibility(selectedEmployee, allocatedDays, leaveTypes);
    if (!serviceVal.valid) {
      return { valid: false, error: serviceVal.errorMessage || 'Employee does not meet Minimum Service Required rule.' };
    }

    // Monthly Off Eligibility & Tokens check
    const moDays = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
    if (moDays > 0 || selectedMonthlyOffTokens.length > 0) {
      if ((selectedEmployee as any)?.monthlyOffEligible === false) {
        return { valid: false, error: 'Employee is marked Not Eligible for Monthly Off in profile.' };
      }
      if (!monthlyOffSchedule) {
        return { valid: false, error: 'Monthly Off schedule is unavailable for this employee.' };
      }
      const tokenVal = validateMonthlyOffTokensSelection({
        requestedTokens: selectedMonthlyOffTokens,
        schedule: monthlyOffSchedule,
        requestedDays: moDays,
      });
      if (!tokenVal.valid) {
        return { valid: false, error: tokenVal.errorMessage || 'Selected Monthly Off months are invalid.' };
      }
    }

    // Gazetted Holiday Eligibility & Tokens check
    const gazDays = calculateSubtotal(gazettedLeaves);
    if (gazDays > 0 || selectedGazettedTokens.length > 0) {
      if ((selectedEmployee as any)?.gazettedEligible === false) {
        return { valid: false, error: 'Employee is marked Not Eligible for Gazetted Holidays in profile.' };
      }
      if (!gazettedSchedule) {
        return { valid: false, error: 'Gazetted holiday schedule is unavailable.' };
      }
      const gazVal = validateGazettedEntitlementsSelection({
        requestedTokens: selectedGazettedTokens,
        schedule: gazettedSchedule,
        requestedDays: gazDays,
      });
      if (!gazVal.valid) {
        return { valid: false, error: gazVal.errorMessage || 'Selected Gazetted holidays are invalid.' };
      }
    }

    // Islamic Holiday Eligibility & Limit check
    const eidDays = calculateSubtotal(eidLeaves);
    if (eidDays > 0) {
      if ((selectedEmployee as any)?.islamicEligible === false) {
        return { valid: false, error: 'Employee is marked Not Eligible for Islamic Holidays in profile.' };
      }
      for (const [rawLtId, requested] of Object.entries(allocatedDays)) {
        if (!requested || requested <= 0) continue;
        const islInfo = resolveIslamicEventInfo(rawLtId, targetFYId);
        if (!islInfo.isIslamic) continue;

        const displayName = islInfo.leaveType?.leaveTypeName || islInfo.event?.eventName || rawLtId;

        // Check if event is inactive/unapproved
        if (islInfo.event && islInfo.event.status === 'Inactive') {
          return {
            valid: false,
            error: `Islamic Holiday event "${displayName}" is not active or approved for assignment.`,
          };
        }

        const remaining = getIslamicLeaveRemainingBalance(rawLtId);
        const isUnlimited = islInfo.leaveType?.quotaType === 'Unlimited';

        if (!isUnlimited && requested > remaining) {
          return {
            valid: false,
            error: `Requested ${requested} day(s) for "${displayName}" exceeds available entitlement of ${remaining} days.`,
          };
        }

        const maxReq = islInfo.leaveType?.maxAllowedPerRequest || islInfo.event?.approvedDays || islInfo.event?.declaredDays;
        if (!isUnlimited && maxReq && requested > maxReq) {
          return {
            valid: false,
            error: `Requested ${requested} days for "${displayName}" exceeds Maximum Request rule of ${maxReq} days.`,
          };
        }
      }
    }

    // Available Balance sufficiency & Max Allowed Per Request rule check
    for (const alloc of leavePassAllocations) {
      const isIslAlloc = alloc.category === 'Islamic Holidays' || alloc.category === 'Eid Leaves' || isIslamicCategory(alloc.category) || isIslamicCategory(alloc.leaveTypeName) || isIslamicCategory(alloc.ltId);
      if (isIslAlloc) {
        if (alloc.maxAllowedPerRequest && alloc.requestedDays > alloc.maxAllowedPerRequest) {
          return {
            valid: false,
            error: `Requested ${alloc.requestedDays} days for "${alloc.leaveTypeName}" exceeds Maximum Request rule of ${alloc.maxAllowedPerRequest} days.`,
          };
        }
        continue;
      }
      if (!alloc.isUnlimited) {
        const isGaz = gazettedLeaves.some((g) => g.leaveTypeId === alloc.ltId);
        if (!isGaz && alloc.maxAllowedPerRequest && alloc.requestedDays > alloc.maxAllowedPerRequest) {
          return {
            valid: false,
            error: `Requested ${alloc.requestedDays} days for "${alloc.leaveTypeName}" exceeds Maximum Request rule of ${alloc.maxAllowedPerRequest} days.`,
          };
        }
        if (typeof alloc.availableBefore === 'number' && alloc.requestedDays > alloc.availableBefore) {
          return {
            valid: false,
            error: `Available balance for "${alloc.leaveTypeName}" is insufficient (${alloc.availableBefore}d available, ${alloc.requestedDays}d requested).`,
          };
        }
      }
    }

    return { valid: true };
  }, [
    selectedEmployee,
    targetFYId,
    totalAssignedDays,
    leavePassAllocations,
    allocatedDays,
    leaveTypes,
    monthlyOffSchedule,
    selectedMonthlyOffTokens,
    gazettedSchedule,
    selectedGazettedTokens,
    eidLeaves,
    gazettedLeaves,
    leaveStartDate,
    leaveEndDate,
    allLeaveRecords,
  ]);

  // Toggle Monthly Off token selection and sync allocatedDays (for allowance = 1)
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

  // Set quantity of Monthly Off days for a specific month (for allowance > 1)
  const setMonthlyOffQuantityForMonth = (
    baseToken: string,
    targetQty: number,
    availableTokens: string[]
  ) => {
    const clampedQty = Math.max(0, Math.min(targetQty, availableTokens.length));
    const baseMonth = baseToken.replace(/^CF_/, '').split('_')[0];
    const otherTokens = selectedMonthlyOffTokens.filter(
      (t) => t !== baseToken && !t.replace(/^CF_/, '').startsWith(`${baseMonth}_`)
    );
    const newTokens = availableTokens.slice(0, clampedQty);
    const nextList = [...otherTokens, ...newTokens].sort();
    setSelectedMonthlyOffTokens(nextList);
    setAllocatedDays((prev) => ({
      ...prev,
      [MONTHLY_OFF_LEAVE_TYPE_ID]: nextList.length,
    }));
  };

  // Handle manual quantity input changes in Monthly Off Card Assign textbox
  const handleAssignInputChange = (
    token: string,
    rawValue: string,
    availableCount: number,
    employeeMoAllowance: number,
    availableTokens: string[]
  ) => {
    setMoInputValues((prev) => ({ ...prev, [token]: rawValue }));

    // Empty input: clear assignment for this month and clear per-card error
    if (rawValue.trim() === '') {
      setMoInputErrors((prev) => {
        const next = { ...prev };
        delete next[token];
        return next;
      });
      setStepError(null);
      setMonthlyOffQuantityForMonth(token, 0, availableTokens);
      return;
    }

    // Reject negative numbers, decimal values, or invalid non-numeric text
    if (!/^\d+$/.test(rawValue.trim())) {
      const errMsg = 'Only positive whole numbers are allowed.';
      setMoInputErrors((prev) => ({ ...prev, [token]: errMsg }));
      setStepError(errMsg);
      setMonthlyOffQuantityForMonth(token, 0, availableTokens);
      return;
    }

    const num = parseInt(rawValue.trim(), 10);

    // Enforce designation maximum allowance limit
    if (num > employeeMoAllowance) {
      const errMsg = `Entered quantity (${num}) exceeds designation maximum allowance of ${employeeMoAllowance} day(s).`;
      setMoInputErrors((prev) => ({ ...prev, [token]: errMsg }));
      setStepError(errMsg);
      setMonthlyOffQuantityForMonth(token, 0, availableTokens);
      return;
    }

    // Enforce available entitlement balance limit
    if (num > availableCount) {
      const errMsg = `Entered quantity (${num}) exceeds available balance of ${availableCount} day(s).`;
      setMoInputErrors((prev) => ({ ...prev, [token]: errMsg }));
      setStepError(errMsg);
      setMonthlyOffQuantityForMonth(token, 0, availableTokens);
      return;
    }

    // Valid positive whole number within bounds
    setMoInputErrors((prev) => {
      const next = { ...prev };
      delete next[token];
      return next;
    });
    setStepError(null);
    setMonthlyOffQuantityForMonth(token, num, availableTokens);
  };

  const handleAssignInputBlur = (token: string, currentSelectedQty: number) => {
    if (!moInputErrors[token]) {
      setMoInputValues((prev) => ({ ...prev, [token]: String(currentSelectedQty) }));
    }
  };

  // Toggle Gazetted Holiday token selection and sync allocatedDays
  const toggleGazettedHoliday = (lt: LeaveType, ent: GazettedEntitlementInfo) => {
    const current = new Set(selectedGazettedTokens);
    const token = ent.token;
    const isCurrentlySelected = current.has(token);

    if (isCurrentlySelected) {
      current.delete(token);
    } else {
      current.add(token);
    }
    const nextList = Array.from(current);
    setSelectedGazettedTokens(nextList);

    // Compute total selected tokens for this specific lt.leaveTypeId
    const tokensForThisLT = nextList.filter((tok) => {
      const e = gazettedSchedule?.entitlements.find((x) => x.token === tok);
      return e ? e.leaveTypeId === lt.leaveTypeId : tok.includes(lt.leaveTypeId);
    });

    setAllocatedDays((prev) => ({
      ...prev,
      [lt.leaveTypeId]: tokensForThisLT.length,
    }));
  };

  // Toggle Card Leave selection and sync allocatedDays
  const toggleCardLeave = (lt: LeaveType) => {
    if (!selectedEmployee) return;
    const serviceEligibility = checkLeaveServiceEligibility(selectedEmployee, lt);
    if (!serviceEligibility.eligible) return;
    const isUnlimited = lt.quotaType === 'Unlimited';
    const remaining = getCardLeaveRemainingBalance(lt);
    if (!isUnlimited && remaining <= 0) return;


    const currentAssigned = allocatedDays[lt.leaveTypeId] || 0;
    if (currentAssigned > 0) {
      setAllocatedDays((prev) => ({ ...prev, [lt.leaveTypeId]: 0 }));
      setEditingAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[lt.leaveTypeId];
        return copy;
      });
    } else {
      const maxVal = isUnlimited ? 365 : (lt.maxAllowedPerRequest ? Math.min(remaining, lt.maxAllowedPerRequest) : remaining);
      const defaultDays = Math.min(maxVal, 1);
      setAllocatedDays((prev) => ({ ...prev, [lt.leaveTypeId]: defaultDays }));
      setEditingAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[lt.leaveTypeId];
        return copy;
      });
    }
  };

  // Toggle Islamic Holiday selection and sync allocatedDays (supporting separate pools)
  const toggleIslamicHoliday = (entOrLt: IslamicEntitlementInfo | LeaveType) => {
    if (!selectedEmployee || !entOrLt) return;
    if ((selectedEmployee as any)?.islamicEligible === false) return;

    const isEnt = 'token' in entOrLt && 'entitledDays' in entOrLt;
    const ent = isEnt ? (entOrLt as IslamicEntitlementInfo) : null;
    const lt = isEnt ? ent!.leaveType : (entOrLt as LeaveType);

    const serviceCheck = checkLeaveServiceEligibility(selectedEmployee, lt);
    if (!serviceCheck.eligible) return;

    const key = ent ? (ent.isCarriedForward ? ent.token : ent.leaveTypeId) : lt.leaveTypeId;
    const isForfeited = Boolean(
      employeeForfeitures[key] ||
      (selectedEmployee ? employeeForfeitures[`${selectedEmployee.employeeId}_${key}`] : false)
    );
    if (isForfeited) return;

    const remaining = ent ? ent.remainingDays : getIslamicLeaveRemainingBalance(lt);
    const isUnlimited = ent ? !!ent.isUnlimited : lt.quotaType === 'Unlimited';
    const isConsumed = ent ? ent.state === 'CONSUMED' : false;
    if (isConsumed) return;

    const currentAssigned = allocatedDays[key] || 0;
    if (currentAssigned > 0) {
      setAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
      setEditingAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
    } else {
      const maxVal = isUnlimited
        ? 365
        : ent?.maxAllowedPerRequest || lt.maxAllowedPerRequest
        ? Math.min(remaining, (ent?.maxAllowedPerRequest || lt.maxAllowedPerRequest)!)
        : remaining;
      const defaultDays = Math.min(maxVal, 1);
      setAllocatedDays((prev) => ({ ...prev, [key]: defaultDays }));
      setEditingAllocatedDays((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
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
    if (leaveStartDate < currentFYStartDate) {
      setStepError(
        `Invalid Leave Start Date: Selecting dates belonging to a previous, closed financial year (prior to ${currentFYStartDate}) is not permitted.`
      );
      return false;
    }
    if (comprehensiveOverlap) {
      setStepError(comprehensiveOverlap.errorMessage);
      return false;
    }
    setStepError(null);
    return true;
  };

  // Category Step Validation
  const validateCategoryStep = (typesList: LeaveType[]) => {
    // 0. Enforce Quota Configuration strictly for Quota-based leaves (AL, CL, SL)
    const isQuotaConfigured =
      employeeQuotaSetup !== null &&
      (employeeQuotaSetup.isCompleted || employeeQuotaSetup.status === 'Completed');
    for (const lt of typesList) {
      const days = allocatedDays[lt.leaveTypeId] || 0;
      if (days > 0 && isQuotaBasedLeaveType(lt) && !isQuotaConfigured) {
        setStepError(
          'Leave Quota Not Configured. Please configure this employee\'s Leave Quota in Quota Management before assigning leave.'
        );
        return false;
      }
    }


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
      if (isEidIslamicCategory(lt)) continue; // Validated in Section 5 with two-pool support
      const days = allocatedDays[lt.leaveTypeId] || 0;
      if (days > 0) {
        const bal = employeeBalances[lt.leaveTypeId];
        const isUnlimited = lt.quotaType === 'Unlimited';
        const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID;
        const isGaz = isGazettedCategory(lt);
        const gazAvailable = isGaz && gazettedSchedule
          ? gazettedSchedule.entitlements.filter(
              (e) => e.leaveTypeId === lt.leaveTypeId && (e.state === 'EARNED_AVAILABLE' || e.state === 'CARRIED_FORWARD')
            ).length
          : 0;

        const remaining = isUnlimited
          ? 999999
          : isMonthlyOff && monthlyOffSchedule
          ? monthlyOffSchedule.totalAvailable
          : isGaz && gazettedSchedule
          ? gazAvailable
          : getCardLeaveRemainingBalance(lt);

        if (!isUnlimited && days > remaining) {
          setStepError(`Requested days (${days}) for ${lt.leaveTypeName} exceed available balance (${remaining}).`);
          return false;
        }
        if (!isUnlimited && !isGaz && lt.maxAllowedPerRequest && days > lt.maxAllowedPerRequest) {
          setStepError(`Maximum allowed days per request for ${lt.leaveTypeName} is ${lt.maxAllowedPerRequest} days.`);
          return false;
        }
      }
    }

    // 3. Validate Monthly Off Entitlement Tokens Selection
    if (typesList.some((lt) => lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID)) {
      if (Object.keys(moInputErrors).length > 0) {
        const firstErr = Object.values(moInputErrors)[0];
        setStepError(firstErr || 'Please resolve invalid Monthly Off quantity inputs before proceeding.');
        return false;
      }
      const moDays = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
      if ((moDays > 0 || selectedMonthlyOffTokens.length > 0) && (selectedEmployee as any)?.monthlyOffEligible === false) {
        setStepError('This employee is configured as Not Eligible for Monthly Off in Employee Leave Setup.');
        return false;
      }
      if (moDays > 0 || selectedMonthlyOffTokens.length > 0) {
        if (!monthlyOffSchedule) {
          setStepError('Monthly Off schedule could not be computed for this employee.');
          return false;
        }
        if (selectedMonthlyOffTokens.length !== moDays) {
          setStepError(`Monthly Off selection mismatch: requested ${moDays} day(s), but selected ${selectedMonthlyOffTokens.length} month entitlement(s). Please select the exact month(s).`);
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
      if ((gazDays > 0 || selectedGazettedTokens.length > 0) && (selectedEmployee as any)?.gazettedEligible === false) {
        setStepError('This employee is configured as Not Eligible for Gazetted Holidays in Employee Leave Setup.');
        return false;
      }
      if (selectedGazettedTokens.length !== gazDays) {
        setStepError(`Gazetted holiday selection mismatch: requested ${gazDays} day(s), but selected ${selectedGazettedTokens.length} entitlement token(s). Please select the exact holiday entitlement(s).`);
        return false;
      }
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
    if (hasIslamicInStep) {
      const eidDays = calculateSubtotal(typesList.filter(isEidIslamicCategory));
      if (eidDays > 0 && (selectedEmployee as any)?.islamicEligible === false) {
        setStepError('This employee is configured as Not Eligible for Islamic Holidays in Employee Leave Setup.');
        return false;
      }
      for (const lt of typesList.filter(isEidIslamicCategory)) {
        const requested = allocatedDays[lt.leaveTypeId] || 0;
        if (requested > 0) {
          const isUnlimited = lt.quotaType === 'Unlimited';
          if (!isUnlimited && lt.maxAllowedPerRequest && requested > lt.maxAllowedPerRequest) {
            setStepError(
              `Maximum allowed days per request for "${lt.leaveTypeName}" is ${lt.maxAllowedPerRequest} days (requested: ${requested}).`
            );
            return false;
          }
        }
      }
      if (islamicSchedule?.cfEntitlements) {
        for (const cfEnt of islamicSchedule.cfEntitlements) {
          const cfRequested = allocatedDays[cfEnt.token] || 0;
          if (cfRequested > 0) {
            if (cfEnt.maxAllowedPerRequest && cfRequested > cfEnt.maxAllowedPerRequest) {
              setStepError(
                `Maximum allowed days per request for "${cfEnt.leaveTypeName} (${cfEnt.sourceLabel})" is ${cfEnt.maxAllowedPerRequest} days (requested: ${cfRequested}).`
              );
              return false;
            }
          }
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
      leaveTypes,
      leaveStartDate
    );
    if (!serviceVal.valid) {
      return {
        ok: false,
        message: serviceVal.errorMessage || 'Employee does not meet Minimum Service Days requirement.',
      };
    }

    // Validate Monthly Off Entitlement Tokens
    const moDays = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
    if ((moDays > 0 || selectedMonthlyOffTokens.length > 0) && (selectedEmployee as any)?.monthlyOffEligible === false) {
      return { ok: false, message: 'This employee is configured as Not Eligible for Monthly Off in Employee Leave Setup.' };
    }
    if (moDays > 0 || selectedMonthlyOffTokens.length > 0) {
      const moMinService = getMonthlyOffMinimumServiceDays(leaveTypes);
      const totalService = calculateEmployeeServiceDays(selectedEmployee.joiningDate, leaveStartDate);
      if (totalService < moMinService) {
        return {
          ok: false,
          message: `Employee does not meet Minimum Service Required for Monthly Off (${moMinService} days required, employee has ${totalService} days).`,
        };
      }
      for (const tok of selectedMonthlyOffTokens) {
        if (!tok.startsWith('CF_')) {
          const tokMinService = getMonthlyOffMinimumServiceDays(leaveTypes, tok);
          const totalServiceAtTok = calculateEmployeeServiceDays(selectedEmployee.joiningDate, leaveStartDate);
          if (totalServiceAtTok < tokMinService) {
            return {
              ok: false,
              message: `Employee does not meet Minimum Service Required for Monthly Off (${tokMinService} days required, employee has ${totalServiceAtTok} days).`,
            };
          }
          const mEnd = getMonthTokenEndDate(tok);
          const tokFY = tok.startsWith('CF_') ? (tok.split('_')[2] || prevFYId) : getFinancialYearFromToken(tok);
          const isCasual = (selectedEmployee as any)?.payrollStatus === 'Casual';
          const isCasualExceptionApplies = isCasual && tokFY === targetFYId;
          if (!isCasualExceptionApplies && selectedEmployee.joiningDate && mEnd < selectedEmployee.joiningDate) {
            return {
              ok: false,
              message: `Cannot assign Monthly Off for entitlement month ${tok}: this month precedes the employee's joining date.`,
            };
          }
        }
      }
      if (!monthlyOffSchedule) {
        return { ok: false, message: 'Monthly Off schedule is unavailable for this employee.' };
      }
      if (selectedMonthlyOffTokens.length !== moDays) {
        return { ok: false, message: `Monthly Off selection mismatch: requested ${moDays} day(s), but selected ${selectedMonthlyOffTokens.length} month entitlement(s).` };
      }
      const tokenVal = validateMonthlyOffTokensSelection({
        requestedTokens: selectedMonthlyOffTokens,
        schedule: monthlyOffSchedule,
        requestedDays: moDays,
      });
      if (!tokenVal.valid) {
        return { ok: false, message: tokenVal.errorMessage };
      }
    }

    // Validate Gazetted Holiday Entitlement Tokens
    const gazDays = calculateSubtotal(gazettedLeaves);
    if ((gazDays > 0 || selectedGazettedTokens.length > 0) && (selectedEmployee as any)?.gazettedEligible === false) {
      return { ok: false, message: 'This employee is configured as Not Eligible for Gazetted Holidays in Employee Leave Setup.' };
    }
    if (gazDays > 0 || selectedGazettedTokens.length > 0) {
      if (!gazettedSchedule) {
        return { ok: false, message: 'Gazetted holiday schedule is unavailable.' };
      }
      for (const tok of selectedGazettedTokens) {
        const ent = gazettedSchedule.entitlements.find((e) => e.token === tok);
        if (!ent) {
          return { ok: false, message: `Gazetted holiday entitlement "${tok}" is not found in schedule.` };
        }
        if (!ent.eventDate) {
          return { ok: false, message: `Gazetted holiday "${ent.leaveTypeName}" does not have a configured event date.` };
        }
        const isCasual = (selectedEmployee.payrollStatus || 'Permanent') === 'Casual';
        const entFY = ent.financialYearId || targetFYId;
        const isCasualExceptionApplies = isCasual && entFY === targetFYId;
        if (!isCasualExceptionApplies && selectedEmployee.joiningDate && selectedEmployee.joiningDate > ent.eventDate) {
          return { ok: false, message: `Employee joined on ${selectedEmployee.joiningDate}, after Gazetted holiday event date (${ent.eventDate}).` };
        }
        const lt = gazettedLeaves.find((l) => l.leaveTypeId === ent.leaveTypeId);
        const minReq = typeof lt?.minimumServiceDays === 'number' ? lt.minimumServiceDays : 1;
        const totalServiceAtRef = calculateEmployeeServiceDays(selectedEmployee.joiningDate, leaveStartDate);
        const totalServiceAtEvent = calculateEmployeeServiceDays(selectedEmployee.joiningDate, ent.eventDate);
        if (totalServiceAtRef < minReq) {
          return {
            ok: false,
            message: `Employee does not meet Minimum Service Days requirement for "${ent.leaveTypeName}" (${minReq} days required, employee currently has ${totalServiceAtRef} days).`,
          };
        }
        if (!isCasualExceptionApplies && totalServiceAtEvent < minReq) {
          return {
            ok: false,
            message: `Employee does not meet Minimum Service Days requirement for "${ent.leaveTypeName}" (${minReq} days required, employee had ${totalServiceAtEvent} days on event date).`,
          };
        }
      }
      if (selectedGazettedTokens.length !== gazDays) {
        return { ok: false, message: `Gazetted holiday selection mismatch: requested ${gazDays} day(s), but selected ${selectedGazettedTokens.length} entitlement token(s).` };
      }
      const gazVal = validateGazettedEntitlementsSelection({
        requestedTokens: selectedGazettedTokens,
        schedule: gazettedSchedule,
        requestedDays: gazDays,
      });
      if (!gazVal.valid) {
        return { ok: false, message: gazVal.errorMessage };
      }
    }

    // Validate Islamic / Eid Holiday Entitlement Tokens
    const eidDays = calculateSubtotal(eidLeaves);
    if (eidDays > 0 && (selectedEmployee as any)?.islamicEligible === false) {
      return { ok: false, message: 'This employee is configured as Not Eligible for Islamic Holidays in Employee Leave Setup.' };
    }
    if (eidDays > 0) {
      for (const [rawLtId, requested] of Object.entries(allocatedDays)) {
        if (!requested || requested <= 0) continue;
        const islInfo = resolveIslamicEventInfo(rawLtId, targetFYId);
        if (!islInfo.isIslamic) continue;

        const displayName = islInfo.leaveType?.leaveTypeName || islInfo.event?.eventName || rawLtId;
        if (islInfo.event && islInfo.event.status === 'Inactive') {
          return {
            ok: false,
            message: `Islamic Holiday event "${displayName}" is inactive or not approved for assignment.`,
          };
        }

        const isUnlimited = islInfo.leaveType?.quotaType === 'Unlimited';
        const remaining = getIslamicLeaveRemainingBalance(rawLtId);

        if (!isUnlimited && requested > remaining) {
          return {
            ok: false,
            message: `Requested ${requested} day(s) for "${displayName}" exceeds remaining available entitlement (${remaining} days available).`,
          };
        }

        const maxReq = islInfo.leaveType?.maxAllowedPerRequest || islInfo.event?.approvedDays || islInfo.event?.declaredDays;
        if (!isUnlimited && maxReq && requested > maxReq) {
          return {
            ok: false,
            message: `Maximum allowed per request for "${displayName}" is ${maxReq} days (requested: ${requested}).`,
          };
        }
      }
      if (islamicSchedule?.cfEntitlements) {
        for (const cfEnt of islamicSchedule.cfEntitlements) {
          const cfRequested = allocatedDays[cfEnt.token] || 0;
          if (cfRequested > 0) {
            if (cfRequested > cfEnt.remainingDays) {
              return {
                ok: false,
                message: `Requested ${cfRequested} day(s) for "${cfEnt.leaveTypeName} (${cfEnt.sourceLabel})" exceeds available carried-forward entitlement (${cfEnt.remainingDays} days available).`,
              };
            }
            if (cfEnt.maxAllowedPerRequest && cfRequested > cfEnt.maxAllowedPerRequest) {
              return {
                ok: false,
                message: `Maximum allowed per request for "${cfEnt.leaveTypeName} (${cfEnt.sourceLabel})" is ${cfEnt.maxAllowedPerRequest} days (requested: ${cfRequested}).`,
              };
            }
          }
        }
      }
    }

    const activeAllocatedTypes = Object.entries(allocatedDays).filter(([_, days]) => days > 0);
    const isCombined = activeAllocatedTypes.length > 1;

    for (const [rawLtId, days] of activeAllocatedTypes) {
      const isCF = rawLtId.startsWith('CF_');
      const ltId = isCF ? rawLtId.split('_').slice(3).join('_') : rawLtId;
      const islInfo = resolveIslamicEventInfo(rawLtId, targetFYId);
      const isIsl = islInfo.isIslamic;
      const lt = islInfo.leaveType || leaveTypes.find((l) => l.leaveTypeId === ltId);
      const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
      const isGaz = lt ? isGazettedCategory(lt) : false;



      if (isCombined && lt && lt.allowCombinedLeave === false) {
        return {
          ok: false,
          message: `Combined Leave is not permitted for leave type "${lt.leaveTypeName}".`,
        };
      }
      if (lt && lt.quotaType !== 'Unlimited' && !isGaz && !isIsl && lt.maxAllowedPerRequest && days > lt.maxAllowedPerRequest) {
        return {
          ok: false,
          message: `Maximum allowed per request for ${lt.leaveTypeName} is ${lt.maxAllowedPerRequest} days (requested: ${days}).`,
        };
      }

      if (!isCF && lt?.quotaType === 'Unlimited') {
        continue;
      }

      // Check balance per pool
      let remaining = 0;
      if (isCF && isIsl) {
        const cfEnt = islamicSchedule?.cfEntitlements?.find((e) =>
          e.token === rawLtId || e.leaveTypeId === ltId || (e.matchingEvent && e.matchingEvent.eventId === rawLtId)
        );
        remaining = cfEnt ? cfEnt.remainingDays : getIslamicLeaveRemainingBalance(rawLtId);
      } else if (isIsl) {
        const curEnt = islamicSchedule?.currentFyEntitlements?.find((e) =>
          e.leaveTypeId === ltId || e.token === rawLtId || (e.matchingEvent && (e.matchingEvent.eventId === rawLtId || (islInfo.event && e.matchingEvent.eventId === islInfo.event.eventId))) ||
          (islInfo.canonicalKey && (e.matchingEvent?.holidayKey === islInfo.canonicalKey || getCanonicalIslamicHolidayKey(e.leaveType) === islInfo.canonicalKey))
        );
        remaining = curEnt ? curEnt.remainingDays : getIslamicLeaveRemainingBalance(rawLtId);
      } else if (isMonthlyOff && monthlyOffSchedule) {
        remaining = monthlyOffSchedule.totalAvailable;
      } else if (isGaz && gazettedSchedule) {
        remaining = gazettedSchedule.entitlements.filter(
          (e) => e.leaveTypeId === ltId && (e.state === 'EARNED_AVAILABLE' || e.state === 'CARRIED_FORWARD')
        ).length;
      } else {
        remaining = getCardLeaveRemainingBalance(lt);
      }

      if (days > remaining) {
        const displayName = isCF && isIsl
          ? (islamicSchedule?.cfEntitlements?.find((e) => e.token === rawLtId)?.leaveTypeName || lt?.leaveTypeName || islInfo.event?.eventName || ltId) + ` (Carried Forward)`
          : (lt?.leaveTypeName || islInfo.event?.eventName || ltId);
        return {
          ok: false,
          message: isIsl
            ? `Requested ${days} day(s) for Islamic Holiday "${displayName}" exceeds available entitlement (${remaining} available).`
            : `Insufficient leave balance for ${displayName}. Available: ${remaining}, Requested: ${days}.`,
        };
      }
    }

    // Check Overlap with active records
    const recSnap = await getDocs(
      query(collection(db, 'LeaveRecords'), where('employeeId', '==', selectedEmployee.employeeId))
    );
    const existingRecords = recSnap.docs.map((d) => d.data() as LeaveRecord);

    const overlapResult = findConflictingLeaveRecord(
      leaveStartDate,
      leaveEndDate,
      existingRecords,
      selectedEmployee.employeeId
    );
    if (overlapResult) {
      return {
        ok: false,
        message: overlapResult.errorMessage,
      };
    }
    if (comprehensiveOverlap) {
      return {
        ok: false,
        message: comprehensiveOverlap.errorMessage,
      };
    }

    // Policy warnings: repeat-leave, 30-day notice, and same-month acknowledgement requirements removed per specification
    return { ok: true };
  };

  // Step Navigation Handlers
  const handleNext = async () => {
    setStepError(null);
    setPendingClosureError(null);

    if (currentStep === 1) {
      if (!validateStep1()) return;

      if (!selectedEmployee) {
        setStepError('Please select an employee to assign leave.');
        return;
      }
    } else if (currentStep === 2) {
      if (!validateCategoryStep(cardLeaves)) return;
    } else if (currentStep === 3) {
      if (!validateCategoryStep(monthlyLeaves)) return;
    } else if (currentStep === 4) {
      if (!validateCategoryStep(gazettedLeaves)) return;
    } else if (currentStep === 5) {
      if (!validateCategoryStep(eidLeaves)) return;
      if (totalAssignedDays <= 0) {
        setStepError('Please allocate at least 1 day in at least one category before proceeding to Leave Pass.');
        return;
      }
      // Re-verify all entered leave types across all categories for minimum service days
      const allCheck = validateLeaveAllocationsServiceEligibility(selectedEmployee, allocatedDays, leaveTypes);
      if (!allCheck.valid) {
        setStepError(allCheck.errorMessage || 'Minimum service days validation failed.');
        return;
      }

      if (!selectedEmployee) {
        setStepError('Please select an employee to assign leave.');
        return;
      }

      setVerifyingClosures(true);
      try {
        const [recsSnap, closuresSnap] = await Promise.all([
          getDocs(query(collection(db, 'LeaveRecords'), where('employeeId', '==', selectedEmployee.employeeId))),
          getDocs(query(collection(db, 'LeaveClosures'), where('employeeId', '==', selectedEmployee.employeeId))),
        ]);

        const empLeaveRecords = recsSnap.docs.map((d) => d.data() as LeaveRecord);
        const empClosures = closuresSnap.docs.map((d) => d.data() as LeaveClosure);

        const closedLeaveIds = new Set<string>();
        empClosures.forEach((c) => {
          if (c.leaveId) closedLeaveIds.add(c.leaveId);
        });

        const unresolvedRecords = empLeaveRecords.filter((rec) => {
          if (rec.employeeId !== selectedEmployee.employeeId) return false;
          const status = String(rec.status || '').trim();
          if (status === 'Cancelled' || status === 'Rejected') return false;
          if (closedLeaveIds.has(rec.leaveId) || status === 'Returned' || status === 'Closed') {
            return false;
          }
          return true;
        });

        if (unresolvedRecords.length > 0) {
          const formattedRecords = unresolvedRecords.map((r) => {
            const liveSt = getAuthoritativeLeaveStatus(r, empClosures);
            const endDate = r.leaveEndDate || getRecordActualLeaveEndDate(r);
            return {
              leaveId: r.leaveId,
              leaveStartDate: r.leaveStartDate,
              leaveEndDate: endDate,
              expectedReturnDate: r.expectedReturnDate,
              status: liveSt,
            };
          });

          const isPlural = unresolvedRecords.length > 1;
          const title = 'Previous Leave Closure Pending!';
          const message = isPlural
            ? 'This employee has existing leave records without completed closures. Please complete all previous leave closures before assigning a new leave.'
            : 'This employee has an existing leave record without a completed closure. Please complete the previous leave closure before assigning a new leave.';

          setPendingClosureError({
            title,
            message,
            records: formattedRecords,
          });

          setStepError(null);
          setVerifyingClosures(false);
          return;
        }
      } catch (err: any) {
        console.error('Error verifying previous leave closures:', err);
        setStepError('Failed to verify previous leave closure status. Please check your network connection and try again.');
        setVerifyingClosures(false);
        return;
      }
      setVerifyingClosures(false);
    }
    setCurrentStep((prev) => Math.min(6, prev + 1));
  };

  const handleBack = () => {
    setStepError(null);
    setCurrentStep((prev) => Math.max(1, prev - 1));
  };

  // Final Safe Atomic Submission
  const handleConfirmAndAssign = async () => {
    if (!canAssignLeaves) {
      setStepError('Permission denied: you do not have permission to assign leaves.');
      return;
    }
    if (!selectedEmployee) return;
    if (userProfile && !isInActiveFarmScope(userProfile, selectedFarmId, selectedEmployee.farm)) {
      setStepError(`Access denied: you do not have farm-level access to assign leaves for Farm "${selectedEmployee.farm}".`);
      return;
    }
    setStepError(null);
    setSubmitting(true);

    try {
      const val = await validateFullAssignment();
      if (!val.ok) {
        setStepError(val.message || 'Validation failed.');
        setSubmitting(false);
        return;
      }

      if (!selectedEmployee) return;

      const now = new Date().toISOString();
      const todayStr = now.split('T')[0];
      const nowTimeStr = new Date().toLocaleTimeString('en-US', { hour12: true });

      // Fetch fresh scoped records to compute collision-safe Leave ID sequence
      const freshExisting = await queryByActiveFarmScope<LeaveRecord>(
        'LeaveRecords',
        'farmId',
        userProfile,
        selectedFarmId
      );
      const leaveId = await generateNextLeaveId(freshExisting);

      const isFuture = leaveStartDate > todayStr;
      const leaveStatus = isFuture ? 'Scheduled' : 'Active';

      // Re-validate gazetted entitlements against fresh database records to prevent duplicate consumption
      const gazDaysTotal = calculateSubtotal(gazettedLeaves);
      if (gazDaysTotal > 0 || selectedGazettedTokens.length > 0) {
        if (selectedGazettedTokens.length !== gazDaysTotal) {
          setStepError(`Gazetted holiday selection mismatch: requested ${gazDaysTotal} day(s), but selected ${selectedGazettedTokens.length} token(s).`);
          setSubmitting(false);
          return;
        }

        const freshGazSchedule = getMultiFYGazettedSchedule({
          employee: selectedEmployee,
          financialYearIds: [prevFYId, targetFYId],
          gazettedLeaveTypes: gazettedLeaves,
          holidayEvents,
          leaveRecords: freshExisting,
          extensions: employeeExtensions,
          closures: employeeClosures,
          referenceDate: leaveStartDate,
          carryForwardRecords: employeeCarryForwardRecords,
          employeeQuotas: Object.values(employeeFYQuotas),
        });

        const freshGazVal = validateGazettedEntitlementsSelection({
          requestedTokens: selectedGazettedTokens,
          schedule: freshGazSchedule,
          requestedDays: gazDaysTotal,
        });

        if (!freshGazVal.valid) {
          setStepError(freshGazVal.errorMessage || 'Selected Gazetted entitlement is no longer available.');
          setSubmitting(false);
          return;
        }
      }

      // Re-validate Monthly Off entitlements against fresh database records to prevent duplicate consumption
      const moDaysTotal = allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || 0;
      if (moDaysTotal > 0 || selectedMonthlyOffTokens.length > 0) {
        if (selectedMonthlyOffTokens.length !== moDaysTotal) {
          setStepError(`Monthly Off selection mismatch: requested ${moDaysTotal} day(s), but selected ${selectedMonthlyOffTokens.length} month(s).`);
          setSubmitting(false);
          return;
        }

        const freshMoSchedule = getMultiFYMonthlyOffSchedule({
          employee: selectedEmployee,
          financialYearIds: [prevFYId, targetFYId],
          monthlyLeaveTypes: leaveTypes.filter(isMonthlyOffLeaveType),
          leaveRecords: freshExisting,
          extensions: employeeExtensions,
          closures: employeeClosures,
          minimumServiceDays: getMonthlyOffMinimumServiceDays(leaveTypes),
          referenceDate: leaveStartDate,
          carryForwardRecords: employeeCarryForwardRecords,
          employeeQuotas: Object.values(employeeFYQuotas),
          designationMonthlyOffConfigs,
          forfeitureRecords: Object.values(employeeForfeitures),
        });

        const freshMoVal = validateMonthlyOffTokensSelection({
          requestedTokens: selectedMonthlyOffTokens,
          schedule: freshMoSchedule,
          requestedDays: moDaysTotal,
        });

        if (!freshMoVal.valid) {
          setStepError(freshMoVal.errorMessage || 'Selected Monthly Off entitlement is no longer available.');
          setSubmitting(false);
          return;
        }
      }

      // Re-validate Islamic / Eid entitlements against fresh database records to prevent duplicate consumption
      const eidDaysTotal = calculateSubtotal(eidLeaves);
      if (eidDaysTotal > 0) {
        const freshIslamicSchedule = calculateEmployeeIslamicSchedule({
          employee: selectedEmployee,
          financialYearId: targetFYId,
          islamicLeaveTypes: eidLeaves,
          holidayEvents: islamicHolidayEvents,
          leaveRecords: freshExisting,
          extensions: employeeExtensions,
          closures: employeeClosures,
          carryForwardRecords: employeeCarryForwardRecords,
          employeeQuotas: Object.values(employeeFYQuotas),
          quotaSetup: employeeQuotaSetup,
          balances: employeeBalances,
        });

        for (const [rawLtId, requested] of Object.entries(allocatedDays)) {
          if (!requested || requested <= 0) continue;
          const islInfo = resolveIslamicEventInfo(rawLtId, targetFYId);
          if (!islInfo.isIslamic) continue;

          const lt = islInfo.leaveType;
          const isUnlimited = lt?.quotaType === 'Unlimited';
          const hNum = islInfo.hNum;
          const holidayKey = islInfo.canonicalKey;

          const curEnt = freshIslamicSchedule?.currentFyEntitlements?.find((e) =>
            (hNum && holidayKey && e.hNum === hNum && e.holidayKey === holidayKey) ||
            e.leaveTypeId === rawLtId ||
            e.token === rawLtId ||
            (e.matchingEvent && (e.matchingEvent.eventId === rawLtId || (islInfo.event && e.matchingEvent.eventId === islInfo.event.eventId)))
          );
          const cfEnt = islInfo.isCarriedForward
            ? freshIslamicSchedule?.cfEntitlements?.find((e) =>
                (hNum && holidayKey && e.hNum === hNum && e.holidayKey === holidayKey) ||
                e.token === rawLtId || e.leaveTypeId === rawLtId || (e.matchingEvent && e.matchingEvent.eventId === rawLtId)
              )
            : null;

          const remaining = islInfo.isCarriedForward
            ? (cfEnt ? cfEnt.remainingDays : 0)
            : (curEnt ? curEnt.remainingDays : getIslamicLeaveRemainingBalance(rawLtId));

          const displayName = `${islInfo.event?.eventName || islInfo.leaveType?.leaveTypeName || rawLtId} (${islInfo.hijriYear || (islInfo.isCarriedForward ? prevHijriYear : curHijriYear)})`;

          const isAlreadyAssigned = (freshExisting || []).some((rec) => {
            if (!rec || rec.employeeId !== selectedEmployee.employeeId) return false;
            const st = String(rec.status || '').toLowerCase();
            if (st === 'cancelled' || st === 'rejected') return false;
            const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
            return allocs.some((a: any) => {
              if (!a || Number(a.days || 0) <= 0) return false;
              if (a.eventId && islInfo.event?.eventId && a.eventId === islInfo.event.eventId) {
                const aHNum = getHijriYearFromRecord(a);
                if (!aHNum || aHNum === hNum) return true;
              }
              return isRecordMatchForIslamicEvent(a, islInfo.event, hNum, holidayKey || undefined);
            });
          });

          if (isAlreadyAssigned || (!isUnlimited && requested > remaining)) {
            setStepError(
              `Authoritative Duplicate Check Failed: "${displayName}" has already been assigned or exceeds available entitlement (${remaining} day(s) remaining).`
            );
            setSubmitting(false);
            return;
          }
        }
      }

      // Explicit Authoritative Backend Duplicate Checks:
      // 1. Monthly Off duplicate check
      if (selectedMonthlyOffTokens.length > 0) {
        const alreadyConsumedTokens = new Set<string>();
        freshExisting.forEach((rec) => {
          if (rec.employeeId !== selectedEmployee.employeeId) return;
          const st = String(rec.status || '').trim();
          if (st === 'Cancelled' || st === 'Rejected' || st === 'Voided') return;
          const list = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
          list.forEach((slt: any) => {
            if (isMonthlyOffLeaveType(slt) && Array.isArray(slt.consumedEntitlements)) {
              slt.consumedEntitlements.forEach((tok: string) => alreadyConsumedTokens.add(tok));
            }
          });
        });

        for (const tok of selectedMonthlyOffTokens) {
          if (alreadyConsumedTokens.has(tok)) {
            const displayMonth = getMonthlyOffDisplayName({ consumedEntitlements: [tok] });
            setStepError(
              `Authoritative Duplicate Check Failed: Monthly Off for ${displayMonth} (${tok}) has already been assigned to this employee.`
            );
            setSubmitting(false);
            return;
          }
        }
      }

      // 2. Gazetted Holidays duplicate check
      if (selectedGazettedTokens.length > 0) {
        const alreadyConsumedGaz = new Set<string>();
        freshExisting.forEach((rec) => {
          if (rec.employeeId !== selectedEmployee.employeeId) return;
          const st = String(rec.status || '').trim();
          if (st === 'Cancelled' || st === 'Rejected' || st === 'Voided') return;
          const list = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
          list.forEach((slt: any) => {
            if (isGazettedCategory(slt) && Array.isArray(slt.consumedEntitlements)) {
              slt.consumedEntitlements.forEach((tok: string) => alreadyConsumedGaz.add(tok));
            }
          });
        });

        for (const tok of selectedGazettedTokens) {
          if (alreadyConsumedGaz.has(tok)) {
            setStepError(
              `Authoritative Duplicate Check Failed: Gazetted Holiday entitlement (${tok}) has already been assigned to this employee.`
            );
            setSubmitting(false);
            return;
          }
        }
      }

      // 3. Explicit Authoritative Forfeiture Checks
      for (const tok of selectedMonthlyOffTokens) {
        const baseMonth = tok.replace(/^CF_/, '').split('_')[0];
        if (
          employeeForfeitures[tok] ||
          employeeForfeitures[`${selectedEmployee.employeeId}_${tok}`] ||
          employeeForfeitures[baseMonth] ||
          employeeForfeitures[`${selectedEmployee.employeeId}_${baseMonth}`]
        ) {
          setStepError(`Cannot assign leave: Monthly Off entitlement (${tok}) has been permanently forfeited.`);
          setSubmitting(false);
          return;
        }
      }
      for (const tok of selectedGazettedTokens) {
        if (employeeForfeitures[tok] || employeeForfeitures[`${selectedEmployee.employeeId}_${tok}`]) {
          setStepError(`Cannot assign leave: Gazetted Holiday entitlement (${tok}) has been permanently forfeited.`);
          setSubmitting(false);
          return;
        }
      }
      for (const [rawLtId, days] of Object.entries(allocatedDays)) {
        if (days > 0 && (employeeForfeitures[rawLtId] || employeeForfeitures[`${selectedEmployee.employeeId}_${rawLtId}`])) {
          setStepError(`Cannot assign leave: Selected leave opportunity (${rawLtId}) has been permanently forfeited.`);
          setSubmitting(false);
          return;
        }
      }

      const childLeaveDetails: ChildLeaveDetail[] = [];
      const selectedList: SelectedLeaveTypeAllocation[] = [];

      for (const [rawLtId, days] of Object.entries(allocatedDays)) {
        if (!days || days <= 0) continue;
        const isCF = rawLtId.startsWith('CF_');
        const ltId = isCF ? rawLtId.split('_').slice(3).join('_') : rawLtId;
        const sourceFYIdFromToken = isCF ? rawLtId.split('_')[1] : targetFYId;
        const islInfo = resolveIslamicEventInfo(rawLtId, targetFYId);
        const isIsl = islInfo.isIslamic;
        const lt = islInfo.leaveType || leaveTypes.find((l) => l.leaveTypeId === ltId);
        const bal = employeeBalances[ltId];
        const isUnlimited = !isCF && lt?.quotaType === 'Unlimited';
        const isMonthlyOff = ltId === MONTHLY_OFF_LEAVE_TYPE_ID;
        const isGaz = lt ? isGazettedCategory(lt) : false;

        // Non-Quota Category 1: Monthly Off
        if (isMonthlyOff && selectedMonthlyOffTokens.length > 0) {
          for (const tok of selectedMonthlyOffTokens) {
            const tokInfo = monthlyOffSchedule?.tokens.find((t) => t.token === tok);
            const isTokCF = tokInfo?.isCarriedForward || tok.startsWith('CF_');
            const displayLabel = isTokCF
              ? `${getMonthlyOffDisplayName({ consumedEntitlements: [tok] })} (Carried Forward from ${tokInfo?.sourceFinancialYearId || 'Prev FY'})`
              : getMonthlyOffDisplayName({ consumedEntitlements: [tok] });

            const tokFY = getFinancialYearFromToken(tok);
            const detail: ChildLeaveDetail = {
              leaveTypeId: ltId,
              leaveTypeName: displayLabel,
              days: 1,
              previousBalance: '—',
              deductedDays: 1,
              remainingBalance: '—',
              consumedEntitlements: [tok],
              category: 'Monthly Off Leaves',
              financialYearId: isTokCF ? (tokInfo?.sourceFinancialYearId || prevFYId) : tokFY,
              monthYearLabel: displayLabel,
              isCarriedForward: isTokCF,
              sourceFinancialYearId: tokInfo?.sourceFinancialYearId,
            };
            childLeaveDetails.push(detail);

            const alloc: SelectedLeaveTypeAllocation = {
              leaveTypeId: ltId,
              leaveTypeName: displayLabel,
              days: 1,
              previousBalance: '—',
              deductedDays: 1,
              remainingBalance: '—',
              consumedEntitlements: [tok],
              category: 'Monthly Off Leaves',
              financialYearId: isTokCF ? (tokInfo?.sourceFinancialYearId || prevFYId) : tokFY,
              monthYearLabel: displayLabel,
              isCarriedForward: isTokCF,
              sourceFinancialYearId: tokInfo?.sourceFinancialYearId,
            };
            selectedList.push(alloc);
          }
          continue;
        }

        // Non-Quota Category 2: Gazetted Public Holidays
        if (isGaz && selectedGazettedTokens.length > 0) {
          const gazTokensForThisLT = selectedGazettedTokens.filter((tok) => {
            const e = gazettedSchedule?.entitlements.find((x) => x.token === tok || (x as any).eventId === tok);
            return e ? e.leaveTypeId === ltId : (tok.includes(ltId) || tok.endsWith(ltId));
          });

          for (const tok of gazTokensForThisLT) {
            const tokEnt = gazettedSchedule?.entitlements.find((e) => e.token === tok || (e as any).eventId === tok);
            const holidayName = tokEnt?.leaveTypeName || lt?.leaveTypeName || ltId;
            const tokFY = tokEnt?.financialYearId || (tok.startsWith('FY-') ? tok.split('_')[0] : targetFYId);
            const eventDate = tokEnt?.eventDate;

            const consumedTokens = Array.from(new Set([
              tok,
              tokEnt?.token,
              (tokEnt as any)?.eventId,
              tok.startsWith(`${tokFY}_`) ? tok.replace(`${tokFY}_`, '') : null,
            ].filter(Boolean) as string[]));

            const detail: ChildLeaveDetail = {
              leaveTypeId: ltId,
              leaveTypeName: holidayName,
              days: 1,
              previousBalance: '—',
              deductedDays: 1,
              remainingBalance: '—',
              consumedEntitlements: consumedTokens,
              category: 'Gazetted Leaves',
              financialYearId: tokEnt?.isCarriedForward ? (tokEnt.sourceFinancialYearId || prevFYId) : tokFY,
              eventName: holidayName,
              eventDate,
              isCarriedForward: tokEnt?.isCarriedForward,
              sourceFinancialYearId: tokEnt?.sourceFinancialYearId,
            };
            childLeaveDetails.push(detail);

            const alloc: SelectedLeaveTypeAllocation = {
              leaveTypeId: ltId,
              leaveTypeName: holidayName,
              days: 1,
              previousBalance: '—',
              deductedDays: 1,
              remainingBalance: '—',
              consumedEntitlements: consumedTokens,
              category: 'Gazetted Leaves',
              financialYearId: tokEnt?.isCarriedForward ? (tokEnt.sourceFinancialYearId || prevFYId) : tokFY,
              eventName: holidayName,
              eventDate,
              isCarriedForward: tokEnt?.isCarriedForward,
              sourceFinancialYearId: tokEnt?.sourceFinancialYearId,
            };
            selectedList.push(alloc);
          }
          continue;
        }

        // Non-Quota Category 3: Islamic Holidays
        if (isIsl) {
          const cfIslamicEnt = islInfo.isCarriedForward && islamicSchedule ? islamicSchedule.cfEntitlements.find((e) =>
            (islInfo.hNum && islInfo.canonicalKey && e.hNum === islInfo.hNum && e.holidayKey === islInfo.canonicalKey) ||
            e.token === rawLtId
          ) : null;
          const curBal = getIslamicLeaveRemainingBalance(rawLtId);
          const curRemaining = typeof curBal === 'number' ? curBal : (islInfo.isCarriedForward ? cfIslamicEnt?.remainingDays ?? '—' : '—');
          const newRemaining = typeof curRemaining === 'number' ? Math.max(0, curRemaining - days) : '—';

          const matchingIslamicEv = islInfo.event || (islamicHolidayEvents || []).find((ev) =>
            (islInfo.canonicalKey && ev.holidayKey === islInfo.canonicalKey && (
              (islInfo.hNum && (ev.hijriYear?.includes(String(islInfo.hNum)) || (ev.startDate && getHijriYearNumber(ev.startDate) === islInfo.hNum))) ||
              (islInfo.isCarriedForward && (ev.financialYearId === prevFYId || ev.financialYearId === 'FY-2025-26')) ||
              (!islInfo.isCarriedForward && (ev.financialYearId === targetFYId || ev.financialYearId === 'FY-2026-27'))
            ))
          );

          const holidayBaseName = islInfo.event?.eventName || matchingIslamicEv?.eventName || islInfo.leaveType?.leaveTypeName || lt?.leaveTypeName || islInfo.canonicalKey || ltId;
          const hYearDisplay = islInfo.hijriYear || (islInfo.isCarriedForward ? prevHijriYear : curHijriYear);
          const holidayName = `${holidayBaseName} (${hYearDisplay})`;

          const originalEventId = matchingIslamicEv?.eventId || islInfo.event?.eventId || rawLtId;
          const originalHijriYear = matchingIslamicEv?.hijriYear || islInfo.hijriYear || (islInfo.hNum ? `${islInfo.hNum} AH` : curHijriYear);
          const canonicalHolidayKey = islInfo.canonicalKey || matchingIslamicEv?.holidayKey || '';

          const eventToken = (islInfo.hNum && islInfo.canonicalKey) ? getIslamicEventToken(islInfo.hNum, islInfo.canonicalKey) : rawLtId;
          const eventIdToken = matchingIslamicEv?.eventId || eventToken;
          const consumedTokens = Array.from(new Set([originalEventId, eventToken, eventIdToken, rawLtId, islInfo.leaveType?.leaveTypeId])).filter(Boolean) as string[];

          const eventStartDate = matchingIslamicEv?.startDate || (matchingIslamicEv?.gregorianDates ? matchingIslamicEv.gregorianDates[0] : (matchingIslamicEv?.eventDates ? matchingIslamicEv.eventDates[0] : undefined));
          const eventHijriDate = matchingIslamicEv?.hijriDates?.join(', ') || (matchingIslamicEv as any)?.hijriStartDate || `${hYearDisplay} Event`;

          const targetYearForSave = matchingIslamicEv?.financialYearId
            || islInfo.event?.financialYearId
            || (matchingIslamicEv?.startDate ? getFinancialYearFromDate(matchingIslamicEv.startDate) : undefined)
            || (islInfo.hNum ? getFinancialYearIdForHijriYear(islInfo.hNum) : (islInfo.isCarriedForward ? prevFYId : targetFYId));

          const displayGregDate = eventStartDate ? formatDateToDDMonYYYY(eventStartDate) : undefined;

          const detail: ChildLeaveDetail = {
            leaveTypeId: islInfo.leaveType?.leaveTypeId || ltId,
            leaveTypeName: holidayName,
            days,
            previousBalance: curRemaining,
            deductedDays: days,
            remainingBalance: newRemaining,
            consumedEntitlements: consumedTokens,
            category: 'Islamic Holidays',
            financialYearId: targetYearForSave,
            eventName: holidayBaseName,
            eventId: originalEventId,
            hijriYear: originalHijriYear,
            holidayKey: canonicalHolidayKey,
            eventDate: eventStartDate,
            gregorianDate: displayGregDate,
            hijriDate: eventHijriDate,
            isCarriedForward: islInfo.isCarriedForward,
            sourceFinancialYearId: islInfo.isCarriedForward ? (matchingIslamicEv?.financialYearId || 'FY-2025-26') : undefined,
          };
          childLeaveDetails.push(detail);

          const alloc: SelectedLeaveTypeAllocation = {
            leaveTypeId: islInfo.leaveType?.leaveTypeId || ltId,
            leaveTypeName: holidayName,
            days,
            previousBalance: curRemaining,
            deductedDays: days,
            remainingBalance: newRemaining,
            consumedEntitlements: consumedTokens,
            category: 'Islamic Holidays',
            financialYearId: targetYearForSave,
            eventName: holidayBaseName,
            eventId: originalEventId,
            hijriYear: originalHijriYear,
            holidayKey: canonicalHolidayKey,
            eventDate: eventStartDate,
            gregorianDate: displayGregDate,
            hijriDate: eventHijriDate,
            isCarriedForward: islInfo.isCarriedForward,
            sourceFinancialYearId: islInfo.isCarriedForward ? (matchingIslamicEv?.financialYearId || 'FY-2025-26') : undefined,
          };
          selectedList.push(alloc);
          continue;
        }

        // Non-Quota Category 4: Leave Without Pay (LWP)
        const isLWP = ltId === 'LT-005' || ltId === 'LT-004' || lt?.leaveCode === 'LWP' || (lt?.leaveTypeName || '').toLowerCase().includes('without pay');
        if (isLWP || isUnlimited) {
          const detail: ChildLeaveDetail = {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
            previousBalance: 'Unlimited',
            deductedDays: days,
            remainingBalance: 'Unlimited',
            category: 'Card Leaves',
            financialYearId: targetFYId,
          };
          childLeaveDetails.push(detail);

          const alloc: SelectedLeaveTypeAllocation = {
            leaveTypeId: ltId,
            leaveTypeName: lt?.leaveTypeName || ltId,
            days,
            previousBalance: 'Unlimited',
            deductedDays: days,
            remainingBalance: 'Unlimited',
            category: 'Card Leaves',
            financialYearId: targetFYId,
          };
          selectedList.push(alloc);
          continue;
        }

        // Quota-Based Categories: Annual Leave, Casual Leave, Sick Leave (AL, CL, SL)
        const prevRemaining = getCardLeaveRemainingBalance(lt);
        const newRemaining = Math.max(0, prevRemaining - days);

        const detail: ChildLeaveDetail = {
          leaveTypeId: ltId,
          leaveTypeName: lt?.leaveTypeName || ltId,
          days,
          previousBalance: prevRemaining,
          deductedDays: days,
          remainingBalance: newRemaining,
          category: 'Card Leaves',
          financialYearId: targetFYId,
        };
        childLeaveDetails.push(detail);

        const alloc: SelectedLeaveTypeAllocation = {
          leaveTypeId: ltId,
          leaveTypeName: lt?.leaveTypeName || ltId,
          days,
          previousBalance: prevRemaining,
          deductedDays: days,
          remainingBalance: newRemaining,
          category: 'Card Leaves',
          financialYearId: targetFYId,
        };
        selectedList.push(alloc);
      }

      const targetEmpFarm = resolveCanonicalFarmId(
        selectedEmployee.farm ||
          selectedEmployee.farmId ||
          (userFarmId && userFarmId !== 'ALL' ? userFarmId : '') ||
          '',
        farms
      );
      const empDocId = await resolveEmployeeDocId(db, selectedEmployee.employeeId, selectedEmployee.docId);

      const batch = writeBatch(db);

      // 1. LeaveRecord document
      const leaveRef = doc(db, 'LeaveRecords', leaveId);
      const newRecord: LeaveRecord = {
        leaveId,
        employeeId: selectedEmployee.employeeId,
        employeeName: selectedEmployee.employeeName,
        farmId: targetEmpFarm,
        designation: selectedEmployee.designation,
        leaveStartDate,
        leaveEndDate,
        expectedReturnDate,
        totalLeaveDays: totalAssignedDays,
        selectedLeaveTypes: selectedList,
        status: leaveStatus,
        remarks: remarks || '',
        returnFromLastLeaveDate: lastReturnFromLastLeaveDate || undefined,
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
        farm: targetEmpFarm,
        designation: selectedEmployee.designation,
        leaveStartDate,
        leaveEndDate,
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

      // 3. Sync authoritative live balance and quota values dynamically
      const freshRecords = [...allLeaveRecords, newRecord];
      syncAuthoritativeFirestoreLeaveData({
        batch,
        db,
        employeeId: selectedEmployee.employeeId,
        employee: { ...selectedEmployee, farm: targetEmpFarm },
        farmId: targetEmpFarm,
        financialYearId: targetFYId,
        leaveRecords: freshRecords,
        extensions: employeeExtensions,
        closures: employeeClosures,
        leaveTypes,
        holidayEvents,
        quotas: Object.values(employeeFYQuotas),
        userName: userProfile?.fullName || 'Staff',
        quotaSetup: employeeQuotaSetup,
        balances: Object.values(employeeBalances),
        carryForwardRecords: employeeCarryForwardRecords,
        encashmentRecords: Object.values(employeeEncashments),
      });

      // 4. Update employee duty status if active today or past
      if (!isFuture) {
        const empRef = doc(db, 'Employees', empDocId);
        batch.update(empRef, {
          dutyStatus: 'On Leave',
          lastUpdated: now,
        });
      }

      await withExponentialBackoff(() => batch.commit());

      onSuccess(`Leave successfully assigned! Leave ID: ${leaveId} (${totalAssignedDays} Days). Status: ${leaveStatus}.`);

      // Reset Wizard state completely
      setCurrentStep(1);
      setSelectedEmpId('');
      setSelectedEmployee(null);
      setEmployeeEncashments({});
      setAllocatedDays({});
      setSelectedMonthlyOffTokens([]);
      setSelectedGazettedTokens([]);
      setRemarks('');
      setEmpSearchFilter('');
      setIsSuggestionsOpen(false);
      setHighlightedIndex(-1);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.WRITE,
        `LeaveRecords|LeavesTransactions|EmployeeQuotas|LeaveBalances|Employees/${selectedEmployee?.docId || selectedEmployee?.employeeId || 'unknown'}`,
        auth.currentUser
      );
      console.error('Error assigning leave:', err);
      setStepError('Failed to assign leave: ' + ((err as Error)?.message || ''));
    } finally {
      setSubmitting(false);
    }
  };

  // Filtered/matching employees for Step 1 integrated autocomplete
  const matchingEmployees = React.useMemo(() => {
    const q = empSearchFilter.trim().toLowerCase();
    const scoped = employees.filter((e) => {
      if (userProfile ? !isInActiveFarmScope(userProfile, selectedFarmId, e.farm) : (!isPM && userFarmId && e.farm !== userFarmId)) {
        return false;
      }
      const status = (e.employeeStatus || e.employmentStatus || '').trim().toLowerCase();
      if (status === 'inactive') return false;
      return true;
    });

    if (!q) return [];

    return scoped.filter((e) => {
      const name = (e.employeeName || '').toLowerCase();
      const id = (e.employeeId || '').toLowerCase();
      const farm = (e.farm || '').toLowerCase();
      const desig = (e.designation || '').toLowerCase();
      return name.includes(q) || id.includes(q) || farm.includes(q) || desig.includes(q);
    });
  }, [employees, userProfile, selectedFarmId, isPM, userFarmId, empSearchFilter]);

  const filteredEmployees = matchingEmployees;

  // Reusable Step Header - Exact 6 Steps
  const stepItems = [
    { num: 1, label: 'Employee & Basic Information' },
    { num: 2, label: 'Card Leaves' },
    { num: 3, label: 'Monthly Off Leaves' },
    { num: 4, label: 'Gazetted Leaves' },
    { num: 5, label: 'Islamic Holidays' },
    { num: 6, label: 'Leave Pass' },
  ];

  // Reusable Employee Info Banner on top of Steps 2, 3, 4, 5
  const renderEmployeeBanner = () => {
    if (!selectedEmployee) return null;
    const serviceDays = calculateEmployeeServiceDays(selectedEmployee.joiningDate);
    const serviceFormatted = calculateTotalService(selectedEmployee.joiningDate);
    return (
      <div className="p-4 bg-gradient-to-r from-blue-50/90 via-indigo-50/70 to-slate-50 border border-blue-200/80 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-xs">
            <User className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-slate-900 text-sm truncate">{selectedEmployee.employeeName}</span>
              <span className="font-mono font-bold text-blue-700 bg-white px-2 py-0.5 rounded-md border border-blue-200 text-xs">
                {selectedEmployee.employeeId}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  (selectedEmployee.employeeStatus || selectedEmployee.employmentStatus) === 'Inactive'
                    ? 'bg-rose-100 text-rose-800 border border-rose-300'
                    : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                }`}
              >
                {selectedEmployee.employeeStatus || selectedEmployee.employmentStatus || 'Active'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  (selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string)) === 'On Leave'
                    ? 'bg-amber-100 text-amber-800 border border-amber-300'
                    : (selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string)) === 'Overdue'
                    ? 'bg-rose-100 text-rose-800 border border-rose-300'
                    : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                }`}
              >
                {selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string) || 'Present / On Duty'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-slate-500 text-[11px] mt-0.5 truncate">
              <span>Farm: <strong className="text-slate-700">{selectedEmployee.farm || '—'}</strong></span>
              <span>·</span>
              <span>Designation: <strong className="text-slate-700">{selectedEmployee.designation || '—'}</strong></span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-4 text-xs font-mono shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-blue-200/60">
          <div>
            <span className="text-[10px] text-slate-400 block font-sans uppercase">Joining Date</span>
            <span className="font-semibold text-slate-800">{selectedEmployee.joiningDate || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 block font-sans uppercase">Total Service</span>
            <span className="font-bold text-blue-900">
              {serviceDays} Days <span className="text-[10px] text-slate-500 font-normal">({serviceFormatted})</span>
            </span>
          </div>
        </div>
      </div>
    );
  };

  // Helper to render Leave Type Card
  const renderLeaveTypeCard = (lt: LeaveType, idx?: number) => {
    const isUnlimited = lt.quotaType === 'Unlimited';
    const quotaDoc = employeeFYQuotas[lt.leaveTypeId];
    const setupQuota = employeeQuotaSetup?.basicQuotas?.[lt.leaveTypeId];
    const bal = employeeBalances[lt.leaveTypeId];

    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(targetFYId);

    const usage = selectedEmployee
      ? calculateAuthoritativeLeaveUsage({
          employeeId: selectedEmployee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          financialYearId: targetFYId,
          fyStartDate: fyStart,
          fyEndDate: fyEnd,
          leaveRecords: allLeaveRecords,
          extensions: employeeExtensions,
          closures: employeeClosures,
        })
      : { netUsedDays: 0 };

    const hasConfig = quotaDoc !== undefined || setupQuota !== undefined;
    const totalEffectiveQuota = quotaDoc
      ? (quotaDoc.revisedQuota || quotaDoc.originalQuota || 0) + (quotaDoc.carryForward || 0)
      : setupQuota !== undefined
      ? setupQuota
      : bal?.totalQuota ?? 0;

    const usedDays = hasConfig ? usage.netUsedDays : (bal ? bal.used : 0);
    const remaining = getCardLeaveRemainingBalance(lt);

    const currentAlloc = allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0 ? allocatedDays[lt.leaveTypeId] : '';
    const assignedNumber = allocatedDays[lt.leaveTypeId] || 0;
    const remainingAfterAlloc = isUnlimited ? 'Unlimited' : (!selectedEmployee ? '—' : Math.max(0, remaining - assignedNumber));

    // Service Days Eligibility Check (authoritative)
    const serviceEligibility = checkLeaveServiceEligibility(selectedEmployee, lt, leaveStartDate);
    const isServiceIneligible = !serviceEligibility.eligible;
    const isInactive = lt.status === 'Inactive';
    const isQuotaMissing = !isUnlimited && !hasConfig && (bal?.totalQuota === undefined || bal?.totalQuota === 0);
    const isZeroBalance = !isUnlimited && remaining <= 0;

    const isAL =
      (lt.leaveCode || '').toUpperCase() === 'AL' ||
      (lt.leaveTypeName || '').toLowerCase().includes('annual') ||
      lt.leaveTypeId === 'LT-001';

    const encashRec = selectedEmployee
      ? employeeEncashments[targetFYId] ||
        employeeEncashments[`${selectedEmployee.employeeId}_${targetFYId}`] ||
        employeeEncashments[`${targetFYId}_${lt.leaveTypeId}`] ||
        employeeEncashments[`${selectedEmployee.employeeId}_${targetFYId}_${lt.leaveTypeId}`]
      : undefined;

    const leavesEncashed = isAL
      ? (quotaDoc?.encashed ?? encashRec?.encashedDays ?? encashRec?.annualLeaveEncash ?? 0)
      : 0;

    const encashedDisplay = !selectedEmployee ? '—' : `${leavesEncashed}d`;

    const isForfeited = Boolean(
      employeeForfeitures[lt.leaveTypeId] ||
      (selectedEmployee ? employeeForfeitures[`${selectedEmployee.employeeId}_${lt.leaveTypeId}`] : false)
    );

    const isEligible = Boolean(selectedEmployee) && !isInactive && !isServiceIneligible && (isUnlimited || remaining > 0);
    const hasEnteredValue = assignedNumber > 0;
    const isSelected = assignedNumber > 0;
    const isAvailable = isEligible && !isSelected && !isForfeited;

    // Specific Ineligibility Reason
    let ineligibleReason: string | null = null;
    if (!selectedEmployee) {
      ineligibleReason = 'Select an employee in Step 1 to calculate eligibility.';
    } else if (isInactive) {
      ineligibleReason = 'This leave type is marked Inactive in Leave Types Master.';
    } else if (isServiceIneligible) {
      ineligibleReason = `Minimum service required: ${serviceEligibility.requiredDays} Days. Employee current service: ${serviceEligibility.currentServiceDays} Day${serviceEligibility.currentServiceDays === 1 ? '' : 's'}.`;
    } else if (isZeroBalance) {
      ineligibleReason = `No leave quota balance remaining (0 Days available in ${targetFYId}).`;
    } else if (isQuotaMissing) {
      ineligibleReason = 'Leave quota is not configured for this employee in Quota Management.';
    }

    // Retrieve actual carry-forward amount from authoritative CarryForwardRecords & EmployeeQuotas
    // Match the selected financial year and its immediately preceding financial year
    const match = targetFYId.match(/FY-(\d{4})/);
    const prevStartYear = match ? parseInt(match[1], 10) - 1 : null;
    const prevFYId = prevStartYear ? `FY-${prevStartYear}-${String(prevStartYear + 1).slice(-2)}` : null;

    const matchedCF = employeeCarryForwardRecords.find(
      (r) =>
        r.leaveTypeId === lt.leaveTypeId &&
        r.status === 'Completed' &&
        r.newFinancialYearId === targetFYId &&
        (prevFYId ? r.previousFinancialYearId === prevFYId : true)
    ) || employeeCarryForwardRecords.find(
      (r) =>
        r.leaveTypeId === lt.leaveTypeId &&
        r.status === 'Completed' &&
        r.newFinancialYearId === targetFYId
    );

    const carryForwardDays = isUnlimited
      ? 0
      : matchedCF !== undefined
      ? Math.max(0, matchedCF.actualCarryForward ?? 0)
      : Math.max(0, quotaDoc?.carryForward ?? 0);

    // Retrieve Current Year Quota:
    // Actual quota assigned to employee for selected FY and Card Leave type
    let currentYearQuota = 0;
    if (quotaDoc) {
      currentYearQuota = quotaDoc.revisedQuota !== undefined && quotaDoc.revisedQuota !== null
        ? quotaDoc.revisedQuota
        : (quotaDoc.originalQuota ?? 0);
    } else if (setupQuota !== undefined) {
      currentYearQuota = setupQuota;
    } else if (bal && bal.totalQuota !== undefined) {
      currentYearQuota = Math.max(0, bal.totalQuota - carryForwardDays);
    } else {
      currentYearQuota = 0;
    }

    // Display values for the Six Essential Balance Fields
    const cfDisplay = !selectedEmployee ? '—' : isUnlimited ? '0d' : `${carryForwardDays}d`;
    const quotaDisplay = !selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : `${currentYearQuota}d`;
    const usedDisplay = !selectedEmployee ? '—' : `${usedDays}d`;
    const availableDisplay = !selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : `${remaining}d`;
    const assignedDisplay = !selectedEmployee ? '—' : `${assignedNumber}d`;
    const remainingDisplay = !selectedEmployee ? '—' : isUnlimited ? 'Unlimited' : `${remainingAfterAlloc}d`;

    const cardStatusStyle = isForfeited
      ? {
          cardBg: '#E9A3A3',
          cardBorder: '#8B0000',
          titleColor: 'text-[#5c0000]',
          codeColor: 'text-[#8B0000]',
          badgeBg: 'bg-[#8B0000] text-white border border-[#5c0000]',
          innerBoxBg: 'bg-white/90 border-[#8B0000]/30',
          innerLabelColor: 'text-[#5c0000]',
          innerValueColor: 'text-[#5c0000]',
          balanceBoxBg: 'bg-white/95 border-2 border-[#8B0000]/40 text-[#5c0000]',
          balanceLabelColor: 'text-[#5c0000]',
          balanceNumColor: 'text-[#5c0000]',
          assignInputBorder: 'border-[#8B0000]/60 text-[#5c0000]',
          assignLabelColor: 'text-[#5c0000]',
        }
      : isSelected
      ? {
          cardBg: '#A5DDB2',
          cardBorder: '#000000',
          titleColor: 'text-black',
          codeColor: 'text-slate-900',
          badgeBg: 'bg-black text-white border border-black',
          innerBoxBg: 'bg-white/90 border-black/30',
          innerLabelColor: 'text-slate-900',
          innerValueColor: 'text-black',
          balanceBoxBg: 'bg-white/95 border-2 border-black/40 text-black',
          balanceLabelColor: 'text-black',
          balanceNumColor: 'text-black',
          assignInputBorder: 'border-black text-black',
          assignLabelColor: 'text-black',
        }
      : isAvailable
      ? {
          cardBg: '#B9E8C5',
          cardBorder: '#145C2E',
          titleColor: 'text-[#0B2D17]',
          codeColor: 'text-[#145C2E]',
          badgeBg: 'bg-[#145C2E] text-white border border-[#0d3d1e]',
          innerBoxBg: 'bg-white/90 border-[#145C2E]/30',
          innerLabelColor: 'text-[#145C2E]',
          innerValueColor: 'text-slate-900',
          balanceBoxBg: 'bg-white/95 border-2 border-[#145C2E]/40 text-slate-900',
          balanceLabelColor: 'text-[#145C2E]',
          balanceNumColor: 'text-[#145C2E]',
          assignInputBorder: 'border-[#145C2E]/60 text-slate-900 focus:border-[#145C2E] focus:ring-[#145C2E]/20',
          assignLabelColor: 'text-[#145C2E]',
        }
      : {
          cardBg: '',
          cardBorder: '',
          titleColor: 'text-slate-700',
          codeColor: 'text-slate-500',
          badgeBg: 'bg-rose-100 text-rose-800 border border-rose-300',
          innerBoxBg: 'bg-white/90 border-slate-200',
          innerLabelColor: 'text-slate-600',
          innerValueColor: 'text-slate-700',
          balanceBoxBg: 'bg-slate-100/90 border border-slate-200 text-slate-500',
          balanceLabelColor: 'text-slate-500',
          balanceNumColor: 'text-slate-600',
          assignInputBorder: 'border-slate-300 text-slate-800',
          assignLabelColor: 'text-slate-600',
        };

    return (
      <div
        key={`${lt.leaveTypeId}-${idx ?? 0}`}
        onClick={() => {
          if (isAvailable || isSelected) toggleCardLeave(lt);
        }}
        style={
          isForfeited || isSelected || isAvailable
            ? { backgroundColor: cardStatusStyle.cardBg, borderColor: cardStatusStyle.cardBorder }
            : undefined
        }
        className={`p-3.5 rounded-2xl border-2 transition-all relative select-none flex flex-col justify-between ${
          isForfeited
            ? 'shadow-xs cursor-not-allowed'
            : isSelected
            ? 'shadow-sm cursor-pointer'
            : !isEligible
            ? 'bg-slate-50 border-2 border-slate-300 text-slate-500 cursor-not-allowed opacity-75 shadow-sm'
            : 'hover:shadow-md shadow-xs cursor-pointer'
        } space-y-2.5`}
      >
        {/* Card Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {isAvailable || isSelected ? (
              <input
                type="checkbox"
                checked={isSelected}
                onChange={(e) => {
                  e.stopPropagation();
                  toggleCardLeave(lt);
                }}
                onClick={(e) => e.stopPropagation()}
                className={`w-4 h-4 rounded mt-0.5 cursor-pointer shrink-0 ${isSelected ? 'accent-black text-black' : 'accent-[#145C2E] text-[#145C2E]'}`}
                aria-label={`Select ${lt.leaveTypeName}`}
              />
            ) : (
              <input
                type="checkbox"
                disabled
                checked={false}
                className="w-4 h-4 rounded text-slate-300 border-slate-300 mt-0.5 cursor-not-allowed shrink-0 opacity-50"
                aria-label={`Select ${lt.leaveTypeName} (Disabled)`}
              />
            )}
            <div className="min-w-0">
              <span className={`font-bold text-sm block leading-snug truncate ${cardStatusStyle.titleColor}`} title={lt.leaveTypeName}>
                {lt.leaveTypeName}
              </span>
              <span className={`text-[11px] font-mono font-bold block ${cardStatusStyle.codeColor}`}>
                {lt.leaveCode || lt.leaveTypeId}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
            {isForfeited ? (
              <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStatusStyle.badgeBg}`}>
                <Ban className="w-3 h-3 text-white" />
                Forfeited
              </span>
            ) : isSelected ? (
              <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md font-mono ${cardStatusStyle.badgeBg}`}>
                <CheckCircle2 className="w-3 h-3 text-white" />
                Assigned ({assignedNumber}d)
              </span>
            ) : !isEligible ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-300">
                <AlertTriangle className="w-3 h-3 text-rose-600" />
                Not Eligible
              </span>
            ) : (
              <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStatusStyle.badgeBg}`}>
                <CheckCircle2 className="w-3 h-3 text-white" />
                Available
              </span>
            )}
          </div>
        </div>

        {/* In-Card Ineligibility Reason Banner */}
        {!isEligible && ineligibleReason && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-rose-800">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
              <span>{isServiceIneligible ? 'Service Requirement Not Met' : 'Not Eligible'}</span>
            </div>
            <p className="text-[11px] text-rose-700 leading-tight">
              {ineligibleReason}
            </p>
          </div>
        )}

        {/* The Essential Balance Fields */}
        <div className={`p-2.5 rounded-xl border space-y-1.5 text-xs transition-colors shadow-2xs ${cardStatusStyle.innerBoxBg}`}>
          {/* 1. Previous Financial Year Carry Forward */}
          <div className="flex justify-between items-center gap-2">
            <span className={`font-semibold text-[11px] leading-tight ${cardStatusStyle.innerLabelColor}`}>
              Previous Financial Year Carry Forward
            </span>
            <span
              className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                !selectedEmployee
                  ? 'text-slate-400'
                  : carryForwardDays > 0
                  ? isSelected ? 'text-black' : isAvailable ? 'text-blue-800' : cardStatusStyle.innerValueColor
                  : cardStatusStyle.innerValueColor
              }`}
            >
              {cfDisplay}
            </span>
          </div>

          {/* 2. Current Year Quota */}
          <div className="flex justify-between items-center gap-2">
            <span className={`font-semibold text-[11px] leading-tight ${cardStatusStyle.innerLabelColor}`}>
              Current Year Quota
            </span>
            <span
              className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                !selectedEmployee
                  ? 'text-slate-400'
                  : isUnlimited
                  ? isSelected ? 'text-black' : 'text-emerald-800 font-extrabold'
                  : cardStatusStyle.innerValueColor
              }`}
            >
              {quotaDisplay}
            </span>
          </div>

          {/* 3. Already Used */}
          <div className="flex justify-between items-center gap-2">
            <span className={`font-semibold text-[11px] ${cardStatusStyle.innerLabelColor}`}>Already Used</span>
            <span className={`font-mono font-bold tabular-nums text-xs shrink-0 ${cardStatusStyle.innerValueColor}`}>
              {usedDisplay}
            </span>
          </div>

          {isAL ? (
            <>
              {/* 4. Number of Leaves Encashed */}
              <div className="flex justify-between items-center gap-2">
                <span className={`font-semibold text-[11px] ${cardStatusStyle.innerLabelColor}`}>Number of Leaves Encashed</span>
                <span
                  className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                    !selectedEmployee
                      ? 'text-slate-400'
                      : leavesEncashed > 0
                      ? isSelected ? 'text-black font-extrabold' : 'text-amber-800 font-extrabold'
                      : cardStatusStyle.innerValueColor
                  }`}
                >
                  {encashedDisplay}
                </span>
              </div>

              {/* 5. Available Balance */}
              <div className="flex justify-between items-center gap-2">
                <span className={`font-semibold text-[11px] ${cardStatusStyle.innerLabelColor}`}>Available Balance</span>
                <span
                  className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                    isUnlimited
                      ? isSelected ? 'text-black' : 'text-emerald-800'
                      : !selectedEmployee
                      ? 'text-slate-400'
                      : remaining > 0
                      ? cardStatusStyle.innerValueColor
                      : 'text-slate-400'
                  }`}
                >
                  {availableDisplay}
                </span>
              </div>
            </>
          ) : (
            <>
              {/* 4. Available Balance */}
              <div className="flex justify-between items-center gap-2">
                <span className={`font-semibold text-[11px] ${cardStatusStyle.innerLabelColor}`}>Available Balance</span>
                <span
                  className={`font-mono font-bold tabular-nums text-xs shrink-0 ${
                    isUnlimited
                      ? isSelected ? 'text-black' : 'text-emerald-800'
                      : !selectedEmployee
                      ? 'text-slate-400'
                      : remaining > 0
                      ? cardStatusStyle.innerValueColor
                      : 'text-slate-400'
                  }`}
                >
                  {availableDisplay}
                </span>
              </div>

              {/* 5. Currently Assigned */}
              <div className="flex justify-between items-center gap-2">
                <span className={`font-semibold text-[11px] ${cardStatusStyle.innerLabelColor}`}>Currently Assigned</span>
                <span
                  className={`font-mono font-extrabold tabular-nums text-xs shrink-0 ${
                    assignedNumber > 0 ? cardStatusStyle.innerValueColor : 'text-slate-500'
                  }`}
                >
                  {assignedDisplay}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Input Allocation Section with Remaining Balance Box */}
        <div onClick={(e) => e.stopPropagation()} className="pt-1.5 border-t border-black/10 space-y-1.5">
          {/* 6. Remaining Balance Box */}
          <div className={`p-2.5 rounded-xl border flex items-center justify-between transition-colors shadow-2xs ${cardStatusStyle.balanceBoxBg}`}>
            <div className="min-w-0 pr-2">
              <span className={`text-[10px] font-extrabold uppercase tracking-wider block ${cardStatusStyle.balanceLabelColor}`}>
                Remaining Balance
              </span>
              <span className="text-[9px] text-slate-600 block leading-tight font-medium">
                After proposed assignment
              </span>
            </div>
            <div className="shrink-0 text-right">
              <span
                className={`font-mono text-base font-black tabular-nums ${
                  isUnlimited
                    ? isSelected ? 'text-black' : 'text-emerald-800'
                    : !selectedEmployee
                    ? 'text-slate-400'
                    : cardStatusStyle.balanceNumColor
                }`}
              >
                {remainingDisplay}
              </span>
            </div>
          </div>

          {/* Quantity Input Allocation & Clear Action */}
          <div className="flex items-center gap-2">
            <label className={`text-xs font-bold whitespace-nowrap ${cardStatusStyle.assignLabelColor}`}>Assign:</label>
            <input
              type="text"
              inputMode="numeric"
              value={
                editingAllocatedDays[lt.leaveTypeId] !== undefined
                  ? editingAllocatedDays[lt.leaveTypeId]
                  : allocatedDays[lt.leaveTypeId] !== undefined && allocatedDays[lt.leaveTypeId] !== 0
                  ? String(allocatedDays[lt.leaveTypeId])
                  : ''
              }
              placeholder="0"
              disabled={!isAvailable && !isSelected}
              onChange={(e) => {
                const raw = e.target.value.replace(/[^0-9]/g, '');
                let cleaned = raw;
                if (raw.length > 1 && raw.startsWith('0')) {
                  cleaned = raw.replace(/^0+/, '');
                }
                setEditingAllocatedDays({ ...editingAllocatedDays, [lt.leaveTypeId]: cleaned });

                const parsed = parseInt(cleaned, 10) || 0;
                const maxVal = isUnlimited ? 365 : (lt.maxAllowedPerRequest ? Math.min(remaining, lt.maxAllowedPerRequest) : remaining);
                const clamped = Math.min(maxVal, parsed);
                setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: clamped });
              }}
              onBlur={() => {
                setEditingAllocatedDays((prev) => {
                  const copy = { ...prev };
                  delete copy[lt.leaveTypeId];
                  return copy;
                });
                if (allocatedDays[lt.leaveTypeId] === undefined) {
                  setAllocatedDays({ ...allocatedDays, [lt.leaveTypeId]: 0 });
                }
              }}
              className={`flex-1 min-w-0 px-2.5 py-1.5 bg-white border-2 rounded-lg text-xs text-right font-mono font-bold focus:outline-none focus:ring-2 disabled:opacity-40 disabled:bg-slate-100 ${
                hasEnteredValue && isServiceIneligible
                  ? 'border-rose-400 text-rose-700 focus:ring-rose-500/20 focus:border-rose-500'
                  : cardStatusStyle.assignInputBorder
              }`}
              aria-label={`Assigned days for ${lt.leaveTypeName}`}
            />
            {selectedEmployee && (isAvailable || isSelected) && (assignedNumber > 0 || Boolean(editingAllocatedDays[lt.leaveTypeId])) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAllocatedDays((prev) => {
                    const copy = { ...prev };
                    delete copy[lt.leaveTypeId];
                    return copy;
                  });
                  setEditingAllocatedDays((prev) => {
                    const copy = { ...prev };
                    delete copy[lt.leaveTypeId];
                    return copy;
                  });
                }}
                className="px-2 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer shrink-0"
                title="Clear allocation"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Helper to render Authoritative Islamic Leave Type Card (supporting both pools: CF and Current FY)
  const renderIslamicLeaveCard = (entOrLt: IslamicEntitlementInfo | LeaveType) => {
    const isEnt = 'token' in entOrLt && 'entitledDays' in entOrLt;
    const ent = isEnt ? (entOrLt as IslamicEntitlementInfo) : null;
    const lt = isEnt ? ent!.leaveType : (entOrLt as LeaveType);
    const isCF = ent ? ent.isCarriedForward : false;
    const key = ent ? (isCF ? ent.token : ent.leaveTypeId) : lt.leaveTypeId;

    const isUnlimited = ent ? !!ent.isUnlimited : lt.quotaType === 'Unlimited';
    const approvedDays = ent ? ent.entitledDays : (lt.maxAllowedPerRequest || lt.maximumQuota || lt.totalQuota || 2);
    const { prevHijriYear: pHz, curHijriYear: cHz } = getPreviousAndCurrentHijriYears(leaveStartDate || todayDateStr);
    const hijriYear = isCF ? pHz : cHz;

    const baseQuota = isUnlimited
      ? 999999
      : isEnt
      ? ent!.entitledDays
      : getIslamicLeaveRemainingBalance(lt);

    const totalEffectiveQuota = isUnlimited ? 999999 : baseQuota;
    const usedDays = isEnt ? ent!.usedDays : (employeeBalances[lt.leaveTypeId]?.used ?? 0);
    const remaining = isUnlimited ? 999999 : (isEnt ? ent!.remainingDays : getIslamicLeaveRemainingBalance(lt));

    const isForfeited = Boolean(
      employeeForfeitures[key] ||
      (selectedEmployee ? employeeForfeitures[`${selectedEmployee.employeeId}_${key}`] : false)
    );

    const currentAlloc = editingAllocatedDays[key] !== undefined
      ? editingAllocatedDays[key]
      : (allocatedDays[key] !== undefined && allocatedDays[key] !== 0 ? String(allocatedDays[key]) : '');
    const assignedNumber = allocatedDays[key] || 0;
    const remainingAfterAlloc = isUnlimited ? 'Unlimited' : (!selectedEmployee ? '—' : Math.max(0, remaining - assignedNumber));

    // Service Days Eligibility Check
    const serviceEligibility = checkLeaveServiceEligibility(selectedEmployee, lt);
    const isServiceIneligible = !serviceEligibility.eligible;
    const isEmpIslamicIneligible = (selectedEmployee as any)?.islamicEligible === false;
    const hasEnteredValue = assignedNumber > 0;
    const isSelected = assignedNumber > 0;
    const isAvailable = !isForfeited && (isEnt
      ? (ent!.state === 'CARRIED_FORWARD' || ent!.state === 'EARNED_AVAILABLE') && !isEmpIslamicIneligible
      : !!selectedEmployee && !isEmpIslamicIneligible && !isServiceIneligible);

    // Optional Gregorian Dates from configured IslamicHolidayEvents
    const matchingEvent = isEnt && ent!.matchingEvent ? ent!.matchingEvent : (islamicHolidayEvents || []).find((ev) =>
      ev.eventId === lt.leaveTypeId ||
      (lt.leaveCode && ev.holidayKey === lt.leaveCode.toUpperCase()) ||
      (lt.leaveTypeId && lt.leaveTypeId.toUpperCase().includes(ev.holidayKey?.toUpperCase() || '___')) ||
      (ev.eventName && ev.eventName.toLowerCase().includes(lt.leaveTypeName.toLowerCase())) ||
      (lt.leaveTypeName && lt.leaveTypeName.toLowerCase().includes(ev.eventName?.toLowerCase()))
    );

    const holidayKey = (matchingEvent?.holidayKey ||
      (lt.leaveCode && ISLAMIC_HOLIDAY_KEYS.includes(lt.leaveCode.toUpperCase() as any) ? lt.leaveCode.toUpperCase() : null) ||
      (lt.leaveTypeId.includes('FITR') ? 'EID_UL_FITR' :
       lt.leaveTypeId.includes('ADHA') ? 'EID_UL_ADHA' :
       lt.leaveTypeId.includes('MUHARRAM') ? 'MUHARRAM' :
       lt.leaveTypeId.includes('RABI') ? 'RABI_UL_AWWAL' : null)) as IslamicHolidayKey | null;

    const dateSuggestion = holidayKey ? getSuggestedIslamicHolidayDate(holidayKey, isCF ? (ent?.sourceFinancialYearId || prevFYId) : targetFYId) : null;

    const hijriDateDisplay = dateSuggestion?.hijriDescription || (holidayKey ? HOLIDAY_KEY_DEFAULTS[holidayKey]?.hijriName : null) || 'Islamic Calendar Event';
    const gregorianDateDisplay = matchingEvent?.startDate
      ? (matchingEvent.endDate && matchingEvent.endDate !== matchingEvent.startDate
          ? `${formatDateToDDMonYYYY(matchingEvent.startDate)} → ${formatDateToDDMonYYYY(matchingEvent.endDate)}`
          : formatDateToDDMonYYYY(matchingEvent.startDate))
      : dateSuggestion?.suggestedStartDate
      ? formatDateToDDMonYYYY(dateSuggestion.suggestedStartDate)
      : null;

    return (
      <div
        key={key}
        onClick={() => {
          if (isAvailable && !isForfeited) toggleIslamicHoliday(entOrLt);
        }}
        className={`p-4 rounded-2xl border transition relative select-none flex flex-col justify-between ${
          isForfeited
            ? 'bg-rose-50/60 border-2 border-[#991B1B] text-rose-800 opacity-80 cursor-not-allowed shadow-sm'
            : hasEnteredValue && isServiceIneligible
            ? 'bg-rose-50/80 border-rose-400 ring-2 ring-rose-400/40 shadow-sm'
            : isAvailable
            ? isSelected
              ? isCF
                ? 'bg-amber-500/10 border-amber-500 ring-2 ring-amber-400/40 shadow-sm cursor-pointer'
                : 'bg-purple-500/10 border-purple-500 ring-2 ring-purple-400/40 shadow-sm cursor-pointer'
              : isCF
              ? 'bg-white border-2 border-[#166534] hover:border-[#166534] hover:bg-amber-50/30 shadow-sm cursor-pointer'
              : 'bg-white border-2 border-[#166534] hover:border-[#166534] hover:bg-purple-50/30 shadow-sm cursor-pointer'
            : 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-75 shadow-sm'
        } space-y-3`}
      >
        <div className="flex justify-between items-start gap-2">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {isAvailable && !isForfeited ? (
              <input
                type="checkbox"
                checked={isSelected}
                onChange={(e) => {
                  e.stopPropagation();
                  toggleIslamicHoliday(entOrLt);
                }}
                onClick={(e) => e.stopPropagation()}
                className={`w-4 h-4 rounded mt-0.5 cursor-pointer shrink-0 ${
                  isCF
                    ? 'text-amber-600 focus:ring-amber-500'
                    : 'text-purple-600 focus:ring-purple-500'
                } ${isSelected ? (isCF ? 'ring-2 ring-amber-400/60' : 'ring-2 ring-purple-400/60') : ''}`}
                aria-label={`Select ${lt.leaveTypeName} (${key})`}
              />
            ) : (
              <input
                type="checkbox"
                disabled
                checked={false}
                className="w-4 h-4 rounded text-slate-300 border-slate-300 mt-0.5 cursor-not-allowed shrink-0 opacity-50"
                aria-label={`Select ${lt.leaveTypeName} (Disabled)`}
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`font-bold text-xs block leading-tight truncate ${
                    isForfeited ? 'text-rose-900 line-through' : 'text-slate-900'
                  }`}
                  title={lt.leaveTypeName}
                >
                  {lt.leaveTypeName}
                </span>
                <span
                  className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase tracking-wider ${
                    isCF
                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                      : 'bg-purple-50 text-purple-700 border border-purple-200'
                  }`}
                >
                  {isCF
                    ? `From ${ent?.sourceFinancialYearId || prevFYId}`
                    : `Current FY ${ent?.financialYearId || targetFYId}`}
                </span>
              </div>
              <span className={`text-[10px] font-mono font-semibold block ${isCF ? 'text-amber-800' : 'text-purple-700'}`}>
                {lt.leaveCode || lt.leaveTypeId}
              </span>
            </div>
          </div>

          {/* 3-Dot Menu Button ONLY */}
          {!isForfeited && (
            <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveMenuToken(activeMenuToken === key ? null : key);
                }}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                title="Actions"
                aria-label="Actions menu"
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
              {activeMenuToken === key && (
                <div className="absolute right-0 top-full mt-1 w-28 bg-white rounded-xl shadow-lg border border-slate-200 py-1 z-30 animate-in fade-in zoom-in-95">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveMenuToken(null);
                      setForfeitTarget({
                        category: 'Islamic Holidays',
                        opportunityId: key,
                        leaveTypeName: lt.leaveTypeName,
                        leaveTypeId: lt.leaveTypeId,
                        financialYearId: isCF ? (ent?.sourceFinancialYearId || prevFYId) : targetFYId,
                        eventDateOrMonth: gregorianDateDisplay || hijriDateDisplay || '',
                      });
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <span>Forfeit</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Section 2: Status Section (Centered horizontally across full card width) */}
        {isSelected && !isForfeited && (
          <div className="w-full flex justify-center items-center py-0.5" onClick={(e) => e.stopPropagation()}>
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded border flex items-center gap-0.5 ${
                isCF
                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                  : 'bg-purple-100 text-purple-800 border-purple-300'
              }`}
            >
              <CheckCircle2 className={`w-3 h-3 ${isCF ? 'text-amber-600' : 'text-purple-600'}`} />
              {assignedNumber}d
            </span>
          </div>
        )}

        {/* Hijri Dates Information */}
        <div className="p-2 rounded-xl text-[10px] space-y-1 bg-slate-50/90 border border-slate-200/80">
          <div className="flex items-center justify-between text-slate-600">
            <span className="font-semibold text-slate-500 uppercase text-[9px]">Hijri Date:</span>
            <span className="font-bold text-slate-800">{hijriDateDisplay}</span>
          </div>
        </div>

        {/* Service Warning Feedback */}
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
          </div>
        )}

        {/* Required Islamic Holiday Card Information */}
        <div className={`p-3 rounded-xl border space-y-1.5 text-xs transition-colors ${
          isForfeited
            ? 'bg-rose-50/50 border-rose-200'
            : isSelected
            ? isCF
              ? 'bg-amber-50/50 border-amber-200'
              : 'bg-purple-50/50 border-purple-200'
            : 'bg-slate-50/80 border-slate-200'
        }`}>
          <div className="flex justify-between items-center text-slate-600 text-[11px]">
            <span className="font-semibold text-slate-500">Hijri Year:</span>
            <span className="font-mono font-bold text-slate-800">{hijriYear}</span>
          </div>
          <div className="flex justify-between items-center text-slate-600 text-[11px]">
            <span className="font-semibold text-slate-500">Approved Date:</span>
            <span className="font-mono font-bold text-slate-800">{gregorianDateDisplay || 'Date not configured'}</span>
          </div>
          <div className="flex justify-between items-center text-slate-600 text-[11px]">
            <span className="font-semibold text-slate-500">Approved Days:</span>
            <strong className="font-mono text-purple-900">{approvedDays} {approvedDays === 1 ? 'Day' : 'Days'}</strong>
          </div>
          <div className="flex justify-between items-center text-slate-600 text-[11px] border-t border-slate-200/60 pt-1.5">
            <span className="font-semibold text-slate-500">Selected Days:</span>
            <span className={`font-mono font-bold ${isSelected ? 'text-emerald-700' : 'text-slate-400'}`}>
              {isSelected ? `${assignedNumber} Day(s)` : 'Not Selected'}
            </span>
          </div>
        </div>

        {isForfeited && (
          <div className="pt-2 border-t border-slate-200/80">
            <div className="p-2 bg-rose-100/70 border border-rose-300 rounded-xl text-center text-xs font-bold text-rose-800 flex items-center justify-center gap-1.5">
              <Ban className="w-3.5 h-3.5 text-rose-600" />
              <span>Permanently Forfeited</span>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Success Notification Banner */}
      {stepSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-start justify-between gap-3 text-xs text-emerald-800 animate-in fade-in">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <div className="font-semibold">{stepSuccess}</div>
          </div>
          <button
            type="button"
            onClick={() => setStepSuccess(null)}
            className="text-slate-400 hover:text-slate-600 cursor-pointer p-0.5"
            title="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Error Alert Banner */}
      {stepError && !pendingClosureError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-xs text-rose-700">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1 font-semibold">{stepError}</div>
        </div>
      )}

      {/* Previous Leave Closure Pending Modal Dialog (Requirement 5) */}
      {pendingClosureError && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pending-closure-title"
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border-2 border-rose-300 max-w-2xl w-full p-6 space-y-5 animate-in zoom-in-95 relative"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 border border-rose-300 flex items-center justify-center text-rose-600 shrink-0 shadow-2xs">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0 pr-6">
                <h4 id="pending-closure-title" className="text-base font-extrabold text-rose-950">
                  {pendingClosureError.title}
                </h4>
                <p className="text-xs text-rose-800 mt-1 font-medium leading-relaxed">
                  {pendingClosureError.message}
                </p>
                {selectedEmployee && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs bg-rose-50/80 border border-rose-200 rounded-xl px-3 py-1.5 font-medium text-rose-900">
                    <span>Employee: <strong className="font-bold text-slate-900">{selectedEmployee.employeeName}</strong></span>
                    <span>•</span>
                    <span>ID: <strong className="font-mono font-bold text-blue-700">{selectedEmployee.employeeId}</strong></span>
                    {selectedEmployee.farm && (
                      <>
                        <span>•</span>
                        <span>Farm: <strong className="font-bold text-slate-800">{selectedEmployee.farm}</strong></span>
                      </>
                    )}
                  </div>
                )}
              </div>
              {/* Dismiss 'X' Button */}
              <button
                type="button"
                onClick={() => setPendingClosureError(null)}
                className="absolute top-5 right-5 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                aria-label="Close dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Unclosed Records List */}
            {pendingClosureError.records && pendingClosureError.records.length > 0 && (
              <div className="pt-3 border-t border-rose-200/80 space-y-2">
                <span className="text-[11px] font-bold text-rose-900 uppercase tracking-wider block">
                  Outstanding Unclosed Leave Record{pendingClosureError.records.length > 1 ? 's' : ''}:
                </span>
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {pendingClosureError.records.map((r) => (
                    <div
                      key={r.leaveId}
                      className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 border border-rose-200 rounded-xl text-xs font-mono shadow-2xs"
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-md border border-blue-200">
                          {r.leaveId}
                        </span>
                        <span className="text-slate-700 font-sans text-xs">
                          Start Date: <strong className="font-mono text-slate-900">{formatDate(r.leaveStartDate)}</strong>
                        </span>
                        <span className="text-slate-700 font-sans text-xs">
                          End Date / Expected Return: <strong className="font-mono text-slate-900">{formatDate(r.leaveEndDate || r.expectedReturnDate)}</strong>
                        </span>
                      </div>
                      <span
                        className={`font-sans text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                          r.status === 'Overdue'
                            ? 'bg-rose-100 text-rose-800 border-rose-300'
                            : r.status === 'Active'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : 'bg-blue-100 text-blue-800 border-blue-300'
                        }`}
                      >
                        {r.status} (Closure Pending)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPendingClosureError(null)}
                className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => setPendingClosureError(null)}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold shadow-sm transition cursor-pointer"
              >
                OK
              </button>
            </div>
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
                <div ref={searchContainerRef} className="relative">
                  <div className="relative">
                    <input
                      ref={searchInputRef}
                      type="text"
                      data-search-box="true"
                      value={empSearchFilter}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEmpSearchFilter(val);
                        if (
                          selectedEmployee &&
                          val !== `${selectedEmployee.employeeName} (${selectedEmployee.employeeId})`
                        ) {
                          setSelectedEmpId('');
                          setSelectedEmployee(null);
                        }
                        if (val.trim().length > 0) {
                          setIsSuggestionsOpen(true);
                        } else {
                          setIsSuggestionsOpen(false);
                        }
                        setHighlightedIndex(-1);
                      }}
                      onFocus={() => {
                        if (empSearchFilter.trim().length > 0 && !selectedEmployee) {
                          setIsSuggestionsOpen(true);
                        }
                      }}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="Type employee name or ID..."
                      aria-label="Search and select employee"
                      aria-autocomplete="list"
                      aria-expanded={isSuggestionsOpen}
                      className="w-full pl-3.5 pr-9 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 shadow-2xs"
                    />
                    {empSearchFilter && (
                      <button
                        type="button"
                        onClick={handleClearEmployee}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                        title="Clear employee search"
                        aria-label="Clear employee search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Autocomplete Dropdown Panel directly beneath the textbox */}
                  {isSuggestionsOpen && empSearchFilter.trim().length > 0 && (
                    <div
                      role="listbox"
                      aria-label="Matching employees"
                      className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden max-h-60 overflow-y-auto"
                    >
                      {matchingEmployees.length === 0 ? (
                        <div className="p-3.5 text-center text-xs text-slate-500">
                          No matching employees found
                        </div>
                      ) : (
                        <ul ref={suggestionListRef} className="divide-y divide-slate-100 py-1">
                          {matchingEmployees.map((emp, idx) => {
                            const isHighlighted = idx === highlightedIndex;
                            const isCurrentlySelected = emp.employeeId === selectedEmpId;
                            return (
                              <li
                                key={emp.employeeId}
                                role="option"
                                aria-selected={isCurrentlySelected}
                                onClick={() => handleSelectEmployee(emp)}
                                onMouseEnter={() => setHighlightedIndex(idx)}
                                className={`px-3.5 py-2.5 cursor-pointer transition flex items-center justify-between gap-2.5 text-xs ${
                                  isHighlighted
                                    ? 'bg-blue-50 text-blue-900'
                                    : isCurrentlySelected
                                    ? 'bg-blue-50/60 text-slate-900'
                                    : 'hover:bg-slate-50 text-slate-900'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-slate-900 truncate">
                                      {emp.employeeName}
                                    </span>
                                    <span className="font-mono text-[11px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                                      {emp.employeeId}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 truncate">
                                    {emp.farm && (
                                      <span className="truncate">
                                        Farm: <span className="font-medium text-slate-700">{emp.farm}</span>
                                      </span>
                                    )}
                                    {emp.designation && (
                                      <>
                                        <span aria-hidden="true" className="text-slate-300">·</span>
                                        <span className="truncate font-medium text-slate-700">
                                          {emp.designation}
                                        </span>
                                      </>
                                    )}
                                    {(emp.dutyStatus || emp.employeeStatus) && (
                                      <>
                                        <span aria-hidden="true" className="text-slate-300">·</span>
                                        <span
                                          className={`font-medium ${
                                            (emp.dutyStatus || (emp.employeeStatus as string)) === 'Present / On Duty' || (emp.dutyStatus || (emp.employeeStatus as string)) === 'Present/Active'
                                              ? 'text-emerald-700'
                                              : (emp.dutyStatus || (emp.employeeStatus as string)) === 'Overdue'
                                              ? 'text-rose-700'
                                              : 'text-amber-700'
                                          }`}
                                        >
                                          {emp.dutyStatus || (emp.employeeStatus as string) || 'Present / On Duty'}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>

                                {isCurrentlySelected && (
                                  <Check className="w-4 h-4 text-blue-600 shrink-0" />
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Selected Employee Card */}
              {selectedEmployee ? (
                <div className="p-4 bg-blue-50/60 border border-blue-200 rounded-2xl space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-blue-900 text-sm truncate">{selectedEmployee.employeeName}</span>
                      <span className="font-mono font-bold text-blue-700 bg-white px-2 py-0.5 rounded-md border border-blue-200 shrink-0">
                        {selectedEmployee.employeeId}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearEmployee}
                      className="text-[11px] text-blue-600 hover:text-blue-800 font-medium hover:underline cursor-pointer shrink-0 ml-2"
                    >
                      Change
                    </button>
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
                      <span className="text-slate-500 block text-[10px]">Employee Status:</span>
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          (selectedEmployee.employeeStatus || selectedEmployee.employmentStatus) === 'Inactive'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {selectedEmployee.employeeStatus || selectedEmployee.employmentStatus || 'Active'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Duty Status:</span>
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          dutyStatusInfo.isOnLeave || dutyStatusInfo.isOverdue
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {dutyStatusInfo.isOnLeave
                          ? 'On Leave'
                          : dutyStatusInfo.isOverdue
                          ? 'Overdue'
                          : 'Present on Duty'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Joining Date:</span>
                      <span className="font-mono">{selectedEmployee.joiningDate || '—'}</span>
                    </div>
                    {(() => {
                      const alType = leaveTypes.find(
                        (lt) =>
                          (lt.leaveCode || '').toUpperCase() === 'AL' ||
                          (lt.leaveTypeName || '').toLowerCase().includes('annual') ||
                          lt.leaveTypeId === 'LT-001'
                      );
                      const clType = leaveTypes.find(
                        (lt) =>
                          (lt.leaveCode || '').toUpperCase() === 'CL' ||
                          (lt.leaveTypeName || '').toLowerCase().includes('casual') ||
                          lt.leaveTypeId === 'LT-002'
                      );
                      const slType = leaveTypes.find(
                        (lt) =>
                          (lt.leaveCode || '').toUpperCase() === 'SL' ||
                          (lt.leaveTypeName || '').toLowerCase().includes('sick') ||
                          lt.leaveTypeId === 'LT-003'
                      );

                      const alBal = alType ? getCardLeaveRemainingBalance(alType) : 0;
                      const clBal = clType ? getCardLeaveRemainingBalance(clType) : 0;
                      const slBal = slType ? getCardLeaveRemainingBalance(slType) : 0;

                      const formatBalDisplay = (type?: LeaveType, bal?: number) => {
                        if (!type) return '0 Days';
                        if (type.quotaType === 'Unlimited') return 'Unlimited';
                        const val = bal ?? 0;
                        return `${val} ${val === 1 ? 'Day' : 'Days'}`;
                      };

                      if (employeeQuotaSetup && (employeeQuotaSetup.isCompleted || employeeQuotaSetup.status === 'Completed')) {
                        return (
                          <div className="col-span-2 pt-2 border-t border-blue-200/40 space-y-1 text-xs">
                            <div className="font-medium text-slate-700">
                              Quota Setup for Financial Year: <span className="font-bold text-slate-900">{targetFYId}</span> — <span className="font-bold text-emerald-700">Configured</span>
                            </div>
                            <div className="text-slate-700">
                              <span className="font-medium text-slate-600">AL Remaining Balance: </span>
                              <strong className="font-mono font-bold text-slate-900">{formatBalDisplay(alType, alBal)}</strong>
                            </div>
                            <div className="text-slate-700">
                              <span className="font-medium text-slate-600">CL Remaining Balance: </span>
                              <strong className="font-mono font-bold text-slate-900">{formatBalDisplay(clType, clBal)}</strong>
                            </div>
                            <div className="text-slate-700">
                              <span className="font-medium text-slate-600">SL Remaining Balance: </span>
                              <strong className="font-mono font-bold text-slate-900">{formatBalDisplay(slType, slBal)}</strong>
                            </div>
                          </div>
                        );
                      }

                      if (quotaSetupChecked) {
                        return (
                          <div className="col-span-2 pt-2 border-t border-blue-200/40">
                            <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl flex items-center gap-2 text-rose-800 font-semibold text-xs">
                              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                              <span>Cards Leave quota for Selected financial year of this employee is not configured</span>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div className="col-span-2 pt-2 border-t border-blue-200/40 text-slate-400 text-xs py-1">
                          Checking quota configuration...
                        </div>
                      );
                    })()}
                  </div>
                </div>
              ) : (
                <div className="p-6 bg-slate-50 border border-dashed border-slate-300 rounded-2xl text-center text-xs text-slate-400">
                  Search and select an employee above to load live quota balances.
                </div>
              )}
            </div>

            {/* Leave Parameters */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Duty Status
                </label>
                <div className="w-full px-3.5 py-3 bg-slate-50 border border-slate-300 rounded-xl space-y-2 text-xs text-slate-700 shadow-2xs min-h-[42px]">
                  {!selectedEmployee ? null : dutyStatusInfo.isOnLeave ? (
                    <>
                      {/* First Line - Main Status */}
                      <div className="font-bold text-sm text-rose-600 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-rose-500 inline-block shrink-0"></span>
                        <span>On Leave</span>
                      </div>
                      {/* Second Line - Date Information */}
                      <div className="text-slate-700 leading-snug">
                        <strong className="font-bold text-slate-900">Expected Return Date: </strong>
                        <span className="font-mono font-bold text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200">
                          {dutyStatusInfo.expectedReturnDateDisplay}
                        </span>
                      </div>
                      {/* Third Line - Day Information */}
                      <div className="text-slate-700 leading-snug">
                        <strong className="font-bold text-slate-900">Remaining Leave Days: </strong>
                        <span className="font-mono font-extrabold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                          {dutyStatusInfo.remainingLeaveDays} {dutyStatusInfo.remainingLeaveDays === 1 ? 'Day' : 'Days'}
                        </span>
                      </div>
                    </>
                  ) : dutyStatusInfo.isOverdue ? (
                    <>
                      {/* First Line - Main Status */}
                      <div className="font-bold text-sm text-rose-600 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-rose-500 inline-block shrink-0"></span>
                        <span>Overdue</span>
                      </div>
                      {/* Second Line - Date Information */}
                      <div className="text-slate-700 leading-snug">
                        <strong className="font-bold text-slate-900">Expected Return Date: </strong>
                        <span className="font-mono font-bold text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200">
                          {dutyStatusInfo.expectedReturnDateDisplay}
                        </span>
                      </div>
                      {/* Third Line - Day Information */}
                      <div className="text-slate-700 leading-snug">
                        <strong className="font-bold text-slate-900">Overdue Days: </strong>
                        <span className="font-mono font-extrabold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                          {dutyStatusInfo.overdueDays} {dutyStatusInfo.overdueDays === 1 ? 'Day' : 'Days'}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* First Line - Main Status */}
                      <div className="font-bold text-sm text-emerald-600 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block shrink-0"></span>
                        <span>Present on Duty</span>
                      </div>
                      {/* Second Line - Date Information */}
                      <div className="text-slate-700 leading-snug">
                        <strong className="font-bold text-slate-900">Last Return Date: </strong>
                        <span className="font-mono font-bold text-slate-800 bg-white px-2 py-0.5 rounded border border-slate-200">
                          {dutyStatusInfo.lastReturnDateDisplay}
                        </span>
                      </div>
                      {/* Third Line - Day Information */}
                      <div className="text-slate-700 leading-snug">
                        <strong className="font-bold text-slate-900">Days on Duty: </strong>
                        <span className="font-mono font-extrabold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          {dutyStatusInfo.daysOnDutyDisplay}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Leave Start Date <span className="text-rose-500">*</span>
                </label>
                <DateInput
                  required
                  value={leaveStartDate}
                  onChange={(e) => setLeaveStartDate(e.target.value)}
                  disabled={!selectedEmployee}
                  className={`w-full px-3 py-2 bg-white border ${
                    comprehensiveOverlap ? 'border-rose-400 ring-2 ring-rose-400/20' : 'border-slate-300'
                  } rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed`}
                />
                {comprehensiveOverlap && (
                  <div className="mt-2 p-3 bg-rose-50 border border-rose-300 rounded-xl flex items-start gap-2.5 text-xs text-rose-800">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <span className="font-bold block text-rose-900">Leave Overlap Detected</span>
                      <p className="text-[11px] text-rose-700 leading-snug">{comprehensiveOverlap.errorMessage}</p>
                    </div>
                  </div>
                )}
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
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-600" />
                  Step 2 — Card Leaves
                </h3>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-300 font-mono">
                  Financial Year: {targetFYId}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Annual (AL), Casual (CL), Sick (SL), Leave Without Pay (LWP), and other card categories for {targetFYId}.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
                Subtotal: {calculateSubtotal(cardLeaves)} Days
              </div>
            </div>
          </div>

          {/* Employee Info Banner on Top */}
          {renderEmployeeBanner()}

          {cardLeaves.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center italic">No Leave Types configured under Card category.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-4 gap-3 p-4 bg-white border-2 border-black rounded-2xl shadow-sm">
              {cardLeaves.map(renderLeaveTypeCard)}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 3: MONTHLY OFF LEAVES */}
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
                Section A (Previous Financial Year) and Section B (Current Financial Year) assignment history and monthly off management.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Subtotal: {allocatedDays[MONTHLY_OFF_LEAVE_TYPE_ID] || calculateSubtotal(monthlyLeaves)} Days
            </div>
          </div>

          {/* Employee Info Banner on Top */}
          {renderEmployeeBanner()}

          {!selectedEmployee ? (
            <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
              <p className="text-xs text-slate-400 italic">
                Please select an employee in Step 1 to view Monthly Off assignment history.
              </p>
            </div>
          ) : (
            (() => {
              const { startDate: curStart, endDate: curEnd } = getFinancialYearDateRange(targetFYId);
              const { startDate: prevStart, endDate: prevEnd } = getFinancialYearDateRange(prevFYId);

              const prevMonths = getFinancialYearMonths(prevFYId);
              const curMonths = getFinancialYearMonths(targetFYId);

              const getStatus = (token: string, fyId: string): 'Pending' | 'Assigned' | 'Forfeited' => {
                const fKey1 = token;
                const fKey2 = `${selectedEmployee.employeeId}_${token}`;
                const fKey3 = `${selectedEmployee.employeeId}_${fyId}_${token}`;
                if (
                  employeeForfeitures[fKey1] ||
                  employeeForfeitures[fKey2] ||
                  employeeForfeitures[fKey3] ||
                  (monthlyOffSchedule as any)?.forfeitedTokens?.includes(token)
                ) {
                  return 'Forfeited';
                }

                // Check authoritative monthlyOffSchedule
                const schedToken = monthlyOffSchedule?.tokens?.find(
                  (t) => t.token === token && (t.financialYearId === fyId || !t.financialYearId)
                );
                if (schedToken && (schedToken.state === 'CONSUMED' || (schedToken.state as string) === 'ASSIGNED')) {
                  return 'Assigned';
                }
                if (monthlyOffSchedule?.consumedTokens?.includes(token)) {
                  const tMatch = monthlyOffSchedule.tokens.find((t) => t.token === token);
                  if (!tMatch || tMatch.financialYearId === fyId) {
                    return 'Assigned';
                  }
                }

                const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(fyId);

                const assigned = allLeaveRecords.some((rec) => {
                  if (!rec || rec.employeeId !== selectedEmployee.employeeId) return false;
                  const st = String(rec.status || '').toLowerCase();
                  if (st === 'cancelled' || st === 'rejected' || st === 'deleted' || st === 'voided' || st === 'reversed') return false;
                  const sanc = String((rec as any).sanctioned || '').toLowerCase();
                  if (sanc === 'cancelled' || sanc === 'deleted') return false;

                  const recFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
                  const recMatchesFY = !recFY || recFY === fyId || (rec.leaveStartDate && rec.leaveStartDate >= fyStart && rec.leaveStartDate <= fyEnd);

                  const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
                  return allocs.some((a: any) => {
                    if (!a) return false;
                    const isMo = isMonthlyOffCategory(a.category || a.leaveTypeName) || isMonthlyOffLeaveType(a);
                    if (!isMo) return false;

                    const allocFY = a.financialYearId || recFY;
                    if (allocFY && allocFY !== fyId) return false;

                    return (
                      a.token === token ||
                      (Array.isArray(a.consumedEntitlements) && a.consumedEntitlements.includes(token))
                    );
                  }) || (
                    (isMonthlyOffCategory((rec as any).category) || isMonthlyOffLeaveType(rec)) &&
                    recMatchesFY &&
                    (rec as any).consumedEntitlements?.includes(token)
                  );
                });
                return assigned ? 'Assigned' : 'Pending';
              };

              const renderMonthCard = (token: string, fyId: string, isSectionB: boolean = false) => {
                const employeeMoAllowance = getDesignationMonthlyOffAllowance(
                  selectedEmployee?.designation,
                  designationMonthlyOffConfigs
                );
                const isMultiAllowance = employeeMoAllowance > 1;
                const monthName = getMonthTokenDisplayName(token);
                const moMinService = getMonthlyOffMinimumServiceDays(leaveTypes, token);
                const totalServiceDays = selectedEmployee?.joiningDate
                  ? calculateEmployeeServiceDays(selectedEmployee.joiningDate, leaveStartDate)
                  : 0;

                // 1. Authoritative dynamic eligibility checks:
                let isEligible = true;
                let ineligibleReason: string | null = null;

                if (!selectedEmployee) {
                  isEligible = false;
                  ineligibleReason = 'Select an employee in Step 1 to calculate eligibility.';
                } else if ((selectedEmployee as any)?.monthlyOffEligible === false) {
                  isEligible = false;
                  ineligibleReason = 'Employee is configured as Not Eligible for Monthly Off in Employee Leave Setup.';
                } else if (totalServiceDays < moMinService) {
                  isEligible = false;
                  ineligibleReason = `Minimum service required: ${moMinService} days. Employee service: ${totalServiceDays} day${totalServiceDays === 1 ? '' : 's'}.`;
                } else if (selectedEmployee.joiningDate) {
                  const monthEndDate = getMonthTokenEndDate(token);
                  const isCasual = (selectedEmployee as any)?.payrollStatus === 'Casual';
                  const isSelectedFY = fyId === targetFYId;
                  const isCasualExceptionApplies = isCasual && isSelectedFY;
                  if (!isCasualExceptionApplies && monthEndDate < selectedEmployee.joiningDate) {
                    isEligible = false;
                    ineligibleReason = "This entitlement month is before the employee's joining date.";
                  } else if (!isCasualExceptionApplies) {
                    const effectiveStart = (selectedEmployee as any)?.monthlyOffEffectiveDate || selectedEmployee.joiningDate;
                    const tenureInMonth = calculateEmployeeServiceDays(effectiveStart, monthEndDate);
                    if (tenureInMonth < moMinService) {
                      isEligible = false;
                      ineligibleReason = `Service tenure requirement not met (requires ${moMinService}d service, employee has ${tenureInMonth}d by ${token}).`;
                    }
                  }
                }

                // 2. Tokens in schedule belonging to this month:
                const tokensInSchedule = monthlyOffSchedule?.tokens.filter(
                  (t) => (t.token === token || t.token.startsWith(`${token}_`)) && (t.financialYearId === fyId || !t.financialYearId)
                ) || [];

                // 3. Forfeiture check (forfeiting the month forfeits ALL tokens for the month)
                const fKey1 = token;
                const fKey2 = `${selectedEmployee.employeeId}_${token}`;
                const fKey3 = `${selectedEmployee.employeeId}_${fyId}_${token}`;
                const isForfeited = Boolean(
                  employeeForfeitures[fKey1] ||
                  employeeForfeitures[fKey2] ||
                  employeeForfeitures[fKey3] ||
                  (monthlyOffSchedule as any)?.forfeitedTokens?.some((t: string) => t === token || t.startsWith(`${token}_`)) ||
                  tokensInSchedule.some((t) => t.isForfeited || t.lockReason?.toLowerCase().includes('forfeit'))
                );

                // 4. Consumed tokens for this month:
                const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(fyId);
                const isTokConsumedInRecord = (tok: string) => {
                  const schedTok = tokensInSchedule.find((t) => t.token === tok);
                  if (schedTok && (schedTok.state === 'CONSUMED' || (schedTok.state as string) === 'ASSIGNED')) return true;
                  if (monthlyOffSchedule?.consumedTokens?.includes(tok)) return true;
                  return allLeaveRecords.some((rec) => {
                    if (!rec || rec.employeeId !== selectedEmployee.employeeId) return false;
                    const st = String(rec.status || '').toLowerCase();
                    if (st === 'cancelled' || st === 'rejected' || st === 'deleted' || st === 'voided' || st === 'reversed') return false;
                    const sanc = String((rec as any).sanctioned || '').toLowerCase();
                    if (sanc === 'cancelled' || sanc === 'deleted') return false;
                    const recFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
                    const recMatchesFY = !recFY || recFY === fyId || (rec.leaveStartDate && rec.leaveStartDate >= fyStart && rec.leaveStartDate <= fyEnd);
                    if (!recMatchesFY) return false;
                    const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
                    return allocs.some((a: any) => {
                      if (!a) return false;
                      const isMo = isMonthlyOffCategory(a.category || a.leaveTypeName) || isMonthlyOffLeaveType(a);
                      if (!isMo) return false;
                      const allocFY = a.financialYearId || recFY;
                      if (allocFY && allocFY !== fyId) return false;
                      return (
                        a.token === tok ||
                        (Array.isArray(a.consumedEntitlements) && a.consumedEntitlements.includes(tok))
                      );
                    }) || (
                      (isMonthlyOffCategory((rec as any).category) || isMonthlyOffLeaveType(rec)) &&
                      recMatchesFY &&
                      (rec as any).consumedEntitlements?.includes(tok)
                    );
                  });
                };

                // Generate full list of tokens for this month
                const allMonthTokens: string[] = tokensInSchedule.length > 0
                  ? tokensInSchedule.map((t) => t.token)
                  : getMonthlyOffTokensForQuantity(token, employeeMoAllowance, []);

                const consumedTokens = allMonthTokens.filter(isTokConsumedInRecord);
                const consumedCount = consumedTokens.length;

                // Available tokens:
                const availableTokens = (isEligible && !isForfeited)
                  ? allMonthTokens.filter((tok) => !consumedTokens.includes(tok))
                  : [];
                const availableCount = availableTokens.length;

                // Currently selected in wizard for this month:
                const selectedInThisMonth = selectedMonthlyOffTokens.filter(
                  (t) => t === token || t.startsWith(`${token}_`)
                );
                const selectedQty = selectedInThisMonth.length;
                const isSelected = selectedQty > 0;

                // Overall status:
                const status: 'Pending' | 'Assigned' | 'Forfeited' = isForfeited
                  ? 'Forfeited'
                  : (consumedCount >= employeeMoAllowance && employeeMoAllowance > 0)
                  ? 'Assigned'
                  : 'Pending';

                const isSelectable = status === 'Pending' && isEligible && availableCount > 0;

                const cardStyle = isSelected
                  ? {
                      bg: '#7FB3E6',
                      border: '#245A8D',
                      titleColor: 'text-[#0A2540]',
                      badgeBg: 'bg-[#245A8D] text-white border border-[#1A436B]',
                      boxBg: 'bg-white/90 border-[#245A8D]/30',
                      labelColor: 'text-[#1A436B]',
                      valueColor: 'text-[#0A2540] font-extrabold',
                      actionColor: 'text-[#245A8D]',
                    }
                  : status === 'Forfeited'
                  ? {
                      bg: '#E9A3A3',
                      border: '#8B0000',
                      titleColor: 'text-[#5c0000]',
                      badgeBg: 'bg-[#8B0000] text-white border border-[#5c0000]',
                      boxBg: 'bg-white/90 border-[#8B0000]/30',
                      labelColor: 'text-[#5c0000]',
                      valueColor: 'text-[#5c0000]',
                      actionColor: 'text-[#5c0000]',
                    }
                  : status === 'Assigned'
                  ? {
                      bg: '#D1D5DB',
                      border: '#4B5563',
                      titleColor: 'text-[#1F2937]',
                      badgeBg: 'bg-[#4B5563] text-white border border-[#1F2937]',
                      boxBg: 'bg-white/90 border-[#4B5563]/40',
                      labelColor: 'text-[#374151]',
                      valueColor: 'text-[#1F2937] font-extrabold',
                      actionColor: 'text-[#1F2937]',
                    }
                  : isEligible && availableCount > 0
                  ? {
                      bg: '#B9E8C5',
                      border: '#145C2E',
                      titleColor: 'text-[#0B2D17]',
                      badgeBg: 'bg-[#145C2E] text-white border border-[#0d3d1e]',
                      boxBg: 'bg-white/90 border-[#145C2E]/30',
                      labelColor: 'text-[#145C2E]',
                      valueColor: 'text-slate-900',
                      actionColor: 'text-[#145C2E]',
                    }
                  : {
                      bg: '',
                      border: '',
                      titleColor: 'text-slate-700',
                      badgeBg: 'bg-rose-100 text-rose-800 border border-rose-300',
                      boxBg: 'bg-white/90 border-slate-200',
                      labelColor: 'text-slate-600',
                      valueColor: 'text-slate-700',
                      actionColor: 'text-slate-400',
                    };

                const inputVal =
                  moInputValues[token] !== undefined
                    ? moInputValues[token]
                    : selectedQty > 0
                    ? String(selectedQty)
                    : '0';
                const inputErr = moInputErrors[token];

                return (
                  <div
                    key={`${fyId}_${token}`}
                    onClick={() => {
                      if (isSelectable) {
                        if (selectedQty === 0) {
                          handleAssignInputChange(token, '1', availableCount, employeeMoAllowance, availableTokens);
                        }
                      }
                    }}
                    style={
                      status === 'Forfeited' || status === 'Assigned' || isSelected || (isEligible && availableCount > 0)
                        ? { backgroundColor: cardStyle.bg, borderColor: cardStyle.border }
                        : undefined
                    }
                    className={`p-3.5 rounded-2xl border-2 transition-all relative select-none flex flex-col justify-between ${
                      status === 'Forfeited'
                        ? 'shadow-xs cursor-not-allowed'
                        : status === 'Assigned'
                        ? 'shadow-sm cursor-not-allowed'
                        : isSelected
                        ? 'shadow-md cursor-pointer ring-2 ring-[#245A8D]/40'
                        : !isEligible || availableCount === 0
                        ? 'bg-slate-50 border-2 border-slate-300 text-slate-500 cursor-not-allowed opacity-75'
                        : 'hover:shadow-md shadow-xs cursor-pointer'
                    } space-y-3`}
                  >
                    {/* Upper Section: Header (Left: Checkbox + Title, Right: Three-Dot Menu) */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {isSelectable ? (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) => {
                              e.stopPropagation();
                              if (isSelected) {
                                handleAssignInputChange(token, '0', availableCount, employeeMoAllowance, availableTokens);
                              } else {
                                handleAssignInputChange(token, '1', availableCount, employeeMoAllowance, availableTokens);
                              }
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className={`w-4 h-4 rounded cursor-pointer shrink-0 ${isSelected ? 'accent-[#245A8D] text-[#245A8D]' : 'accent-[#145C2E] text-[#145C2E]'}`}
                            aria-label={`Select ${monthName}`}
                          />
                        ) : (
                          <input
                            type="checkbox"
                            disabled
                            checked={status === 'Assigned'}
                            className="w-4 h-4 rounded text-slate-300 border-slate-300 cursor-not-allowed shrink-0 opacity-50"
                            aria-label={`${monthName} (${status})`}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <span className={`font-bold text-sm leading-snug truncate block ${cardStyle.titleColor}`} title={monthName}>
                            {monthName}
                          </span>
                        </div>
                      </div>

                      {/* Right Top Corner: Three-Dot Menu Button ONLY */}
                      {status !== 'Assigned' && (
                        <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuToken(activeMenuToken === token ? null : token);
                            }}
                            className={`p-1 rounded-md transition cursor-pointer ${cardStyle.actionColor}`}
                            title="Actions"
                            aria-label="Actions menu"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                          {activeMenuToken === token && (
                            <div className="absolute right-0 top-full mt-1 w-28 bg-white rounded-xl shadow-lg border border-slate-200 py-1 z-30 animate-in fade-in zoom-in-95">
                              <button
                                type="button"
                                disabled={unforfeiting || forfeiting}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveMenuToken(null);
                                  if (status === 'Forfeited') {
                                    handleUnforfeit(token, 'Monthly Off Leaves', monthName, fyId);
                                  } else {
                                    setForfeitTarget({
                                      category: 'Monthly Off Leaves',
                                      opportunityId: token,
                                      leaveTypeName: monthName,
                                      financialYearId: fyId,
                                      eventDateOrMonth: monthName,
                                    });
                                  }
                                }}
                                className={`w-full text-left px-3 py-1.5 text-xs font-semibold ${status === 'Forfeited' ? 'text-emerald-600 hover:bg-emerald-50' : 'text-rose-600 hover:bg-rose-50'} flex items-center gap-1.5 cursor-pointer disabled:opacity-50`}
                              >
                                <Ban className={`w-3.5 h-3.5 ${status === 'Forfeited' ? 'text-emerald-600' : 'text-rose-600'} shrink-0`} />
                                <span>{status === 'Forfeited' ? (unforfeiting ? 'Restoring...' : 'Unforfeit') : 'Forfeit'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Section 2: Status Section (Centered horizontally across full card width) */}
                    <div className="w-full flex justify-center items-center py-0.5" onClick={(e) => e.stopPropagation()}>
                      {status === 'Forfeited' ? (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <Ban className="w-3 h-3 text-white" />
                          Forfeited
                        </span>
                      ) : status === 'Assigned' ? (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Assigned
                        </span>
                      ) : isSelected ? (
                        <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md font-mono ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Selected ({selectedQty}d)
                        </span>
                      ) : !isEligible ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-300">
                          <AlertTriangle className="w-3 h-3 text-rose-600" />
                          Not Eligible
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Available
                        </span>
                      )}
                    </div>

                    {/* In-Card Not Eligible Reason Banner */}
                    {!isEligible && ineligibleReason && status === 'Pending' && (
                      <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-rose-800">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                          <span>Not Eligible</span>
                        </div>
                        <p className="text-[11px] text-rose-700 leading-tight">
                          {ineligibleReason}
                        </p>
                      </div>
                    )}

                    {/* Lower Section: Financial Year, Remaining Balance (Assigned & Available), and Assign Textbox */}
                    <div
                      className={`p-2.5 rounded-xl border space-y-2 text-xs transition-colors shadow-2xs ${cardStyle.boxBg}`}
                    >
                      {/* Financial Year */}
                      <div className="flex justify-between items-center gap-2">
                        <span className={`font-semibold text-[11px] ${cardStyle.labelColor}`}>Financial Year</span>
                        <span className={`font-mono font-bold tabular-nums text-xs shrink-0 ${cardStyle.valueColor}`}>{fyId}</span>
                      </div>

                      {/* Remaining Balance Section */}
                      <div className="pt-1.5 border-t border-slate-200/60 space-y-1">
                        <span className={`font-bold text-[11px] block ${cardStyle.labelColor}`}>Remaining Balance</span>
                        <div className="grid grid-cols-2 gap-1 text-[11px] pl-1">
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500 font-medium">Assigned:</span>
                            <span className={`font-mono font-bold tabular-nums ${cardStyle.valueColor}`}>{consumedCount}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500 font-medium">Available:</span>
                            <span className={`font-mono font-bold tabular-nums ${cardStyle.valueColor}`}>{availableCount}</span>
                          </div>
                        </div>
                      </div>

                      {/* Assign Textbox Section at Bottom of Card */}
                      <div
                        className="pt-2 border-t border-slate-200/60 flex items-center justify-between gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <label htmlFor={`assign-input-${fyId}-${token}`} className="text-[11px] font-bold text-slate-700 shrink-0">
                          Assign
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id={`assign-input-${fyId}-${token}`}
                            type="number"
                            min={0}
                            max={Math.min(employeeMoAllowance, availableCount)}
                            disabled={!isSelectable}
                            value={inputVal}
                            onChange={(e) => handleAssignInputChange(token, e.target.value, availableCount, employeeMoAllowance, availableTokens)}
                            onBlur={() => handleAssignInputBlur(token, selectedQty)}
                            className={`w-14 text-center font-mono font-extrabold text-xs py-1 px-1.5 rounded-lg border bg-white text-slate-900 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed transition shadow-2xs ${
                              inputErr ? 'border-rose-500 ring-1 ring-rose-500 text-rose-900' : 'border-slate-300'
                            }`}
                            aria-label={`Assign days for ${monthName}`}
                          />
                          <span className="text-[11px] font-medium text-slate-500 shrink-0">days</span>
                        </div>
                      </div>

                      {/* Inline Validation Error for Assign Textbox */}
                      {inputErr && (
                        <div className="mt-1 text-[10px] font-semibold text-rose-700 bg-rose-50 p-1.5 rounded-md border border-rose-200 leading-tight">
                          {inputErr}
                        </div>
                      )}
                    </div>
                  </div>
                );
              };

              return (
                <div className="space-y-6">
                  {/* Section A: Previous Financial Year */}
                  <div className="space-y-3 p-4 rounded-2xl bg-white border-2 border-black shadow-sm">
                    <div className="flex items-center justify-between pb-1 border-b border-amber-200/80">
                      <div className="flex items-center gap-2">
                        <RotateCcw className="w-4 h-4 text-amber-800" />
                        <h4 className="text-xs font-extrabold text-amber-950 uppercase tracking-wider">
                          PFY ({prevFYId})
                        </h4>
                      </div>
                      <span
                        style={{ backgroundColor: '#F2C94C', borderColor: '#B8860B', color: '#8B0000' }}
                        className="px-2.5 py-0.5 rounded-md text-[11px] font-bold border shrink-0"
                      >
                        Monthly Off
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                      {prevMonths.map((token) => renderMonthCard(token, prevFYId, false))}
                    </div>
                  </div>

                  {/* Prominent Horizontal Separator Line */}
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center" aria-hidden="true">
                      <div className="w-full border-t-2 border-slate-300" />
                    </div>
                    <div className="relative flex justify-center">
                      <span className="bg-white px-3 text-[10px] font-bold text-slate-500 uppercase tracking-widest border border-slate-200 rounded-full shadow-2xs">
                        Financial Year Division
                      </span>
                    </div>
                  </div>

                  {/* Section B: Current Financial Year */}
                  <div
                    ref={step3SectionBRef}
                    className="space-y-3 p-4 rounded-2xl bg-white border-2 border-black shadow-sm scroll-mt-24"
                  >
                    <div className="flex items-center justify-between pb-1 border-b border-blue-200/80">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-blue-800" />
                        <h4 className="text-xs font-extrabold text-blue-950 uppercase tracking-wider">
                          CFY ({targetFYId})
                        </h4>
                      </div>
                      <span
                        style={{ backgroundColor: '#F2C94C', borderColor: '#B8860B', color: '#8B0000' }}
                        className="px-2.5 py-0.5 rounded-md text-[11px] font-bold border shrink-0"
                      >
                        Monthly Off
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                      {curMonths.map((token) => renderMonthCard(token, targetFYId, true))}
                    </div>
                  </div>
                </div>
              );
            })()
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 4: GAZETTED LEAVES */}
      {/* ========================================================================= */}
      {currentStep === 4 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-blue-600" />
                Step 4 — Gazetted Leaves
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Section A (Previous Financial Year) and Section B (Current Financial Year) Gazetted public holidays and assignment history.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-xl border border-blue-200">
              Subtotal: {selectedGazettedTokens.length} Days
            </div>
          </div>

          {/* Employee Info Banner on Top */}
          {renderEmployeeBanner()}

          {selectedEmployee && (selectedEmployee as any)?.gazettedEligible === false && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-2.5 text-xs text-amber-800">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Employee <strong>{selectedEmployee.employeeName}</strong> is configured as <strong>Not Eligible</strong> for Gazetted Leaves in Employee Leave Setup. Selection is disabled.
              </span>
            </div>
          )}

          {!selectedEmployee ? (
            <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
              <p className="text-xs text-slate-400 italic">
                Please select an employee in Step 1 to view Gazetted holiday assignment history.
              </p>
            </div>
          ) : (
            (() => {
              const { startDate: curStart, endDate: curEnd } = getFinancialYearDateRange(targetFYId);
              const { startDate: prevStart, endDate: prevEnd } = getFinancialYearDateRange(prevFYId);

              // Dynamically build events for each active Gazetted leave type in gazettedLeaves
              const buildFyGazEvents = (fyId: string) => {
                const list: any[] = [];
                if (gazettedLeaves.length === 0) return list;

                gazettedLeaves.forEach((lt) => {
                  const matchedEv = (holidayEvents || []).find((ev: any) => {
                    if (ev.leaveTypeId !== lt.leaveTypeId && ev.leaveCode !== lt.leaveCode) return false;
                    if (ev.financialYearId === fyId) return true;
                    const d = ev.eventDate || ev.date || '';
                    const { startDate: fS, endDate: fE } = getFinancialYearDateRange(fyId);
                    return d >= fS && d <= fE;
                  });

                  const derived = deriveGazettedEventDate({ leaveType: lt, financialYearId: fyId, eventsList: holidayEvents });
                  const eventDate = matchedEv?.eventDate || matchedEv?.date || derived.eventDate;
                  const eventName = matchedEv?.eventName || matchedEv?.name || lt.leaveTypeName;
                  const rawEvId = matchedEv?.eventId || matchedEv?.id || lt.leaveTypeId;
                  const evId = rawEvId.startsWith(fyId) ? rawEvId : `${fyId}_${rawEvId}`;

                  list.push({
                    eventId: evId,
                    rawEventId: rawEvId,
                    leaveTypeId: lt.leaveTypeId,
                    eventName,
                    eventDate,
                    financialYearId: fyId,
                    leaveType: lt,
                  });
                });
                return list;
              };

              const prevEvents = buildFyGazEvents(prevFYId);
              const curEvents = buildFyGazEvents(targetFYId);

              const getGazStatus = (ev: any, fyId: string): 'Pending' | 'Assigned' | 'Forfeited' => {
                const evId = ev.eventId;
                const ltId = ev.leaveTypeId;
                const rawEvId = ev.rawEventId || evId;

                const fKey1 = evId;
                const fKey2 = `${selectedEmployee.employeeId}_${evId}`;
                const fKeyFyLt = `${selectedEmployee.employeeId}_${fyId}_${ltId}`;
                const fKeyFyRaw = `${selectedEmployee.employeeId}_${fyId}_${rawEvId}`;

                if (
                  employeeForfeitures[fKey1] ||
                  employeeForfeitures[fKey2] ||
                  employeeForfeitures[fKeyFyLt] ||
                  employeeForfeitures[fKeyFyRaw] ||
                  (gazettedSchedule as any)?.forfeitedEvents?.includes(evId)
                ) {
                  return 'Forfeited';
                }

                // Check authoritative gazettedSchedule
                const schedEnt = gazettedSchedule?.entitlements?.find(
                  (e) => (e.eventId === evId || (e.leaveTypeId === ltId && e.financialYearId === fyId)) && !e.isCarriedForward
                );
                if (schedEnt && (schedEnt.state === 'CONSUMED' || (schedEnt.state as string) === 'ASSIGNED')) {
                  return 'Assigned';
                }
                if ((gazettedSchedule as any)?.assignedEvents?.includes(evId)) {
                  return 'Assigned';
                }

                // Check allLeaveRecords strictly within fyId and Gazetted category
                const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(fyId);

                const assigned = allLeaveRecords.some((rec) => {
                  if (!rec || rec.employeeId !== selectedEmployee.employeeId) return false;
                  const st = String(rec.status || '').toLowerCase();
                  if (st === 'cancelled' || st === 'rejected') return false;

                  const recFY = (rec as any).financialYearId || (rec.leaveStartDate ? getFinancialYearFromDate(rec.leaveStartDate) : '');
                  const recMatchesFY = !recFY || recFY === fyId || (rec.leaveStartDate && rec.leaveStartDate >= fyStart && rec.leaveStartDate <= fyEnd);

                  const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
                  return allocs.some((a: any) => {
                    if (!a) return false;
                    const isGaz = isGazettedCategory(a.category || a.leaveTypeName) || isGazettedCategory((rec as any).category);
                    if (!isGaz) return false;

                    const allocFY = a.financialYearId || recFY;
                    if (allocFY && allocFY !== fyId) return false;

                    if (!allocFY && a.startDate && (a.startDate < fyStart || a.startDate > fyEnd)) {
                      return false;
                    }

                    if (a.token === evId || a.opportunityId === evId || a.eventId === evId) return true;
                    if (Array.isArray(a.consumedEntitlements) && (a.consumedEntitlements.includes(evId) || a.consumedEntitlements.includes(rawEvId))) return true;

                    // Match by leaveTypeId ONLY when allocation is explicitly in this FY
                    if (allocFY === fyId && a.leaveTypeId === ltId) {
                      if (a.eventDate && ev.eventDate && a.eventDate === ev.eventDate) return true;
                      if (!a.eventDate && (a.token === ltId || !a.token)) return true;
                    }

                    return false;
                  }) || (
                    isGazettedCategory((rec as any).category) &&
                    recMatchesFY &&
                    (
                      (rec as any).token === evId ||
                      (Array.isArray((rec as any).consumedEntitlements) && ((rec as any).consumedEntitlements.includes(evId) || (rec as any).consumedEntitlements.includes(rawEvId))) ||
                      ((rec as any).leaveTypeId === ltId && recFY === fyId)
                    )
                  );
                });
                return assigned ? 'Assigned' : 'Pending';
              };

              const renderGazCard = (ev: any, fyId: string, isSectionB: boolean = false) => {
                const evId = ev.eventId;
                const status = getGazStatus(ev, fyId);
                const isSelected = selectedGazettedTokens.includes(evId);
                const lt = ev.leaveType;
                const gregDate = ev.eventDate || '';

                const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(fyId);
                const isWithinFY = Boolean(gregDate && gregDate >= fyStart && gregDate <= fyEnd);
                const isEventActive = ev.status !== 'Inactive' && ev.isActive !== false;
                const isEmpEligible = (selectedEmployee as any)?.gazettedEligible !== false;

                const gzMinService = typeof lt?.minimumServiceDays === 'number' && !isNaN(lt.minimumServiceDays)
                  ? Math.max(0, lt.minimumServiceDays)
                  : (typeof (ev as any)?.minimumServiceDays === 'number' && !isNaN((ev as any).minimumServiceDays)
                  ? Math.max(0, (ev as any).minimumServiceDays)
                  : 1);

                const cleanJoiningIso = parseDateToISO(selectedEmployee?.joiningDate);
                const cleanEventIso = parseDateToISO(gregDate) || gregDate;
                const cleanRefIso = parseDateToISO(leaveStartDate) || leaveStartDate;

                const serviceAtEvent = cleanJoiningIso && cleanEventIso
                  ? calculateEmployeeServiceDays(cleanJoiningIso, cleanEventIso)
                  : 0;
                const serviceAtRef = cleanJoiningIso && cleanRefIso
                  ? calculateEmployeeServiceDays(cleanJoiningIso, cleanRefIso)
                  : 0;

                const isCasual = (selectedEmployee?.payrollStatus || 'Permanent') === 'Casual';
                const isSelectedFY = fyId === targetFYId;
                const isCasualExceptionApplies = isCasual && isSelectedFY;
                const isServiceMetAtEvent = isCasualExceptionApplies ? true : serviceAtEvent >= gzMinService;
                const isServiceMetAtRef = serviceAtRef >= gzMinService;
                const isServiceMet = isServiceMetAtEvent && isServiceMetAtRef;
                const isAfterJoining = isCasualExceptionApplies ? true : Boolean(cleanJoiningIso && cleanEventIso && cleanJoiningIso <= cleanEventIso);

                let isEligible = true;
                let ineligibleReason: string | null = null;

                if (!selectedEmployee) {
                  isEligible = false;
                  ineligibleReason = 'Select an employee in Step 1 to calculate eligibility.';
                } else if (!isEmpEligible) {
                  isEligible = false;
                  ineligibleReason = 'Employee is configured as Not Eligible for Gazetted Holidays in Employee Leave Setup.';
                } else if (!gregDate) {
                  isEligible = false;
                  ineligibleReason = 'Event date is not configured in Gazetted Events Master.';
                } else if (!isWithinFY) {
                  isEligible = false;
                  ineligibleReason = `Event date (${formatDateToDDMonYYYY(gregDate)}) is outside financial year ${fyId} (${fyStart} to ${fyEnd}).`;
                } else if (!isEventActive) {
                  isEligible = false;
                  ineligibleReason = 'This gazetted holiday event is marked Inactive.';
                } else if (!isAfterJoining) {
                  isEligible = false;
                  ineligibleReason = `Event occurred before employee's joining date (${formatDateToDDMonYYYY(selectedEmployee.joiningDate)}).`;
                } else if (!isServiceMetAtEvent) {
                  isEligible = false;
                  ineligibleReason = `Minimum service required: ${gzMinService} days. Service at event date: ${serviceAtEvent} day${serviceAtEvent === 1 ? '' : 's'}.`;
                } else if (!isServiceMetAtRef) {
                  isEligible = false;
                  ineligibleReason = `Minimum service required: ${gzMinService} days. Current completed service: ${serviceAtRef} day${serviceAtRef === 1 ? '' : 's'}.`;
                }

                const isSelectable = status === 'Pending' && isEligible && lt;

                const cardStyle = isSelected
                  ? {
                      bg: '#7FB3E6',
                      border: '#245A8D',
                      titleColor: 'text-[#0A2540]',
                      badgeBg: 'bg-[#245A8D] text-white border border-[#1A436B]',
                      boxBg: 'bg-white/90 border-[#245A8D]/30',
                      labelColor: 'text-[#1A436B]',
                      valueColor: 'text-[#0A2540] font-extrabold',
                      actionColor: 'text-[#245A8D]',
                    }
                  : status === 'Forfeited'
                  ? {
                      bg: '#E9A3A3',
                      border: '#8B0000',
                      titleColor: 'text-[#5c0000]',
                      badgeBg: 'bg-[#8B0000] text-white border border-[#5c0000]',
                      boxBg: 'bg-white/90 border-[#8B0000]/30',
                      labelColor: 'text-[#5c0000]',
                      valueColor: 'text-[#5c0000] font-extrabold',
                      actionColor: 'text-[#5c0000]',
                    }
                  : status === 'Assigned'
                  ? {
                      bg: '#D1D5DB',
                      border: '#4B5563',
                      titleColor: 'text-[#1F2937]',
                      badgeBg: 'bg-[#4B5563] text-white border border-[#1F2937]',
                      boxBg: 'bg-white/90 border-[#4B5563]/40',
                      labelColor: 'text-[#374151]',
                      valueColor: 'text-[#1F2937] font-extrabold',
                      actionColor: 'text-[#1F2937]',
                    }
                  : isEligible
                  ? {
                      bg: '#B9E8C5',
                      border: '#145C2E',
                      titleColor: 'text-[#0B2D17]',
                      badgeBg: 'bg-[#145C2E] text-white border border-[#0d3d1e]',
                      boxBg: 'bg-white/90 border-[#145C2E]/30',
                      labelColor: 'text-[#145C2E]',
                      valueColor: 'text-slate-900 font-bold',
                      actionColor: 'text-[#145C2E]',
                    }
                  : {
                      bg: '',
                      border: '',
                      titleColor: 'text-slate-700',
                      badgeBg: 'bg-rose-100 text-rose-800 border border-rose-300',
                      boxBg: 'bg-white/90 border-slate-200',
                      labelColor: 'text-slate-600',
                      valueColor: 'text-slate-700',
                      actionColor: 'text-slate-400',
                    };

                return (
                  <div
                    key={evId}
                    onClick={() => {
                      if (isSelectable) {
                        const current = new Set(selectedGazettedTokens);
                        if (current.has(evId)) current.delete(evId);
                        else current.add(evId);
                        const nextList = Array.from(current);
                        setSelectedGazettedTokens(nextList);
                        const countForLt = nextList.filter((tok) => tok.includes(lt.leaveTypeId) || tok === evId).length;
                        setAllocatedDays((prev) => ({
                          ...prev,
                          [lt.leaveTypeId]: countForLt,
                        }));
                      }
                    }}
                    style={
                      status === 'Forfeited' || status === 'Assigned' || isSelected || isEligible
                        ? { backgroundColor: cardStyle.bg, borderColor: cardStyle.border }
                        : undefined
                    }
                    className={`p-3.5 rounded-2xl border-2 transition-all relative select-none flex flex-col justify-between ${
                      status === 'Forfeited'
                        ? 'shadow-xs cursor-not-allowed'
                        : status === 'Assigned'
                        ? 'shadow-sm cursor-not-allowed'
                        : isSelected
                        ? 'shadow-md cursor-pointer ring-2 ring-[#245A8D]/40'
                        : !isEligible
                        ? 'bg-slate-50 border-2 border-slate-300 text-slate-500 cursor-not-allowed opacity-75'
                        : 'hover:shadow-md shadow-xs cursor-pointer'
                    } space-y-2`}
                  >
                    {/* Card Header (Left: Checkbox + Title, Right: Three-Dot Menu) */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {isSelectable ? (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) => {
                              e.stopPropagation();
                              const current = new Set(selectedGazettedTokens);
                              if (current.has(evId)) current.delete(evId);
                              else current.add(evId);
                              const nextList = Array.from(current);
                              setSelectedGazettedTokens(nextList);
                              const countForLt = nextList.filter((tok) => tok.includes(lt.leaveTypeId) || tok === evId).length;
                              setAllocatedDays((prev) => ({
                                ...prev,
                                [lt.leaveTypeId]: countForLt,
                              }));
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className={`w-4 h-4 rounded cursor-pointer shrink-0 ${isSelected ? 'accent-[#245A8D] text-[#245A8D]' : 'accent-[#145C2E] text-[#145C2E]'}`}
                            aria-label={`Select ${ev.eventName}`}
                          />
                        ) : (
                          <input
                            type="checkbox"
                            disabled
                            checked={status === 'Assigned'}
                            className="w-4 h-4 rounded text-slate-300 border-slate-300 cursor-not-allowed shrink-0 opacity-50"
                            aria-label={`${ev.eventName} (${status})`}
                          />
                        )}
                        <div className="min-w-0">
                          <span className={`font-bold text-sm block leading-snug truncate ${cardStyle.titleColor}`} title={ev.eventName}>
                            {ev.eventName}
                          </span>
                        </div>
                      </div>

                      {/* Right Top Corner: Three-Dot Menu Button ONLY */}
                      {status !== 'Assigned' && (
                        <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuToken(activeMenuToken === evId ? null : evId);
                            }}
                            className={`p-1 rounded-md transition cursor-pointer ${cardStyle.actionColor}`}
                            title="Actions"
                            aria-label="Actions menu"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                          {activeMenuToken === evId && (
                            <div className="absolute right-0 top-full mt-1 w-28 bg-white rounded-xl shadow-lg border border-slate-200 py-1 z-30 animate-in fade-in zoom-in-95">
                              <button
                                type="button"
                                disabled={unforfeiting || forfeiting}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveMenuToken(null);
                                  if (status === 'Forfeited') {
                                     handleUnforfeit(evId, 'Gazetted Leaves', ev.eventName, fyId, lt?.leaveTypeId);
                                  } else {
                                     setForfeitTarget({
                                       category: 'Gazetted Leaves',
                                       opportunityId: evId,
                                       leaveTypeName: ev.eventName,
                                       leaveTypeId: lt?.leaveTypeId,
                                       financialYearId: fyId,
                                       eventDateOrMonth: gregDate,
                                     });
                                  }
                                }}
                                className={`w-full text-left px-3 py-1.5 text-xs font-semibold ${status === 'Forfeited' ? 'text-emerald-600 hover:bg-emerald-50' : 'text-rose-600 hover:bg-rose-50'} flex items-center gap-1.5 cursor-pointer disabled:opacity-50`}
                              >
                                <Ban className={`w-3.5 h-3.5 ${status === 'Forfeited' ? 'text-emerald-600' : 'text-rose-600'} shrink-0`} />
                                <span>{status === 'Forfeited' ? (unforfeiting ? 'Restoring...' : 'Unforfeit') : 'Forfeit'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Section 2: Status Section (Centered horizontally across full card width) */}
                    <div className="w-full flex justify-center items-center py-0.5" onClick={(e) => e.stopPropagation()}>
                      {status === 'Forfeited' ? (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <Ban className="w-3 h-3 text-white" />
                          Forfeited
                        </span>
                      ) : status === 'Assigned' ? (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Assigned
                        </span>
                      ) : isSelected ? (
                        <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md font-mono ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Selected (1d)
                        </span>
                      ) : !isEligible ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-300">
                          <AlertTriangle className="w-3 h-3 text-rose-600" />
                          Not Eligible
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Available
                        </span>
                      )}
                    </div>

                    {/* In-Card Ineligibility Reason Banner */}
                    {!isEligible && ineligibleReason && status === 'Pending' && (
                      <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-rose-800">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                          <span>Not Eligible</span>
                        </div>
                        <p className="text-[11px] text-rose-700 leading-tight">
                          {ineligibleReason}
                        </p>
                      </div>
                    )}

                    {/* Middle Details Box */}
                    <div
                      className={`p-2.5 rounded-xl border space-y-1.5 text-xs transition-colors ${cardStyle.boxBg}`}
                    >
                      <div className="flex justify-between items-center gap-2 text-slate-600">
                        <span className={`${cardStyle.labelColor} font-medium text-[11px]`}>Event Date</span>
                        <span className={`font-mono font-semibold tabular-nums text-xs ${cardStyle.valueColor} shrink-0`}>
                          {gregDate ? formatDateToDDMonYYYY(gregDate) : 'Not configured'}
                        </span>
                      </div>
                      <div className="flex justify-between items-center gap-2 text-slate-600">
                        <span className={`${cardStyle.labelColor} font-medium text-[11px]`}>Financial Year</span>
                        <span className={`font-mono font-semibold tabular-nums text-xs ${cardStyle.valueColor} shrink-0`}>{fyId}</span>
                      </div>
                    </div>
                  </div>
                );
              };

              return (
                <div className="space-y-6">
                  {/* Section A: Previous Financial Year */}
                  <div className="space-y-3 p-4 rounded-2xl bg-white border-2 border-black shadow-sm">
                    <div className="flex items-center justify-between pb-1 border-b border-amber-200/80">
                      <div className="flex items-center gap-2">
                        <RotateCcw className="w-4 h-4 text-amber-800" />
                        <h4 className="text-xs font-extrabold text-amber-950 uppercase tracking-wider">
                          PFY ({prevFYId})
                        </h4>
                      </div>
                      <span
                        style={{ backgroundColor: '#F2C94C', borderColor: '#B8860B', color: '#8B0000' }}
                        className="px-2.5 py-0.5 rounded-md text-[11px] font-bold border shrink-0"
                      >
                        Gazetted Leave
                      </span>
                    </div>
                    {prevEvents.length === 0 ? (
                      <div className="p-4 bg-white/70 border border-dashed border-amber-200 rounded-xl text-center text-xs text-amber-800/70 italic">
                        No Gazetted holiday events configured for previous financial year ({prevFYId}).
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                        {prevEvents.map((ev: any) => renderGazCard(ev, prevFYId))}
                      </div>
                    )}
                  </div>

                  {/* Prominent Horizontal Separator Line */}
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center" aria-hidden="true">
                      <div className="w-full border-t-2 border-slate-300" />
                    </div>
                    <div className="relative flex justify-center">
                      <span className="bg-white px-3 text-[10px] font-bold text-slate-500 uppercase tracking-widest border border-slate-200 rounded-full shadow-2xs">
                        Financial Year Division
                      </span>
                    </div>
                  </div>

                  {/* Section B: Current Financial Year */}
                  <div ref={step4SectionBRef} className="space-y-3 p-4 rounded-2xl bg-white border-2 border-black shadow-sm scroll-mt-24">
                    <div className="flex items-center justify-between pb-1 border-b border-indigo-200/80">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-indigo-800" />
                        <h4 className="text-xs font-extrabold text-indigo-950 uppercase tracking-wider">
                          CFY ({targetFYId})
                        </h4>
                      </div>
                      <span
                        style={{ backgroundColor: '#F2C94C', borderColor: '#B8860B', color: '#8B0000' }}
                        className="px-2.5 py-0.5 rounded-md text-[11px] font-bold border shrink-0"
                      >
                        Gazetted Leave
                      </span>
                    </div>
                    {curEvents.length === 0 ? (
                      <div className="p-4 bg-white/70 border border-dashed border-indigo-200 rounded-xl text-center text-xs text-indigo-800/70 italic">
                        No active Gazetted holiday events configured for {targetFYId}.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                        {curEvents.map((ev: any) => renderGazCard(ev, targetFYId, true))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 5: ISLAMIC HOLIDAYS */}
      {/* ========================================================================= */}
      {currentStep === 5 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-600" />
                Step 5 — Islamic Holidays
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Section A (Previous Financial Year) and Section B (Current Financial Year) Islamic Holiday events, dual calendar dates, and assignment history.
              </p>
            </div>
            <div className="text-xs font-mono font-bold text-purple-700 bg-purple-50 px-3 py-1 rounded-xl border border-purple-200">
              Subtotal: {calculateSubtotal(eidLeaves)} Days
            </div>
          </div>

          {/* Employee Info Banner on Top */}
          {renderEmployeeBanner()}

          {selectedEmployee && (selectedEmployee as any)?.islamicEligible === false && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-2.5 text-xs text-amber-800">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Employee <strong>{selectedEmployee.employeeName}</strong> is configured as <strong>Not Eligible</strong> for Islamic Holidays in Employee Leave Setup. Selection is disabled.
              </span>
            </div>
          )}

          {!selectedEmployee ? (
            <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
              <p className="text-xs text-slate-400 italic">
                Please select an employee in Step 1 to view Islamic Holiday assignment history.
              </p>
            </div>
          ) : (
            (() => {
              // Dynamically build Islamic holiday events grouped by Hijri Year from existing IslamicHolidayEvents
              const buildHijriEvents = (hYearLabel: string, hNum: number) => {
                const list: any[] = [];

                ISLAMIC_HOLIDAY_KEYS.forEach((holidayKey) => {
                  const token = getIslamicEventToken(hNum, holidayKey);
                  const matchedEvent = (islamicHolidayEvents || []).find((ev: any) => {
                    const evKey = (ev.holidayKey || '').toUpperCase().trim();
                    if (evKey !== holidayKey) return false;
                    if (ev.hijriYear && ev.hijriYear.includes(String(hNum))) return true;
                    if (ev.eventId === `${hNum}_${holidayKey}` || (ev.eventId && ev.eventId.startsWith(`${hNum}_`))) return true;
                    const evHNum = ev.hijriYear ? getHijriYearNumber(ev.hijriYear) : (ev.startDate ? getHijriYearNumber(ev.startDate) : undefined);
                    if (evHNum === hNum) return true;
                    // Actual financial year association check
                    const evH = ev.financialYearId ? getHijriYearNumber(ev.financialYearId) : undefined;
                    if (evH && evH === hNum) return true;
                    if (hNum === prevHijriNum && (ev.financialYearId === prevFYId || ev.financialYearId === getFinancialYearIdForHijriYear(prevHijriNum))) return true;
                    if (hNum === curHijriNum && (ev.financialYearId === targetFYId || ev.financialYearId === getFinancialYearIdForHijriYear(curHijriNum))) return true;
                    return false;
                  });

                  const matchingLt = eidLeaves.find((lt) => {
                    const cKey = getCanonicalIslamicHolidayKey(lt);
                    return cKey === holidayKey;
                  });

                  if (matchedEvent) {
                    const originalEventId = matchedEvent.eventId;
                    const approvedDays = matchedEvent.approvedDays || matchedEvent.declaredDays || (matchedEvent.eventDates?.length ?? 0) || matchingLt?.maxAllowedPerRequest || 2;
                    const eventDates = (matchedEvent.gregorianDates && matchedEvent.gregorianDates.length > 0) ? matchedEvent.gregorianDates : (matchedEvent.eventDates && matchedEvent.eventDates.length > 0) ? matchedEvent.eventDates : (matchedEvent.startDate ? [matchedEvent.startDate] : []);
                    const startDate = matchedEvent.startDate || (eventDates.length > 0 ? eventDates[0] : '');
                    const endDate = matchedEvent.endDate || (eventDates.length > 0 ? eventDates[eventDates.length - 1] : '');
                    const hijriDateStr = (matchedEvent.hijriDates && matchedEvent.hijriDates.length > 0) ? matchedEvent.hijriDates.join(', ') : (matchedEvent as any).hijriDate || `${hYearLabel} Event`;

                    list.push({
                      eventId: originalEventId,
                      token,
                      holidayKey,
                      leaveTypeId: matchingLt?.leaveTypeId || originalEventId,
                      eventName: matchedEvent.eventName || matchingLt?.leaveTypeName || HOLIDAY_KEY_DEFAULTS[holidayKey]?.eventName,
                      hijriYear: matchedEvent.hijriYear || hYearLabel,
                      hNum,
                      financialYearId: matchedEvent.financialYearId || (hNum === prevHijriNum ? (prevFYId || getFinancialYearIdForHijriYear(prevHijriNum)) : (targetFYId || getFinancialYearIdForHijriYear(curHijriNum))),
                      approvedDays,
                      eventDates,
                      startDate,
                      endDate,
                      hijriDateStr,
                      leaveType: matchingLt,
                      matchingEvent: matchedEvent,
                      status: matchedEvent.status || 'Active',
                    });
                  } else {
                    const suggestion = getSuggestedIslamicHolidayDate(holidayKey, hYearLabel);
                    const defaultDays = matchingLt?.maxAllowedPerRequest || HOLIDAY_KEY_DEFAULTS[holidayKey]?.defaultDays || 2;
                    list.push({
                      eventId: token,
                      token,
                      holidayKey,
                      leaveTypeId: matchingLt?.leaveTypeId || token,
                      eventName: matchingLt?.leaveTypeName || HOLIDAY_KEY_DEFAULTS[holidayKey]?.eventName,
                      hijriYear: hYearLabel,
                      hNum,
                      financialYearId: hNum === prevHijriNum ? (prevFYId || getFinancialYearIdForHijriYear(prevHijriNum)) : (targetFYId || getFinancialYearIdForHijriYear(curHijriNum)),
                      approvedDays: defaultDays,
                      eventDates: suggestion.suggestedDates,
                      startDate: suggestion.suggestedStartDate || '',
                      endDate: suggestion.suggestedDates[suggestion.suggestedDates.length - 1] || suggestion.suggestedStartDate || '',
                      hijriDateStr: suggestion.hijriDescription || `${hYearLabel} Event`,
                      leaveType: matchingLt,
                      matchingEvent: undefined,
                      status: 'Active',
                    });
                  }
                });
                return list;
              };

              const prevIslEvents = buildHijriEvents(prevHijriYear, prevHijriNum);
              const curIslEvents = buildHijriEvents(curHijriYear, curHijriNum);

              const getIslStatus = (ev: any): 'Pending' | 'Assigned' | 'Forfeited' => {
                if (!selectedEmployee) return 'Pending';
                const keysToCheck = [
                  ev.token,
                  `${selectedEmployee.employeeId}_${ev.token}`,
                  ev.eventId,
                  `${selectedEmployee.employeeId}_${ev.eventId}`,
                ].filter(Boolean);

                const isForfeited = keysToCheck.some((k) => {
                  const rec = employeeForfeitures[k];
                  if (!rec) return false;
                  if (rec.category && String(rec.category) !== 'Islamic Holidays' && String(rec.category) !== 'Eid Leaves') {
                    return false;
                  }
                  const recFY = String(rec.financialYearId || '');
                  const recHNum = getHijriYearNumber(recFY) || getHijriYearNumber(rec.opportunityId) || parseInt(recFY.replace(/[^0-9]/g, ''), 10);
                  if (recHNum && ev.hNum && recHNum !== ev.hNum) return false;
                  if (recFY && ev.hijriYear && recFY !== ev.hijriYear && recFY !== ev.financialYearId) return false;
                  return true;
                });
                if (isForfeited) return 'Forfeited';

                const assigned = (allLeaveRecords || []).some((rec) => {
                  if (!rec || rec.employeeId !== selectedEmployee.employeeId) return false;
                  const st = String(rec.status || '').toLowerCase();
                  if (st === 'cancelled' || st === 'rejected') return false;
                  const allocs = rec.selectedLeaveTypes || (rec as any).leaveTypes || [];
                  if (!Array.isArray(allocs)) return false;
                  return allocs.some((a: any) => {
                    if (!a || Number(a.days || 0) <= 0) return false;
                    const aLtId = String(a.leaveTypeId || '').toUpperCase().trim();
                    if (
                      aLtId === 'LT-001' ||
                      aLtId === 'LT-002' ||
                      aLtId === 'LT-003' ||
                      aLtId === 'LT-004' ||
                      aLtId === 'LT-005' ||
                      aLtId === 'AL' ||
                      aLtId === 'CL' ||
                      aLtId === 'SL' ||
                      aLtId === 'LWP' ||
                      aLtId.startsWith('LT-MO') ||
                      aLtId.startsWith('LT-GZ') ||
                      aLtId.startsWith('MO-') ||
                      aLtId.startsWith('GZ-')
                    ) {
                      return false;
                    }
                    const aCat = String(a.category || '').toLowerCase();
                    if (aCat.includes('card') || aCat.includes('monthly') || aCat.includes('gazetted')) return false;

                    // Direct Event ID and Hijri Year Match
                    if (a.eventId && ev.eventId && a.eventId === ev.eventId) {
                      const aHNum = getHijriYearFromRecord(a);
                      if (!aHNum || aHNum === ev.hNum) return true;
                    }

                    // Authoritative validation match
                    return isRecordMatchForIslamicEvent(
                      a,
                      ev.matchingEvent || { eventId: ev.eventId, holidayKey: ev.holidayKey, hijriYear: ev.hijriYear, financialYearId: ev.financialYearId },
                      ev.hNum,
                      ev.holidayKey
                    );
                  });
                });
                return assigned ? 'Assigned' : 'Pending';
              };

              const renderIslCard = (ev: any, hYearLabel: string, isSectionB: boolean = false) => {
                const targetOpportunityId = ev.token || ev.eventId;
                const status = getIslStatus(ev);
                const lt = ev.leaveType;
                const key = targetOpportunityId;
                const assignedDays = allocatedDays[key] || 0;
                const isSelected = assignedDays > 0;
                const islMinService = typeof lt?.minimumServiceDays === 'number' && !isNaN(lt.minimumServiceDays)
                  ? Math.max(0, lt.minimumServiceDays)
                  : 1;
                const serviceCheck = lt ? checkLeaveServiceEligibility(selectedEmployee, lt, leaveStartDate) : { eligible: true, reason: undefined };
                const totalServiceDays = selectedEmployee?.joiningDate
                  ? calculateEmployeeServiceDays(selectedEmployee.joiningDate, leaveStartDate)
                  : 0;

                let isEligible = true;
                let ineligibleReason: string | null = null;
                if (!selectedEmployee) {
                  isEligible = false;
                  ineligibleReason = 'Select an employee in Step 1 to calculate eligibility.';
                } else if ((selectedEmployee as any)?.islamicEligible === false) {
                  isEligible = false;
                  ineligibleReason = 'Employee is configured as Not Eligible for Islamic Holidays in Employee Leave Setup.';
                } else if (!serviceCheck.eligible) {
                  isEligible = false;
                  ineligibleReason = serviceCheck.reason || `Minimum service required: ${islMinService} days. Employee service: ${totalServiceDays} day${totalServiceDays === 1 ? '' : 's'}.`;
                }

                const gregDate = ev.startDate || '';
                const displayGregDate = gregDate
                  ? formatDateToDDMonYYYY(gregDate)
                  : ev.eventDates && ev.eventDates.length > 0
                  ? ev.eventDates.map(formatDateToDDMonYYYY).join(', ')
                  : 'Date not configured';
                const hijriDateStr = ev.hijriDateStr || ev.hijriDate || `${hYearLabel} Event`;

                const cardStyle = isSelected
                  ? {
                      bg: '#7FB3E6',
                      border: '#245A8D',
                      titleColor: 'text-[#0A2540]',
                      badgeBg: 'bg-[#245A8D] text-white border border-[#1A436B]',
                      boxBg: 'bg-white/90 border-[#245A8D]/30',
                      labelColor: 'text-[#1A436B]',
                      valueColor: 'text-[#0A2540] font-extrabold',
                      actionColor: 'text-[#245A8D]',
                    }
                  : status === 'Forfeited'
                  ? {
                      bg: '#E9A3A3',
                      border: '#8B0000',
                      titleColor: 'text-[#5c0000]',
                      badgeBg: 'bg-[#8B0000] text-white border border-[#5c0000]',
                      boxBg: 'bg-white/90 border-[#8B0000]/30',
                      labelColor: 'text-[#5c0000]',
                      valueColor: 'text-[#5c0000] font-extrabold',
                      actionColor: 'text-[#5c0000]',
                    }
                  : status === 'Assigned'
                  ? {
                      bg: '#D1D5DB',
                      border: '#4B5563',
                      titleColor: 'text-[#1F2937]',
                      badgeBg: 'bg-[#4B5563] text-white border border-[#1F2937]',
                      boxBg: 'bg-white/90 border-[#4B5563]/40',
                      labelColor: 'text-[#374151]',
                      valueColor: 'text-[#1F2937] font-extrabold',
                      actionColor: 'text-[#1F2937]',
                    }
                  : isEligible
                  ? {
                      bg: '#B9E8C5',
                      border: '#145C2E',
                      titleColor: 'text-[#0B2D17]',
                      badgeBg: 'bg-[#145C2E] text-white border border-[#0d3d1e]',
                      boxBg: 'bg-white/90 border-[#145C2E]/30',
                      labelColor: 'text-[#145C2E]',
                      valueColor: 'text-slate-900 font-bold',
                      actionColor: 'text-[#145C2E]',
                    }
                  : {
                      bg: '',
                      border: '',
                      titleColor: 'text-slate-700',
                      badgeBg: 'bg-rose-100 text-rose-800 border border-rose-300',
                      boxBg: 'bg-white/90 border-slate-200',
                      labelColor: 'text-slate-600',
                      valueColor: 'text-slate-700',
                      actionColor: 'text-slate-400',
                    };

                return (
                  <div
                    key={`${hYearLabel}_${targetOpportunityId}`}
                    onClick={() => {
                      if (status === 'Pending' && isEligible) {
                        const currentAssigned = allocatedDays[key] || 0;
                        if (currentAssigned > 0) {
                          setAllocatedDays((prev) => {
                            const copy = { ...prev };
                            delete copy[key];
                            return copy;
                          });
                        } else {
                          const approvedDaysToAssign = ev.approvedDays || 2;
                          setAllocatedDays((prev) => ({ ...prev, [key]: approvedDaysToAssign }));
                        }
                      }
                    }}
                    style={
                      status === 'Forfeited' || status === 'Assigned' || isSelected || isEligible
                        ? { backgroundColor: cardStyle.bg, borderColor: cardStyle.border }
                        : undefined
                    }
                    className={`p-3.5 rounded-2xl border-2 transition-all relative select-none flex flex-col justify-between ${
                      status === 'Forfeited'
                        ? 'shadow-xs cursor-not-allowed'
                        : status === 'Assigned'
                        ? 'shadow-sm cursor-not-allowed'
                        : isSelected
                        ? 'shadow-md cursor-pointer ring-2 ring-[#245A8D]/40'
                        : !isEligible
                        ? 'bg-slate-50 border-2 border-slate-300 text-slate-500 cursor-not-allowed opacity-75'
                        : 'hover:shadow-md shadow-xs cursor-pointer'
                    } space-y-2`}
                  >
                    {/* Card Header (Left: Checkbox + Title, Right: Three-Dot Menu) */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {status === 'Pending' && isEligible ? (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) => {
                              e.stopPropagation();
                              const currentAssigned = allocatedDays[key] || 0;
                              if (currentAssigned > 0) {
                                setAllocatedDays((prev) => {
                                  const copy = { ...prev };
                                  delete copy[key];
                                  return copy;
                                });
                              } else {
                                const approvedDaysToAssign = ev.approvedDays || 2;
                                setAllocatedDays((prev) => ({ ...prev, [key]: approvedDaysToAssign }));
                              }
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className={`w-4 h-4 rounded cursor-pointer shrink-0 ${isSelected ? 'accent-[#245A8D] text-[#245A8D]' : 'accent-[#145C2E] text-[#145C2E]'}`}
                            aria-label={`Select ${ev.eventName}`}
                          />
                        ) : (
                          <input
                            type="checkbox"
                            disabled
                            checked={status === 'Assigned'}
                            className="w-4 h-4 rounded text-slate-300 border-slate-300 cursor-not-allowed shrink-0 opacity-50"
                            aria-label={`${ev.eventName} (${status})`}
                          />
                        )}
                        <div className="min-w-0">
                          <span className={`font-bold text-sm block leading-snug truncate ${cardStyle.titleColor}`} title={ev.eventName}>
                            {ev.eventName}
                          </span>
                        </div>
                      </div>

                      {/* Right Top Corner: Three-Dot Menu Button ONLY */}
                      {status !== 'Assigned' && (
                        <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveMenuToken(activeMenuToken === targetOpportunityId ? null : targetOpportunityId);
                            }}
                            className={`p-1 rounded-md transition cursor-pointer ${cardStyle.actionColor}`}
                            title="Actions"
                            aria-label="Actions menu"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                          {activeMenuToken === targetOpportunityId && (
                            <div className="absolute right-0 top-full mt-1 w-28 bg-white rounded-xl shadow-lg border border-slate-200 py-1 z-30 animate-in fade-in zoom-in-95">
                              <button
                                type="button"
                                disabled={unforfeiting || forfeiting}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveMenuToken(null);
                                  if (status === 'Forfeited') {
                                     setUnforfeitTarget({
                                       opportunityId: targetOpportunityId,
                                       category: 'Islamic Holidays',
                                       leaveTypeName: `${ev.eventName} (${hYearLabel})`,
                                       financialYearId: hYearLabel,
                                       leaveTypeId: lt?.leaveTypeId || ev.eventId,
                                       extraEventId: ev.eventId,
                                       holidayKey: ev.holidayKey,
                                       hNum: ev.hNum,
                                     });
                                  } else {
                                     setForfeitTarget({
                                       category: 'Islamic Holidays',
                                       opportunityId: targetOpportunityId,
                                       leaveTypeName: `${ev.eventName} (${hYearLabel})`,
                                       leaveTypeId: lt?.leaveTypeId || ev.eventId,
                                       financialYearId: hYearLabel,
                                       eventDateOrMonth: gregDate,
                                     });
                                  }
                                }}
                                className={`w-full text-left px-3 py-1.5 text-xs font-semibold ${status === 'Forfeited' ? 'text-emerald-600 hover:bg-emerald-50' : 'text-rose-600 hover:bg-rose-50'} flex items-center gap-1.5 cursor-pointer disabled:opacity-50`}
                              >
                                <Ban className={`w-3.5 h-3.5 ${status === 'Forfeited' ? 'text-emerald-600' : 'text-rose-600'} shrink-0`} />
                                <span>{status === 'Forfeited' ? (unforfeiting ? 'Restoring...' : 'Unforfeit') : 'Forfeit'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Section 2: Status Section (Centered horizontally across full card width) */}
                    <div className="w-full flex justify-center items-center py-0.5" onClick={(e) => e.stopPropagation()}>
                      {status === 'Forfeited' ? (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <Ban className="w-3 h-3 text-white" />
                          Forfeited
                        </span>
                      ) : status === 'Assigned' ? (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Assigned
                        </span>
                      ) : isSelected ? (
                        <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md font-mono ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Selected ({ev.approvedDays}d)
                        </span>
                      ) : !isEligible ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-300">
                          <AlertTriangle className="w-3 h-3 text-rose-600" />
                          Not Eligible
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md ${cardStyle.badgeBg}`}>
                          <CheckCircle2 className="w-3 h-3 text-white" />
                          Available
                        </span>
                      )}
                    </div>

                    {/* In-Card Ineligibility Reason Banner */}
                    {!isEligible && ineligibleReason && status === 'Pending' && (
                      <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 space-y-1">
                        <div className="flex items-center gap-1.5 font-bold text-rose-800">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                          <span>Not Eligible</span>
                        </div>
                        <p className="text-[11px] text-rose-700 leading-tight">
                          {ineligibleReason}
                        </p>
                      </div>
                    )}

                    {/* Middle Details Box - Clean and Ordered */}
                    <div
                      className={`p-2.5 rounded-xl border space-y-1.5 text-xs transition-colors ${cardStyle.boxBg}`}
                    >
                      {/* 1. Islamic Holiday Name */}
                      <div className="flex justify-between items-center gap-2 text-slate-600">
                        <span className={`${cardStyle.labelColor} font-medium text-[11px]`}>Islamic Holiday Name</span>
                        <span className={`font-mono font-semibold tabular-nums text-xs ${cardStyle.valueColor} shrink-0`}>{ev.eventName}</span>
                      </div>

                      {/* 2. Hijri Year */}
                      <div className="flex justify-between items-center gap-2 text-slate-600">
                        <span className={`${cardStyle.labelColor} font-medium text-[11px]`}>Hijri Year</span>
                        <span className={`font-mono font-semibold tabular-nums text-xs ${cardStyle.valueColor} shrink-0`}>{hYearLabel}</span>
                      </div>

                      {/* 3. Approved Date */}
                      <div className="flex justify-between items-center gap-2 text-slate-600">
                        <span className={`${cardStyle.labelColor} font-medium text-[11px]`}>Approved Date</span>
                        <span className={`font-mono font-semibold tabular-nums text-xs ${cardStyle.valueColor} shrink-0`}>
                          {displayGregDate}
                        </span>
                      </div>

                      {/* 4. Approved Days */}
                      <div className="flex justify-between items-center gap-2 text-slate-600">
                        <span className={`${cardStyle.labelColor} font-medium text-[11px]`}>Approved Days</span>
                        <span className={`font-mono font-semibold tabular-nums text-xs ${cardStyle.valueColor} shrink-0`}>
                          {ev.approvedDays} {ev.approvedDays === 1 ? 'Day' : 'Days'}
                        </span>
                      </div>

                      {/* 5. Selected Days */}
                      <div className="flex justify-between items-center gap-2 text-slate-600 border-t border-slate-200/60 pt-1.5">
                        <span className={`${cardStyle.labelColor} font-medium text-[11px]`}>Selected Days</span>
                        <span className={`font-mono font-bold shrink-0 ${cardStyle.valueColor}`}>
                          {isSelected ? `${allocatedDays[key] ?? ev.approvedDays ?? 1} ${(allocatedDays[key] ?? ev.approvedDays ?? 1) === 1 ? 'Day' : 'Days'}` : 'Not Selected'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              };

              return (
                <div className="space-y-6">
                  {/* Section A: Previous Hijri Year */}
                  <div className="space-y-3 p-4 rounded-2xl bg-white border-2 border-black shadow-sm">
                    <div className="flex items-center justify-between pb-1 border-b border-amber-200/80">
                      <div className="flex items-center gap-2">
                        <RotateCcw className="w-4 h-4 text-amber-800" />
                        <h4 className="text-xs font-extrabold text-amber-950 uppercase tracking-wider">
                          PHY ({prevHijriYear})
                        </h4>
                      </div>
                      <span
                        style={{ backgroundColor: '#F2C94C', borderColor: '#B8860B', color: '#8B0000' }}
                        className="px-2.5 py-0.5 rounded-md text-[11px] font-bold border shrink-0"
                      >
                        Islamic Holidays
                      </span>
                    </div>
                    {prevIslEvents.length === 0 ? (
                      <div className="p-4 bg-white/70 border border-dashed border-amber-200 rounded-xl text-center text-xs text-amber-800/70 italic">
                        No Islamic holiday events configured for previous Hijri year ({prevHijriYear}).
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                        {prevIslEvents.map((ev: any) => renderIslCard(ev, prevHijriYear))}
                      </div>
                    )}
                  </div>

                  {/* Prominent Horizontal Separator Line */}
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center" aria-hidden="true">
                      <div className="w-full border-t-2 border-slate-300" />
                    </div>
                    <div className="relative flex justify-center">
                      <span className="bg-white px-3 text-[10px] font-bold text-slate-500 uppercase tracking-widest border border-slate-200 rounded-full shadow-2xs">
                        Hijri Year Division
                      </span>
                    </div>
                  </div>

                  {/* Section B: Current Hijri Year */}
                  <div ref={step5SectionBRef} className="space-y-3 p-4 rounded-2xl bg-white border-2 border-black shadow-sm scroll-mt-24">
                    <div className="flex items-center justify-between pb-1 border-b" style={{ borderColor: '#11683d' }}>
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-purple-800" />
                        <h4 className="text-xs font-extrabold text-purple-950 uppercase tracking-wider">
                          CHY ({curHijriYear})
                        </h4>
                      </div>
                      <span
                        style={{ backgroundColor: '#F2C94C', borderColor: '#B8860B', color: '#8B0000' }}
                        className="px-2.5 py-0.5 rounded-md text-[11px] font-bold border shrink-0"
                      >
                        Islamic Holidays
                      </span>
                    </div>
                    {curIslEvents.length === 0 ? (
                      <div className="p-4 bg-white/70 border border-dashed border-purple-200 rounded-xl text-center text-xs text-purple-800/70 italic">
                        No active Islamic holiday events configured for {curHijriYear}.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3" style={{ borderColor: '#0d6944' }}>
                        {curIslEvents.map((ev: any) => renderIslCard(ev, curHijriYear, true))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* STEP 6: LEAVE PASS — FINAL REVIEW & CONFIRMATION */}
      {/* ========================================================================= */}
      {currentStep === 6 && (
        <div className="space-y-5">
          {/* Main Leave Pass Document Container */}
          <div className="bg-white border border-slate-300 rounded-2xl p-5 sm:p-6 shadow-sm space-y-5">
            {/* Official Pass Header (Slim, Compact & Professional) */}
            <div className="border-b border-slate-200 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs shrink-0">
                  <Ticket className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-extrabold text-slate-900 tracking-tight">LEAVE PASS</h3>
                    <span className="px-2 py-0.5 bg-blue-100 text-blue-800 text-[10px] font-bold uppercase rounded border border-blue-200 tracking-wider">
                      Official Pass
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-tight mt-0.5">
                    K&N's Poultry Leave Management System • Final Authorization & Assignment Pass
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="px-3 py-1 bg-slate-50 border border-slate-200 rounded-lg text-right">
                  <span className="text-[9px] text-slate-400 block font-bold uppercase font-mono leading-none">Financial Year</span>
                  <span className="text-xs font-mono font-extrabold text-blue-900 leading-tight">{targetFYId}</span>
                </div>
                <div className="px-3 py-1 bg-emerald-50 border border-emerald-200 rounded-lg text-right">
                  <span className="text-[9px] text-emerald-600 block font-bold uppercase font-mono leading-none">Total Duration</span>
                  <span className="text-xs font-mono font-extrabold text-emerald-800 leading-tight">{totalAssignedDays} Days</span>
                </div>
              </div>
            </div>

            {/* 1. EMPLOYEE INFORMATION */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                <User className="w-3.5 h-3.5 text-blue-600" />
                <span>Employee Information</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50/90 border border-slate-200 rounded-2xl p-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Employee ID</span>
                  <span className="font-mono font-bold text-slate-900 text-sm mt-0.5 block">{selectedEmployee?.employeeId || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Employee Name</span>
                  <span className="font-bold text-slate-900 text-sm mt-0.5 block">{selectedEmployee?.employeeName || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Farm</span>
                  <span className="font-semibold text-slate-800 mt-0.5 block">{selectedEmployee?.farm || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Designation</span>
                  <span className="font-semibold text-slate-800 mt-0.5 block">{selectedEmployee?.designation || '—'}</span>
                </div>
              </div>
            </div>

            {/* 2. LEAVE DETAILS */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                <Calendar className="w-3.5 h-3.5 text-blue-600" />
                <span>Leave Details</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-blue-50/40 border border-blue-200/80 rounded-2xl p-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block tracking-wider">Financial Year</span>
                  <span className="font-mono font-bold text-blue-900 mt-0.5 block">{targetFYId}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block tracking-wider">Return From Last Leave</span>
                  <span className="font-mono text-slate-700 mt-0.5 block">
                    {lastReturnFromLastLeaveDate ? formatDateToDDMonYYYY(lastReturnFromLastLeaveDate) : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-extrabold text-blue-800 block tracking-wider">Leave Start Date</span>
                  <span className="font-mono font-extrabold text-sm text-blue-900 bg-blue-100/90 px-2.5 py-1 rounded-lg border-2 border-blue-300 mt-1 inline-block shadow-2xs">
                    {formatDateToDDMonYYYY(leaveStartDate)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-extrabold text-indigo-800 block tracking-wider">Leave End Date</span>
                  <span className="font-mono font-extrabold text-sm text-indigo-900 bg-indigo-100/90 px-2.5 py-1 rounded-lg border-2 border-indigo-300 mt-1 inline-block shadow-2xs">
                    {formatDateToDDMonYYYY(leaveEndDate)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-emerald-700 block tracking-wider">Expected Return Date</span>
                  <span className="font-mono font-bold text-emerald-800 bg-emerald-100/70 px-2 py-0.5 rounded-md border border-emerald-200 mt-0.5 inline-block">
                    {formatDateToDDMonYYYY(expectedReturnDate)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block tracking-wider">Total Duration</span>
                  <span className="font-mono font-bold text-emerald-700 text-sm mt-0.5 block">{totalAssignedDays} Day(s)</span>
                </div>
                {remarks && (
                  <div className="sm:col-span-2 lg:col-span-6 pt-2 border-t border-blue-200/60">
                    <span className="text-[10px] uppercase font-bold text-slate-500 block tracking-wider">Remarks</span>
                    <span className="text-slate-700 italic mt-0.5 block">{remarks}</span>
                  </div>
                )}
              </div>
            </div>

            {/* 3. QUOTA / BALANCE INFORMATION */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                  <Layers className="w-3.5 h-3.5 text-blue-600" />
                  <span>Quota & Balance Information</span>
                </div>
                <span className="text-[10px] text-slate-500 font-mono">
                  Authoritative Data: New Quota Management Architecture
                </span>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] tracking-wider font-bold">
                      <tr>
                        <th className="px-4 py-3">Leave Type</th>
                        <th className="px-3 py-3">Category</th>
                        <th className="px-3 py-3 text-right">Assigned Entitlement</th>
                        <th className="px-3 py-3 text-right text-slate-600">Previously Used</th>
                        <th className="px-3 py-3 text-right text-slate-700">Available Balance Before</th>
                        <th className="px-3 py-3 text-right text-blue-700 font-bold">Requested Days</th>
                        <th className="px-4 py-3 text-right text-emerald-700 font-bold">Remaining Balance After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-sans">
                      {leavePassAllocations.map((item, idx) => (
                        <tr key={`${item.ltId}-${idx}`} className="hover:bg-slate-50/80 transition">
                          <td className="px-4 py-3 font-bold text-slate-900">
                            <div>{item.leaveTypeName}</div>
                            <span className="text-[10px] text-slate-400 font-mono font-normal">{item.leaveCode}</span>
                          </td>
                          <td className="px-3 py-3 text-slate-500 text-[11px]">{item.category}</td>
                          <td className="px-3 py-3 text-right font-mono text-slate-700">
                            {item.isUnlimited ? 'Unlimited' : `${item.assignedEntitlement}d`}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600">
                            {item.isUnlimited ? '—' : `${item.previouslyUsed}d`}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-slate-800">
                            {item.isUnlimited ? (
                              <span className="text-emerald-700 font-bold">Unlimited</span>
                            ) : (
                              `${item.availableBefore}d`
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-bold text-blue-700 text-sm">
                            +{item.requestedDays}d
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 text-sm">
                            {item.isUnlimited ? (
                              <span className="text-emerald-700">Unlimited</span>
                            ) : (
                              `${item.remainingAfter}d`
                            )}
                          </td>
                        </tr>
                      ))}

                      {leavePassAllocations.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400 italic">
                            No leave days allocated. Please go back to Steps 2–5 to assign leave days.
                          </td>
                        </tr>
                      )}

                      {leavePassAllocations.length > 0 && (
                        <tr className="bg-slate-50/90 font-bold border-t-2 border-slate-200">
                          <td colSpan={5} className="px-4 py-3 text-slate-900 uppercase text-xs">
                            Total Requested Leave Days
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-base text-blue-700">
                            {totalAssignedDays} Days
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-emerald-700">—</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* 4. COMPONENT-LEVEL SCHEDULE BREAKDOWN */}
            <div className="space-y-3 pt-2 border-t border-slate-200">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                <FileCheck className="w-3.5 h-3.5 text-blue-600" />
                <span>Component-Level Schedule Breakdown</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* Card Leaves Breakdown */}
                {calculateSubtotal(cardLeaves) > 0 && (
                  <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-2xl space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-blue-950 flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-blue-600" />
                        Card Leaves
                      </span>
                      <span className="font-mono font-bold text-blue-700 px-2 py-0.5 bg-white rounded-md border border-blue-200 text-[10px]">
                        {calculateSubtotal(cardLeaves)} Day(s)
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {cardLeaves
                        .filter((lt) => (allocatedDays[lt.leaveTypeId] || 0) > 0)
                        .map((lt, idx) => (
                          <span
                            key={`${lt.leaveTypeId}-${idx}`}
                            className="px-2 py-0.5 bg-white border border-blue-300 rounded-md text-[11px] font-semibold text-blue-900"
                          >
                            {lt.leaveTypeName}: +{allocatedDays[lt.leaveTypeId]}d
                          </span>
                        ))}
                    </div>
                  </div>
                )}

                {/* Monthly Off Selection */}
                {selectedMonthlyOffTokens.length > 0 && (
                  <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-2xl space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-blue-950 flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-blue-600" />
                        Monthly Off Leaves
                      </span>
                      <span className="font-mono font-bold text-blue-700 px-2 py-0.5 bg-white rounded-md border border-blue-200 text-[10px]">
                        {selectedMonthlyOffTokens.length} Day(s)
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {Object.entries(
                        selectedMonthlyOffTokens.reduce((acc, token) => {
                          const tokInfo = monthlyOffSchedule?.tokens.find((t) => t.token === token);
                          const label = tokInfo?.isCarriedForward
                            ? `${tokInfo.monthName} (CF from ${tokInfo.sourceFinancialYearId || prevFYId})`
                            : getMonthTokenDisplayName(token);
                          acc[label] = (acc[label] || 0) + 1;
                          return acc;
                        }, {} as Record<string, number>)
                      ).map(([label, count]) => (
                        <span
                          key={label}
                          className="px-2 py-0.5 bg-white border border-blue-300 rounded-md text-[11px] font-mono font-semibold text-blue-800"
                        >
                          {label} ({count}d)
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Gazetted Holiday Selection */}
                {selectedGazettedTokens.length > 0 && (
                  <div className="p-3.5 bg-indigo-50/60 border border-indigo-200 rounded-2xl space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-indigo-950 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" />
                        Gazetted Leaves
                      </span>
                      <span className="font-mono font-bold text-indigo-700 px-2 py-0.5 bg-white rounded-md border border-indigo-200 text-[10px]">
                        {selectedGazettedTokens.length} Day(s)
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {selectedGazettedTokens.map((token) => {
                        const ent = gazettedSchedule?.entitlements.find((e) => e.token === token);
                        return (
                          <span
                            key={token}
                            className="px-2 py-0.5 bg-white border border-indigo-300 rounded-md text-[11px] font-medium text-indigo-800"
                          >
                            {ent?.leaveTypeName || token} — {ent?.isCarriedForward ? `Carried Forward (${ent.sourceFinancialYearId || prevFYId})` : `Current FY (${ent?.financialYearId || targetFYId})`} {ent?.eventDate ? `(${formatDateToDDMonYYYY(ent.eventDate)})` : ''}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Islamic Holiday Selection */}
                {calculateSubtotal(eidLeaves) > 0 && (
                  <div className="p-3.5 bg-purple-50/60 border border-purple-200 rounded-2xl space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-purple-950 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                        Islamic Holidays
                      </span>
                      <span className="font-mono font-bold text-purple-700 px-2 py-0.5 bg-white rounded-md border border-purple-200 text-[10px]">
                        {calculateSubtotal(eidLeaves)} Day(s)
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {leavePassAllocations
                        .filter((alloc) => alloc.category === 'Islamic Holidays' || alloc.category === 'Eid Leaves' || alloc.ltId.includes('ISL') || alloc.ltId.includes('EID'))
                        .map((alloc, idx) => {
                          const isCF = alloc.isCarriedForward;
                          const ev = !isCF ? (islamicHolidayEvents || []).find(
                            (e) =>
                              e.eventId === alloc.ltId ||
                              (alloc.leaveCode && e.holidayKey === alloc.leaveCode.toUpperCase()) ||
                              (alloc.ltId && alloc.ltId.toUpperCase().includes(e.holidayKey?.toUpperCase() || '___')) ||
                              (e.eventName && e.eventName.toLowerCase().includes(alloc.leaveTypeName.toLowerCase()))
                          ) : null;
                          return (
                            <span
                              key={`${alloc.ltId}-${idx}`}
                              className={`px-2 py-0.5 bg-white border rounded-md text-[11px] font-medium ${
                                isCF
                                  ? 'border-amber-300 text-amber-800'
                                  : 'border-purple-300 text-purple-800'
                              }`}
                            >
                              {alloc.leaveTypeName}: +{alloc.requestedDays}d {isCF ? `(Carried Forward from ${alloc.sourceFinancialYearId || prevFYId})` : ev?.startDate ? `(${formatDateToDDMonYYYY(ev.startDate)})` : ''}
                            </span>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 5. FINAL VALIDATION STATUS */}
            <div className="pt-2 border-t border-slate-200">
              {leavePassValidation.valid ? (
                <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center gap-2.5 text-xs text-emerald-900 shadow-2xs">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <div className="flex-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <span className="font-bold text-xs text-emerald-950">
                      Leave Pass Validated & Approved for Assignment
                    </span>
                    <span className="text-[11px] text-emerald-700">
                      Entitlement, balance, request limits, tenure, and conflict checks verified.
                    </span>
                  </div>
                </div>
              ) : (
                <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-300 rounded-xl flex items-center gap-2.5 text-xs text-rose-900 shadow-2xs">
                  <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                  <div className="flex-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <span className="font-bold text-xs text-rose-950">
                      Validation Block: Cannot Proceed With Assignment
                    </span>
                    <span className="text-[11px] text-rose-700">
                      {leavePassValidation.error || 'One or more leave validation constraints are not satisfied.'}
                    </span>
                  </div>
                </div>
              )}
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
              disabled={verifyingClosures || submitting}
              className="flex items-center gap-1.5 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {verifyingClosures ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0"></span>
                  <span>Verifying Leave Closures...</span>
                </>
              ) : (
                <>
                  <span>Next Step</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || totalAssignedDays <= 0 || !selectedEmployee || !leavePassValidation.valid}
              onClick={handleConfirmAndAssign}
              className="flex items-center gap-2 px-7 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs rounded-xl shadow-sm transition cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{submitting ? 'Assigning leave, please wait...' : 'Assign Leave'}</span>
            </button>
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* AUTHORITATIVE FORFEITURE CONFIRMATION MODAL */}
      {/* ========================================================================= */}
      {forfeitTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="forfeit-dialog-title"
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-rose-200 space-y-4 animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Ban className="w-6 h-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h4 id="forfeit-dialog-title" className="text-base font-bold text-slate-900 leading-tight">
                  Permanently Forfeit Leave Opportunity?
                </h4>
                <p className="text-xs text-slate-500 mt-1">
                  This action is permanent and irreversible. Once forfeited, this leave opportunity cannot be undone, restored, or assigned.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-rose-50/70 border border-rose-200 rounded-2xl space-y-1.5 text-xs text-rose-950">
              <div>
                <span className="text-[10px] uppercase font-bold text-rose-700 block tracking-wider">Opportunity</span>
                <span className="font-bold text-slate-900 text-sm">{forfeitTarget.leaveTypeName}</span>
              </div>
              <div className="flex justify-between items-center text-[11px] text-slate-600 pt-1 border-t border-rose-200/60">
                <span>Category: <strong className="text-slate-800">{forfeitTarget.category}</strong></span>
                <span>FY: <strong className="font-mono text-slate-800">{forfeitTarget.financialYearId}</strong></span>
              </div>
              {forfeitTarget.eventDateOrMonth && (
                <div className="text-[11px] text-slate-600">
                  <span>Reference / Date: <strong className="font-mono text-slate-800">{forfeitTarget.eventDateOrMonth}</strong></span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={forfeiting}
                onClick={() => setForfeitTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={forfeiting}
                onClick={() => handleConfirmForfeit()}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>{forfeiting ? 'Forfeiting...' : 'Permanently Forfeit'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* AUTHORITATIVE UNFORFEIT CONFIRMATION MODAL */}
      {/* ========================================================================= */}
      {unforfeitTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="unforfeit-dialog-title"
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-emerald-200 space-y-4 animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
                <RotateCcw className="w-6 h-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h4 id="unforfeit-dialog-title" className="text-base font-bold text-slate-900 leading-tight">
                  Unforfeit & Restore Leave Opportunity?
                </h4>
                <p className="text-xs text-slate-500 mt-1">
                  This will remove the forfeiture record and restore the leave opportunity, making it available for assignment again.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-1.5 text-xs text-emerald-950">
              <div>
                <span className="text-[10px] uppercase font-bold text-emerald-700 block tracking-wider">Opportunity</span>
                <span className="font-bold text-slate-900 text-sm">{unforfeitTarget.leaveTypeName}</span>
              </div>
              <div className="flex justify-between items-center text-[11px] text-slate-600 pt-1 border-t border-emerald-200/60">
                <span>Category: <strong className="text-slate-800">{unforfeitTarget.category}</strong></span>
                <span>FY / Hijri: <strong className="font-mono text-slate-800">{unforfeitTarget.financialYearId}</strong></span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={unforfeiting}
                onClick={() => setUnforfeitTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={unforfeiting}
                onClick={async () => {
                  const target = unforfeitTarget;
                  setUnforfeitTarget(null);
                  if (target) {
                    await handleUnforfeit(
                      target.opportunityId,
                      target.category,
                      target.leaveTypeName,
                      target.financialYearId,
                      target.leaveTypeId,
                      target.extraEventId,
                      target.holidayKey,
                      target.hNum
                    );
                  }
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{unforfeiting ? 'Restoring...' : 'Unforfeit & Restore'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
