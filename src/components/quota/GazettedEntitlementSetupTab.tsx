import React, { useState, useMemo } from 'react';
import { doc, setDoc, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  Employee,
  LeaveType,
  FinancialYear,
  EmployeeQuota,
  Farm,
  Designation,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
  GazettedHolidayEvent,
} from '../../types';
import {
  calculateEmployeeGazettedEntitlements,
  deriveGazettedEventDate,
  isGazettedCategory,
  GazettedEntitlementInfo,
} from '../../utils/gazettedLeaveUtils';
import { removeUndefinedFields } from '../../utils/formUtils';
import {
  Sparkles,
  Users,
  CheckCircle2,
  AlertTriangle,
  X,
  Lock,
  Calendar,
  Clock,
  ShieldAlert,
  RefreshCw,
  Info,
  Check,
} from 'lucide-react';

interface GazettedEntitlementSetupTabProps {
  employees: Employee[];
  farms: Farm[];
  designations: Designation[];
  leaveTypes: LeaveType[];
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  quotas: EmployeeQuota[];
  leaveRecords: LeaveRecord[];
  extensions?: LeaveExtension[];
  closures?: LeaveClosure[];
  gazettedHolidayEvents?: GazettedHolidayEvent[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  userName: string;
  onRefreshData: () => Promise<void>;
}

export const GazettedEntitlementSetupTab: React.FC<GazettedEntitlementSetupTabProps> = ({
  employees,
  farms,
  designations,
  leaveTypes,
  financialYears,
  selectedFYId,
  onSelectFY,
  quotas,
  leaveRecords,
  extensions = [],
  closures = [],
  gazettedHolidayEvents = [],
  isPM,
  isGuest,
  userFarmId,
  userName,
  onRefreshData,
}) => {
  const currentFYDoc = useMemo(() => {
    return financialYears.find((f) => f.status === 'Current') || financialYears.find((f) => f.id === 'FY-2026-27') || financialYears[0];
  }, [financialYears]);

  const selectedFYDoc = useMemo(() => {
    return financialYears.find((f) => f.id === selectedFYId) || currentFYDoc;
  }, [financialYears, selectedFYId, currentFYDoc]);

  // Determine whether selected FY is Previous, Current, or Future
  const isCurrentFY = selectedFYDoc?.id === currentFYDoc?.id || selectedFYDoc?.status === 'Current';
  const isPreviousFY = selectedFYDoc?.startDate < (currentFYDoc?.startDate || '2026-07-01') || selectedFYDoc?.status === 'Closed';
  const isFutureFY = selectedFYDoc?.startDate > (currentFYDoc?.startDate || '2026-07-01') || selectedFYDoc?.status === 'Upcoming';

  // Filters
  const [searchEmp, setSearchEmp] = useState('');
  const [filterFarm, setFilterFarm] = useState(isPM ? 'ALL' : userFarmId || 'ALL');
  const [filterDesig, setFilterDesig] = useState('ALL');

  // Selected Employee
  const [activeEmpId, setActiveEmpId] = useState<string>('');
  const activeEmployee = useMemo(() => {
    return employees.find((e) => e.employeeId === activeEmpId) || null;
  }, [employees, activeEmpId]);

  // Notifications and Actions
  const [savingLtId, setSavingLtId] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ type: 'success' | 'error' | 'warning'; text: string } | null>(null);

  // Active Gazetted Leave Types (The 7 official holidays)
  const officialGazettedTypes = useMemo(() => {
    return leaveTypes.filter((lt) => isGazettedCategory(lt) && lt.status === 'Active');
  }, [leaveTypes]);

  // Filtered Employee list
  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (!isPM && userFarmId && emp.farm !== userFarmId) return false;
      if (filterFarm !== 'ALL' && emp.farm !== filterFarm) return false;
      if (filterDesig !== 'ALL' && emp.designation !== filterDesig) return false;

      if (searchEmp.trim()) {
        const term = searchEmp.toLowerCase().trim();
        const matchId = emp.employeeId.toLowerCase().includes(term);
        const matchName = emp.employeeName.toLowerCase().includes(term);
        if (!matchId && !matchName) return false;
      }
      return true;
    });
  }, [employees, filterFarm, filterDesig, searchEmp, isPM, userFarmId]);

  // Compute Gazetted Schedule for active employee in selected FY
  const activeEmployeeSchedule = useMemo(() => {
    if (!activeEmployee) return null;
    return calculateEmployeeGazettedEntitlements({
      employee: activeEmployee,
      financialYearId: selectedFYId,
      gazettedLeaveTypes: officialGazettedTypes,
      holidayEvents: gazettedHolidayEvents,
      leaveRecords,
      extensions,
      closures,
    });
  }, [activeEmployee, selectedFYId, officialGazettedTypes, gazettedHolidayEvents, leaveRecords, extensions, closures]);

  // Handler to establish individual Gazetted entitlement as EXACTLY 1 day
  const handleEstablishIndividualEntitlement = async (lt: LeaveType) => {
    if (!activeEmployee) return;
    if (isGuest) {
      setNotification({ type: 'error', text: 'Guest accounts have view-only permissions.' });
      return;
    }
    if (isFutureFY) {
      setNotification({
        type: 'error',
        text: 'Manual entitlement setup is prohibited for Future Financial Years.',
      });
      return;
    }

    setSavingLtId(lt.leaveTypeId);
    setNotification(null);

    try {
      const now = new Date().toISOString();
      const quotaDocId = `${activeEmployee.employeeId}_${selectedFYId}_${lt.leaveTypeId}`;
      const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);

      // Check existing quota if any
      const existingQuota = quotas.find(
        (q) => q.employeeId === activeEmployee.employeeId && q.financialYearId === selectedFYId && q.leaveTypeId === lt.leaveTypeId
      );

      const usedDays = existingQuota ? existingQuota.used : 0;
      const carryForward = existingQuota ? existingQuota.carryForward : 0;
      const revisedQuota = 1; // Strict rule: EXACTLY 1 day maximum per holiday per FY
      const remaining = Math.max(0, revisedQuota + carryForward - usedDays);

      const batch = writeBatch(db);

      const quotaData = removeUndefinedFields({
        id: quotaDocId,
        employeeId: activeEmployee.employeeId,
        employeeName: activeEmployee.employeeName,
        farmId: activeEmployee.farm,
        designation: activeEmployee.designation,
        financialYearId: selectedFYId,
        financialYearName: selectedFYDoc?.yearName || selectedFYId,
        leaveTypeId: lt.leaveTypeId,
        leaveTypeName: lt.leaveTypeName,
        category: 'Gazetted Leaves',
        quotaType: 'Standard',
        originalQuota: 1,
        adjustments: 0,
        revisedQuota: 1,
        carryForward,
        used: usedDays,
        remaining,
        createdDate: existingQuota ? existingQuota.createdDate : now,
        createdBy: existingQuota ? existingQuota.createdBy : userName,
        lastUpdated: now,
        lastUpdatedBy: userName,
      });

      batch.set(quotaRef, quotaData, { merge: true });

      // If Current Financial Year, also keep LeaveBalances synchronized
      if (isCurrentFY) {
        const balRef = doc(db, 'LeaveBalances', `${activeEmployee.employeeId}_${lt.leaveTypeId}`);
        batch.set(
          balRef,
          {
            employeeId: activeEmployee.employeeId,
            leaveTypeId: lt.leaveTypeId,
            totalQuota: revisedQuota + carryForward,
            used: usedDays,
            remaining,
          },
          { merge: true }
        );
      }

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Successfully established 1 day Gazetted entitlement for "${lt.leaveTypeName}" (${selectedFYDoc?.yearName}) for ${activeEmployee.employeeName} (${activeEmployee.employeeId}).`,
      });

      await onRefreshData();
    } catch (err: any) {
      setNotification({
        type: 'error',
        text: 'Failed to establish entitlement: ' + (err?.message || ''),
      });
    } finally {
      setSavingLtId(null);
    }
  };

  // Handler to bulk establish all eligible Gazetted entitlements for active employee
  const handleBulkEstablishAllHolidays = async () => {
    if (!activeEmployee) return;
    if (isGuest) return;
    if (isFutureFY) {
      setNotification({
        type: 'error',
        text: 'Manual entitlement setup is prohibited for Future Financial Years.',
      });
      return;
    }

    setSavingLtId('BULK_ALL');
    setNotification(null);

    try {
      const now = new Date().toISOString();
      const batch = writeBatch(db);
      let count = 0;

      for (const lt of officialGazettedTypes) {
        const quotaDocId = `${activeEmployee.employeeId}_${selectedFYId}_${lt.leaveTypeId}`;
        const quotaRef = doc(db, 'EmployeeQuotas', quotaDocId);

        const existingQuota = quotas.find(
          (q) => q.employeeId === activeEmployee.employeeId && q.financialYearId === selectedFYId && q.leaveTypeId === lt.leaveTypeId
        );

        const usedDays = existingQuota ? existingQuota.used : 0;
        const carryForward = existingQuota ? existingQuota.carryForward : 0;
        const revisedQuota = 1;
        const remaining = Math.max(0, revisedQuota + carryForward - usedDays);

        const quotaData = removeUndefinedFields({
          id: quotaDocId,
          employeeId: activeEmployee.employeeId,
          employeeName: activeEmployee.employeeName,
          farmId: activeEmployee.farm,
          designation: activeEmployee.designation,
          financialYearId: selectedFYId,
          financialYearName: selectedFYDoc?.yearName || selectedFYId,
          leaveTypeId: lt.leaveTypeId,
          leaveTypeName: lt.leaveTypeName,
          category: 'Gazetted Leaves',
          quotaType: 'Standard',
          originalQuota: 1,
          adjustments: 0,
          revisedQuota: 1,
          carryForward,
          used: usedDays,
          remaining,
          createdDate: existingQuota ? existingQuota.createdDate : now,
          createdBy: existingQuota ? existingQuota.createdBy : userName,
          lastUpdated: now,
          lastUpdatedBy: userName,
        });

        batch.set(quotaRef, quotaData, { merge: true });
        count++;

        if (isCurrentFY) {
          const balRef = doc(db, 'LeaveBalances', `${activeEmployee.employeeId}_${lt.leaveTypeId}`);
          batch.set(
            balRef,
            {
              employeeId: activeEmployee.employeeId,
              leaveTypeId: lt.leaveTypeId,
              totalQuota: revisedQuota + carryForward,
              used: usedDays,
              remaining,
            },
            { merge: true }
          );
        }
      }

      await batch.commit();

      setNotification({
        type: 'success',
        text: `Successfully established all ${count} Gazetted holiday entitlements for ${activeEmployee.employeeName} (${selectedFYDoc?.yearName}).`,
      });

      await onRefreshData();
    } catch (err: any) {
      setNotification({
        type: 'error',
        text: 'Bulk establish failed: ' + (err?.message || ''),
      });
    } finally {
      setSavingLtId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Controls & Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-blue-600" />
              Gazetted Entitlement Setup
            </h2>
            <p className="text-xs text-slate-500">
              Dedicated controlled setup for annual Gazetted holiday entitlements (1 day max per holiday). Fully supports Current & Previous Financial Year manual setup.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className="text-xs font-bold text-slate-700 whitespace-nowrap">Target FY:</label>
            <select
              value={selectedFYId}
              onChange={(e) => onSelectFY(e.target.value)}
              className="py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
            >
              {financialYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.yearName} ({fy.status})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Status Indicators Banner */}
        <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-blue-600 shrink-0" />
            <span className="text-slate-700">
              Active Context:{' '}
              <strong className="text-blue-800 font-bold">{selectedFYDoc?.yearName}</strong>{' '}
              {isCurrentFY ? (
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-bold text-[10px] ml-1">
                  CURRENT FY
                </span>
              ) : isPreviousFY ? (
                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-bold text-[10px] ml-1">
                  PREVIOUS FY (Manual Entry Permitted)
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-bold text-[10px] ml-1">
                  FUTURE FY (Manual Setup Restricted)
                </span>
              )}
            </span>
          </div>

          <span className="text-[11px] text-slate-500 font-mono">
            Total Official Gazetted Leave Types: <strong>{officialGazettedTypes.length}</strong>
          </span>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="relative">
            <input
              type="text"
              value={searchEmp}
              onChange={(e) => setSearchEmp(e.target.value)}
              placeholder="Search Employee ID or Name..."
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>

          <div>
            <select
              value={filterFarm}
              onChange={(e) => setFilterFarm(e.target.value)}
              disabled={!isPM}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:opacity-60"
            >
              {isPM && <option value="ALL">All Farms</option>}
              {farms.map((f) => (
                <option key={f.farmId} value={f.farmId}>
                  {f.farmName} ({f.farmId})
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={filterDesig}
              onChange={(e) => setFilterDesig(e.target.value)}
              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            >
              <option value="ALL">All Designations</option>
              {designations.map((d) => (
                <option key={d.designationId} value={d.designationName}>
                  {d.designationName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Notifications */}
      {notification && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between text-xs animate-fadeIn ${
            notification.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
              : notification.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800 font-semibold'
              : 'bg-amber-50 border-amber-200 text-amber-800 font-semibold'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
            {notification.type === 'error' && <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />}
            {notification.type === 'warning' && <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />}
            <span>{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split View: Employee Directory on Left, Gazetted Holidays on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Employee Directory */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 text-xs">
            <span className="font-bold text-slate-800 uppercase tracking-wider">
              Employees ({filteredEmployees.length})
            </span>
            <span className="text-[11px] text-slate-400">Select to manage Gazetted setup</span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto border border-slate-100 rounded-xl">
            {filteredEmployees.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No active employees match the selected filters.
              </div>
            ) : (
              filteredEmployees.map((emp) => {
                const isSelected = activeEmpId === emp.employeeId;
                const empGazQuotas = quotas.filter(
                  (q) =>
                    q.employeeId === emp.employeeId &&
                    q.financialYearId === selectedFYId &&
                    isGazettedCategory(q.category)
                );
                const establishedCount = empGazQuotas.length;
                const isComplete = establishedCount >= officialGazettedTypes.length && officialGazettedTypes.length > 0;

                return (
                  <div
                    key={emp.employeeId}
                    onClick={() => {
                      setActiveEmpId(emp.employeeId);
                      setNotification(null);
                    }}
                    className={`p-3 transition cursor-pointer flex items-center justify-between text-xs ${
                      isSelected
                        ? 'bg-blue-50/90 border-l-4 border-blue-600'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-blue-600">{emp.employeeId}</span>
                        <span className="font-semibold text-slate-900">{emp.employeeName}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        <span>{emp.designation}</span> · <span>Farm {emp.farm}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          isComplete
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : establishedCount > 0
                            ? 'bg-blue-50 text-blue-700 border border-blue-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {establishedCount}/{officialGazettedTypes.length} Setup
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Gazetted Entitlement Setup Board */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          {!activeEmployee ? (
            <div className="p-12 text-center text-slate-400 space-y-2">
              <Users className="w-10 h-10 text-slate-300 mx-auto" />
              <h4 className="text-sm font-semibold text-slate-600">No Employee Selected</h4>
              <p className="text-xs">
                Select an employee from the left panel to configure or establish their Gazetted holiday entitlements for{' '}
                <strong className="text-slate-700">{selectedFYDoc?.yearName}</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-4 animate-fadeIn">
              {/* Employee Summary Card */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-blue-600 text-sm">{activeEmployee.employeeId}</span>
                    <span className="text-base font-bold text-slate-900">{activeEmployee.employeeName}</span>
                  </div>
                  <div className="text-slate-600 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>Designation: <strong>{activeEmployee.designation}</strong></span>
                    <span>Farm: <strong>Farm {activeEmployee.farm}</strong></span>
                    <span>Joined: <strong>{activeEmployee.joiningDate || 'N/A'}</strong></span>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-center">
                  {!isGuest && !isFutureFY && (
                    <button
                      type="button"
                      disabled={savingLtId !== null}
                      onClick={handleBulkEstablishAllHolidays}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {savingLtId === 'BULK_ALL' ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>Establish All {officialGazettedTypes.length} Holidays</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Future FY Restriction Notice */}
              {isFutureFY && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2 font-semibold">
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>
                    Future Financial Year Restriction: Manual employee-level entitlement creation is restricted for future years ({selectedFYDoc?.yearName}).
                  </span>
                </div>
              )}

              {/* Previous FY Historical Setup Notice */}
              {isPreviousFY && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    <strong>Previous Financial Year Mode ({selectedFYDoc?.yearName}):</strong> You can establish individual missing Gazetted entitlements for initial data entry. Each holiday is independently set to 1 day max and will not modify Current FY.
                  </span>
                </div>
              )}

              {/* 7 Official Gazetted Holidays List */}
              <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  <span>Seven Official Gazetted Holidays ({selectedFYDoc?.yearName})</span>
                  <span>Rule: 1 Day Maximum per Holiday</span>
                </div>

                <div className="divide-y divide-slate-100">
                  {officialGazettedTypes.map((lt) => {
                    const { eventDate } = deriveGazettedEventDate({
                      leaveType: lt,
                      financialYearId: selectedFYId,
                      eventsList: gazettedHolidayEvents,
                    });

                    // Lookup existing quota
                    const existingQuota = quotas.find(
                      (q) =>
                        q.employeeId === activeEmployee.employeeId &&
                        q.financialYearId === selectedFYId &&
                        q.leaveTypeId === lt.leaveTypeId
                    );

                    const entInfo: GazettedEntitlementInfo | undefined = activeEmployeeSchedule?.entitlements.find(
                      (e) => e.leaveTypeId === lt.leaveTypeId
                    );

                    const isEstablished = !!existingQuota && existingQuota.originalQuota > 0;
                    const isSavingThis = savingLtId === lt.leaveTypeId;

                    const state = entInfo?.state || (isEstablished ? 'EARNED_AVAILABLE' : 'LOCKED');
                    const isConsumed = state === 'CONSUMED' || (existingQuota && existingQuota.used > 0);
                    const isFutureHoliday = entInfo?.isFuture ?? false;
                    const isTenureEligible = entInfo?.isServiceEligible ?? true;

                    return (
                      <div
                        key={lt.leaveTypeId}
                        className="p-4 hover:bg-slate-50/80 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 text-sm">{lt.leaveTypeName}</span>
                            <span className="font-mono text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                              {lt.leaveTypeId}
                            </span>
                            {isEstablished ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                                <Check className="w-3 h-3 text-emerald-600" />
                                Established (1 Day)
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                                Not Established
                              </span>
                            )}
                          </div>

                          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                            <span>Event Date: <strong className="font-mono text-slate-800">{eventDate}</strong></span>
                            <span>•</span>
                            <span>
                              Status:{' '}
                              <strong className={isConsumed ? 'text-amber-700' : isEstablished ? 'text-emerald-700' : 'text-slate-600'}>
                                {isConsumed ? `Consumed in ${entInfo?.consumedInLeaveId || 'Leave'}` : isFutureHoliday ? 'Future Date (Locked)' : isEstablished ? 'Available' : 'Pending Setup'}
                              </strong>
                            </span>
                            {!isTenureEligible && (
                              <>
                                <span>•</span>
                                <span className="text-rose-600 font-semibold">{entInfo?.lockReason || 'Tenure Requirement Not Met'}</span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Action / Establish Controls */}
                        <div className="flex items-center gap-3 shrink-0">
                          {isEstablished ? (
                            <div className="text-right font-mono">
                              <span className="text-[10px] text-slate-400 block uppercase">Entitlement:</span>
                              <span className="font-bold text-emerald-700 text-sm">1 Day</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isGuest || isFutureFY || isSavingThis}
                              onClick={() => handleEstablishIndividualEntitlement(lt)}
                              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white rounded-xl text-xs font-semibold shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              title="Establish exactly 1 day entitlement for this holiday"
                            >
                              {isSavingThis ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" />
                              )}
                              <span>Establish = 1 Day</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
