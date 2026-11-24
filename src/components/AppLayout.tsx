import React from 'react';
import { useAuth } from '../context/AuthContext';
import { MainNavModule } from '../types';
import {
  hasPermission,
  hasAnyModulePermission,
  hasSubModulePermission,
  hasAllFarmsAccess,
  getUserAssignedFarmIds,
} from '../utils/permissionUtils';
import {
  LayoutDashboard,
  Users,
  ArrowLeftRight,
  CalendarCheck,
  Calculator,
  Building2,
  UserCog,
  Settings,
  LogOut,
  MapPin,
  Database,
  Layers,
  Globe,
  Coins,
  Banknote,
  Menu,
  X,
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
        description: 'Staff directory, joining dates, DOB, and records',
      },
      {
        label: 'Employee Transfer',
        icon: ArrowLeftRight,
        moduleId: 'employees',
        action: 'transfer',
        description: 'Transfer employees across authorized farms',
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
  const {
    currentUser,
    userProfile,
    assignedFarm,
    accessibleFarms,
    selectedFarmId,
    setSelectedFarmId,
    logout,
  } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const mainRef = React.useRef<HTMLElement>(null);

  const scrollToTop = React.useCallback(() => {
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    } catch {
      window.scrollTo(0, 0);
    }
    if (typeof document !== 'undefined') {
      if (document.documentElement) {
        document.documentElement.scrollTop = 0;
      }
      if (document.body) {
        document.body.scrollTop = 0;
      }
    }
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
  }, []);

  const handleToggleMobileMenu = () => {
    if (!mobileMenuOpen) {
      // 1. Automatically scroll the Main Page to the very top
      scrollToTop();
      // 2. Open the Hamburger Menu dropdown
      setMobileMenuOpen(true);
    } else {
      setMobileMenuOpen(false);
    }
  };

  React.useEffect(() => {
    if (mobileMenuOpen) {
      scrollToTop();
      const frameId = requestAnimationFrame(() => {
        scrollToTop();
      });
      return () => cancelAnimationFrame(frameId);
    }
  }, [mobileMenuOpen, scrollToTop]);

  const userRole = userProfile?.role || 'General User';
  const assignedIds = getUserAssignedFarmIds(userProfile);
  const isAllFarmsUser = hasAllFarmsAccess(userProfile);
  const canSwitchFarms = isAllFarmsUser || assignedIds.length > 1;

  const isNavVisible = (label: MainNavModule, moduleId: string, action: string) => {
    if (!userProfile) return false;
    if (moduleId === 'user_management') {
      return userProfile.role === 'Production Manager' && hasPermission(userProfile, 'user_management', action);
    }
    if (label === 'Employee Management') {
      return (
        hasSubModulePermission(userProfile, 'employees', 'directory', 'view') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'add') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'edit') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'delete') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'export') ||
        hasSubModulePermission(userProfile, 'employees', 'directory', 'import')
      );
    }
    if (label === 'Employee Transfer') {
      return (
        hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'transfer') ||
        hasSubModulePermission(userProfile, 'employees', 'farm_transfer', 'view')
      );
    }
    return hasAnyModulePermission(userProfile, moduleId);
  };

  const getUserScopeText = () => {
    if (userRole === 'Production Manager') {
      return 'All G.P. Farms';
    }

    if (isAllFarmsUser) {
      return 'Company-wide (All Farms)';
    }

    if (assignedIds.length > 1) {
      return `Farms: ${assignedIds.join(', ')}`;
    }
    if (assignedIds.length === 1) {
      const onlyId = assignedIds[0];
      const matchedName =
        assignedFarm?.farmId?.toLowerCase() === onlyId.toLowerCase()
          ? assignedFarm.farmName
          : userProfile?.farmName && !userProfile.farmName.toLowerCase().includes('all farms')
          ? userProfile.farmName
          : '';
      return matchedName ? `${matchedName} (Farm ID: ${onlyId})` : `Farm ID: ${onlyId}`;
    }
    return 'Unassigned Farm';
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col md:flex-row font-sans selection:bg-[#DC2025] selection:text-white">
      {/* Mobile Top Header */}
      <div className="md:hidden flex items-center justify-between px-4 py-3 bg-[#DC2025] border-b border-red-800 sticky top-0 z-50 text-white shadow-md">
        <div className="flex items-center gap-2.5">
          <img
            src="/images/icon03.png"
            alt="K&N's GP Poultry Farms"
            className="h-8 sm:h-9 w-auto max-w-[52px] object-contain shrink-0"
          />
          <div>
            <h1 className="text-[16px] font-bold text-white tracking-tight">K&N's GP Poultry Farms</h1>
            <p className="text-[12px] text-[#FFD43B] font-semibold">Leave Management System</p>
          </div>
        </div>
        <button
          onClick={handleToggleMobileMenu}
          className="p-2 rounded-lg bg-red-800/80 text-white hover:bg-red-900 transition"
        >
          {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Left Sidebar Navigation */}
      <aside
        className={`${
          mobileMenuOpen ? 'block' : 'hidden'
        } md:block w-full md:w-64 bg-[#DC2025] md:min-h-screen flex flex-col shrink-0 z-40 shadow-[6px_0_20px_rgba(0,0,0,0.25)] border-r border-[#8B0000]/30`}
      >
        <div className="p-3 space-y-3">
          {/* USER PROFILE SECTION - Very Top of Left Sidebar */}
          <div className="bg-white border-[1.5px] border-[#8B0000] rounded-2xl p-4 shadow-[0_4px_12px_rgba(139,0,0,0.25)] space-y-3">
            <div className="space-y-1">
              {/* FIRST LINE: USER NAME */}
              <div className="text-sm font-black text-slate-900 tracking-tight truncate">
                {userProfile?.fullName || userProfile?.name || currentUser?.displayName || 'User'}
              </div>

              {/* SECOND LINE: USER ROLE */}
              <div className="text-xs font-bold text-[#E52B2B] tracking-wide truncate">
                {userRole}
              </div>

              {/* THIRD LINE: USER SCOPE */}
              <div className="text-[11px] font-medium text-slate-600 flex items-start gap-1.5 pt-0.5 leading-snug">
                <MapPin className="w-3.5 h-3.5 text-[#E52B2B] shrink-0 mt-0.5" />
                <span className="break-words font-medium">
                  {getUserScopeText()}
                </span>
              </div>

              {/* ACTIVE FARM SWITCHER (For Company-Wide & Multi-Farm Users) */}
              {canSwitchFarms && (
                <div className="pt-2">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    Active Farm Context
                  </label>
                  <select
                    aria-label="Active Farm Context"
                    value={selectedFarmId}
                    onChange={(e) => setSelectedFarmId(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-red-50/70 border border-red-200 rounded-xl text-[11px] font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#E52B2B]/30 focus:border-[#E52B2B] cursor-pointer"
                  >
                    {isAllFarmsUser ? (
                      <option value="ALL">All G.P. Farms (Company-Wide)</option>
                    ) : (
                      <option value="ALL_ASSIGNED">All My Assigned Farms ({assignedIds.length})</option>
                    )}
                    {accessibleFarms.map((f) => (
                      <option key={f.farmId} value={f.farmId}>
                        {f.farmName} ({f.farmId})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* SIGN OUT BUTTON */}
            <button
              onClick={() => logout()}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-[#E52B2B] hover:text-white bg-red-50 hover:bg-[#E52B2B] border border-red-200 hover:border-[#8B0000] transition-colors duration-150 cursor-pointer shadow-2xs group"
            >
              <LogOut className="w-3.5 h-3.5 text-[#E52B2B] group-hover:text-white transition-colors duration-150" />
              <span>Sign Out</span>
            </button>
          </div>

          {/* SIDEBAR NAVIGATION SECTION CARDS */}
          <nav className="space-y-3">
            {NAV_CARD_GROUPS.map((group) => {
              const visibleGroupItems = group.items.filter((item) =>
                isNavVisible(item.label, item.moduleId, item.action)
              );
              if (visibleGroupItems.length === 0) return null;

              return (
                <div
                  key={group.id}
                  className="bg-white border-[1.5px] border-[#8B0000] rounded-2xl p-2.5 shadow-[0_4px_12px_rgba(139,0,0,0.25)] space-y-1 transition-all"
                >
                  <div className="space-y-0.5">
                    {visibleGroupItems.map((item, index) => {
                      const Icon = item.icon;
                      const isActive = currentModule === item.label;

                      return (
                        <React.Fragment key={item.label}>
                          {index > 0 && <div className="border-t border-[#E5BABA] my-1 mx-1" />}
                          <button
                            onClick={() => {
                              onNavigate(item.label);
                              setMobileMenuOpen(false);
                            }}
                            className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold tracking-wide transition-colors duration-150 cursor-pointer ${
                              isActive
                                ? 'bg-[#E52B2B] text-white shadow-xs'
                                : 'text-[#E52B2B] bg-transparent hover:bg-[#E52B2B] hover:text-white group'
                            }`}
                          >
                            <Icon
                              className={`w-4 h-4 shrink-0 transition-colors duration-150 ${
                                isActive ? 'text-white' : 'text-[#E52B2B] group-hover:text-white'
                              }`}
                            />
                            <span className="truncate">{item.label}</span>
                          </button>
                        </React.Fragment>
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
      <main ref={mainRef} className="flex-1 flex flex-col min-w-0 bg-white overflow-y-auto">
        <div className="p-4 sm:p-6 md:p-8 flex-1">{children}</div>
      </main>
    </div>
  );
};

