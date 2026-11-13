import { UserProfile, SystemRole, UserPermissionsMap, GranularModulePermission } from '../types';

/**
 * System Module Definition interface for dynamic UI rendering and registration.
 */
export interface SystemModuleDescriptor {
  moduleId: string;
  displayName: string;
  category: 'Operations' | 'Administration' | 'Reports' | 'System' | 'Future Modules';
  description: string;
  availableActions: {
    key: string;
    label: string;
    description: string;
  }[];
  subModules?: {
    key: string;
    label: string;
    actions: string[];
  }[];
}

/**
 * Authoritative Canonical Registry of All Modules & Granular Actions.
 * Designed to be forward-compatible with future enterprise modules (Attendance, Payroll, etc.)
 */
export const CANONICAL_MODULE_REGISTRY: SystemModuleDescriptor[] = [
  {
    moduleId: 'dashboard',
    displayName: 'Dashboard',
    category: 'Operations',
    description: 'KPI summary, farm statistics, active leave status',
    availableActions: [
      { key: 'view', label: 'View Dashboard', description: 'Access dashboard summary and charts' },
    ],
  },
  {
    moduleId: 'employees',
    displayName: 'Employee Management',
    category: 'Operations',
    description: 'Employee profiles, master records, transfers, and balances',
    availableActions: [
      { key: 'view', label: 'View Employees', description: 'View employee roster and profile details' },
      { key: 'add', label: 'Add Employee', description: 'Enroll new employees into the system' },
      { key: 'edit', label: 'Edit Employee', description: 'Update existing employee records' },
      { key: 'delete', label: 'Delete Employee', description: 'Remove employee records' },
      { key: 'transfer', label: 'Farm Transfer', description: 'Transfer employees across farms' },
      { key: 'export', label: 'Export Data', description: 'Export employee spreadsheets' },
      { key: 'import', label: 'Bulk Import', description: 'Import employees from Excel' },
    ],
  },
  {
    moduleId: 'leaves',
    displayName: 'Leave Management',
    category: 'Operations',
    description: 'Leave assignment, active leaves, extensions, and return closures',
    availableActions: [
      { key: 'view', label: 'View Leaves', description: 'View leave rosters and history' },
      { key: 'assign', label: 'Assign Leave', description: 'Create and assign new leave records' },
      { key: 'edit', label: 'Edit Leave', description: 'Modify active leave details' },
      { key: 'extend', label: 'Extend Leave', description: 'Issue leave extensions' },
      { key: 'close', label: 'Close / Return Leave', description: 'Process employee return and closure' },
      { key: 'delete', label: 'Delete Leave', description: 'Cancel or delete leave transactions' },
      { key: 'manage_islamic_holidays', label: 'Manage Islamic Holidays', description: 'Configure Islamic holiday event dates and approved days' },
      { key: 'manage_monthly_off', label: 'Manage Monthly Off Rules', description: 'Configure designation-wise monthly off limits' },
    ],
  },
  {
    moduleId: 'quotas',
    displayName: 'Quota Management',
    category: 'Operations',
    description: 'Employee yearly quotas, quota adjustments, and fiscal year carry-forward',
    availableActions: [
      { key: 'view', label: 'View Quotas', description: 'View quota balances and adjustment ledger' },
      { key: 'setup', label: 'Quota Setup', description: 'Initialize or mass-setup yearly employee quotas' },
      { key: 'adjust', label: 'Adjust Quota', description: 'Perform manual credit/debit adjustments' },
      { key: 'carry_forward', label: 'Process Carry Forward', description: 'Execute year-end carry forward' },
      { key: 'manage_fy', label: 'Manage Financial Years', description: 'Create and configure fiscal years' },
    ],
  },
  {
    moduleId: 'annual_leave_encashment',
    displayName: 'Annual Leave Encashment',
    category: 'Operations',
    description: 'Encash remaining Annual Leave for eligible employees and manage encashment records',
    availableActions: [
      { key: 'view', label: 'View Encashed Employees', description: 'Access encashed employee list' },
      { key: 'add', label: 'Add Encashment', description: 'Encash Annual Leave for employees' },
      { key: 'delete', label: 'Delete Encashment', description: 'Delete encashment record and restore balance' },
    ],
  },
  {
    moduleId: 'farms',
    displayName: 'Farm Management',
    category: 'Operations',
    description: 'GP poultry farm profiles and facilities',
    availableActions: [
      { key: 'view', label: 'View Farms', description: 'View farm directories and contact details' },

      { key: 'add', label: 'Add Farm', description: 'Register new poultry farm facility' },
      { key: 'edit', label: 'Edit Farm', description: 'Modify farm information and location' },
      { key: 'toggle_status', label: 'Toggle Status', description: 'Activate or inactivate farm' },
      { key: 'delete', label: 'Delete Farm', description: 'Delete unused farm profile' },
    ],
  },
  {
    moduleId: 'leave_types',
    displayName: 'Leave Types Master',
    category: 'Administration',
    description: 'Leave category definitions, quota limits, and carry-forward rules',
    availableActions: [
      { key: 'view', label: 'View Leave Types', description: 'View configured leave types' },
      { key: 'manage', label: 'Manage Leave Types', description: 'Create, update, or toggle leave types' },
    ],
  },
  {
    moduleId: 'designations',
    displayName: 'Designations Master',
    category: 'Administration',
    description: 'Job titles and organizational designations',
    availableActions: [
      { key: 'view', label: 'View Designations', description: 'View list of active designations' },
      { key: 'manage', label: 'Manage Designations', description: 'Create, edit, or toggle designations' },
    ],
  },
  {
    moduleId: 'calculators',
    displayName: 'Calculators',
    category: 'Operations',
    description: 'Service length and leave entitlement estimation tools',
    availableActions: [
      { key: 'view', label: 'Use Calculators', description: 'Access service and leave calculation tools' },
    ],
  },
  {
    moduleId: 'user_management',
    displayName: 'User Management',
    category: 'System',
    description: 'System user accounts, credentials, and dynamic permission matrices',
    availableActions: [
      { key: 'view', label: 'View Users', description: 'View list of authorized users' },
      { key: 'create', label: 'Create User', description: 'Enroll new staff or Production Managers' },
      { key: 'edit', label: 'Edit User Profile', description: 'Modify user metadata, role, or farm assignments' },
      { key: 'manage_permissions', label: 'Manage Permissions', description: 'Grant or revoke user-specific privileges' },
      { key: 'reset_password', label: 'Reset Password', description: 'Administratively reset user passwords' },
      { key: 'toggle_status', label: 'Toggle User Status', description: 'Activate or inactivate user account' },
      { key: 'delete', label: 'Delete User', description: 'Permanently remove user profile' },
    ],
  },
  {
    moduleId: 'backup_restore',
    displayName: 'Backup & Restore',
    category: 'System',
    description: 'Complete database export and disaster recovery snapshot restore',
    availableActions: [
      { key: 'export', label: 'Export Backup', description: 'Generate and download database backup' },
      { key: 'restore', label: 'Restore Database', description: 'Restore business data from JSON backup' },
    ],
  },
  {
    moduleId: 'website_settings',
    displayName: 'Website Settings',
    category: 'System',
    description: 'Company branding, portal title, and system developer metadata',
    availableActions: [
      { key: 'manage', label: 'Manage Settings', description: 'Update portal branding and metadata' },
    ],
  },
  {
    moduleId: 'user_settings',
    displayName: 'User Settings',
    category: 'System',
    description: 'Self-service account password management',
    availableActions: [
      { key: 'view', label: 'Access User Settings', description: 'Access self-service profile tab' },
      { key: 'change_password', label: 'Change Own Password', description: 'Update own account password' },
      { key: 'change_login_id', label: 'Change Login ID', description: 'Update account login username' },
    ],
  },
  // Future Enterprise Modules (Forward-Compatible Declarations)
  {
    moduleId: 'attendance',
    displayName: 'Attendance Management',
    category: 'Operations',
    description: 'Monthly employee attendance, daily muster roll, and finalization',
    availableActions: [
      { key: 'view', label: 'View Attendance', description: 'View attendance calendar, dashboard, and records' },
      { key: 'create', label: 'Create Attendance', description: 'Initialize monthly attendance records' },
      { key: 'edit', label: 'Edit Attendance', description: 'Mark and update daily Present/Absent attendance' },
      { key: 'finalize', label: 'Finalize Attendance', description: 'Finalize monthly attendance records' },
      { key: 'delete', label: 'Delete Attendance', description: 'Delete monthly attendance records' },
      { key: 'export', label: 'Export Attendance', description: 'Download finalized attendance Excel files' },
      { key: 'settings', label: 'Attendance Settings', description: 'Configure attendance rules and calendar card colors' },
    ],
  },
  {
    moduleId: 'payroll',
    displayName: 'Payroll Management (Future)',
    category: 'Future Modules',
    description: 'Salary disbursement, wage deductions, and pay slips',
    availableActions: [
      { key: 'view', label: 'View Payroll', description: 'View salary registers' },
      { key: 'process', label: 'Process Payroll', description: 'Compute and generate pay slips' },
      { key: 'export', label: 'Export Payroll', description: 'Export bank transfer files' },
    ],
  },
];

/**
 * Dynamically constructs default baseline permissions for the Administrator role.
 * Enables all available operational actions across all canonical modules except User Management.
 */
export function buildDefaultAdministratorPermissions(): Record<string, Record<string, boolean>> {
  const adminPerms: Record<string, Record<string, boolean>> = {};
  for (const mod of CANONICAL_MODULE_REGISTRY) {
    adminPerms[mod.moduleId] = {};
    if (mod.moduleId === 'user_management') {
      for (const act of mod.availableActions) {
        adminPerms[mod.moduleId][act.key] = false;
      }
    } else {
      for (const act of mod.availableActions) {
        adminPerms[mod.moduleId][act.key] = true;
      }
      if (mod.subModules) {
        for (const sub of mod.subModules) {
          for (const sAct of sub.actions) {
            adminPerms[mod.moduleId][sAct] = true;
          }
        }
      }
    }
  }
  return adminPerms;
}

/**
 * Default Baseline Permission Templates for System Roles.
 * Production Managers have complete access across all modules.
 * Administrators have full operational access across all modules except User Management.
 * Farm Managers & Office Clerks have scoped operational baselines.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<SystemRole, Record<string, Record<string, boolean>>> = {
  'Production Manager': {
    dashboard: { view: true },
    employees: { view: true, add: true, edit: true, delete: true, transfer: true, export: true, import: true },
    leaves: { view: true, assign: true, edit: true, extend: true, close: true, delete: true, manage_islamic_holidays: true, manage_monthly_off: true },
    quotas: { view: true, setup: true, adjust: true, carry_forward: true, manage_fy: true },
    annual_leave_encashment: { view: true, add: true, delete: true },
    farms: { view: true, add: true, edit: true, toggle_status: true, delete: true },
    leave_types: { view: true, manage: true },
    designations: { view: true, manage: true },
    calculators: { view: true },
    user_management: {
      view: true,
      create: true,
      edit: true,
      manage_permissions: true,
      reset_password: true,
      toggle_status: true,
      delete: true,
    },
    backup_restore: { export: true, restore: true },
    website_settings: { manage: true },
    user_settings: { view: true, change_password: true, change_login_id: true },
    attendance: { view: true, create: true, edit: true, finalize: true, delete: true, export: true, record: true, approve: true, settings: true },
    payroll: { view: true, process: true, export: true },
  },

  'Administrator': buildDefaultAdministratorPermissions(),

  'Farm Manager': {
    dashboard: { view: true },
    employees: { view: true, add: true, edit: true, delete: true, transfer: true, export: true, import: false },
    leaves: { view: true, assign: true, edit: true, extend: true, close: true, delete: true, manage_islamic_holidays: false, manage_monthly_off: false },
    quotas: { view: true, setup: true, adjust: true, carry_forward: true, manage_fy: false },
    annual_leave_encashment: { view: true, add: true, delete: true },
    farms: { view: true, add: false, edit: false, toggle_status: false, delete: false },
    leave_types: { view: true, manage: false },
    designations: { view: true, manage: false },
    calculators: { view: true },
    user_management: {
      view: false,
      create: false,
      edit: false,
      manage_permissions: false,
      reset_password: false,
      toggle_status: false,
      delete: false,
    },
    backup_restore: { export: false, restore: false },
    website_settings: { manage: false },
    user_settings: { view: true, change_password: true, change_login_id: false },
    attendance: { view: true, create: true, edit: true, finalize: true, delete: true, export: true, record: true, approve: false, settings: false },
    payroll: { view: false, process: false, export: false },
  },

  'Office Clerk': {
    dashboard: { view: true },
    employees: { view: true, add: true, edit: true, delete: false, transfer: false, export: true, import: false },
    leaves: { view: true, assign: true, edit: false, extend: true, close: true, delete: false, manage_islamic_holidays: false, manage_monthly_off: false },
    quotas: { view: true, setup: false, adjust: false, carry_forward: false, manage_fy: false },
    annual_leave_encashment: { view: true, add: true, delete: false },
    farms: { view: true, add: false, edit: false, toggle_status: false, delete: false },

    leave_types: { view: true, manage: false },
    designations: { view: true, manage: false },
    calculators: { view: true },
    user_management: {
      view: false,
      create: false,
      edit: false,
      manage_permissions: false,
      reset_password: false,
      toggle_status: false,
      delete: false,
    },
    backup_restore: { export: false, restore: false },
    website_settings: { manage: false },
    user_settings: { view: true, change_password: true, change_login_id: false },
    attendance: { view: true, create: true, edit: true, finalize: true, delete: false, export: true, record: true, approve: false, settings: false },
    payroll: { view: false, process: false, export: false },
  },
};

/**
 * Returns default baseline permissions for a given role.
 */
export function getDefaultRolePermissions(role: SystemRole): Record<string, Record<string, boolean>> {
  if (role === 'Administrator') {
    return buildDefaultAdministratorPermissions();
  }
  const base = DEFAULT_ROLE_PERMISSIONS[role] || DEFAULT_ROLE_PERMISSIONS['Office Clerk'];
  // Return a deep copy
  return JSON.parse(JSON.stringify(base));
}

/**
 * Resolves the effective granular permissions for a user profile by merging
 * their baseline role template with user-specific permission overrides.
 */
export function resolveEffectivePermissions(
  user: UserProfile | null | undefined
): Record<string, Record<string, boolean>> {
  if (!user) return {};

  const role = (user.role || 'Office Clerk') as SystemRole;
  const baseline = getDefaultRolePermissions(role);

  if (!user.permissions || typeof user.permissions !== 'object') {
    // Ensure User Management remains strictly false for non-PM roles
    if (role !== 'Production Manager') {
      baseline['user_management'] = {
        view: false,
        create: false,
        edit: false,
        manage_permissions: false,
        reset_password: false,
        toggle_status: false,
        delete: false,
      };
    }
    return baseline;
  }

  const merged: Record<string, Record<string, boolean>> = { ...baseline };

  for (const [moduleId, modPerms] of Object.entries(user.permissions)) {
    if (!modPerms) continue;

    if (!merged[moduleId]) {
      merged[moduleId] = {};
    }

    if (typeof modPerms === 'object') {
      // Handle either GranularModulePermission object or direct Record<string, boolean>
      const actionsObj: Record<string, boolean> =
        'actions' in modPerms && typeof modPerms.actions === 'object'
          ? (modPerms as GranularModulePermission).actions
          : (modPerms as Record<string, boolean>);

      for (const [actionKey, allowed] of Object.entries(actionsObj)) {
        if (typeof allowed === 'boolean') {
          merged[moduleId][actionKey] = allowed;
        }
      }
    }
  }

  // Strict Protection: User Management is EXCLUSIVELY accessible to Production Manager
  if (role !== 'Production Manager') {
    merged['user_management'] = {
      view: false,
      create: false,
      edit: false,
      manage_permissions: false,
      reset_password: false,
      toggle_status: false,
      delete: false,
    };
  }

  return merged;
}

/**
 * Centralized Canonical Permission Checking Helper.
 * Evaluates whether a user has permission to perform a specific action in a module.
 *
 * @param user Current UserProfile
 * @param module Target Module Identifier (e.g. 'employees', 'leaves', 'user_management')
 * @param action Target Action (e.g. 'view', 'add', 'edit', 'delete', 'export')
 * @param context Optional context containing farmId to check farm scope authorization
 */
export function hasPermission(
  user: UserProfile | null | undefined,
  module: string,
  action: string,
  context?: { farmId?: string | null; subModule?: string | null }
): boolean {
  if (!user) return false;

  const status = user.accountStatus || user.status;
  if (status === 'Inactive') {
    return false;
  }

  // PART 4: User Management module is strictly EXCLUSIVE to Production Manager
  if (module === 'user_management') {
    return user.role === 'Production Manager';
  }

  // Production Manager with Active status has global company-wide authorization
  if (user.role === 'Production Manager') {
    // If the PM has an explicit override disabling something, respect it; otherwise allow by default
    const effective = resolveEffectivePermissions(user);
    const modActions = effective[module];
    if (modActions && modActions[action] === false) {
      return false;
    }
    return true;
  }

  // Check farm-level scope if a farmId is specified in context
  if (context?.farmId) {
    if (!canAccessFarm(user, context.farmId)) {
      return false;
    }
  }

  const effective = resolveEffectivePermissions(user);
  const modActions = effective[module];

  if (!modActions) {
    return false;
  }

  return Boolean(modActions[action]);
}

/**
 * Checks whether a user has at least one enabled action within a module.
 * Enforces account active status and Production Manager exclusivity for user_management.
 */
export function hasAnyModulePermission(
  user: UserProfile | null | undefined,
  module: string
): boolean {
  if (!user) return false;

  const status = user.accountStatus || user.status;
  if (status === 'Inactive') {
    return false;
  }

  if (module === 'user_management') {
    return user.role === 'Production Manager';
  }

  const effective = resolveEffectivePermissions(user);
  const modActions = effective[module];
  if (!modActions || typeof modActions !== 'object') {
    return false;
  }

  return Object.values(modActions).some((allowed) => allowed === true);
}

const ALL_FARMS_TOKENS = new Set([
  'ALL',
  'ALL FARMS',
  'ALL_FARMS',
  'COMPANY-WIDE (ALL FARMS)',
  'COMPANY_WIDE',
]);

function isExplicitAllFarmsToken(val?: string | null): boolean {
  if (!val) return false;
  return ALL_FARMS_TOKENS.has(val.trim().toUpperCase());
}

/**
 * Normalizes the list of assigned farm IDs for a user, stripping empty or placeholder values.
 */
export function getUserAssignedFarmIds(user: UserProfile | null | undefined): string[] {
  if (!user) return [];
  const rawList = Array.isArray(user.assignedFarmIds) ? user.assignedFarmIds : [];
  const primary = (user.assignedFarmId || user.farmId || '').trim();

  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of [...rawList, ...(primary ? [primary] : [])]) {
    const clean = String(entry || '').trim();
    if (!clean || isExplicitAllFarmsToken(clean)) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

/**
 * Evaluates whether a user has company-wide (All Farms) access.
 * - Production Manager always has All Farms access.
 * - Administrator has All Farms access unless explicitly restricted via farmScope === 'SELECTED'
 *   or assigned specific farm IDs.
 * - Farm Manager and Office Clerk NEVER have implicit All Farms access even if farm fields are empty.
 */
export function hasAllFarmsAccess(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  const status = user.accountStatus || user.status;
  if (status === 'Inactive') return false;

  if (user.role === 'Production Manager') {
    return true;
  }

  if (user.role !== 'Administrator') {
    return false;
  }

  if (user.farmScope === 'SELECTED') {
    return false;
  }

  const assignedPrimary = (user.assignedFarmId || user.farmId || '').trim();
  const cleanAssignedIds = getUserAssignedFarmIds(user);

  if (user.farmScope === 'ALL') {
    return true;
  }

  const hasExplicitAllToken =
    isExplicitAllFarmsToken(assignedPrimary) ||
    (Array.isArray(user.assignedFarmIds) && user.assignedFarmIds.some((f) => isExplicitAllFarmsToken(f)));

  if (hasExplicitAllToken && cleanAssignedIds.length === 0) {
    return true;
  }

  // Backward compatibility: legacy Administrator records with no assigned farms default to All Farms
  return assignedPrimary === '' && cleanAssignedIds.length === 0;
}

/**
 * Returns the subset of farms a user is authorized to view or select.
 */
export function getAccessibleFarms<T extends { farmId: string }>(
  user: UserProfile | null | undefined,
  farms: T[]
): T[] {
  if (!user || !Array.isArray(farms)) return [];
  if (hasAllFarmsAccess(user)) return farms;
  return farms.filter((f) => canAccessFarm(user, f.farmId));
}

/**
 * Filters arbitrary domain records to those belonging to farms accessible by the user.
 */
export function filterByAccessibleFarm<T>(
  items: T[],
  user: UserProfile | null | undefined,
  getFarmId: (item: T) => string | null | undefined
): T[] {
  if (!user || !Array.isArray(items)) return [];
  if (hasAllFarmsAccess(user)) return items;
  return items.filter((item) => canAccessFarm(user, getFarmId(item)));
}

/**
 * Centralized Farm Scope Validator.
 * Determines if a user is authorized to view or modify records for a given farm.
 *
 * @param user User profile to validate
 * @param farmId Farm ID to test (e.g. 'GP-01', 'GP-02', or 'ALL')
 */
export function canAccessFarm(
  user: UserProfile | null | undefined,
  farmId?: string | null
): boolean {
  if (!user) return false;

  const status = user.accountStatus || user.status;
  if (status === 'Inactive') return false;

  // Production Managers and All-Farms Administrators have company-wide access
  if (hasAllFarmsAccess(user)) {
    return true;
  }

  // User does NOT have company-wide access:
  // A non-company-wide user cannot claim global access ('ALL' or empty target)
  const cleanTarget = (farmId || '').trim();
  if (!cleanTarget || isExplicitAllFarmsToken(cleanTarget)) {
    return false;
  }

  const assignedIds = getUserAssignedFarmIds(user);
  return assignedIds.some((f) => f.toLowerCase() === cleanTarget.toLowerCase());
}

/**
 * Calculates the number of currently active Production Managers across the user list.
 *
 * @param users List of all UserProfile documents in the system
 */
export function getActiveProductionManagersCount(users: UserProfile[]): number {
  if (!Array.isArray(users)) return 0;
  return users.filter((u) => {
    const isPm = u.role === 'Production Manager' || u.designation === 'Production Manager';
    const isActive = (u.accountStatus || u.status || 'Active') === 'Active';
    return isPm && isActive;
  }).length;
}

/**
 * Verifies whether the first Production Manager self-registration is required.
 * Returns true if and only if zero active Production Managers exist.
 */
export function isFirstProductionManagerNeeded(users: UserProfile[]): boolean {
  return getActiveProductionManagersCount(users) === 0;
}

/**
 * Validates whether an administrative user action (deactivation, deletion, role change)
 * is safe against the "Last Remaining Production Manager" invariant.
 *
 * @param currentUser The Production Manager performing the operation
 * @param targetUser The user target to modify/delete/deactivate
 * @param allUsers The full list of existing users
 */
export function canDeactivateOrDeleteUser(
  currentUser: UserProfile,
  targetUser: UserProfile,
  allUsers: UserProfile[]
): { allowed: boolean; reason?: string } {
  if (currentUser.role !== 'Production Manager') {
    return { allowed: false, reason: 'Only active Production Managers can manage user accounts.' };
  }

  const isTargetPm = targetUser.role === 'Production Manager' || targetUser.designation === 'Production Manager';
  const isTargetActive = (targetUser.accountStatus || targetUser.status || 'Active') === 'Active';

  if (isTargetPm && isTargetActive) {
    const activePmCount = getActiveProductionManagersCount(allUsers);
    if (activePmCount <= 1) {
      return {
        allowed: false,
        reason:
          'Security Safeguard: Cannot deactivate or delete the last remaining active Production Manager. The system must always retain at least one active Production Manager.',
      };
    }
  }

  return { allowed: true };
}
