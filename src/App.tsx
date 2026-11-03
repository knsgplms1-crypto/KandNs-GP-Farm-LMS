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
import { AttendanceManagement } from './components/attendance/AttendanceManagement';
import { MainNavModule } from './types';
import { Loader2 } from 'lucide-react';

import { collection, getDocs } from 'firebase/firestore';
import { db } from './firebase';
import { ensureCurrentHijriYearEventsInitialized } from './utils/islamicHolidaySync';
import { IslamicHolidayEvent, LeaveType } from './types';

const MainApp: React.FC = () => {
  const { currentUser, userProfile, loading } = useAuth();
  const [currentModule, setCurrentModule] = useState<MainNavModule>('Dashboard');
  const [leaveInitialTab, setLeaveInitialTab] = useState<'assign' | 'active_leaves' | 'transactions' | 'balance' | 'closure' | 'islamic_events'>('balance');
  const [employeeInitialStatus, setEmployeeInitialStatus] = useState<string>('ALL');

  // Safe background application startup verification:
  // Automatically detects current Hijri year and initializes missing event cards in Firestore
  // without requiring Production Manager to manually open the submodule or click save.
  useEffect(() => {
    if (userProfile) {
      const runStartupCheck = async () => {
        try {
          const isPM = userProfile.role === 'Production Manager';
          const [evSnap, ltSnap] = await Promise.all([
            getDocs(collection(db, 'IslamicHolidayEvents')),
            getDocs(collection(db, 'LeaveTypes')),
          ]);
          const existingEvents = evSnap.docs.map((d) => d.data() as IslamicHolidayEvent);
          const leaveTypes = ltSnap.docs.map((d) => d.data() as LeaveType);
          await ensureCurrentHijriYearEventsInitialized({
            existingEvents,
            leaveTypes,
            isProductionManager: isPM,
            userFullName: userProfile.fullName,
          });
        } catch (err) {
          console.warn('[APP STARTUP ISLAMIC CHECK]:', err);
        }
      };
      runStartupCheck();
    }
  }, [userProfile?.uid, userProfile?.role]);

  const handleNavigate = (mod: MainNavModule, param?: string) => {
    setCurrentModule(mod);
    if (mod === 'Leave Management') {
      setLeaveInitialTab((param as any) || 'balance');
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

  return (
    <AppLayout currentModule={currentModule} onNavigate={(mod) => handleNavigate(mod)}>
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
      {currentModule === 'Attendance Management' && <AttendanceManagement />}
      {currentModule === 'Website Settings' && <WebsiteSettings />}
      {currentModule === 'User Settings' && <SettingsModule />}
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
