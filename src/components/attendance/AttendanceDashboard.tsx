import React, { useState, useMemo } from 'react';
import { Employee, FinancialYear, AttendanceRecord } from '../../types';
import { FY_MONTHS, getCurrentAttendancePeriod } from '../../utils/attendanceUtils';
import {
  Users,
  UserCheck,
  UserX,
  FileCheck2,
  Clock,
  AlertCircle,
  CalendarCheck,
  ArrowRight,
} from 'lucide-react';

interface AttendanceDashboardProps {
  employees: Employee[];
  financialYears: FinancialYear[];
  attendanceRecords: AttendanceRecord[];
  currentFYId: string;
  canCreate?: boolean;
  isAllFarms?: boolean;
  onNavigateToTab: (tab: 'create_view', filterFY?: string, filterMonth?: string, filterStatus?: string) => void;
  onOpenCreateWizard: (fyId: string, month: string) => void;
}

export const AttendanceDashboard: React.FC<AttendanceDashboardProps> = ({
  employees,
  financialYears,
  attendanceRecords,
  currentFYId,
  canCreate = true,
  isAllFarms = true,
  onNavigateToTab,
  onOpenCreateWizard,
}) => {
  // Selected Filter Period (defaults to current FY and current month)
  const [selectedFY, setSelectedFY] = useState<string>(() => {
    return currentFYId || getCurrentAttendancePeriod(new Date(), financialYears).financialYearId;
  });
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    return getCurrentAttendancePeriod(new Date(), financialYears).monthName;
  });

  // Sync selectedFY when currentFYId updates
  React.useEffect(() => {
    if (currentFYId) {
      setSelectedFY(currentFYId);
    }
  }, [currentFYId]);

  // 1. EMPLOYEE SUMMARY
  // Total Employees must include both Active and Inactive
  const totalEmployees = employees.length;
  const activeEmployees = employees.filter((e) => (e.employmentStatus || 'Active') === 'Active');
  const inactiveEmployees = employees.filter((e) => (e.employmentStatus || 'Active') === 'Inactive');

  // Active employees eligible for attendance in selected period
  const activeEmployeeIds = useMemo(() => {
    return new Set(activeEmployees.map((e) => e.employeeId));
  }, [activeEmployees]);

  // 2. ATTENDANCE SUMMARY FOR SELECTED PERIOD
  // Scoped to active employees eligible for attendance in selected period
  const recordsForPeriod = useMemo(() => {
    return attendanceRecords.filter(
      (r) => r.financialYearId === selectedFY && r.month === selectedMonth
    );
  }, [attendanceRecords, selectedFY, selectedMonth]);

  // Active employees who have an attendance record for this period
  const activeRecordsForPeriod = useMemo(() => {
    return recordsForPeriod.filter((r) => activeEmployeeIds.has(r.employeeId));
  }, [recordsForPeriod, activeEmployeeIds]);

  const attendanceCreatedCount = activeRecordsForPeriod.length;
  const finalizedCount = activeRecordsForPeriod.filter((r) => r.status === 'Finalized').length;
  const unfinalizedCount = activeRecordsForPeriod.filter(
    (r) => r.status === 'Unfinalized' || r.status === 'Pending Finalization'
  ).length;
  // Not Created: Eligible Active Employees without an attendance record for selected period
  const notCreatedCount = Math.max(0, activeEmployees.length - attendanceCreatedCount);

  const completionPercentage =
    activeEmployees.length > 0
      ? Math.round((finalizedCount / activeEmployees.length) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Filters Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 block">
            Attendance Overview
          </span>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            Attendance Dashboard
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Real-time workforce muster roll statistics and monthly attendance status.
          </p>
        </div>

        {/* Financial Year and Month Filter Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
            <span className="text-xs font-semibold text-slate-500">FY:</span>
            <select
              value={selectedFY}
              onChange={(e) => setSelectedFY(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
            >
              {financialYears.length > 0 ? (
                financialYears.map((fy) => (
                  <option key={fy.id} value={fy.id}>
                    {fy.yearName || fy.id}
                  </option>
                ))
              ) : (
                <option value="FY-2026-27">FY 2026–27</option>
              )}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
            <span className="text-xs font-semibold text-slate-500">Month:</span>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
            >
              {FY_MONTHS.map((m) => (
                <option key={m.monthName} value={m.monthName}>
                  {m.monthName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* SECTION 1: EMPLOYEE SUMMARY */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-blue-600" />
            <span>Employee Summary</span>
          </h3>
          <span className="text-xs text-slate-400">
            {isAllFarms ? 'Total company workforce' : 'Assigned farm workforce'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {/* Card 1: Total Employees */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-slate-500 block">Total Employees</span>
              <span className="text-2xl font-extrabold text-slate-900 mt-1 block font-mono">
                {totalEmployees}
              </span>
              <span className="text-[11px] text-slate-400 block mt-0.5">Active + Inactive roster</span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Users className="w-6 h-6" />
            </div>
          </div>

          {/* Card 2: Active Employees */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-emerald-700 block">Active Employees</span>
              <span className="text-2xl font-extrabold text-emerald-600 mt-1 block font-mono">
                {activeEmployees.length}
              </span>
              <span className="text-[11px] text-slate-400 block mt-0.5">Eligible for attendance</span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <UserCheck className="w-6 h-6" />
            </div>
          </div>

          {/* Card 3: Inactive Employees */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-slate-500 block">Inactive Employees</span>
              <span className="text-2xl font-extrabold text-slate-600 mt-1 block font-mono">
                {inactiveEmployees.length}
              </span>
              <span className="text-[11px] text-slate-400 block mt-0.5">Historical records preserved</span>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center">
              <UserX className="w-6 h-6" />
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: ATTENDANCE SUMMARY FOR SELECTED PERIOD */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <CalendarCheck className="w-4 h-4 text-blue-600" />
              <span>Attendance Summary ({selectedMonth} {selectedFY})</span>
            </h3>
            <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded-full font-bold text-[10px]">
              {completionPercentage}% Finalized
            </span>
          </div>
          <span className="text-xs text-slate-400">Scoped to eligible active employees</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 4: Attendance Created */}
          <div
            onClick={() => onNavigateToTab('create_view', selectedFY, selectedMonth, 'ALL')}
            className="bg-white border border-slate-200 hover:border-blue-400 rounded-2xl p-5 shadow-xs cursor-pointer transition group"
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-slate-500 block">Attendance Created</span>
                <span className="text-2xl font-extrabold text-blue-600 mt-1 block font-mono">
                  {attendanceCreatedCount}
                </span>
                <span className="text-[11px] text-slate-400 block mt-0.5">
                  of {activeEmployees.length} active staff
                </span>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center group-hover:scale-105 transition">
                <FileCheck2 className="w-6 h-6" />
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-blue-600 font-semibold">
              <span>View all created</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition" />
            </div>
          </div>

          {/* Card 5: Finalized Attendance */}
          <div
            onClick={() => onNavigateToTab('create_view', selectedFY, selectedMonth, 'Finalized')}
            className="bg-white border border-slate-200 hover:border-emerald-400 rounded-2xl p-5 shadow-xs cursor-pointer transition group"
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-emerald-700 block">Finalized Attendance</span>
                <span className="text-2xl font-extrabold text-emerald-600 mt-1 block font-mono">
                  {finalizedCount}
                </span>
                <span className="text-[11px] text-slate-400 block mt-0.5">
                  Ready for payroll / export
                </span>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center group-hover:scale-105 transition">
                <FileCheck2 className="w-6 h-6" />
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-emerald-600 font-semibold">
              <span>View finalized</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition" />
            </div>
          </div>

          {/* Card 6: Unfinalized Attendance */}
          <div
            onClick={() => onNavigateToTab('create_view', selectedFY, selectedMonth, 'Unfinalized')}
            className="bg-white border border-slate-200 hover:border-orange-400 rounded-2xl p-5 shadow-xs cursor-pointer transition group"
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-orange-700 block">Unfinalized Attendance</span>
                <span className="text-2xl font-extrabold text-orange-600 mt-1 block font-mono">
                  {unfinalizedCount}
                </span>
                <span className="text-[11px] text-slate-400 block mt-0.5">
                  Saved draft attendance
                </span>
              </div>
              <div className="w-12 h-12 rounded-2xl bg-orange-50 text-orange-600 flex items-center justify-center group-hover:scale-105 transition">
                <Clock className="w-6 h-6" />
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-orange-600 font-semibold">
              <span>View unfinalized</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition" />
            </div>
          </div>

          {/* Card 7: Not Created */}
          <div
            onClick={() => {
              if (canCreate) {
                onOpenCreateWizard(selectedFY, selectedMonth);
              }
            }}
            className={`bg-white border border-slate-200 rounded-2xl p-5 shadow-xs transition group ${
              canCreate ? 'hover:border-rose-400 cursor-pointer' : 'cursor-default'
            }`}
          >
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-rose-700 block">Not Created</span>
                <span className="text-2xl font-extrabold text-rose-600 mt-1 block font-mono">
                  {notCreatedCount}
                </span>
                <span className="text-[11px] text-slate-400 block mt-0.5">
                  Eligible active employees
                </span>
              </div>
              <div className={`w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center transition ${canCreate ? 'group-hover:scale-105' : ''}`}>
                <AlertCircle className="w-6 h-6" />
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-rose-600 font-semibold">
              {canCreate ? (
                <>
                  <span>Create attendance</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition" />
                </>
              ) : (
                <span className="text-slate-400">Pending creation</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
