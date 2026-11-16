import React, { useState, useEffect } from 'react';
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
import { hasPermission } from './utils/permissionUtils';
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
      return hasPermission(userProfile, 'employees', 'view');
    case 'Employee Transfer':
      return hasPermission(userProfile, 'employees', 'transfer');
    case 'Leave Management':
      return hasPermission(userProfile, 'leaves', 'view');
    case 'Quota Management':
      return hasPermission(userProfile, 'quotas', 'view');
    case 'Annual Leave Encashment':
      return hasPermission(userProfile, 'annual_leave_encashment', 'view');
    case 'Leave Types':
      return hasPermission(userProfile, 'leave_types', 'view') || hasPermission(userProfile, 'leave_types', 'manage');
    case 'Calculators':
      return hasPermission(userProfile, 'calculators', 'view');
    case 'Farm Management':
      return hasPermission(userProfile, 'farms', 'view');
    case 'User Management':
      return userProfile.role === 'Production Manager' && hasPermission(userProfile, 'user_management', 'view');
    case 'Backup & Restore':
      return hasPermission(userProfile, 'backup_restore', 'export') || hasPermission(userProfile, 'backup_restore', 'restore');
    case 'Designations':
      return hasPermission(userProfile, 'designations', 'view') || hasPermission(userProfile, 'designations', 'manage');
    case 'Attendance Management':
      return hasPermission(userProfile, 'attendance', 'view');
    case 'Website Settings':
      return hasPermission(userProfile, 'website_settings', 'manage');
    case 'User Settings':
      return hasPermission(userProfile, 'user_settings', 'view');
    default:
      return false;
  }
};

const MainApp: React.FC = () => {
  const { currentUser, userProfile, loading } = useAuth();
  const [currentModule, setCurrentModule] = useState<MainNavModule>('Dashboard');
  const [leaveInitialTab, setLeaveInitialTab] = useState<'duty_status' | 'assign' | 'active_leaves' | 'transactions' | 'balance' | 'closure' | 'islamic_events'>('duty_status');
  const [employeeInitialStatus, setEmployeeInitialStatus] = useState<string>('ALL');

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
  // for users authorized to manage Islamic holiday events.
  useEffect(() => {
    if (userProfile) {
      const runStartupCheck = async () => {
        try {
          const canInitIslamic = hasPermission(userProfile, 'leaves', 'manage_islamic_holidays');
          const [evSnap, ltSnap] = await Promise.all([
            getDocs(collection(db, 'IslamicHolidayEvents')),
            getDocs(collection(db, 'LeaveTypes')),
          ]);
          const existingEvents = evSnap.docs.map((d) => d.data() as IslamicHolidayEvent);
          const leaveTypes = ltSnap.docs.map((d) => d.data() as LeaveType);
          await ensureCurrentHijriYearEventsInitialized({
            existingEvents,
            leaveTypes,
            isProductionManager: canInitIslamic,
            userFullName: userProfile.fullName,
          });
        } catch (err) {
          console.warn('[APP STARTUP ISLAMIC CHECK]:', err);
        }
      };
      runStartupCheck();
    }
  }, [userProfile?.uid, userProfile?.role, userProfile?.accountStatus, userProfile?.permissions]);

  const handleNavigate = (mod: MainNavModule, param?: string) => {
    if (!canAccessNavModule(userProfile, mod)) {
      return;
    }
    setCurrentModule(mod);
    if (mod === 'Leave Management') {
      setLeaveInitialTab((param as any) || 'duty_status');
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

  return (
    <AppLayout currentModule={currentModule} onNavigate={(mod) => handleNavigate(mod)}>
      {!currentModuleAuthorized ? (
        <div className="p-8 text-center bg-white border border-slate-200 rounded-2xl max-w-md mx-auto space-y-3 shadow-sm my-8">
          <Shield className="w-10 h-10 text-rose-500 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
          <p className="text-xs text-slate-500">
            You do not have permission to access {currentModule}. Please contact the Production Manager.
          </p>
        </div>
      ) : (
        <>
          {currentModule === 'Dashboard' && <Dashboard onNavigate={(mod, param) => handleNavigate(mod, param)} />}
          {currentModule === 'Employee Management' && <EmployeeManagement initialStatusFilter={employeeInitialStatus} />}
          {currentModule === 'Employee Transfer' && <EmployeeTransferModule />}
          {currentModule === 'Leave Management' && <LeaveManagement initialTab={leaveInitialTab} />}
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
