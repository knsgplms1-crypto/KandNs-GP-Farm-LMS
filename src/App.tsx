import React, { useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './components/LoginPage';
import { AppLayout } from './components/AppLayout';
import { Dashboard } from './components/Dashboard';
import { EmployeeManagement } from './components/EmployeeManagement';
import { LeaveManagement } from './components/LeaveManagement';
import { LeaveTypesModule } from './components/LeaveTypesModule';
import { FarmManagement } from './components/FarmManagement';
import { UserManagement } from './components/UserManagement';
import { Calculators } from './components/Calculators';
import { SettingsModule } from './components/SettingsModule';
import { BackupRestore } from './components/BackupRestore';
import { DesignationsMaster } from './components/DesignationsMaster';
import { WebsiteSettings } from './components/WebsiteSettings';
import { QuotaManagement } from './components/QuotaManagement';
import { AnnualLeaveEncashmentModule } from './components/encashment/AnnualLeaveEncashmentModule';
import { EmployeeTransferModule } from './components/EmployeeTransferModule';
import { MainNavModule } from './types';
import { Loader2 } from 'lucide-react';

const AttendanceManagement = React.lazy(() =>
  import('./components/attendance/AttendanceManagement').then((m) => ({ default: m.AttendanceManagement }))
);

import { collection, getDocs } from 'firebase/firestore';
import { db } from './firebase';
import { ensureCurrentHijriYearEventsInitialized } from './utils/islamicHolidaySync';
import { IslamicHolidayEvent, LeaveType } from './types';
import {
  hasPermission,
  hasAnyModulePermission,
  hasSubModulePermission,
} from './utils/permissionUtils';
import { Shield } from 'lucide-react';

const ORDERED_MODULES: MainNavModule[] = [
  'Dashboard',
  'Leave Management',
  'Quota Management',
  'Annual Leave Encashment',
  'Leave Types',
  'Employee Management',
  'Employee Transfer',
  'Designations',
  'Attendance Management',
  'Farm Management',
  'User Management',
  'User Settings',
  'Calculators',
  'Website Settings',
  'Backup & Restore',
];

const canAccessNavModule = (userProfile: ReturnType<typeof useAuth>['userProfile'], mod: MainNavModule): boolean => {
  if (!userProfile) return false;
  switch (mod) {
    case 'Dashboard':
      return hasPermission(userProfile, 'dashboard', 'view');
    case 'Employee Management':
      return (
        hasSubModulePermission(userProfile, 'employees', 'directory', 'view') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'add') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'edit') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'delete') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'export') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'import')
      );
    case 'Employee Transfer':
      return (
        hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'transfer') ||
        hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'view')
      );
    case 'Leave Management':
      return hasAnyModulePermission(userProfile, 'leaves');
    case 'Quota Management':
      return hasAnyModulePermission(userProfile, 'quotas');
    case 'Annual Leave Encashment':
      return hasAnyModulePermission(userProfile, 'annual_leave_encashment');
    case 'Leave Types':
      return hasAnyModulePermission(userProfile, 'leave_types');
    case 'Calculators':
      return hasAnyModulePermission(userProfile, 'calculators');
    case 'Farm Management':
      return hasAnyModulePermission(userProfile, 'farms');
    case 'User Management':
      return userProfile.role === 'Production Manager' && hasPermission(userProfile, 'user_management', 'view');
    case 'Backup & Restore':
      return hasAnyModulePermission(userProfile, 'backup_restore');
    case 'Designations':
      return hasAnyModulePermission(userProfile, 'designations');
    case 'Attendance Management':
      return hasAnyModulePermission(userProfile, 'attendance');
    case 'Website Settings':
      return hasAnyModulePermission(userProfile, 'website_settings');
    case 'User Settings':
      return hasAnyModulePermission(userProfile, 'user_settings');
    default:
      return false;
  }
};

const MainApp: React.FC = () => {
  const { currentUser, userProfile, loading, selectedFarmId, farmContextVersion } = useAuth();
  const [currentModule, setCurrentModule] = useState<MainNavModule>('Dashboard');
  const [leaveInitialTab, setLeaveInitialTab] = useState<'duty_status' | 'assign' | 'active_leaves' | 'transactions' | 'balance' | 'closure' | 'islamic_events'>('duty_status');
  const [leaveInitialStatusFilter, setLeaveInitialStatusFilter] = useState<string>('ALL');
  const [leaveNavTrigger, setLeaveNavTrigger] = useState<number>(0);
  const [employeeInitialStatus, setEmployeeInitialStatus] = useState<string>('ALL');
  const [dashboardMounted, setDashboardMounted] = useState<boolean>(false);
  const islamicStartupCheckKeyRef = useRef<string>('');

  const canViewDashboard = canAccessNavModule(userProfile, 'Dashboard');

  // Track whether Dashboard has been visited while authorized so we preserve its warm state across navigation
  useEffect(() => {
    if (!currentUser || !userProfile || !canViewDashboard) {
      setDashboardMounted(false);
      return;
    }
    if (currentModule === 'Dashboard' && !dashboardMounted) {
      setDashboardMounted(true);
    }
  }, [currentUser?.uid, userProfile, canViewDashboard, currentModule, dashboardMounted]);

  // Ensure currentModule automatically switches to an authorized module if Dashboard (or current module) is revoked
  useEffect(() => {
    if (!userProfile) return;
    if (!canAccessNavModule(userProfile, currentModule)) {
      const firstPermitted = ORDERED_MODULES.find((m) => canAccessNavModule(userProfile, m));
      if (firstPermitted && firstPermitted !== currentModule) {
        setCurrentModule(firstPermitted);
      }
    }
  }, [userProfile, currentModule]);

  // Safe background application startup verification:
  // Automatically detects current Hijri year and initializes missing event cards in Firestore
  // for users authorized to manage Islamic holiday events (runs once per authorized user session).
  useEffect(() => {
    const canManageIslamic = Boolean(
      userProfile && hasPermission(userProfile, 'leaves', 'manage_islamic_holidays')
    );
    if (!userProfile || !canManageIslamic) {
      if (!userProfile) {
        islamicStartupCheckKeyRef.current = '';
      }
      return;
    }

    const sessionKey = `${userProfile.userId || userProfile.uid || ''}|${userProfile.role}|${userProfile.accountStatus || userProfile.status || 'Active'}`;
    if (islamicStartupCheckKeyRef.current === sessionKey) {
      return;
    }
    islamicStartupCheckKeyRef.current = sessionKey;

    const runStartupCheck = async () => {
      try {
        const [evSnap, ltSnap] = await Promise.all([
          getDocs(collection(db, 'IslamicHolidayEvents')),
          getDocs(collection(db, 'LeaveTypes')),
        ]);
        const existingEvents = evSnap.docs.map((d) => d.data() as IslamicHolidayEvent);
        const leaveTypes = ltSnap.docs.map((d) => d.data() as LeaveType);
        await ensureCurrentHijriYearEventsInitialized({
          existingEvents,
          leaveTypes,
          isProductionManager:
            userProfile.role === 'Production Manager' ||
            hasPermission(userProfile, 'leaves', 'manage_islamic_holidays'),
          userFullName: userProfile.fullName,
        });
      } catch (err) {
        console.warn('[APP STARTUP ISLAMIC CHECK]:', err);
      }
    };
    void runStartupCheck();
  }, [userProfile?.uid, userProfile?.role, userProfile?.accountStatus]);

  const handleNavigate = (mod: MainNavModule, param?: string, filter?: string) => {
    if (!canAccessNavModule(userProfile, mod)) {
      return;
    }
    setCurrentModule(mod);
    if (mod === 'Leave Management') {
      setLeaveInitialTab((param as any) || 'duty_status');
      setLeaveInitialStatusFilter(filter || 'ALL');
      setLeaveNavTrigger((prev) => prev + 1);
    } else if (mod === 'Employee Management') {
      setEmployeeInitialStatus(param || 'ALL');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center text-slate-700">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin mb-3" />
        <p className="text-xs uppercase tracking-widest text-slate-500 font-semibold">
          Loading K&N's GP Farm Portal...
        </p>
      </div>
    );
  }

  // If not authenticated or no authorized profile, show authoritative Login Page
  if (!currentUser || !userProfile) {
    return <LoginPage />;
  }

  const currentModuleAuthorized = canAccessNavModule(userProfile, currentModule);

  const contextKey = `${selectedFarmId || 'none'}-${farmContextVersion}`;

  return (
    <AppLayout currentModule={currentModule} onNavigate={(mod) => handleNavigate(mod)}>
      {!currentModuleAuthorized ? (
        <div className="p-8 text-center bg-white border border-slate-200 rounded-2xl max-w-md mx-auto space-y-3 shadow-sm my-8">
          <Shield className="w-10 h-10 text-rose-500 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
          <p className="text-xs text-slate-500">
            No modules are currently enabled for your account, or you lack permission for {currentModule}. Please contact the Production Manager.
          </p>
        </div>
      ) : (
        <>
          {canViewDashboard && (dashboardMounted || currentModule === 'Dashboard') && (
            <div className={currentModule === 'Dashboard' ? '' : 'hidden'}>
              <Dashboard
                isVisible={currentModule === 'Dashboard'}
                onNavigate={(mod, param, filter) => handleNavigate(mod, param, filter)}
              />
            </div>
          )}
          {currentModule !== 'Dashboard' && (
            <React.Fragment key={contextKey}>
              {currentModule === 'Employee Management' && <EmployeeManagement initialStatusFilter={employeeInitialStatus} />}
              {currentModule === 'Employee Transfer' && <EmployeeTransferModule />}
              {currentModule === 'Leave Management' && (
                <LeaveManagement
                  initialTab={leaveInitialTab}
                  initialStatusFilter={leaveInitialStatusFilter}
                  navTrigger={leaveNavTrigger}
                />
              )}
              {currentModule === 'Quota Management' && <QuotaManagement />}
              {currentModule === 'Annual Leave Encashment' && <AnnualLeaveEncashmentModule />}
              {currentModule === 'Leave Types' && <LeaveTypesModule />}
              {currentModule === 'Calculators' && <Calculators />}
              {currentModule === 'Farm Management' && <FarmManagement />}
              {currentModule === 'User Management' && <UserManagement />}
              {currentModule === 'Backup & Restore' && <BackupRestore />}
              {currentModule === 'Designations' && <DesignationsMaster />}
              {currentModule === 'Attendance Management' && (
                <React.Suspense
                  fallback={
                    <div className="flex flex-col items-center justify-center min-h-[350px] space-y-3 text-slate-500">
                      <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
                      <span className="text-xs font-semibold tracking-wider uppercase">
                        Loading Attendance Management...
                      </span>
                    </div>
                  }
                >
                  <AttendanceManagement />
                </React.Suspense>
              )}
              {currentModule === 'Website Settings' && <WebsiteSettings />}
              {currentModule === 'User Settings' && <SettingsModule />}
            </React.Fragment>
          )}
        </>
      )}
    </AppLayout>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
