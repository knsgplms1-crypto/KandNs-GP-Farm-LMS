import React from 'react';
import { useAuth } from '../context/AuthContext';
import { MainNavModule } from '../types';
import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  Calculator,
  Building2,
  FileSpreadsheet,
  UserCog,
  Settings,
  LogOut,
  Shield,
  Menu,
  X,
  MapPin,
  Database,
  Layers,
  Globe,
  Coins,
} from 'lucide-react';

interface AppLayoutProps {
  currentModule: MainNavModule;
  onNavigate: (module: MainNavModule) => void;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ currentModule, onNavigate, children }) => {
  const { userProfile, assignedFarm, logout, systemSettings } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  // Main navigation items:
  // Operational modules + Dedicated Admin modules + Settings
  const navItems: { label: MainNavModule; icon: React.FC<{ className?: string }>; roles: string[] }[] = [
    { label: 'Dashboard', icon: LayoutDashboard, roles: ['Production Manager', 'Farm Manager', 'Office Clerk', 'Guest'] },
    { label: 'Employee Management', icon: Users, roles: ['Production Manager', 'Farm Manager', 'Office Clerk', 'Guest'] },
    { label: 'Leave Management', icon: CalendarCheck, roles: ['Production Manager', 'Farm Manager', 'Office Clerk', 'Guest'] },
    { label: 'Quota Management', icon: Coins, roles: ['Production Manager', 'Farm Manager', 'Office Clerk', 'Guest'] },
    { label: 'Leave Types', icon: Layers, roles: ['Production Manager', 'Farm Manager', 'Office Clerk', 'Guest'] },
    { label: 'Calculators', icon: Calculator, roles: ['Production Manager', 'Farm Manager', 'Office Clerk', 'Guest'] },
    { label: 'Farm Management', icon: Building2, roles: ['Production Manager', 'Farm Manager', 'Office Clerk', 'Guest'] },
    { label: 'Leave Reports', icon: FileSpreadsheet, roles: ['Production Manager', 'Farm Manager', 'Office Clerk', 'Guest'] },
    { label: 'User Management', icon: UserCog, roles: ['Production Manager'] }, // PM only
    { label: 'Backup & Restore', icon: Database, roles: ['Production Manager'] }, // PM only
    { label: 'Designations', icon: Layers, roles: ['Production Manager'] }, // PM only
    { label: 'Website Settings', icon: Globe, roles: ['Production Manager'] }, // PM only
    { label: 'User Settings', icon: Settings, roles: ['Production Manager', 'Farm Manager', 'Office Clerk'] }, // Guest no settings
  ];

  const userRole = userProfile?.role || 'Guest';

  const isNavVisible = (roles: string[]) => {
    return roles.includes(userRole);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row font-sans selection:bg-blue-600 selection:text-white">
      {/* Mobile Top Header */}
      <div className="md:hidden flex items-center justify-between px-4 py-3 bg-slate-900 border-b border-slate-800 sticky top-0 z-50">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold text-xs shadow-sm">
            K&N
          </div>
          <div>
            <h1 className="text-xs font-bold text-white tracking-tight uppercase">K&N's GP Farm</h1>
            <p className="text-[10px] text-blue-300 font-medium">Leave Management</p>
          </div>
        </div>
        <button
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="p-2 rounded-lg bg-slate-800 text-slate-200 hover:text-white"
        >
          {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Sidebar Navigation */}
      <aside
        className={`${
          mobileMenuOpen ? 'block' : 'hidden'
        } md:block w-full md:w-64 bg-slate-900 border-r border-slate-800 md:min-h-screen flex flex-col justify-between shrink-0 z-40`}
      >
        <div>
          {/* Logo & Brand Header */}
          <div className="hidden md:flex items-center gap-3 px-5 py-5 border-b border-slate-800 bg-slate-950/40">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white font-extrabold text-sm shadow-sm">
              K&N
            </div>
            <div className="overflow-hidden">
              <h1 className="text-sm font-bold text-white tracking-tight uppercase truncate">
                {systemSettings?.companyName || "K&N's GP Poultry"}
              </h1>
              <p className="text-[11px] text-slate-400 font-medium truncate">
                {systemSettings?.websiteTitle || "Leave Management"}
              </p>
            </div>
          </div>

          {/* User Badge / Active Scope */}
          <div className="px-4 py-3 mx-3 my-3 bg-slate-800/70 border border-slate-700/60 rounded-xl">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-200 font-medium truncate">{userProfile?.fullName || 'User'}</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-950/80 text-blue-300 border border-blue-800/60">
                <Shield className="w-2.5 h-2.5" />
                {userRole}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
              <MapPin className="w-3 h-3 text-blue-400 shrink-0" />
              <span>
                {userRole === 'Production Manager'
                  ? 'All GP Farms (Company-wide)'
                  : assignedFarm
                  ? `${assignedFarm.farmName} (${assignedFarm.farmId})`
                  : userProfile?.assignedFarmId
                  ? `Farm: ${userProfile.assignedFarmId}`
                  : 'Unassigned Farm'}
              </span>
            </div>
          </div>

          {/* Navigation Links */}
          <nav className="px-3 py-2 space-y-1">
            {navItems.map((item) => {
              if (!isNavVisible(item.roles)) return null;
              const Icon = item.icon;
              const isActive = currentModule === item.label;

              return (
                <button
                  key={item.label}
                  onClick={() => {
                    onNavigate(item.label);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium tracking-wide transition-all cursor-pointer ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-sm font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom User Action & Logout */}
        <div className="p-3 border-t border-slate-800 bg-slate-950/30">
          <button
            onClick={() => logout()}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 text-slate-400" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50 overflow-y-auto">
        <header className="hidden md:flex items-center justify-between px-8 py-4 bg-white border-b border-slate-200">
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">{currentModule}</h2>
            <p className="text-xs text-slate-500">
              K&N's GP Poultry Farm Management Portal · Logged in as{' '}
              <span className="text-blue-600 font-semibold">{userRole}</span>
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="text-slate-500 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 font-medium">
              {new Date().toLocaleDateString('en-US', {
                weekday: 'short',
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })}
            </span>
          </div>
        </header>

        <div className="p-4 sm:p-6 md:p-8 flex-1">{children}</div>
      </main>
    </div>
  );
};
