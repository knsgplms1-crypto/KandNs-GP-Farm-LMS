import React from 'react';
import { useAuth } from '../context/AuthContext';
import { MainNavModule } from '../types';
import { hasPermission } from '../utils/permissionUtils';
import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  Calculator,
  Building2,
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
  ArrowRightLeft,
  Banknote,
} from 'lucide-react';

export interface NavCardGroupItem {
  label: MainNavModule;
  icon: React.FC<{ className?: string }>;
  moduleId: string;
  action: string;
  description: string;
}

export interface NavCardGroup {
  id: string;
  cardNumber: number;
  cardTitle: string;
  items: NavCardGroupItem[];
}

export const NAV_CARD_GROUPS: NavCardGroup[] = [
  // CARD 1
  {
    id: 'card-1',
    cardNumber: 1,
    cardTitle: 'Dashboard Overview',
    items: [
      {
        label: 'Dashboard',
        icon: LayoutDashboard,
        moduleId: 'dashboard',
        action: 'view',
        description: 'Real-time staff status, active leaves, and farm metrics',
      },
    ],
  },
  // CARD 2
  {
    id: 'card-2',
    cardNumber: 2,
    cardTitle: 'Leave & Quota Operations',
    items: [
      {
        label: 'Leave Management',
        icon: CalendarCheck,
        moduleId: 'leaves',
        action: 'view',
        description: 'Assign, extend, view, and close employee leaves',
      },
      {
        label: 'Quota Management',
        icon: Coins,
        moduleId: 'quotas',
        action: 'view',
        description: 'Financial year quotas, adjustments, and carry forward',
      },
      {
        label: 'Annual Leave Encashment',
        icon: Banknote,
        moduleId: 'annual_leave_encashment',
        action: 'view',
        description: 'Encash remaining Annual Leave and manage encashments',
      },
      {
        label: 'Leave Types',
        icon: Layers,
        moduleId: 'leave_types',
        action: 'view',
        description: 'Master leave category and entitlement definitions',
      },
    ],
  },
  // CARD 3
  {
    id: 'card-3',
    cardNumber: 3,
    cardTitle: 'Employee Management',
    items: [
      {
        label: 'Employee Management',
        icon: Users,
        moduleId: 'employees',
        action: 'view',
        description: 'Staff directory, joining dates, DOB, and transfers',
      },
      {
        label: 'Designations',
        icon: Layers,
        moduleId: 'designations',
        action: 'view',
        description: 'Staff designation and job role master setup',
      },
    ],
  },
  // CARD 4
  {
    id: 'card-4',
    cardNumber: 4,
    cardTitle: 'Attendance Management',
    items: [
      {
        label: 'Attendance Management',
        icon: CalendarCheck,
        moduleId: 'attendance',
        action: 'view',
        description: 'Daily attendance muster roll, calendar, review, and finalization',
      },
    ],
  },
  // CARD 5
  {
    id: 'card-5',
    cardNumber: 5,
    cardTitle: 'Farm & User Management',
    items: [
      {
        label: 'Farm Management',
        icon: Building2,
        moduleId: 'farms',
        action: 'view',
        description: 'Grand Parent poultry farm locations and status',
      },
      {
        label: 'User Management',
        icon: UserCog,
        moduleId: 'user_management',
        action: 'view',
        description: 'System user accounts, roles, and farm scope',
      },
      {
        label: 'User Settings',
        icon: Settings,
        moduleId: 'user_settings',
        action: 'view',
        description: 'Personal profile and password preferences',
      },
    ],
  },
  // CARD 6
  {
    id: 'card-6',
    cardNumber: 6,
    cardTitle: 'Tools & System Settings',
    items: [
      {
        label: 'Calculators',
        icon: Calculator,
        moduleId: 'calculators',
        action: 'view',
        description: 'Service tenure and pro-rated quota calculator tools',
      },
      {
        label: 'Website Settings',
        icon: Globe,
        moduleId: 'website_settings',
        action: 'manage',
        description: 'Company branding, portal titles, and header config',
      },
      {
        label: 'Backup & Restore',
        icon: Database,
        moduleId: 'backup_restore',
        action: 'export',
        description: 'Firestore database backups and restoration',
      },
    ],
  },
];

interface AppLayoutProps {
  currentModule: MainNavModule;
  onNavigate: (module: MainNavModule) => void;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ currentModule, onNavigate, children }) => {
  const { currentUser, userProfile, assignedFarm, logout, systemSettings } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  const userRole = userProfile?.role || 'Office Clerk';

  const isNavVisible = (moduleId: string, action: string) => {
    return hasPermission(userProfile, moduleId, action);
  };

  const getUserScopeText = () => {
    if (userRole === 'Production Manager') {
      return 'All G.P. Farms';
    }

    const farmName = assignedFarm?.farmName || userProfile?.farmName;
    const farmId = assignedFarm?.farmId || userProfile?.assignedFarmId || userProfile?.farmId;

    if (farmName && farmId) {
      return `${farmName} (Farm ID: ${farmId})`;
    } else if (farmId) {
      return `Farm ID: ${farmId}`;
    } else if (farmName) {
      return farmName;
    }
    return 'Unassigned Farm';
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
            <p className="text-[10px] text-blue-300 font-medium">Leave Management System</p>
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
        } md:block w-full md:w-64 bg-slate-900 border-r border-slate-800 md:min-h-screen flex flex-col shrink-0 z-40`}
      >
        <div>
          {/* SECTION 1: Logo & Brand Header */}
          <div className="hidden md:flex items-center gap-3 px-5 py-5 border-b border-slate-800 bg-slate-950/40">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center text-white font-extrabold text-sm shadow-sm shrink-0">
              K&N
            </div>
            <div className="overflow-hidden">
              <h1 className="text-sm font-bold text-white tracking-tight uppercase truncate">
                {systemSettings?.companyName || "K&N's GP Poultry"}
              </h1>
              <p className="text-[11px] text-slate-400 font-medium leading-tight mt-0.5">
                G.P. Poultry Farm Leave Management System
              </p>
            </div>
          </div>

          {/* SECTION 2: User Profile Section */}
          <div className="px-4 py-3.5 mx-3 my-3 bg-slate-800/80 border border-slate-700/70 rounded-2xl shadow-sm space-y-3">
            <div className="space-y-1">
              {/* FIRST LINE: USER NAME */}
              <div className="text-sm font-extrabold text-white tracking-tight truncate">
                {userProfile?.fullName || userProfile?.name || currentUser?.displayName || 'User'}
              </div>

              {/* SECOND LINE: USER ROLE */}
              <div className="text-xs font-semibold text-blue-400 tracking-wide truncate">
                {userRole}
              </div>

              {/* THIRD LINE: USER SCOPE */}
              <div className="text-[11px] font-medium text-slate-300 flex items-start gap-1.5 pt-0.5 leading-snug">
                <MapPin className="w-3.5 h-3.5 text-blue-400 shrink-0 mt-0.5" />
                <span className="break-words font-medium">
                  {getUserScopeText()}
                </span>
              </div>
            </div>

            {/* SIGN OUT BUTTON INSIDE USER PROFILE SECTION */}
            <button
              onClick={() => logout()}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-slate-200 hover:text-white bg-slate-700/70 hover:bg-slate-700 border border-slate-600/60 transition cursor-pointer shadow-xs"
            >
              <LogOut className="w-3.5 h-3.5 text-slate-300" />
              <span>Sign Out</span>
            </button>
          </div>

          {/* SECTION 3: Visual Navigation Cards / Navigation Links */}
          <nav className="px-3 py-2 space-y-3">
            {NAV_CARD_GROUPS.map((group) => {
              const visibleGroupItems = group.items.filter((item) =>
                isNavVisible(item.moduleId, item.action)
              );
              if (visibleGroupItems.length === 0) return null;

              return (
                <div
                  key={group.id}
                  className="bg-slate-800/50 border border-slate-700/50 rounded-2xl p-2.5 shadow-sm space-y-1 transition-all"
                >
                  <div className="space-y-1">
                    {visibleGroupItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = currentModule === item.label;

                      return (
                        <button
                          key={item.label}
                          onClick={() => {
                            onNavigate(item.label);
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium tracking-wide transition-all cursor-pointer ${
                            isActive
                              ? 'bg-blue-600 text-white shadow-sm font-semibold'
                              : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
                          }`}
                        >
                          <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50 overflow-y-auto">
        <div className="p-4 sm:p-6 md:p-8 flex-1">{children}</div>
      </main>
    </div>
  );
};
