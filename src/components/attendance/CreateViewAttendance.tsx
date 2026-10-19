import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Employee,
  FinancialYear,
  AttendanceRecord,
  LeaveRecord,
  CombinedLeaveTransaction,
  LeaveType,
  GazettedHolidayEvent,
  IslamicHolidayEvent,
  EmployeeQuotaSetup,
} from '../../types';
import {
  FY_MONTHS,
  getCalendarYearForMonth,
  getDaysInMonth,
  resolveDateAttendanceStatus,
  exportAttendanceToExcel,
  calculateMonthlyAttendanceSummary,
  getCurrentAttendancePeriod,
} from '../../utils/attendanceUtils';
import { formatDate } from '../../utils/dateUtils';
import { AttendanceCalendar } from './AttendanceCalendar';
import {
  CalendarCheck,
  Plus,
  Filter,
  CheckCircle2,
  Clock,
  Eye,
  Edit2,
  Trash2,
  Download,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  X,
  FileSpreadsheet,
  Building2,
  Briefcase,
  Calendar,
  User,
  ShieldCheck,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';

interface CreateViewAttendanceProps {
  employees: Employee[];
  financialYears: FinancialYear[];
  attendanceRecords: AttendanceRecord[];
  leaveRecords: LeaveRecord[];
  combinedTransactions: CombinedLeaveTransaction[];
  leaveTypes: LeaveType[];
  holidayEvents: GazettedHolidayEvent[];
  islamicEvents: IslamicHolidayEvent[];
  quotaSetups: EmployeeQuotaSetup[];
  currentFYId: string;
  userName: string;
  canCreate: boolean;
  canEdit: boolean;
  canFinalize: boolean;
  canDelete: boolean;
  canExport: boolean;
  onSaveAttendanceRecord: (record: AttendanceRecord) => Promise<void>;
  onDeleteAttendanceRecord: (recordId: string) => Promise<void>;
  initialWizardState?: { fyId: string; month: string } | null;
  onClearInitialWizard?: () => void;
  initialFilters?: { fy?: string; month?: string; status?: string };
}

export const CreateViewAttendance: React.FC<CreateViewAttendanceProps> = ({
  employees,
  financialYears,
  attendanceRecords,
  leaveRecords,
  combinedTransactions,
  leaveTypes,
  holidayEvents,
  islamicEvents,
  quotaSetups,
  currentFYId,
  userName,
  canCreate,
  canEdit,
  canFinalize,
  canDelete,
  canExport,
  onSaveAttendanceRecord,
  onDeleteAttendanceRecord,
  initialWizardState,
  onClearInitialWizard,
  initialFilters,
}) => {
  // Filters for the table below
  const [filterFY, setFilterFY] = useState<string>(initialFilters?.fy || 'ALL');
  const [filterMonth, setFilterMonth] = useState<string>(initialFilters?.month || 'ALL');
  const [filterStatus, setFilterStatus] = useState<string>(initialFilters?.status || 'ALL');
  const [filterEmployeeTerm, setFilterEmployeeTerm] = useState<string>('');

  // Sync external filters (e.g. when navigated from dashboard cards)
  useEffect(() => {
    if (initialFilters) {
      if (initialFilters.fy !== undefined) setFilterFY(initialFilters.fy);
      if (initialFilters.month !== undefined) setFilterMonth(initialFilters.month);
      if (initialFilters.status !== undefined) setFilterStatus(initialFilters.status);
    }
  }, [initialFilters]);

  // Wizard State
  const [wizardOpen, setWizardOpen] = useState<boolean>(false);
  const [wizardStep, setWizardStep] = useState<1 | 2>(1);

  // Step 1 Form Selections - automatically select current calendar month within current FY by default
  const [selectedFY, setSelectedFY] = useState<string>(() => {
    return currentFYId || getCurrentAttendancePeriod(new Date(), financialYears).financialYearId;
  });
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    return getCurrentAttendancePeriod(new Date(), financialYears).monthName;
  });
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('');
  const [employeeSearchTerm, setEmployeeSearchTerm] = useState<string>('');
  const [employeeDropdownOpen, setEmployeeDropdownOpen] = useState<boolean>(false);

  // Sync selectedFY and selectedMonth when financialYears/currentFYId loads (if not launched via initialWizardState)
  useEffect(() => {
    if (!initialWizardState) {
      const curPeriod = getCurrentAttendancePeriod(new Date(), financialYears);
      if (currentFYId) {
        setSelectedFY(currentFYId);
      } else if (financialYears.length > 0) {
        setSelectedFY(curPeriod.financialYearId);
      }
    }
  }, [currentFYId, financialYears, initialWizardState]);

  // Active Record being worked on in Step 2 / 3
  const [activeRecord, setActiveRecord] = useState<AttendanceRecord | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingStatus, setSavingStatus] = useState<boolean>(false);

  // Finalize Confirmation Modal State
  const [showFinalizeModal, setShowFinalizeModal] = useState<boolean>(false);
  const [blankDatesWarning, setBlankDatesWarning] = useState<number>(0);

  // Delete Confirmation Modal State
  const [recordToDelete, setRecordToDelete] = useState<AttendanceRecord | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  // Duplicate Record Warning State
  const [duplicateExistingRecord, setDuplicateExistingRecord] = useState<AttendanceRecord | null>(null);

  const employeeDropdownRef = useRef<HTMLDivElement>(null);

  // Handle external trigger to open wizard
  useEffect(() => {
    if (initialWizardState) {
      setSelectedFY(initialWizardState.fyId);
      setSelectedMonth(initialWizardState.month);
      setWizardStep(1);
      setActiveRecord(null);
      setDuplicateExistingRecord(null);
      setWizardOpen(true);
      onClearInitialWizard?.();
    }
  }, [initialWizardState]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (employeeDropdownRef.current && !employeeDropdownRef.current.contains(e.target as Node)) {
        setEmployeeDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filter Active Employees only for new attendance creation
  const activeEmployees = useMemo(() => {
    return employees.filter((e) => (e.employmentStatus || 'Active') === 'Active');
  }, [employees]);

  // Quota configuration lookup
  const isEmployeeQuotaConfigured = (empId: string, fyId: string): boolean => {
    const setup = quotaSetups.find((s) => s.employeeId === empId && s.financialYearId === fyId);
    return Boolean(setup && (setup.isCompleted || setup.status === 'Completed'));
  };

  // Selected employee object for the active wizard
  const selectedEmployeeObj = useMemo(() => {
    const targetId = activeRecord ? activeRecord.employeeId : selectedEmployeeId;
    return employees.find((e) => e.employeeId === targetId) || null;
  }, [employees, activeRecord, selectedEmployeeId]);

  // Calendar year and monthNumber for active wizard
  const activeMonthInfo = useMemo(() => {
    const targetMonth = activeRecord ? activeRecord.month : selectedMonth;
    const targetFY = activeRecord ? activeRecord.financialYearId : selectedFY;
    const found = FY_MONTHS.find((m) => m.monthName === targetMonth) || FY_MONTHS[0];
    const year = getCalendarYearForMonth(targetFY, found.monthNumber);
    return {
      monthName: found.monthName,
      monthNumber: found.monthNumber,
      year,
    };
  }, [activeRecord, selectedMonth, selectedFY]);

  // Filtered employees for dropdown search (text-based, no magnifying glass icon)
  const filteredEmployeesForDropdown = useMemo(() => {
    const term = employeeSearchTerm.trim().toLowerCase();
    if (!term) return activeEmployees;
    return activeEmployees.filter(
      (e) =>
        e.employeeId.toLowerCase().includes(term) ||
        e.employeeName.toLowerCase().includes(term) ||
        (e.farm || '').toLowerCase().includes(term)
    );
  }, [activeEmployees, employeeSearchTerm]);

  // Check for duplicate record
  const checkDuplicateRecord = (empId: string, fyId: string, month: string): AttendanceRecord | null => {
    return (
      attendanceRecords.find(
        (r) => r.employeeId === empId && r.financialYearId === fyId && r.month === month
      ) || null
    );
  };

  // Start Step 1 -> Validate and open Step 2
  const handleProceedToStep2 = async () => {
    setSaveError(null);
    if (!selectedFY) {
      setSaveError('Please select a Financial Year.');
      return;
    }
    if (!selectedMonth) {
      setSaveError('Please select a Month.');
      return;
    }
    if (!selectedEmployeeId) {
      setSaveError('Please select an active employee.');
      return;
    }

    // Check duplicate
    const existing = checkDuplicateRecord(selectedEmployeeId, selectedFY, selectedMonth);
    if (existing) {
      setDuplicateExistingRecord(existing);
      return;
    }

    const emp = activeEmployees.find((e) => e.employeeId === selectedEmployeeId);
    if (!emp) {
      setSaveError('Selected employee is not currently active.');
      return;
    }

    const mInfo = FY_MONTHS.find((m) => m.monthName === selectedMonth) || FY_MONTHS[0];
    const year = getCalendarYearForMonth(selectedFY, mInfo.monthNumber);
    const newRecordId = `${emp.employeeId}_${selectedFY}_${selectedMonth}`;
    const nowIso = new Date().toISOString();

    const record: AttendanceRecord = {
      id: newRecordId,
      employeeId: emp.employeeId,
      employeeName: emp.employeeName,
      farmId: emp.farm,
      designation: emp.designation,
      financialYearId: selectedFY,
      month: selectedMonth,
      monthNumber: mInfo.monthNumber,
      year,
      status: 'Pending Finalization',
      manualAttendance: {},
      createdDate: nowIso,
      createdBy: userName || 'Authorized Staff',
      lastModified: nowIso,
      lastModifiedBy: userName || 'Authorized Staff',
    };

    setActiveRecord(record);
    setWizardStep(2);
  };

  // Cancel wizard and return cleanly to Attendance Records page without saving
  const handleCancelWizard = () => {
    setWizardOpen(false);
    setActiveRecord(null);
    setDuplicateExistingRecord(null);
    setSaveError(null);
    setWizardStep(1);
    setSelectedEmployeeId('');
    setEmployeeSearchTerm('');
    if (onClearInitialWizard) {
      onClearInitialWizard();
    }
  };

  // Save attendance record and return to Attendance Records page upon completion
  const handleSaveAndExit = async () => {
    if (!activeRecord) return;
    setSavingStatus(true);
    setSaveError(null);
    try {
      await onSaveAttendanceRecord(activeRecord);
      setWizardOpen(false);
      setActiveRecord(null);
      setDuplicateExistingRecord(null);
      setWizardStep(1);
      setSelectedEmployeeId('');
      setEmployeeSearchTerm('');
      if (onClearInitialWizard) {
        onClearInitialWizard();
      }
    } catch (err: any) {
      console.error('Error saving attendance record:', err);
      setSaveError('Failed to save attendance record: ' + (err?.message || 'Network error'));
    } finally {
      setSavingStatus(false);
    }
  };

  // Open an existing record for editing / viewing
  const handleOpenExistingRecord = (record: AttendanceRecord, step: 1 | 2 = 2) => {
    setActiveRecord(record);
    setSelectedFY(record.financialYearId);
    setSelectedMonth(record.month);
    setSelectedEmployeeId(record.employeeId);
    setDuplicateExistingRecord(null);
    setWizardStep(step);
    setWizardOpen(true);
  };

  // Mark Present / Absent / Clear
  const handleMarkAttendance = async (dateStr: string, status: 'P' | 'A' | '') => {
    if (!activeRecord) return;
    setSaveError(null);

    const updatedManual = { ...activeRecord.manualAttendance };
    if (status === '') {
      delete updatedManual[dateStr];
    } else {
      updatedManual[dateStr] = status;
    }

    const nowIso = new Date().toISOString();
    const updatedRecord: AttendanceRecord = {
      ...activeRecord,
      manualAttendance: updatedManual,
      lastModified: nowIso,
      lastModifiedBy: userName || 'Authorized Staff',
    };

    // Update activeRecord state in memory
    setActiveRecord(updatedRecord);

    // If editing an existing record that already exists on file, persist immediately
    const isExistingRecord = attendanceRecords.some((r) => r.id === activeRecord.id);
    if (isExistingRecord) {
      setSavingStatus(true);
      try {
        await onSaveAttendanceRecord(updatedRecord);
      } catch (err: any) {
        console.error('Auto-save attendance error:', err);
        setSaveError(`Failed to save attendance change for ${formatDate(dateStr)}: ${err?.message || 'Network error'}. Please try again.`);
      } finally {
        setSavingStatus(false);
      }
    }
  };

  // Check blank dates before finalization
  const handleInitiateFinalize = () => {
    if (!activeRecord || !selectedEmployeeObj) return;

    const totalDays = getDaysInMonth(activeMonthInfo.year, activeMonthInfo.monthNumber);
    let blankCount = 0;

    for (let d = 1; d <= totalDays; d++) {
      const mm = String(activeMonthInfo.monthNumber).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      const dateStr = `${activeMonthInfo.year}-${mm}-${dd}`;

      const res = resolveDateAttendanceStatus({
        dateStr,
        employee: selectedEmployeeObj,
        leaveRecords,
        combinedTransactions,
        leaveTypes,
        holidayEvents,
        islamicEvents,
        manualAttendance: activeRecord.manualAttendance,
      });

      if (res.displayCode === '') {
        blankCount++;
      }
    }

    setBlankDatesWarning(blankCount);
    setShowFinalizeModal(true);
  };

  // Confirm Finalize
  const handleConfirmFinalize = async () => {
    if (!activeRecord) return;
    setShowFinalizeModal(false);
    setSavingStatus(true);

    const nowIso = new Date().toISOString();
    const finalizedRecord: AttendanceRecord = {
      ...activeRecord,
      status: 'Finalized',
      lastModified: nowIso,
      lastModifiedBy: userName || 'Authorized Staff',
      finalizedDate: nowIso,
      finalizedBy: userName || 'Authorized Staff',
    };

    setActiveRecord(finalizedRecord);

    try {
      await onSaveAttendanceRecord(finalizedRecord);
      setWizardOpen(false);
      setActiveRecord(null);
      setDuplicateExistingRecord(null);
      setWizardStep(1);
      setSelectedEmployeeId('');
      setEmployeeSearchTerm('');
      if (onClearInitialWizard) {
        onClearInitialWizard();
      }
    } catch (err: any) {
      console.error('Finalization save error:', err);
      setSaveError('Failed to finalize attendance: ' + (err?.message || 'Network error'));
    } finally {
      setSavingStatus(false);
    }
  };

  // Confirm Delete Record
  const handleConfirmDelete = async () => {
    if (!recordToDelete) return;
    setDeleting(true);
    try {
      await onDeleteAttendanceRecord(recordToDelete.id);
      setRecordToDelete(null);
      if (activeRecord?.id === recordToDelete.id) {
        setWizardOpen(false);
        setActiveRecord(null);
      }
    } catch (err: any) {
      alert('Failed to delete attendance record: ' + (err?.message || 'Server error'));
    } finally {
      setDeleting(false);
    }
  };

  // Filtered attendance records for the table below
  const filteredRecords = useMemo(() => {
    return attendanceRecords.filter((rec) => {
      if (filterFY !== 'ALL' && rec.financialYearId !== filterFY) return false;
      if (filterMonth !== 'ALL' && rec.month !== filterMonth) return false;
      if (filterStatus !== 'ALL' && rec.status !== filterStatus) return false;
      if (filterEmployeeTerm.trim()) {
        const term = filterEmployeeTerm.trim().toLowerCase();
        const idMatch = (rec.employeeId || '').toLowerCase().includes(term);
        const nameMatch = (rec.employeeName || '').toLowerCase().includes(term);
        if (!idMatch && !nameMatch) return false;
      }
      return true;
    });
  }, [attendanceRecords, filterFY, filterMonth, filterStatus, filterEmployeeTerm]);

  // Render Finalize Confirmation Modal
  const renderFinalizeModal = () => {
    if (!showFinalizeModal) return null;
    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 animate-fadeIn">
          <div className="flex items-center gap-3 text-amber-600">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <h3 className="font-bold text-slate-900 text-base">Finalize Attendance</h3>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Are you sure you want to finalize this attendance for{' '}
            <strong>{activeRecord?.employeeName}</strong> ({activeRecord?.employeeId}) for{' '}
            <strong>{activeRecord?.month} ({activeRecord?.financialYearId})</strong>?
          </p>

          {blankDatesWarning > 0 && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs text-amber-900 space-y-1">
              <span className="font-bold block">Blank Dates Notice:</span>
              <p>
                This monthly record contains <strong>{blankDatesWarning} unmarked / blank date(s)</strong>.
                Attendance can still be finalized before the month completes.
              </p>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setShowFinalizeModal(false)}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmFinalize}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Continue Finalization</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Render Delete Confirmation Modal
  const renderDeleteModal = () => {
    if (!recordToDelete) return null;
    return (
      <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 animate-fadeIn">
          <div className="flex items-center gap-3 text-rose-600">
            <AlertCircle className="w-6 h-6 shrink-0" />
            <h3 className="font-bold text-slate-900 text-base">Delete Attendance Record</h3>
          </div>

          <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
            <p>
              Are you sure you want to delete the monthly attendance record for{' '}
              <strong>{recordToDelete.employeeName}</strong> ({recordToDelete.employeeId}) for{' '}
              <strong>{recordToDelete.month} {recordToDelete.financialYearId}</strong>?
            </p>
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-[11px] text-rose-800">
              <strong>Data Protection:</strong> Only this monthly Attendance record will be deleted.
              Leave transactions, leave balances, employee quotas, employee setups, and employee profiles remain completely unaffected.
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setRecordToDelete(null)}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleConfirmDelete}
              className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deleting ? 'Deleting...' : 'Confirm Delete'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  // =============================================================
  // 1. SEPARATE DEDICATED WIZARD PAGE (OPENED ON CREATE / VIEW)
  // =============================================================
  if (wizardOpen) {
    return (
      <div className="space-y-6 animate-fadeIn">
        {/* WIZARD PAGE DEDICATED HEADER WITH BREADCRUMBS & TOP CANCEL BUTTON */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
              <span>Attendance Management</span>
              <span>/</span>
              <button
                type="button"
                onClick={handleCancelWizard}
                className="text-blue-600 hover:underline font-bold cursor-pointer"
              >
                Attendance Records
              </button>
              <span>/</span>
              <span className="text-slate-900 font-bold">
                {activeRecord && attendanceRecords.some((r) => r.id === activeRecord.id)
                  ? 'Review Attendance'
                  : 'Create New Attendance Wizard'}
              </span>
            </div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              {activeRecord && attendanceRecords.some((r) => r.id === activeRecord.id)
                ? 'Review & Edit Attendance Record'
                : 'Create New Attendance Wizard'}
            </h2>
            <p className="text-xs text-slate-500">
              {wizardStep === 1
                ? 'Step 1 of 2: Select Financial Year, Month, and active staff member.'
                : 'Step 2 of 2: Review calendar, mark daily Present or Absent states, and finalize attendance.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Top Cancel button: clearly visible, returns to Attendance Records without saving */}
            <button
              type="button"
              onClick={handleCancelWizard}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs border border-slate-200"
              title="Cancel wizard and return to Attendance Records"
            >
              <ArrowLeft className="w-4 h-4 text-slate-600" />
              <span>Cancel</span>
            </button>
          </div>
        </div>

        {/* ERROR BANNER IF SAVE FAILED */}
        {saveError && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-xs text-rose-800">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <span className="font-bold block">Notice</span>
              <p className="mt-0.5">{saveError}</p>
            </div>
            <button onClick={() => setSaveError(null)} className="text-rose-500 hover:text-rose-700">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* DEDICATED WIZARD CONTAINER */}
        <div className="bg-white border-2 border-blue-500/20 rounded-3xl p-6 shadow-sm space-y-6">
          {/* Wizard Header / Step Progress */}
          <div className="flex items-center justify-between pb-4 border-b border-slate-200">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-extrabold text-sm shadow-xs">
                {wizardStep}
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  {wizardStep === 1 && 'Step 1: Select Attendance Period and Employees'}
                  {wizardStep === 2 && 'Step 2: Review, Edit, and Finalize Attendance'}
                </h3>
                <p className="text-xs text-slate-500">
                  {wizardStep === 1 && 'Specify the Financial Year, Month, and active staff member.'}
                  {wizardStep === 2 && 'Review calendar, mark daily Present or Absent states, and finalize attendance.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCancelWizard}
              className="px-3.5 py-1.5 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer"
              title="Cancel wizard"
            >
              <X className="w-4 h-4" />
              <span>Cancel</span>
            </button>
          </div>

          {/* STEP 1: SELECT ATTENDANCE DETAILS */}
          {wizardStep === 1 && (
            <div className="space-y-5 max-w-2xl mx-auto py-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 1. Financial Year */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Financial Year <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={selectedFY}
                    onChange={(e) => {
                      setSelectedFY(e.target.value);
                      setDuplicateExistingRecord(null);
                    }}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                  >
                    {financialYears.length > 0 ? (
                      financialYears.map((fy) => (
                        <option key={fy.id} value={fy.id}>
                          {fy.yearName || fy.id}
                        </option>
                      ))
                    ) : (
                      <option value={selectedFY}>{selectedFY}</option>
                    )}
                    {financialYears.length > 0 && !financialYears.some((fy) => fy.id === selectedFY) && (
                      <option value={selectedFY}>{selectedFY}</option>
                    )}
                  </select>
                </div>

                {/* 2. Month */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Month <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={selectedMonth}
                    onChange={(e) => {
                      setSelectedMonth(e.target.value);
                      setDuplicateExistingRecord(null);
                    }}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                  >
                    {FY_MONTHS.map((m) => (
                      <option key={m.monthName} value={m.monthName}>
                        {m.monthName} (FY Order: {m.fyOrder})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 3. Employee Searchable Dropdown */}
              <div className="relative" ref={employeeDropdownRef}>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Select Active Employee <span className="text-rose-500">*</span>
                </label>

                {/* Selected Employee Display or Button */}
                <div
                  onClick={() => setEmployeeDropdownOpen(!employeeDropdownOpen)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-white border border-slate-300 rounded-xl text-xs flex items-center justify-between cursor-pointer transition"
                >
                  {selectedEmployeeId ? (
                    (() => {
                      const emp = activeEmployees.find((e) => e.employeeId === selectedEmployeeId);
                      const quotaConfigured = isEmployeeQuotaConfigured(selectedEmployeeId, selectedFY);
                      return emp ? (
                        <div className="flex items-center gap-2 truncate">
                          <span className="font-mono font-bold text-blue-700">{emp.employeeId}</span>
                          <span className="font-bold text-slate-900 truncate">{emp.employeeName}</span>
                          <span className="text-slate-400">({emp.farm})</span>
                          {!quotaConfigured && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                              Quota Not Configured
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-500">-- Choose Employee --</span>
                      );
                    })()
                  ) : (
                    <span className="text-slate-500">-- Choose Active Employee --</span>
                  )}
                  <span className="text-xs text-blue-600 font-semibold ml-2">Change</span>
                </div>

                {/* Dropdown Menu */}
                {employeeDropdownOpen && (
                  <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden animate-fadeIn">
                    <div className="p-2 border-b border-slate-100 bg-slate-50">
                      <input
                        type="text"
                        value={employeeSearchTerm}
                        onChange={(e) => setEmployeeSearchTerm(e.target.value)}
                        placeholder="Type employee name or ID..."
                        className="w-full pl-3 pr-8 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                        autoFocus
                      />
                    </div>

                    <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                      {filteredEmployeesForDropdown.length === 0 ? (
                        <div className="p-4 text-center text-xs text-slate-500">
                          No active employees match "{employeeSearchTerm}".
                        </div>
                      ) : (
                        filteredEmployeesForDropdown.map((emp) => {
                          const quotaConfigured = isEmployeeQuotaConfigured(emp.employeeId, selectedFY);
                          const isSelected = emp.employeeId === selectedEmployeeId;

                          return (
                            <div
                              key={emp.employeeId}
                              onClick={() => {
                                setSelectedEmployeeId(emp.employeeId);
                                setEmployeeDropdownOpen(false);
                                setDuplicateExistingRecord(null);
                              }}
                              className={`p-3 hover:bg-slate-50 flex items-center justify-between text-xs cursor-pointer transition ${
                                isSelected ? 'bg-blue-50/70 font-semibold' : ''
                              }`}
                            >
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-blue-700">{emp.employeeId}</span>
                                  <span className="font-bold text-slate-900">{emp.employeeName}</span>
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-2">
                                  <span>{emp.designation}</span>
                                  <span>•</span>
                                  <span>{emp.farm}</span>
                                  <span>•</span>
                                  <span>Joining: {formatDate(emp.joiningDate)}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                {!quotaConfigured && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                    Quota Not Configured
                                  </span>
                                )}
                                {isSelected && <CheckCircle2 className="w-4 h-4 text-blue-600" />}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* DUPLICATE WARNING DIALOG / BANNER */}
              {duplicateExistingRecord && (
                <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl space-y-3 animate-fadeIn">
                  <div className="flex items-start gap-2.5 text-xs text-amber-900">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-amber-950 font-bold">
                        Attendance Record Already Exists
                      </strong>
                      <p className="mt-0.5 text-amber-800">
                        An attendance record for <strong>{duplicateExistingRecord.employeeName}</strong> ({duplicateExistingRecord.employeeId}) in <strong>{duplicateExistingRecord.month}</strong> ({duplicateExistingRecord.financialYearId}) is already on file.
                        Current status: <strong>{duplicateExistingRecord.status}</strong>.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDuplicateExistingRecord(null)}
                      className="px-3.5 py-1.5 bg-white border border-amber-300 text-amber-900 text-xs font-semibold rounded-xl hover:bg-amber-100/50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenExistingRecord(duplicateExistingRecord, 2)}
                      className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5"
                    >
                      <span>Open Existing Record</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Step 1 Actions */}
              <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleCancelWizard}
                  className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={handleProceedToStep2}
                  disabled={!selectedEmployeeId || !selectedFY || !selectedMonth}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <span>Next: Open Calendar</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: REVIEW, EDIT, AND FINALIZE ATTENDANCE */}
          {wizardStep === 2 && activeRecord && selectedEmployeeObj && (
            <div className="space-y-6">
              {/* Employee Bio Data Banner */}
              <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-blue-950 text-white rounded-2xl p-5 shadow-sm border border-slate-700 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center font-extrabold text-base">
                      {(selectedEmployeeObj.employeeName || 'EM').slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-900 border border-blue-700">
                          {selectedEmployeeObj.employeeId}
                        </span>
                        <span className="text-xs text-blue-300 font-semibold uppercase">
                          Employee Muster
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                            activeRecord.status === 'Finalized'
                              ? 'bg-emerald-950 text-emerald-300 border-emerald-700'
                              : 'bg-amber-950 text-amber-300 border-amber-700'
                          }`}
                        >
                          {activeRecord.status}
                        </span>
                      </div>
                      <h3 className="text-lg font-bold text-white mt-1">
                        {selectedEmployeeObj.employeeName}
                      </h3>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {canExport && activeRecord.status === 'Finalized' && (
                      <button
                        type="button"
                        onClick={() => {
                          const totalDays = getDaysInMonth(activeMonthInfo.year, activeMonthInfo.monthNumber);
                          const rDays = [];
                          for (let d = 1; d <= totalDays; d++) {
                            const mm = String(activeMonthInfo.monthNumber).padStart(2, '0');
                            const dd = String(d).padStart(2, '0');
                            rDays.push(
                              resolveDateAttendanceStatus({
                                dateStr: `${activeMonthInfo.year}-${mm}-${dd}`,
                                employee: selectedEmployeeObj,
                                leaveRecords,
                                combinedTransactions,
                                leaveTypes,
                                holidayEvents,
                                islamicEvents,
                                manualAttendance: activeRecord.manualAttendance,
                              })
                            );
                          }
                          exportAttendanceToExcel({
                            attendanceRecord: activeRecord,
                            employee: selectedEmployeeObj,
                            resolvedDays: rDays,
                          });
                        }}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Excel (.xlsx)</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Bio Data Details Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-700 text-xs">
                  <div>
                    <span className="text-slate-400 text-[11px] block">Farm / Unit</span>
                    <span className="font-semibold text-slate-200 mt-0.5 block truncate">
                      {selectedEmployeeObj.farm || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 text-[11px] block">Designation</span>
                    <span className="font-semibold text-slate-200 mt-0.5 block truncate">
                      {selectedEmployeeObj.designation || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 text-[11px] block">Joining Date</span>
                    <span className="font-mono text-slate-200 mt-0.5 block">
                      {formatDate(selectedEmployeeObj.joiningDate)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 text-[11px] block">Period</span>
                    <span className="font-semibold text-blue-300 mt-0.5 block">
                      {activeRecord.month} ({activeRecord.financialYearId})
                    </span>
                  </div>
                </div>
              </div>

              {/* Attendance Calendar (Live Editing & Review) */}
              <AttendanceCalendar
                year={activeMonthInfo.year}
                monthNumber={activeMonthInfo.monthNumber}
                monthName={activeMonthInfo.monthName}
                financialYearId={activeRecord.financialYearId}
                employee={selectedEmployeeObj}
                leaveRecords={leaveRecords}
                combinedTransactions={combinedTransactions}
                leaveTypes={leaveTypes}
                holidayEvents={holidayEvents}
                islamicEvents={islamicEvents}
                manualAttendance={activeRecord.manualAttendance}
                onMarkAttendance={handleMarkAttendance}
                readOnly={!canEdit || activeRecord.status === 'Finalized'}
              />

              {/* Step 2 Bottom Controls */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setWizardStep(1)}
                  className="px-4 py-2.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Step 1</span>
                </button>

                <div className="flex items-center gap-2.5 flex-wrap justify-end">
                  {savingStatus && (
                    <span className="text-xs text-blue-600 font-semibold animate-pulse flex items-center gap-1 mr-2">
                      <Clock className="w-3.5 h-3.5" />
                      Saving changes...
                    </span>
                  )}

                  {/* Cancel button: clearly visible, returns to Attendance Records without saving */}
                  <button
                    type="button"
                    onClick={handleCancelWizard}
                    className="px-5 py-2.5 bg-white border border-slate-300 hover:bg-rose-50 hover:text-rose-700 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer"
                    title="Cancel wizard and return to Attendance Records without saving"
                  >
                    Cancel
                  </button>

                  {/* Save Draft / Pending Record and Return to Records */}
                  {activeRecord.status !== 'Finalized' && (
                    <button
                      type="button"
                      onClick={handleSaveAndExit}
                      disabled={savingStatus}
                      className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                      title="Save attendance record and return to Attendance Records"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>Save Attendance Record</span>
                    </button>
                  )}

                  {canFinalize && activeRecord.status !== 'Finalized' && (
                    <button
                      type="button"
                      onClick={handleInitiateFinalize}
                      disabled={savingStatus}
                      className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Finalize Attendance</span>
                    </button>
                  )}

                  {activeRecord.status === 'Finalized' && (
                    <button
                      type="button"
                      onClick={handleCancelWizard}
                      className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-semibold cursor-pointer"
                    >
                      Done / Return to Records
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {renderFinalizeModal()}
        {renderDeleteModal()}
      </div>
    );
  }

  // =============================================================
  // 2. DEDICATED ATTENDANCE RECORDS PAGE (NO EMBEDDED WIZARD)
  // =============================================================
  return (
    <div className="space-y-6">
      {/* SECTION A: TOP CONTROLS & CREATE BUTTON */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block">
            Muster Roll Operations
          </span>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            Attendance Records
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Initialize monthly attendance records for active staff and maintain historical records.
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => {
              const curPeriod = getCurrentAttendancePeriod(new Date(), financialYears);
              setSelectedFY(currentFYId || curPeriod.financialYearId);
              setSelectedMonth(curPeriod.monthName);
              setWizardStep(1);
              setActiveRecord(null);
              setDuplicateExistingRecord(null);
              setSelectedEmployeeId('');
              setEmployeeSearchTerm('');
              setWizardOpen(true);
            }}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer flex items-center gap-2 shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Create New Attendance</span>
          </button>
        )}
      </div>

      {/* ERROR BANNER IF SAVE FAILED */}
      {saveError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-xs text-rose-800">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <span className="font-bold block">Notice</span>
            <p className="mt-0.5">{saveError}</p>
          </div>
          <button onClick={() => setSaveError(null)} className="text-rose-500 hover:text-rose-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SECTION B: EXISTING ATTENDANCE RECORDS LIST (DEDICATED) */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden space-y-4 p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="font-bold text-slate-900 text-base">Monthly Attendance Records</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Displaying {filteredRecords.length} saved monthly attendance registers.
            </p>
          </div>
        </div>

        {/* Filters Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Filter 1: Financial Year */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Financial Year</label>
            <select
              value={filterFY}
              onChange={(e) => setFilterFY(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              <option value="ALL">All Financial Years</option>
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName || fy.id}
                </option>
              ))}
            </select>
          </div>

          {/* Filter 2: Month */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Month</label>
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              <option value="ALL">All Months</option>
              {FY_MONTHS.map((m) => (
                <option key={m.monthName} value={m.monthName}>
                  {m.monthName}
                </option>
              ))}
            </select>
          </div>

          {/* Filter 3: Status */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Attendance Status</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
            >
              <option value="ALL">All Statuses</option>
              <option value="Finalized">Finalized</option>
              <option value="Pending Finalization">Pending Finalization</option>
            </select>
          </div>

          {/* Filter 4: Search Employee (plain text, no magnifying glass icon) */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Search Employee</label>
            <div className="relative">
              <input
                type="text"
                value={filterEmployeeTerm}
                onChange={(e) => setFilterEmployeeTerm(e.target.value)}
                placeholder="Search by ID or Name..."
                className="w-full pl-3 pr-8 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              {filterEmployeeTerm && (
                <button
                  type="button"
                  onClick={() => setFilterEmployeeTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Responsive Table of Attendance Records */}
        <div className="overflow-x-auto border border-slate-200 rounded-2xl">
          <table className="w-full text-xs text-left text-slate-700">
            <thead className="bg-slate-900 text-white uppercase text-[11px] font-bold">
              <tr>
                <th className="px-4 py-3">Employee ID</th>
                <th className="px-4 py-3">Employee Name</th>
                <th className="px-3 py-3">Financial Year</th>
                <th className="px-3 py-3">Month</th>
                <th className="px-3 py-3 text-center">Attendance Status</th>
                <th className="px-3 py-3">Last Modified</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400 italic">
                    No attendance records match the selected filters.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => {
                  const emp = employees.find((e) => e.employeeId === rec.employeeId);
                  const isFinal = rec.status === 'Finalized';

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 font-mono font-bold text-blue-700">
                        {rec.employeeId}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {rec.employeeName}
                      </td>
                      <td className="px-3 py-3 font-medium text-slate-600">
                        {rec.financialYearId}
                      </td>
                      <td className="px-3 py-3 font-medium text-slate-800">
                        {rec.month}
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full font-bold text-[10px] border ${
                            isFinal
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-amber-50 text-amber-800 border-amber-300'
                          }`}
                        >
                          {rec.status}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-slate-500 font-mono text-[11px]">
                        {formatDate(rec.lastModified)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Action: View */}
                          <button
                            type="button"
                            onClick={() => handleOpenExistingRecord(rec, 2)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
                            title="View Review"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {/* Action: Edit */}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleOpenExistingRecord(rec, 2)}
                              className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 transition cursor-pointer"
                              title="Edit Attendance Calendar"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {/* Action: Finalize (Only when not finalized) */}
                          {canFinalize && !isFinal && (
                            <button
                              type="button"
                              onClick={() => {
                                handleOpenExistingRecord(rec, 2);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-[11px] transition cursor-pointer"
                              title="Finalize Attendance"
                            >
                              Finalize
                            </button>
                          )}

                          {/* Action: Download Excel (when Finalized) */}
                          {canExport && isFinal && emp && (
                            <button
                              type="button"
                              onClick={() => {
                                const mInfo = FY_MONTHS.find((m) => m.monthName === rec.month) || FY_MONTHS[0];
                                const yr = getCalendarYearForMonth(rec.financialYearId, mInfo.monthNumber);
                                const totalDays = getDaysInMonth(yr, mInfo.monthNumber);
                                const rDays = [];
                                for (let d = 1; d <= totalDays; d++) {
                                  const mm = String(mInfo.monthNumber).padStart(2, '0');
                                  const dd = String(d).padStart(2, '0');
                                  rDays.push(resolveDateAttendanceStatus({
                                    dateStr: `${yr}-${mm}-${dd}`,
                                    employee: emp,
                                    leaveRecords,
                                    combinedTransactions,
                                    leaveTypes,
                                    holidayEvents,
                                    islamicEvents,
                                    manualAttendance: rec.manualAttendance,
                                  }));
                                }
                                exportAttendanceToExcel({
                                  attendanceRecord: rec,
                                  employee: emp,
                                  resolvedDays: rDays,
                                });
                              }}
                              className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 transition cursor-pointer"
                              title="Download Excel (.xlsx)"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {/* Action: Delete */}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setRecordToDelete(rec)}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 transition cursor-pointer"
                              title="Delete Record"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {renderDeleteModal()}
    </div>
  );
};
