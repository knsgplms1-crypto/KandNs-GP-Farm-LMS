import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  collection,
  getDocs,
  getDoc,
  doc,
  writeBatch,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import {
  hasPermission,
  canAccessFarm,
  hasAllFarmsAccess,
  getUserAssignedFarmIds,
  getEffectiveFarmScopeIds,
  getAccessibleFarms,
  isInActiveFarmScope,
  filterByActiveFarmScope,
} from '../../utils/permissionUtils';
import {
  queryByActiveFarmScope,
  queryByFarmScopeWithTransfers,
  resolveCanonicalFarmId,
} from '../../utils/farmQueryUtils';
import { withExponentialBackoff } from '../../utils/firestoreUtils';
import { removeUndefinedFields } from '../../utils/formUtils';
import {
  Employee,
  FinancialYear,
  LeaveType,
  EmployeeQuota,
  EmployeeQuotaSetup,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  AnnualLeaveEncashmentRecord,
  Farm,
} from '../../types';
import {
  getFinancialYearFromDate,
  getFinancialYearDateRange,
  calculateAuthoritativeLeaveUsage,
} from '../../utils/leaveCalculations';
import {
  Banknote,
  Plus,
  Trash2,
  Search,
  AlertTriangle,
  CheckCircle2,
  X,
  Loader2,
  Calendar,
  Building2,
  User,
  ShieldAlert,
} from 'lucide-react';

export const AnnualLeaveEncashmentModule: React.FC = () => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();
  const effectiveAllFarms = hasAllFarmsAccess(userProfile);
  const assignedFarmIds = useMemo(() => getUserAssignedFarmIds(userProfile), [userProfile]);
  const effectiveScope = useMemo(
    () => getEffectiveFarmScopeIds(userProfile, selectedFarmId),
    [userProfile, selectedFarmId]
  );
  const userFarmId =
    effectiveScope !== 'ALL' && effectiveScope.length > 0
      ? effectiveScope[0]
      : assignedFarmIds[0] || '';
  const defaultFarmFilter =
    effectiveScope === 'ALL'
      ? 'ALL'
      : effectiveScope.length === 1
      ? effectiveScope[0]
      : 'ALL';

  // Permissions
  const canView = hasPermission(userProfile, 'annual_leave_encashment', 'view');
  const canAdd = hasPermission(userProfile, 'annual_leave_encashment', 'add');
  const canDeleteGeneral = hasPermission(userProfile, 'annual_leave_encashment', 'delete');
  const canAccessEncashment = canView || canAdd || canDeleteGeneral;

  // Master Data
  const [loading, setLoading] = useState(true);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [encashmentRecords, setEncashmentRecords] = useState<AnnualLeaveEncashmentRecord[]>([]);
  const [quotas, setQuotas] = useState<EmployeeQuota[]>([]);
  const [allLeaveRecords, setAllLeaveRecords] = useState<LeaveRecord[]>([]);
  const [allExtensions, setAllExtensions] = useState<LeaveExtension[]>([]);
  const [allClosures, setAllClosures] = useState<LeaveClosure[]>([]);

  // Current Financial Year
  const todayIso = useMemo(() => new Date().toISOString().split('T')[0], []);
  const currentFYId = useMemo(() => getFinancialYearFromDate(todayIso), [todayIso]);

  // List Filters
  const [selectedFYFilter, setSelectedFYFilter] = useState<string>('');
  const [selectedFarmFilter, setSelectedFarmFilter] = useState<string>(defaultFarmFilter);
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    setSelectedFarmFilter(defaultFarmFilter);
  }, [defaultFarmFilter]);

  // Notifications
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add Wizard Modal State
  const [isAddWizardOpen, setIsAddWizardOpen] = useState(false);
  const [wizardFY, setWizardFY] = useState<string>('');
  const [empSearchInput, setEmpSearchInput] = useState<string>('');
  const [isEmpSuggestionsOpen, setIsEmpSuggestionsOpen] = useState(false);
  const [selectedEmp, setSelectedEmp] = useState<Employee | null>(null);
  const [encashDaysInput, setEncashDaysInput] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState<number>(0);
  const [wizardError, setWizardError] = useState<string | null>(null);

  // Selected Employee Details in Wizard
  const [selectedEmpQuotaSetup, setSelectedEmpQuotaSetup] = useState<EmployeeQuotaSetup | null>(null);
  const [selectedEmpALQuota, setSelectedEmpALQuota] = useState<EmployeeQuota | null>(null);
  const [checkingEmpStatus, setCheckingEmpStatus] = useState<boolean>(false);

  // Delete Modal State
  const [deleteTarget, setDeleteTarget] = useState<AnnualLeaveEncashmentRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Ref for autocomplete dropdown
  const autocompleteRef = useRef<HTMLDivElement>(null);

  // Helper to format FY label (e.g. FY 2025-26)
  const formatFYLabel = (id?: string) => {
    if (!id) return '';
    return id.replace('FY-', 'FY ');
  };

  // Show Toast
  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ type, text });
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  // Find Annual Leave Type
  const annualLeaveType = useMemo(() => {
    return (
      leaveTypes.find(
        (lt) =>
          (lt.leaveCode || '').toUpperCase() === 'AL' ||
          (lt.leaveTypeName || '').toLowerCase().includes('annual') ||
          lt.leaveTypeId === 'LT-001'
      ) || null
    );
  }, [leaveTypes]);

  const alLeaveTypeId = annualLeaveType?.leaveTypeId || 'LT-001';

  // Load all foundational data
  const fetchData = async () => {
    try {
      setLoading(true);

      const [
        loadedEmployees,
        farmsSnap,
        ltSnap,
        fySnap,
      ] = await Promise.all([
        queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId),
        getDocs(collection(db, 'Farms')),
        getDocs(collection(db, 'LeaveTypes')),
        getDocs(collection(db, 'FinancialYears')),
      ]);

      const [rawEncashments, loadedQuotas, loadedRecords, rawExtensions, rawClosures] = await Promise.all([
        queryByFarmScopeWithTransfers<AnnualLeaveEncashmentRecord>('LeaveEncashments', 'farmId', userProfile, selectedFarmId, loadedEmployees),
        queryByFarmScopeWithTransfers<EmployeeQuota>('EmployeeQuotas', 'farmId', userProfile, selectedFarmId, loadedEmployees),
        queryByFarmScopeWithTransfers<LeaveRecord>('LeaveRecords', 'farmId', userProfile, selectedFarmId, loadedEmployees),
        queryByFarmScopeWithTransfers<LeaveExtension>('LeaveExtensions', 'farmId', userProfile, selectedFarmId, loadedEmployees),
        queryByFarmScopeWithTransfers<LeaveClosure>('LeaveClosures', 'farmId', userProfile, selectedFarmId, loadedEmployees),
      ]);

      const loadedFarms = farmsSnap.docs.map((d) => d.data() as Farm);
      const loadedLeaveTypes = ltSnap.docs.map((d) => d.data() as LeaveType);
      const loadedFYs = fySnap.docs.map((d) => d.data() as FinancialYear);
      const loadedEncashments = rawEncashments
        .map((data: any) => ({
          ...data,
          id: data.id || data.docId,
        }))
        .filter((r) => r.status !== 'Cancelled');
      const scopedEmpIds = new Set(loadedEmployees.map((e) => e.employeeId));
      const loadedExtensions = rawExtensions.filter((ext) =>
        !ext.farmId
          ? scopedEmpIds.has(ext.employeeId)
          : scopedEmpIds.has(ext.employeeId) || isInActiveFarmScope(userProfile, selectedFarmId, ext.farmId)
      );
      const loadedClosures = rawClosures.filter((cls) =>
        !cls.farmId
          ? scopedEmpIds.has(cls.employeeId)
          : scopedEmpIds.has(cls.employeeId) || isInActiveFarmScope(userProfile, selectedFarmId, cls.farmId)
      );

      setEmployees(loadedEmployees);
      setFarms(loadedFarms);
      setLeaveTypes(loadedLeaveTypes);
      setFinancialYears(loadedFYs);
      setEncashmentRecords(loadedEncashments);
      setQuotas(loadedQuotas);
      setAllLeaveRecords(loadedRecords);
      setAllExtensions(loadedExtensions);
      setAllClosures(loadedClosures);

      if (!selectedFYFilter && currentFYId) {
        setSelectedFYFilter(currentFYId);
      }
      if (!wizardFY && currentFYId) {
        setWizardFY(currentFYId);
      }
    } catch (err: any) {
      console.error('Error fetching Annual Leave Encashment data:', err);
      showToast('Failed to load data: ' + (err.message || 'Unknown error'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedEmp(null);
    setEmpSearchInput('');
    setEncashDaysInput('');
    setIsAddWizardOpen(false);
    setDeleteTarget(null);
    if (!userProfile || !canAccessEncashment) {
      setLoading(false);
      return;
    }
    fetchData();
  }, [userProfile, selectedFarmId, farmContextVersion, canAccessEncashment]);

  // Set default filters when currentFYId is ready
  useEffect(() => {
    if (currentFYId) {
      if (!selectedFYFilter) setSelectedFYFilter(currentFYId);
      if (!wizardFY) setWizardFY(currentFYId);
    }
  }, [currentFYId]);

  // Close employee search dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (autocompleteRef.current && !autocompleteRef.current.contains(e.target as Node)) {
        setIsEmpSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Accessible farms for dropdown filter (also respecting active farm scope)
  const accessibleFarms = useMemo(() => {
    const authFarms = getAccessibleFarms(userProfile, farms);
    if (effectiveScope === 'ALL') return authFarms;
    return authFarms.filter((f) => effectiveScope.some((id) => id.toLowerCase() === f.farmId.toLowerCase()));
  }, [userProfile, farms, effectiveScope]);

  // Scoped Employees according to active farm selection
  const scopedEmployees = useMemo(() => {
    return filterByActiveFarmScope(employees, userProfile, selectedFarmId, (emp) => emp.farm);
  }, [employees, userProfile, selectedFarmId]);

  // Autocomplete suggestions in Wizard
  const matchingEmployees = useMemo(() => {
    const q = empSearchInput.trim().toLowerCase();
    if (!q) return [];
    return scopedEmployees
      .filter((emp) => {
        const name = (emp.employeeName || '').toLowerCase();
        const id = (emp.employeeId || '').toLowerCase();
        const desig = (emp.designation || '').toLowerCase();
        const farm = (emp.farm || '').toLowerCase();
        return name.includes(q) || id.includes(q) || desig.includes(q) || farm.includes(q);
      })
      .slice(0, 10);
  }, [scopedEmployees, empSearchInput]);

  // Fetch quota details when selectedEmp or wizardFY changes
  useEffect(() => {
    let isCancelled = false;
    if (!selectedEmp || !wizardFY) {
      setSelectedEmpQuotaSetup(null);
      setSelectedEmpALQuota(null);
      setCheckingEmpStatus(false);
      return;
    }

    setCheckingEmpStatus(true);
    const setupDocId = `${selectedEmp.employeeId}_${wizardFY}`;
    const quotaDocId = `${selectedEmp.employeeId}_${wizardFY}_${alLeaveTypeId}`;

    Promise.all([
      getDocs(query(collection(db, 'EmployeeQuotaSetups'), where('employeeId', '==', selectedEmp.employeeId))).catch(() => null),
      getDocs(
        query(
          collection(db, 'EmployeeQuotas'),
          where('employeeId', '==', selectedEmp.employeeId),
          where('financialYearId', '==', wizardFY)
        )
      ).catch(() => null),
    ])
      .then(([setupSnap, quotaSnap]) => {
        if (isCancelled) return;
        const matchingSetup = setupSnap
          ? setupSnap.docs.find((d) => d.id === setupDocId) ||
            setupSnap.docs.find((d) => (d.data() as EmployeeQuotaSetup)?.financialYearId === wizardFY)
          : undefined;
        if (matchingSetup) {
          setSelectedEmpQuotaSetup(matchingSetup.data() as EmployeeQuotaSetup);
        } else {
          setSelectedEmpQuotaSetup(null);
        }

        const matchingQuota = quotaSnap
          ? quotaSnap.docs.find((d) => d.id === quotaDocId) ||
            quotaSnap.docs.find((d) => (d.data() as EmployeeQuota)?.leaveTypeId === alLeaveTypeId)
          : undefined;
        if (matchingQuota) {
          setSelectedEmpALQuota(matchingQuota.data() as EmployeeQuota);
        } else {
          setSelectedEmpALQuota(null);
        }
      })
      .catch((err) => {
        console.error('Error fetching employee quota details:', err);
      })
      .finally(() => {
        if (!isCancelled) setCheckingEmpStatus(false);
      });

    return () => {
      isCancelled = true;
    };
  }, [selectedEmp, wizardFY, alLeaveTypeId]);

  // Helper to compute Authoritative AL Remaining Balance for any employee and FY
  const getAuthoritativeALRemainingBalance = (employeeId: string, fyId: string): {
    remaining: number;
    totalQuota: number;
    used: number;
    encashed: number;
    isConfigured: boolean;
  } => {
    // 1. Quota config
    const targetQuota = quotas.find(
      (q) => q.employeeId === employeeId && q.financialYearId === fyId && q.leaveTypeId === alLeaveTypeId
    );
    const hasConfig = targetQuota !== undefined;

    const totalQuota = targetQuota
      ? (targetQuota.revisedQuota ?? targetQuota.originalQuota ?? 0) + (targetQuota.carryForward ?? 0)
      : 0;

    // 2. Authoritative usage from LeaveRecords
    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(fyId);
    const usage = calculateAuthoritativeLeaveUsage({
      employeeId,
      leaveTypeId: alLeaveTypeId,
      financialYearId: fyId,
      fyStartDate: fyStart,
      fyEndDate: fyEnd,
      leaveRecords: allLeaveRecords,
      extensions: allExtensions,
      closures: allClosures,
    });
    const used = usage.netUsedDays;

    // 3. Encashed
    const encRec = encashmentRecords.find(
      (r) => r.employeeId === employeeId && r.financialYearId === fyId && r.status !== 'Cancelled'
    );
    const encashed = targetQuota?.encashed ?? encRec?.encashedDays ?? encRec?.annualLeaveEncash ?? 0;

    const remaining = Math.max(0, totalQuota - used - encashed);

    return {
      remaining,
      totalQuota,
      used,
      encashed,
      isConfigured: hasConfig,
    };
  };

  // Live Wizard Status Calculation for Selected Employee
  const wizardEmployeeBalanceInfo = useMemo(() => {
    if (!selectedEmp || !wizardFY) return null;

    const hasQuotaSetup =
      selectedEmpQuotaSetup !== null &&
      (selectedEmpQuotaSetup.isCompleted || selectedEmpQuotaSetup.status === 'Completed');
    const hasALQuota = selectedEmpALQuota !== null;
    const isConfigured = hasQuotaSetup || hasALQuota;

    if (!isConfigured) {
      return {
        case: 'NOT_CONFIGURED',
        remaining: 0,
        totalQuota: 0,
        used: 0,
        encashed: 0,
        alreadyEncashed: false,
      };
    }

    // Check duplicate encashment in this financial year
    const existingEncashment = encashmentRecords.find(
      (r) => r.employeeId === selectedEmp.employeeId && r.financialYearId === wizardFY && r.status !== 'Cancelled'
    );
    if (existingEncashment) {
      return {
        case: 'ALREADY_ENCASHED',
        remaining: 0,
        totalQuota: 0,
        used: 0,
        encashed: existingEncashment.encashedDays || existingEncashment.annualLeaveEncash || 0,
        alreadyEncashed: true,
      };
    }

    // Calculate balance
    const totalQuota = selectedEmpALQuota
      ? (selectedEmpALQuota.revisedQuota ?? selectedEmpALQuota.originalQuota ?? 0) +
        (selectedEmpALQuota.carryForward ?? 0)
      : (selectedEmpQuotaSetup?.basicQuotas?.[alLeaveTypeId] ?? 0);

    const { startDate: fyStart, endDate: fyEnd } = getFinancialYearDateRange(wizardFY);
    const usage = calculateAuthoritativeLeaveUsage({
      employeeId: selectedEmp.employeeId,
      leaveTypeId: alLeaveTypeId,
      financialYearId: wizardFY,
      fyStartDate: fyStart,
      fyEndDate: fyEnd,
      leaveRecords: allLeaveRecords,
      extensions: allExtensions,
      closures: allClosures,
    });
    const used = usage.netUsedDays;
    const encashed = selectedEmpALQuota?.encashed || 0;

    const remaining = Math.max(0, totalQuota - used - encashed);

    if (remaining <= 0) {
      return {
        case: 'ZERO_BALANCE',
        remaining: 0,
        totalQuota,
        used,
        encashed,
        alreadyEncashed: false,
      };
    }

    return {
      case: 'VALID',
      remaining,
      totalQuota,
      used,
      encashed,
      alreadyEncashed: false,
    };
  }, [
    selectedEmp,
    wizardFY,
    selectedEmpQuotaSetup,
    selectedEmpALQuota,
    encashmentRecords,
    allLeaveRecords,
    allExtensions,
    allClosures,
    alLeaveTypeId,
  ]);

  // Open Add Wizard
  const handleOpenAddWizard = () => {
    if (!canAdd) {
      showToast('Permission Denied: You do not have permission to add Annual Leave Encashment.', 'error');
      return;
    }
    setSelectedEmp(null);
    setEmpSearchInput('');
    setEncashDaysInput('');
    setWizardError(null);
    setSubmitProgress(0);
    setWizardFY(currentFYId || 'FY-2025-26');
    setIsAddWizardOpen(true);
  };

  // Close Add Wizard
  const handleCloseAddWizard = () => {
    if (isSubmitting) return;
    setIsAddWizardOpen(false);
    setSelectedEmp(null);
    setEmpSearchInput('');
    setEncashDaysInput('');
    setWizardError(null);
    setSubmitProgress(0);
  };

  // Handle FY Change in Wizard
  const handleWizardFYChange = (newFY: string) => {
    setWizardFY(newFY);
    setSelectedEmp(null);
    setEmpSearchInput('');
    setEncashDaysInput('');
    setWizardError(null);
  };

  // Handle Selecting Employee in Wizard
  const handleSelectEmployee = (emp: Employee) => {
    setSelectedEmp(emp);
    setEmpSearchInput(`${emp.employeeName} (${emp.employeeId})`);
    setIsEmpSuggestionsOpen(false);
    setEncashDaysInput('');
    setWizardError(null);
  };

  // Clear Selected Employee in Wizard
  const handleClearSelectedEmployee = () => {
    setSelectedEmp(null);
    setEmpSearchInput('');
    setEncashDaysInput('');
    setWizardError(null);
  };

  // Submit Encashment
  const handleSubmitEncashment = async () => {
    setWizardError(null);

    if (!selectedEmp) {
      setWizardError('Please search and select an employee.');
      return;
    }
    if (!wizardFY) {
      setWizardError('Please select a valid Financial Year.');
      return;
    }
    if (!wizardEmployeeBalanceInfo) {
      setWizardError('Unable to verify employee leave quota balance.');
      return;
    }

    if (wizardEmployeeBalanceInfo.case === 'NOT_CONFIGURED') {
      setWizardError('Annual Leave Quota Not Configured: This employee does not have an Annual Leave quota configured for the selected financial year.');
      return;
    }
    if (wizardEmployeeBalanceInfo.case === 'ALREADY_ENCASHED') {
      setWizardError('Annual Leave Already Encash: This employee\'s Annual Leave has already been encashed for the selected financial year.');
      return;
    }
    if (wizardEmployeeBalanceInfo.case === 'ZERO_BALANCE') {
      setWizardError('No Annual Leave Balance Available: This employee has no remaining Annual Leave available for encashment in the selected financial year.');
      return;
    }

    const daysToEncash = parseInt(encashDaysInput, 10);
    if (isNaN(daysToEncash) || daysToEncash <= 0) {
      setWizardError('Please enter a valid whole number of leaves to encash (minimum 1 day).');
      return;
    }
    if (daysToEncash > wizardEmployeeBalanceInfo.remaining) {
      setWizardError(
        `Cannot encash ${daysToEncash} days. Maximum available balance for encashment is ${wizardEmployeeBalanceInfo.remaining} days.`
      );
      return;
    }

    if (!canAdd) {
      setWizardError('Permission Denied: You do not have permission to add Annual Leave Encashment.');
      return;
    }

    // Verify active farm scope access
    if (!isInActiveFarmScope(userProfile, selectedFarmId, selectedEmp.farm)) {
      setWizardError('Permission Denied: You can only encash leaves for employees within your active farm scope.');
      return;
    }

    try {
      setIsSubmitting(true);
      setSubmitProgress(20);

      // Concurrency-safe unique doc ID: ${employeeId}_${financialYearId}
      const encashDocId = `${selectedEmp.employeeId}_${wizardFY}`;
      const encashRef = doc(db, 'LeaveEncashments', encashDocId);

      setSubmitProgress(40);
      const existingDoc = await getDoc(encashRef);
      if (existingDoc.exists() && existingDoc.data()?.status !== 'Cancelled') {
        setWizardError('Annual Leave Already Encash: This employee already has an active encashment record for this financial year.');
        setIsSubmitting(false);
        setSubmitProgress(0);
        return;
      }

      setSubmitProgress(60);
      const nowIso = new Date().toISOString();
      const staffName = userProfile?.fullName || userProfile?.email || 'Authorized Staff';

      const canonicalFarmId =
        resolveCanonicalFarmId(selectedEmp.farm || userFarmId || '', farms) ||
        selectedEmp.farm ||
        userFarmId ||
        '';

      const encashRecord: AnnualLeaveEncashmentRecord = {
        id: encashDocId,
        employeeId: selectedEmp.employeeId,
        employeeName: selectedEmp.employeeName,
        employeeRecordCreatedDate: selectedEmp.createdDate || '',
        farm: canonicalFarmId,
        farmId: canonicalFarmId,
        designation: selectedEmp.designation || '',
        leaveTypeId: alLeaveTypeId,
        leaveTypeCode: annualLeaveType?.leaveCode || 'AL',
        leaveTypeName: annualLeaveType?.leaveTypeName || 'Annual Leave',
        financialYearId: wizardFY,
        financialYearName: wizardFY,
        encashedDays: daysToEncash,
        annualLeaveEncash: daysToEncash,
        status: 'Encashed',
        encashedDate: nowIso,
        encashedBy: staffName,
        createdDate: nowIso,
        createdBy: staffName,
        createdById: userProfile?.uid || '',
        remarks: `Annual Leave Encashment of ${daysToEncash} days for ${wizardFY}`,
        lastUpdated: nowIso,
      };

      const batch = writeBatch(db);

      // 1. Write LeaveEncashments document
      batch.set(encashRef, removeUndefinedFields(encashRecord));

      // 2. Update EmployeeQuotas document
      const quotaDocId = `${selectedEmp.employeeId}_${wizardFY}_${alLeaveTypeId}`;
      const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);
      const quotaSnap = await getDoc(quotaRef);
      if (quotaSnap.exists()) {
        const qData = quotaSnap.data() as EmployeeQuota;
        const currentEncashed = qData.encashed || 0;
        const currentRemaining = qData.remaining ?? (qData.originalQuota || 0);
        batch.update(quotaRef, {
          farmId: canonicalFarmId,
          encashed: currentEncashed + daysToEncash,
          remaining: Math.max(0, currentRemaining - daysToEncash),
          lastUpdated: nowIso,
        });
      } else {
        const setupQuota = selectedEmpQuotaSetup?.basicQuotas?.[alLeaveTypeId] || 0;
        const newQuota: EmployeeQuota = {
          id: quotaDocId,
          employeeId: selectedEmp.employeeId,
          employeeName: selectedEmp.employeeName,
          farmId: canonicalFarmId,
          designation: selectedEmp.designation || '',
          leaveTypeId: alLeaveTypeId,
          leaveTypeName: annualLeaveType?.leaveTypeName || 'Annual Leave',
          category: 'Card Leaves',
          quotaType: 'Standard',
          financialYearId: wizardFY,
          financialYearName: wizardFY,
          originalQuota: setupQuota,
          adjustments: 0,
          revisedQuota: setupQuota,
          carryForward: 0,
          used: 0,
          encashed: daysToEncash,
          remaining: Math.max(0, setupQuota - daysToEncash),
          createdDate: nowIso,
          createdBy: staffName,
          lastUpdated: nowIso,
        };
        batch.set(quotaRef, removeUndefinedFields(newQuota));
      }

      // 3. Update LeaveBalances document
      const balDocId = `${selectedEmp.employeeId}_${alLeaveTypeId}`;
      const balRef = doc(db, 'LeaveBalances', balDocId);
      const balSnap = await getDoc(balRef);
      if (balSnap.exists()) {
        const bData = balSnap.data();
        const currentRem = bData.remaining ?? 0;
        batch.update(balRef, {
          farmId: canonicalFarmId,
          remaining: Math.max(0, currentRem - daysToEncash),
          lastUpdated: nowIso,
        });
      }

      setSubmitProgress(80);
      await withExponentialBackoff(() => batch.commit());

      setSubmitProgress(100);

      showToast(`Annual Leave Encashment Successfully Added: ${daysToEncash} days encashed for ${selectedEmp.employeeName}.`);
      setIsAddWizardOpen(false);
      setSelectedEmp(null);
      setEmpSearchInput('');
      setEncashDaysInput('');
      setSubmitProgress(0);

      // Refresh data
      await fetchData();
    } catch (err: any) {
      console.error('Error adding annual leave encashment:', err);
      setWizardError(`Database Error: ${err.message || 'Failed to save encashment record.'}`);
      setSubmitProgress(0);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Open Delete Confirmation Dialog
  const handleOpenDelete = (record: AnnualLeaveEncashmentRecord) => {
    const targetEmp = employees.find((e) => e.employeeId === record.employeeId);
    const inScope =
      isInActiveFarmScope(userProfile, selectedFarmId, record.farmId || record.farm) ||
      Boolean(targetEmp && isInActiveFarmScope(userProfile, selectedFarmId, targetEmp.farm));
    if (!inScope) {
      showToast(`Permission Denied: You cannot delete encashment records outside your active farm scope.`, 'error');
      return;
    }
    if (!canDeleteGeneral) {
      showToast(`Permission Denied: Your role does not have delete privileges for Annual Leave Encashment.`, 'error');
      return;
    }
    setDeleteTarget(record);
  };

  // Confirm Delete Encashment & Restore Balance
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const targetEmp = employees.find((e) => e.employeeId === deleteTarget.employeeId);
    const inScope =
      isInActiveFarmScope(userProfile, selectedFarmId, deleteTarget.farmId || deleteTarget.farm) ||
      Boolean(targetEmp && isInActiveFarmScope(userProfile, selectedFarmId, targetEmp.farm));
    if (!canDeleteGeneral || !inScope) {
      showToast('Permission Denied: You are not authorized to delete this encashment record.', 'error');
      setDeleteTarget(null);
      return;
    }

    try {
      setIsDeleting(true);
      const daysToRestore = deleteTarget.encashedDays || deleteTarget.annualLeaveEncash || 0;
      const empId = deleteTarget.employeeId;
      const fyId = deleteTarget.financialYearId;
      const restoredFarmId =
        resolveCanonicalFarmId(targetEmp?.farm || deleteTarget.farmId || deleteTarget.farm || '', farms) ||
        targetEmp?.farm ||
        deleteTarget.farmId ||
        deleteTarget.farm ||
        '';

      const batch = writeBatch(db);

      // 1. Delete LeaveEncashments document
      const encashRef = doc(db, 'LeaveEncashments', deleteTarget.id);
      batch.delete(encashRef);

      // 2. Restore EmployeeQuotas balance
      const quotaDocId = `${empId}_${fyId}_${deleteTarget.leaveTypeId || alLeaveTypeId}`;
      const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);
      const quotaSnap = await getDoc(quotaRef);
      if (quotaSnap.exists()) {
        const qData = quotaSnap.data() as EmployeeQuota;
        const currentEncashed = qData.encashed || daysToRestore;
        const currentRemaining = qData.remaining ?? 0;
        batch.update(quotaRef, {
          ...(restoredFarmId ? { farmId: restoredFarmId } : {}),
          encashed: Math.max(0, currentEncashed - daysToRestore),
          remaining: currentRemaining + daysToRestore,
          lastUpdated: new Date().toISOString(),
        });
      }

      // 3. Restore LeaveBalances document
      const balDocId = `${empId}_${deleteTarget.leaveTypeId || alLeaveTypeId}`;
      const balRef = doc(db, 'LeaveBalances', balDocId);
      const balSnap = await getDoc(balRef);
      if (balSnap.exists()) {
        const bData = balSnap.data();
        const currentRem = bData.remaining ?? 0;
        batch.update(balRef, {
          ...(restoredFarmId ? { farmId: restoredFarmId } : {}),
          remaining: currentRem + daysToRestore,
          lastUpdated: new Date().toISOString(),
        });
      }

      await withExponentialBackoff(() => batch.commit());

      showToast(`Annual Leave Encashment deleted and ${daysToRestore} days restored to ${deleteTarget.employeeName}'s balance.`);
      setDeleteTarget(null);

      // Refresh data
      await fetchData();
    } catch (err: any) {
      console.error('Error deleting annual leave encashment:', err);
      showToast(`Failed to delete encashment: ${err.message || 'Unknown error'}`, 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Filtered Encashment Records for Display Table
  const filteredRecords = useMemo(() => {
    return encashmentRecords.filter((rec) => {
      const emp = employees.find((e) => e.employeeId === rec.employeeId);
      const recFarm = rec.farmId || rec.farm || '';
      const activeEmpFarm = emp?.farm || recFarm;

      // 1. Active Farm Scope check (preserve historical records for transferred employees)
      const inScope =
        isInActiveFarmScope(userProfile, selectedFarmId, recFarm) ||
        Boolean(emp && isInActiveFarmScope(userProfile, selectedFarmId, emp.farm));
      if (!inScope) {
        return false;
      }
      if (
        selectedFarmFilter !== 'ALL' &&
        recFarm.toLowerCase() !== selectedFarmFilter.toLowerCase() &&
        activeEmpFarm.toLowerCase() !== selectedFarmFilter.toLowerCase()
      ) {
        return false;
      }

      // 2. Financial Year Filter
      if (selectedFYFilter && selectedFYFilter !== 'ALL' && rec.financialYearId !== selectedFYFilter) {
        return false;
      }

      // 3. Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const name = (rec.employeeName || '').toLowerCase();
        const id = (rec.employeeId || '').toLowerCase();
        const desig = (rec.designation || '').toLowerCase();
        const farm = (rec.farm || rec.farmId || '').toLowerCase();
        if (!name.includes(q) && !id.includes(q) && !desig.includes(q) && !farm.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [encashmentRecords, employees, userProfile, selectedFarmId, selectedFarmFilter, selectedFYFilter, searchQuery]);

  if (!canAccessEncashment) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center max-w-md mx-auto space-y-3">
        <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
        <h3 className="text-base font-bold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-500">
          You do not have permission to access Annual Leave Encashment. Please contact your system administrator.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-2xl shadow-xl flex items-center gap-3 text-xs font-semibold animate-in slide-in-from-bottom-4 duration-200 ${
            toastMessage.type === 'success'
              ? 'bg-emerald-900 text-emerald-100 border border-emerald-700'
              : 'bg-rose-900 text-rose-100 border border-rose-700'
          }`}
        >
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{toastMessage.text}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="p-1 hover:bg-white/10 rounded-lg ml-2 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-base shrink-0 shadow-2xs border border-blue-100">
            <Banknote className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">Encashed Employee List</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage and track Annual Leave encashment records with direct balance deductions and audit history
            </p>
          </div>
        </div>

        {/* Add Employee Button (Top Right) */}
        {canAdd && (
          <button
            type="button"
            onClick={handleOpenAddWizard}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-xs rounded-xl shadow-xs transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Employee</span>
          </button>
        )}
      </div>

      {!canView && !canDeleteGeneral ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-10 text-center space-y-3">
          <Banknote className="w-10 h-10 mx-auto text-blue-500" />
          <h3 className="text-sm font-bold text-slate-900">Add Annual Leave Encashment</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            You have permission to record new Annual Leave encashments. Encashment history table viewing is restricted to authorized view users.
          </p>
          {canAdd && (
            <button
              type="button"
              onClick={handleOpenAddWizard}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer mt-2"
            >
              <Plus className="w-4 h-4" />
              <span>Add Employee</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Filters & Search Toolbar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Financial Year Selector */}
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl">
                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="text-slate-500 font-medium">FY:</span>
                <select
                  value={selectedFYFilter}
                  onChange={(e) => setSelectedFYFilter(e.target.value)}
                  className="bg-transparent font-semibold text-slate-800 focus:outline-hidden cursor-pointer"
                >
                  <option value="ALL">All Financial Years</option>
                  {financialYears.map((fy) => {
                    const fyKey = fy.id || (fy as any).financialYearId;
                    const isCur = fy.status === 'Current' || fy.isDefault;
                    return (
                      <option key={fyKey} value={fyKey}>
                        {formatFYLabel(fyKey)} {isCur ? '(Current)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Farm Filter (All Farms or Multi-Farm Scope) */}
              {(effectiveScope === 'ALL' || accessibleFarms.length > 1) && (
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="text-slate-500 font-medium">Farm:</span>
                  <select
                    value={selectedFarmFilter}
                    onChange={(e) => setSelectedFarmFilter(e.target.value)}
                    className="bg-transparent font-semibold text-slate-800 focus:outline-hidden cursor-pointer"
                  >
                    <option value="ALL">{effectiveScope === 'ALL' ? 'All Farms' : 'All Assigned Farms'}</option>
                    {accessibleFarms.map((farm) => (
                      <option key={farm.farmId} value={farm.farmId}>
                        {farm.farmName || farm.farmId}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Single-Farm Scope Indicator */}
              {effectiveScope !== 'ALL' && effectiveScope.length === 1 && userFarmId && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-xl text-blue-900 font-medium">
                  <Building2 className="w-3.5 h-3.5 text-blue-600" />
                  <span>Active Farm: <strong className="font-bold">{userFarmId}</strong></span>
                </div>
              )}
            </div>

            {/* Search Input */}
            <div className="relative min-w-[240px] max-w-sm">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search by Employee ID, Name, Farm..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8.5 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Encashed Employees Table - EXACT 8 COLUMNS IN EXACT ORDER */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                    <th className="py-3.5 px-4 font-bold text-slate-700">1. Employee ID</th>
                    <th className="py-3.5 px-4 font-bold text-slate-700">2. Employee Name</th>
                    <th className="py-3.5 px-4 font-bold text-slate-700">3. Farm</th>
                    <th className="py-3.5 px-4 font-bold text-slate-700">4. Designation</th>
                    <th className="py-3.5 px-4 font-bold text-slate-700">5. Financial Year</th>
                    <th className="py-3.5 px-4 font-bold text-slate-700 text-center">6. Annual Leave Encash</th>
                    <th className="py-3.5 px-4 font-bold text-slate-700 text-center">7. Annual Leave Remaining Balance</th>
                    <th className="py-3.5 px-4 font-bold text-slate-700 text-center">8. Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
                        <span>Loading Encashed Employees...</span>
                      </td>
                    </tr>
                  ) : filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-500">
                        <Banknote className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                        <p className="font-semibold text-slate-700">No Annual Leave Encashment Records Found</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {searchQuery
                            ? 'Try modifying your search or filter criteria.'
                            : 'Click "Add Employee" to encash Annual Leave for an employee.'}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((rec) => {
                      const empBalance = getAuthoritativeALRemainingBalance(rec.employeeId, rec.financialYearId);
                      const encDays = rec.encashedDays ?? rec.annualLeaveEncash ?? 0;
                      const empObj = employees.find((e) => e.employeeId === rec.employeeId);
                      const canDeleteRecord =
                        canDeleteGeneral &&
                        (isInActiveFarmScope(userProfile, selectedFarmId, rec.farmId || rec.farm) ||
                          Boolean(empObj && isInActiveFarmScope(userProfile, selectedFarmId, empObj.farm)));

                      return (
                        <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                          {/* 1. Employee ID */}
                          <td className="py-3 px-4 font-mono font-bold text-blue-700 whitespace-nowrap">
                            {rec.employeeId}
                          </td>

                          {/* 2. Employee Name */}
                          <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                            {rec.employeeName}
                          </td>

                          {/* 3. Farm */}
                          <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-800">
                              <Building2 className="w-3 h-3 text-slate-500" />
                              {rec.farm || rec.farmId || '—'}
                            </span>
                          </td>

                          {/* 4. Designation */}
                          <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                            {rec.designation || '—'}
                          </td>

                          {/* 5. Financial Year (Short format: e.g. FY 2025-26) */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className="font-mono font-semibold text-slate-800 bg-slate-100 px-2 py-0.5 rounded-md text-[11px] border border-slate-200">
                              {formatFYLabel(rec.financialYearId)}
                            </span>
                          </td>

                          {/* 6. Annual Leave Encash */}
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono font-bold text-xs bg-amber-50 text-amber-900 border border-amber-300">
                              {encDays} Days
                            </span>
                          </td>

                          {/* 7. Annual Leave Remaining Balance */}
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono font-bold text-xs ${
                                empBalance.remaining > 0
                                  ? 'bg-emerald-50 text-emerald-900 border border-emerald-300'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {empBalance.remaining} Days
                            </span>
                          </td>

                          {/* 8. Actions (ONLY Delete action) */}
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {canDeleteRecord ? (
                              <button
                                type="button"
                                onClick={() => handleOpenDelete(rec)}
                                title="Delete Annual Leave Encashment and restore balance"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-rose-700 hover:text-rose-900 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition cursor-pointer text-xs font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                <span>Delete</span>
                              </button>
                            ) : (
                              <span className="text-slate-300 select-none text-xs">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* ========================================================================= */}
      {/* ADD ENCASHED EMPLOYEE WIZARD (Single Step) */}
      {/* ========================================================================= */}
      {isAddWizardOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-wizard-title"
            className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-5 animate-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm shrink-0 border border-blue-100">
                  <Banknote className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="add-wizard-title" className="text-base font-bold text-slate-900">
                    Add Encashed Employee Wizard
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Select an employee and specify the number of Annual Leave days to encash
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCloseAddWizard}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Error Banner */}
            {wizardError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="leading-snug">{wizardError}</span>
              </div>
            )}

            {/* Form Fields In Exact Specified Order */}
            <div className="space-y-4">
              {/* Financial Year Dropdown (Default to current FY) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Financial Year <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <select
                    value={wizardFY}
                    disabled={isSubmitting}
                    onChange={(e) => handleWizardFYChange(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition cursor-pointer"
                  >
                    {financialYears.map((fy) => {
                      const fyKey = fy.id || (fy as any).financialYearId;
                      const isCur = fy.status === 'Current' || fy.isDefault;
                      return (
                        <option key={fyKey} value={fyKey}>
                          {formatFYLabel(fyKey)} {isCur ? '(Current Financial Year)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Changing the Financial Year resets employee selection to recalculate balance.
                </p>
              </div>

              {/* Employee Search (Name or ID matching) */}
              <div className="relative" ref={autocompleteRef}>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Employee Search <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    disabled={isSubmitting}
                    placeholder="Search employee by Name or ID..."
                    value={empSearchInput}
                    onChange={(e) => {
                      setEmpSearchInput(e.target.value);
                      setIsEmpSuggestionsOpen(true);
                      if (selectedEmp) setSelectedEmp(null);
                    }}
                    onFocus={() => setIsEmpSuggestionsOpen(true)}
                    className="w-full px-3.5 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
                  />
                  {empSearchInput && (
                    <button
                      type="button"
                      onClick={handleClearSelectedEmployee}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Suggestions Dropdown */}
                {isEmpSuggestionsOpen && matchingEmployees.length > 0 && !selectedEmp && (
                  <ul className="absolute left-0 right-0 top-full mt-1 bg-white rounded-xl shadow-lg border border-slate-200 py-1 z-30 max-h-56 overflow-y-auto">
                    {matchingEmployees.map((emp) => (
                      <li
                        key={emp.employeeId}
                        onClick={() => handleSelectEmployee(emp)}
                        className="px-3.5 py-2 hover:bg-blue-50/80 cursor-pointer text-xs transition-colors flex items-center justify-between border-b border-slate-100 last:border-b-0"
                      >
                        <div>
                          <div className="font-bold text-slate-900">{emp.employeeName}</div>
                          <div className="text-[11px] text-slate-500">
                            {emp.designation || 'Staff'} · Farm: {emp.farm}
                          </div>
                        </div>
                        <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200 text-[11px]">
                          {emp.employeeId}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {isEmpSuggestionsOpen && empSearchInput.trim() && matchingEmployees.length === 0 && !selectedEmp && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-white rounded-xl shadow-lg border border-slate-200 p-3 z-30 text-xs text-slate-500 text-center">
                    No matching employees found in farm scope.
                  </div>
                )}
              </div>

              {/* Field C: Employee Basic Info (Auto-populated on selection) */}
              {selectedEmp && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs space-y-2">
                  <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-blue-600" />
                    <span>C. Employee Basic Info</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200/60">
                    <div>
                      <span className="text-[10px] text-slate-400 block uppercase font-medium">Employee ID</span>
                      <span className="font-mono font-bold text-blue-700 text-xs">{selectedEmp.employeeId}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block uppercase font-medium">Employee Name</span>
                      <span className="font-bold text-slate-900 text-xs">{selectedEmp.employeeName}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block uppercase font-medium">Farm</span>
                      <span className="font-semibold text-slate-800 text-xs">{selectedEmp.farm || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-400 block uppercase font-medium">Designation</span>
                      <span className="font-semibold text-slate-800 text-xs">{selectedEmp.designation || '—'}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Field D: Annual Leave Remaining Balance (Authoritative calculation & validation banners) */}
              {selectedEmp && (
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700">
                    D. Annual Leave Remaining Balance
                  </label>

                  {checkingEmpStatus ? (
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      <span>Verifying Annual Leave Quota balance for {formatFYLabel(wizardFY)}...</span>
                    </div>
                  ) : wizardEmployeeBalanceInfo?.case === 'NOT_CONFIGURED' ? (
                    <div className="p-3.5 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5 text-rose-800">
                        <ShieldAlert className="w-4 h-4 text-rose-600" />
                        <span>Annual Leave Quota Not Configured</span>
                      </div>
                      <p className="text-[11px] text-rose-700 leading-tight">
                        This employee does not have an Annual Leave quota configured for the selected financial year.
                        Please configure quota in Quota Management or select another employee.
                      </p>
                    </div>
                  ) : wizardEmployeeBalanceInfo?.case === 'ALREADY_ENCASHED' ? (
                    <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5 text-amber-800">
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        <span>Annual Leave Already Encash</span>
                      </div>
                      <p className="text-[11px] text-amber-800 leading-tight">
                        This employee's Annual Leave has already been encashed for the selected financial year.
                        Only one encashment record is allowed per employee per financial year.
                      </p>
                    </div>
                  ) : wizardEmployeeBalanceInfo?.case === 'ZERO_BALANCE' ? (
                    <div className="p-3.5 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5 text-rose-800">
                        <AlertTriangle className="w-4 h-4 text-rose-600" />
                        <span>No Annual Leave Balance Available</span>
                      </div>
                      <p className="text-[11px] text-rose-700 leading-tight">
                        This employee has no remaining Annual Leave available for encashment in the selected financial year
                        (0 Days remaining).
                      </p>
                    </div>
                  ) : (
                    <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl text-xs flex items-center justify-between">
                      <div>
                        <span className="font-bold text-emerald-950 block">Available for Encashment</span>
                        <span className="text-[11px] text-emerald-800">
                          Total Quota: {wizardEmployeeBalanceInfo?.totalQuota}d · Used: {wizardEmployeeBalanceInfo?.used}d
                        </span>
                      </div>
                      <span className="font-mono font-extrabold text-base text-emerald-900 bg-white px-3 py-1 rounded-lg border border-emerald-200">
                        {wizardEmployeeBalanceInfo?.remaining} Days
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Number of Leaves to Encash */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Number of Leaves to Encash <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  max={wizardEmployeeBalanceInfo?.remaining || 1}
                  disabled={
                    isSubmitting ||
                    !selectedEmp ||
                    wizardEmployeeBalanceInfo?.case !== 'VALID'
                  }
                  placeholder={
                    wizardEmployeeBalanceInfo?.case === 'VALID'
                      ? `Enter whole number (1 to ${wizardEmployeeBalanceInfo.remaining})`
                      : 'Disabled until valid employee is selected'
                  }
                  value={encashDaysInput}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^0-9]/g, '');
                    setEncashDaysInput(val);
                  }}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition disabled:opacity-50 disabled:cursor-not-allowed"
                />
                {wizardEmployeeBalanceInfo?.case === 'VALID' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Enter a positive integer between 1 and {wizardEmployeeBalanceInfo.remaining} days.
                  </p>
                )}
              </div>
            </div>

            {/* Progress Bar (Only during submission) */}
            {isSubmitting && (
              <div className="space-y-1 pt-1">
                <div className="flex justify-between text-[11px] text-slate-600 font-semibold">
                  <span>Saving Encashment Record...</span>
                  <span className="font-mono">{submitProgress}%</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                    style={{ width: `${submitProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCloseAddWizard}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  isSubmitting ||
                  !selectedEmp ||
                  wizardEmployeeBalanceInfo?.case !== 'VALID' ||
                  !encashDaysInput ||
                  parseInt(encashDaysInput, 10) <= 0 ||
                  parseInt(encashDaysInput, 10) > (wizardEmployeeBalanceInfo?.remaining || 0)
                }
                onClick={handleSubmitEncashment}
                className="px-5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Processing...</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Employee</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* DELETE CONFIRMATION DIALOG (Title: Delete Annual Leave Encashment?) */}
      {/* ========================================================================= */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-dialog-title"
            className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4 animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h4 id="delete-dialog-title" className="text-base font-bold text-slate-900 leading-tight">
                  Delete Annual Leave Encashment?
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Are you sure you want to delete this encashment record? The encashed Annual Leave days will be restored to the employee's remaining Annual Leave balance for the selected financial year.
                </p>
              </div>
            </div>

            {/* Encashment Summary Card */}
            <div className="p-3.5 rounded-2xl border border-rose-200 bg-rose-50/70 text-rose-950 space-y-2 text-xs">
              <div className="flex justify-between items-center">
                <span className="text-slate-600">Employee Name:</span>
                <span className="font-bold text-slate-900">
                  {deleteTarget.employeeName} ({deleteTarget.employeeId})
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600">Financial Year:</span>
                <span className="font-mono font-bold text-slate-900">
                  {formatFYLabel(deleteTarget.financialYearId)}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600">Annual Leave Encash:</span>
                <span className="font-mono font-bold text-amber-800">
                  {deleteTarget.encashedDays ?? deleteTarget.annualLeaveEncash ?? 0} Days
                </span>
              </div>
              <div className="flex justify-between items-center pt-1.5 border-t border-rose-200">
                <span className="font-bold text-rose-900">Number of Leaves to be Restored:</span>
                <span className="font-mono font-extrabold text-emerald-800 text-sm">
                  {deleteTarget.encashedDays ?? deleteTarget.annualLeaveEncash ?? 0} Days
                </span>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:bg-rose-800 disabled:opacity-50 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Restoring...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirm Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
