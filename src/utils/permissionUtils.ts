import {
  UserProfile,
  SystemRole,
  UserPermissionsMap,
  PermissionEvaluationResult,
} from '../types';

/**
 * System Module Definition interface for dynamic UI rendering and navigation.
 */
export interface SystemModuleSubModuleDescriptor {
  key: string;
  label: string;
  description?: string;
  actions: string[];
}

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
  subModules?: SystemModuleSubModuleDescriptor[];
}

/**
 * Authoritative Canonical Registry of All Modules, Submodules & Actions.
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
    subModules: [
      {
        key: 'directory',
        label: 'Employee Directory',
        description: 'View, create, update, delete, import, and export staff records',
        actions: ['view', 'add', 'edit', 'delete', 'export', 'import'],
      },
      {
        key: 'farm_transfer',
        label: 'Farm Transfer',
        description: 'Transfer employees across authorized farms and view transfer history',
        actions: ['view', 'transfer'],
      },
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
    subModules: [
      {
        key: 'duty_status',
        label: 'Duty Status',
        description: 'View live on-duty and on-leave personnel status',
        actions: ['view'],
      },
      {
        key: 'assign_leave',
        label: 'Assign Leave',
        description: 'Open leave assignment wizard and record leave allocations',
        actions: ['assign'],
      },
      {
        key: 'leave_balances',
        label: 'Leave Balances',
        description: 'Inspect employee annual, casual, sick, and monthly off balances',
        actions: ['view'],
      },
      {
        key: 'active_leaves',
        label: 'Active Leaves',
        description: 'View, edit, extend, close, and delete active leave records',
        actions: ['view', 'edit', 'extend', 'close', 'delete'],
      },
      {
        key: 'leave_transactions',
        label: 'Leave Transactions',
        description: 'Audit complete leave history, close overdue records, or delete transactions',
        actions: ['view', 'close', 'delete'],
      },
      {
        key: 'leave_closure',
        label: 'Return & Closure',
        description: 'Record employee return from leave and restore unused days',
        actions: ['close'],
      },
      {
        key: 'islamic_holidays',
        label: 'Islamic Holidays',
        description: 'Configure Hijri event dates and approved days per fiscal year',
        actions: ['manage_islamic_holidays'],
      },
      {
        key: 'monthly_off_config',
        label: 'Monthly Off Config',
        description: 'Configure designation-wise monthly off allowance rules',
        actions: ['manage_monthly_off'],
      },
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
    subModules: [
      {
        key: 'quota_dashboard',
        label: 'Quota Dashboard',
        description: 'View financial year entitlement summaries across staff',
        actions: ['view'],
      },
      {
        key: 'employee_quota_setup',
        label: 'Employee Quota Setup',
        description: 'Initialize employee quotas and record manual adjustments',
        actions: ['view', 'setup', 'adjust'],
      },
      {
        key: 'carry_forward',
        label: 'Carry Forward',
        description: 'Review and process fiscal year-end Annual Leave carry forward',
        actions: ['view', 'carry_forward'],
      },
      {
        key: 'financial_years',
        label: 'Financial Years',
        description: 'View, create, activate, and close fiscal years',
        actions: ['view', 'manage_fy'],
      },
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
    description: 'System user accounts and credentials administration',
    availableActions: [
      { key: 'view', label: 'View Users', description: 'View list of system users' },
      { key: 'create', label: 'Create User', description: 'Enroll new user' },
      { key: 'edit', label: 'Edit User Profile', description: 'Modify user profile information' },
      { key: 'reset_password', label: 'Reset Password', description: 'Administratively reset passwords' },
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
    subModules: [
      {
        key: 'attendance_dashboard',
        label: 'Attendance Dashboard',
        description: 'View farm monthly attendance KPIs and analytics',
        actions: ['view'],
      },
      {
        key: 'create_view_attendance',
        label: 'Create / View Attendance',
        description: 'Create, mark, edit, finalize, delete, and export monthly attendance sheets',
        actions: ['view', 'create', 'edit', 'finalize', 'delete', 'export'],
      },
      {
        key: 'attendance_settings',
        label: 'Attendance Settings',
        description: 'Configure attendance rules and calendar color legend',
        actions: ['settings'],
      },
    ],
  },
];

/**
 * Valid System Roles in the system.
 */
export const VALID_SYSTEM_ROLES = new Set<SystemRole>(['Production Manager', 'General User']);

/**
 * Tokens representing All Farms / Company-Wide scope (PM company-wide only, NOT General User ALL_ASSIGNED).
 */
const ALL_FARMS_TOKENS = new Set([
  'ALL',
  'ALL FARMS',
  'ALL_FARMS',
  'COMPANY-WIDE (ALL FARMS)',
  'COMPANY_WIDE',
]);

export function isExplicitAllFarmsToken(val?: string | null): boolean {
  if (!val) return false;
  return ALL_FARMS_TOKENS.has(val.trim().toUpperCase());
}

/**
 * Validates whether a user is an active, verified Production Manager.
 */
export function isProductionManager(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  if (user.role !== 'Production Manager') return false;
  const status = user.accountStatus || user.status || 'Active';
  return status !== 'Inactive';
}

/**
 * Validates whether a user is an active, verified General User.
 */
export function isGeneralUser(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  if (user.role !== 'General User') return false;
  const status = user.accountStatus || user.status || 'Active';
  return status !== 'Inactive';
}

/**
 * Extracts normalized, deduplicated explicit Farm IDs assigned to a General User.
 * Never returns ALL/ALL_ASSIGNED tokens or expands scope for Production Managers.
 */
export function getUserAssignedFarmIds(user: UserProfile | null | undefined): string[] {
  if (!user) return [];
  if (isProductionManager(user)) return [];

  const candidates: string[] = [];
  if (Array.isArray(user.assignedFarmIds)) {
    for (const id of user.assignedFarmIds) {
      if (typeof id === 'string') candidates.push(id);
    }
  }
  if (typeof user.assignedFarmId === 'string') candidates.push(user.assignedFarmId);
  if (typeof user.farmId === 'string') candidates.push(user.farmId);
  if (typeof (user as any).farm === 'string') candidates.push((user as any).farm);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of candidates) {
    const clean = raw.trim();
    if (!clean) continue;
    const upper = clean.toUpperCase();
    if (isExplicitAllFarmsToken(clean) || upper === 'ALL_ASSIGNED') continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

export function hasAllFarmsAccess(user: UserProfile | null | undefined): boolean {
  return isProductionManager(user);
}

/**
 * Checks whether a user can access a specific farm.
 * General Users fail closed on empty/null/ALL tokens or unassigned farms.
 */
export function canAccessFarm(
  user: UserProfile | null | undefined,
  farmId?: string | null
): boolean {
  if (!user) return false;
  const status = user.accountStatus || user.status || 'Active';
  if (status === 'Inactive') return false;

  if (isProductionManager(user)) return true;

  if (isGeneralUser(user)) {
    const clean = (farmId || '').trim();
    if (!clean || isExplicitAllFarmsToken(clean) || clean.toUpperCase() === 'ALL_ASSIGNED') {
      return false;
    }
    const assigned = getUserAssignedFarmIds(user);
    if (assigned.length === 0) return false;
    const cleanLower = clean.toLowerCase();
    return assigned.some((id) => id.toLowerCase() === cleanLower);
  }

  return false;
}

function isPlainObject(val: unknown): val is Record<string, any> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function evaluateGeneralUserV3Permission(
  perms: Record<string, any>,
  module: string,
  action?: string,
  subModule?: string | null
): PermissionEvaluationResult {
  const modDef = CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === module);

  // Strict module-level gate: `modules` map must exist and explicitly grant `true`
  if (!isPlainObject(perms.modules) || perms.modules[module] !== true) {
    return {
      allowed: false,
      reason: 'ACTION_DENIED',
      detail: `Access denied: Module "${module}" is disabled for your account.`,
    };
  }

  const hasSubModuleRegistry = Boolean(modDef?.subModules && modDef.subModules.length > 0);
  const subMap = isPlainObject(perms.subModules?.[module]) ? perms.subModules[module] : null;
  const actMap = isPlainObject(perms.actions?.[module]) ? perms.actions[module] : null;

  const isActionFlagEnabled = (actKey: string): boolean => {
    if (!actMap) return false;
    return actMap[actKey] === true;
  };

  const isSubEntryEnabled = (subKey: string, actKey?: string): boolean => {
    if (!subMap) return false;
    const subVal = subMap[subKey];
    if (typeof subVal === 'boolean') {
      if (subVal !== true) return false;
      if (actKey) {
        const regSub = modDef?.subModules?.find((s) => s.key === subKey);
        if (regSub && !regSub.actions.includes(actKey)) return false;
        return isActionFlagEnabled(actKey);
      }
      const regSub = modDef?.subModules?.find((s) => s.key === subKey);
      if (regSub && regSub.actions.length > 0) {
        return regSub.actions.some((a) => isActionFlagEnabled(a));
      }
      return true;
    }
    if (isPlainObject(subVal)) {
      if (actKey) {
        if (subVal[actKey] !== true) return false;
        if (actMap && actKey in actMap && actMap[actKey] !== true) return false;
        return true;
      }
      return Object.entries(subVal).some(
        ([k, v]) => v === true && (!actMap || !(k in actMap) || actMap[k] === true)
      );
    }
    return false;
  };

  // Submodule-targeted evaluation
  if (subModule) {
    if (!isSubEntryEnabled(subModule, action)) {
      return {
        allowed: false,
        reason: 'ACTION_DENIED',
        detail: action
          ? `Access denied: Action "${action}" in submodule "${subModule}" is disabled.`
          : `Access denied: Submodule "${subModule}" is disabled.`,
      };
    }
    return { allowed: true };
  }

  // Module + Action evaluation (without explicit subModule)
  if (action) {
    if (!isActionFlagEnabled(action)) {
      return {
        allowed: false,
        reason: 'ACTION_DENIED',
        detail: `Access denied: Action "${action}" is disabled on module "${module}".`,
      };
    }

    if (hasSubModuleRegistry && modDef?.subModules) {
      const declaringSubs = modDef.subModules.filter((s) => s.actions.includes(action));
      if (declaringSubs.length > 0) {
        const anyDeclaringSubEnabled = declaringSubs.some((s) => isSubEntryEnabled(s.key, action));
        if (!anyDeclaringSubEnabled) {
          return {
            allowed: false,
            reason: 'ACTION_DENIED',
            detail: `Access denied: Required submodule for "${action}" on "${module}" is disabled.`,
          };
        }
      }
    }

    return { allowed: true };
  }

  // Module-only evaluation (hasAnyModulePermission / evaluatePermission(user, module))
  if (hasSubModuleRegistry && modDef?.subModules) {
    const anySubEnabled = modDef.subModules.some((s) => isSubEntryEnabled(s.key));
    if (!anySubEnabled) {
      return {
        allowed: false,
        reason: 'ACTION_DENIED',
        detail: `Access denied: All submodules on module "${module}" are disabled.`,
      };
    }
    return { allowed: true };
  }

  if (modDef && modDef.availableActions.length > 0) {
    const anyActEnabled = modDef.availableActions.some((a) => isActionFlagEnabled(a.key));
    if (!anyActEnabled) {
      return {
        allowed: false,
        reason: 'ACTION_DENIED',
        detail: `Access denied: All actions on module "${module}" are disabled.`,
      };
    }
    return { allowed: true };
  }

  if (actMap && Object.values(actMap).some((v) => v === true)) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'ACTION_DENIED',
    detail: `Access denied: No permissions granted on module "${module}".`,
  };
}

function evaluateGeneralUserV2Permission(
  perms: Record<string, any>,
  module: string,
  action?: string,
  subModule?: string | null
): PermissionEvaluationResult {
  const modEntry = perms[module];
  if (!isPlainObject(modEntry)) {
    return {
      allowed: false,
      reason: 'ACTION_DENIED',
      detail: `Access denied: Module "${module}" is not granted.`,
    };
  }

  if (subModule) {
    const subMap = isPlainObject(modEntry.subModules) ? modEntry.subModules : null;
    if (subMap) {
      const subEntry = subMap[subModule];
      if (isPlainObject(subEntry)) {
        if (action) {
          if (subEntry[action] === true) return { allowed: true };
        } else if (Object.values(subEntry).some((v) => v === true)) {
          return { allowed: true };
        }
      } else if (subEntry === true) {
        if (!action) return { allowed: true };
        const acts = isPlainObject(modEntry.actions) ? modEntry.actions : modEntry;
        if (acts[action] === true) return { allowed: true };
      }
      return {
        allowed: false,
        reason: 'ACTION_DENIED',
        detail: `Access denied: Submodule "${subModule}" on "${module}" is denied.`,
      };
    }
  }

  const acts = isPlainObject(modEntry.actions) ? modEntry.actions : modEntry;
  if (action) {
    if (acts[action] === true) return { allowed: true };
    return {
      allowed: false,
      reason: 'ACTION_DENIED',
      detail: `Access denied: Action "${action}" on "${module}" is denied.`,
    };
  }

  const hasSubTrue =
    isPlainObject(modEntry.subModules) &&
    Object.values(modEntry.subModules).some(
      (sv) => sv === true || (isPlainObject(sv) && Object.values(sv).some((v) => v === true))
    );
  const hasActTrue = Object.values(acts).some((v) => v === true);
  if (hasSubTrue || hasActTrue) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'ACTION_DENIED',
    detail: `Access denied: Module "${module}" is denied.`,
  };
}

/**
 * Centralized Permission Evaluation Engine (strict default-deny for General Users).
 */
export function evaluatePermission(
  user: UserProfile | null | undefined,
  module?: string,
  action?: string,
  context?: { farmId?: string | null; subModule?: string | null }
): PermissionEvaluationResult {
  if (!user) {
    return { allowed: false, reason: 'UNAUTHENTICATED', detail: 'No active user profile.' };
  }
  const status = user.accountStatus || user.status || 'Active';
  if (status === 'Inactive') {
    return { allowed: false, reason: 'INACTIVE_ACCOUNT', detail: 'Account is Inactive.' };
  }

  if (isProductionManager(user)) {
    return { allowed: true };
  }

  if (isGeneralUser(user)) {
    // 1. Check Farm Scope if context specifies a farmId
    if (context?.farmId !== undefined && context?.farmId !== null && context.farmId !== '') {
      if (!canAccessFarm(user, context.farmId)) {
        return {
          allowed: false,
          reason: 'ACTION_DENIED',
          detail: `Access denied: Farm "${context.farmId}" is not in your assigned farm scope.`,
        };
      }
    }

    if (!module) {
      return { allowed: true };
    }

    // 2. User Management is strictly exclusive to Production Manager
    if (module === 'user_management') {
      return {
        allowed: false,
        reason: 'PM_EXCLUSIVE',
        detail: 'Access denied: User Management is restricted to Production Managers only.',
      };
    }

    // 3. Strict Default-Deny if permissions map is missing or malformed
    const perms = user.permissions;
    if (!isPlainObject(perms)) {
      return {
        allowed: false,
        reason: 'ACTION_DENIED',
        detail: 'Access denied: No permissions configured for your account.',
      };
    }

    const isV3Shape = 'modules' in perms || 'subModules' in perms || 'actions' in perms;
    if (isV3Shape) {
      return evaluateGeneralUserV3Permission(perms, module, action, context?.subModule);
    }

    return evaluateGeneralUserV2Permission(perms, module, action, context?.subModule);
  }

  return { allowed: false, reason: 'INVALID_ROLE', detail: 'Invalid system role.' };
}

export function hasPermission(
  user: UserProfile | null | undefined,
  module?: string,
  action?: string,
  context?: { farmId?: string | null; subModule?: string | null }
): boolean {
  return evaluatePermission(user, module, action, context).allowed;
}

export function hasSubModulePermission(
  user: UserProfile | null | undefined,
  module?: string,
  subModule?: string,
  action?: string,
  context?: { farmId?: string | null }
): boolean {
  return evaluatePermission(user, module, action, {
    farmId: context?.farmId,
    subModule,
  }).allowed;
}

export function hasAnyModulePermission(
  user: UserProfile | null | undefined,
  module?: string
): boolean {
  return evaluatePermission(user, module).allowed;
}

export function normalizeSelectedFarmId(
  user: UserProfile | null | undefined,
  candidateFarmId?: string | null
): string {
  if (!user) return '';
  if (isProductionManager(user)) {
    const candidate = (candidateFarmId || '').trim();
    if (!candidate || isExplicitAllFarmsToken(candidate) || candidate.toUpperCase() === 'ALL_ASSIGNED') {
      return 'ALL';
    }
    return candidate;
  }
  if (!isGeneralUser(user)) return '';

  const assigned = getUserAssignedFarmIds(user);
  if (assigned.length === 0) return '';
  if (assigned.length === 1) return assigned[0];

  const candidate = (candidateFarmId || '').trim();
  if (!candidate || candidate.toUpperCase() === 'ALL_ASSIGNED' || isExplicitAllFarmsToken(candidate)) {
    return 'ALL_ASSIGNED';
  }
  const matched = assigned.find((id) => id.toLowerCase() === candidate.toLowerCase());
  return matched || 'ALL_ASSIGNED';
}

export function getEffectiveFarmScopeIds(
  user: UserProfile | null | undefined,
  selectedFarmId?: string | null
): 'ALL' | string[] {
  if (!user) return [];
  if (isProductionManager(user)) {
    const candidate = (selectedFarmId || '').trim();
    if (!candidate || isExplicitAllFarmsToken(candidate) || candidate.toUpperCase() === 'ALL_ASSIGNED') {
      return 'ALL';
    }
    return [candidate];
  }
  if (!isGeneralUser(user)) return [];

  const assigned = getUserAssignedFarmIds(user);
  if (assigned.length === 0) return [];

  const candidate = (selectedFarmId || '').trim();
  if (!candidate || candidate.toUpperCase() === 'ALL_ASSIGNED' || isExplicitAllFarmsToken(candidate)) {
    return assigned;
  }

  const matched = assigned.find((id) => id.toLowerCase() === candidate.toLowerCase());
  return matched ? [matched] : [];
}

export function isInActiveFarmScope(
  user: UserProfile | null | undefined,
  selectedFarmId: string | null | undefined,
  targetFarmId: string | null | undefined
): boolean {
  if (!user) return false;
  const status = user.accountStatus || user.status || 'Active';
  if (status === 'Inactive') return false;

  const cleanTarget = (targetFarmId || '').trim();

  if (isProductionManager(user)) {
    if (!cleanTarget) return true;
    const sel = (selectedFarmId || '').trim();
    if (!sel || isExplicitAllFarmsToken(sel) || sel.toUpperCase() === 'ALL_ASSIGNED') return true;
    return sel.toLowerCase() === cleanTarget.toLowerCase();
  }

  if (!isGeneralUser(user)) return false;
  if (!cleanTarget) return false;

  const assigned = getUserAssignedFarmIds(user);
  const isAssigned = assigned.some((id) => id.toLowerCase() === cleanTarget.toLowerCase());
  if (!isAssigned) return false;

  const sel = (selectedFarmId || '').trim();
  if (!sel || sel.toUpperCase() === 'ALL_ASSIGNED' || isExplicitAllFarmsToken(sel)) {
    return true;
  }
  return sel.toLowerCase() === cleanTarget.toLowerCase();
}

export function filterByActiveFarmScope<T>(
  items: T[],
  user: UserProfile | null | undefined,
  selectedFarmId: string | null | undefined,
  getFarmId: (item: T) => string | null | undefined
): T[] {
  if (!user || !Array.isArray(items)) return [];
  const effective = getEffectiveFarmScopeIds(user, selectedFarmId);
  if (effective === 'ALL') return items;
  if (effective.length === 0) return [];

  const allowed = new Set(effective.map((id) => id.toLowerCase()));
  return items.filter((item) => {
    const fId = (getFarmId(item) || '').trim().toLowerCase();
    return fId !== '' && allowed.has(fId);
  });
}

export function getAccessibleFarms<T extends { farmId: string }>(
  user: UserProfile | null | undefined,
  farms: T[]
): T[] {
  if (!user || !Array.isArray(farms)) return [];
  if (isProductionManager(user)) return farms;
  if (!isGeneralUser(user)) return [];
  const assigned = getUserAssignedFarmIds(user);
  if (assigned.length === 0) return [];
  const assignedLower = new Set(assigned.map((id) => id.toLowerCase()));
  return farms.filter((f) => assignedLower.has((f.farmId || '').trim().toLowerCase()));
}

export function filterByAccessibleFarm<T>(
  items: T[],
  user: UserProfile | null | undefined,
  getFarmId: (item: T) => string | null | undefined
): T[] {
  if (!user || !Array.isArray(items)) return [];
  if (isProductionManager(user)) return items;
  if (!isGeneralUser(user)) return [];
  const assigned = getUserAssignedFarmIds(user);
  if (assigned.length === 0) return [];
  const assignedLower = new Set(assigned.map((id) => id.toLowerCase()));
  return items.filter((item) => {
    const fId = (getFarmId(item) || '').trim().toLowerCase();
    return fId !== '' && assignedLower.has(fId);
  });
}

export function getActiveProductionManagersCount(users: UserProfile[]): number {
  if (!Array.isArray(users)) return 0;
  return users.filter((u) => {
    const isPm = u.role === 'Production Manager' || u.designation === 'Production Manager';
    const isActive = (u.accountStatus || u.status || 'Active') === 'Active';
    return isPm && isActive;
  }).length;
}

export function isFirstProductionManagerNeeded(users: UserProfile[]): boolean {
  return getActiveProductionManagersCount(users) === 0;
}

export function canDeactivateOrDeleteUser(
  currentUser: UserProfile,
  targetUser: UserProfile,
  allUsers: UserProfile[]
): { allowed: boolean; reason?: string } {
  if (!isProductionManager(currentUser)) {
    return { allowed: false, reason: 'Only active Production Managers can manage user accounts.' };
  }

  const currentUid = currentUser.userId || currentUser.uid || currentUser.docId;
  const targetUid = targetUser.userId || targetUser.uid || targetUser.docId;

  if (currentUid && targetUid && currentUid === targetUid) {
    return {
      allowed: false,
      reason: 'Forbidden: You cannot deactivate or delete your own active Production Manager account.',
    };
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

export interface ProvisionUserProfileInput {
  uid: string;
  fullName: string;
  email: string;
  loginId?: string;
  recoveryEmail?: string;
  role?: SystemRole;
  farmScope?: 'ALL' | 'SELECTED';
  assignedFarmIds?: string[];
  accountStatus?: 'Active' | 'Inactive' | string;
  permissions?: UserPermissionsMap;
  actorName?: string;
  createdBy?: string;
  createdDate?: string;
  designation?: string;
  [key: string]: any;
}

export function buildProvisionedUserProfile(
  input: ProvisionUserProfileInput
): UserProfile & Record<string, any> {
  const now = new Date().toISOString();
  const cleanEmail = String(input.email || '').trim().toLowerCase();
  const cleanLoginId = String(input.loginId || cleanEmail).trim().toLowerCase() || cleanEmail;
  const cleanRecovery = String(input.recoveryEmail || '').trim().toLowerCase();
  const cleanFullName = String(input.fullName || '').trim() || 'User';
  const roleVal: SystemRole = input.role === 'General User' ? 'General User' : 'Production Manager';
  const statusVal: 'Active' | 'Inactive' = input.accountStatus === 'Inactive' ? 'Inactive' : 'Active';
  const actor = String(input.actorName || input.createdBy || 'Production Manager').trim() || 'Production Manager';
  const createdTs = input.createdDate || now;

  const assignedFarms = Array.isArray(input.assignedFarmIds) ? input.assignedFarmIds : [];
  const farmScopeVal = roleVal === 'Production Manager' ? 'ALL' : (input.farmScope || 'SELECTED');

  return {
    userId: input.uid,
    uid: input.uid,
    fullName: cleanFullName,
    name: cleanFullName,
    email: cleanEmail,
    loginId: cleanLoginId,
    recoveryEmail: cleanRecovery,
    role: roleVal,
    designation: roleVal,
    farmScope: farmScopeVal,
    assignedFarmId: assignedFarms[0] || '',
    assignedFarmIds: assignedFarms,
    farmId: assignedFarms[0] || '',
    farmName: roleVal === 'Production Manager' ? 'Company-wide (All Farms)' : assignedFarms.join(', '),
    accountStatus: statusVal,
    status: statusVal,
    permissions: input.permissions || (roleVal === 'General User' ? buildDefaultGeneralUserPermissionsMap() : {}),
    createdBy: input.createdBy || actor,
    createdDate: createdTs,
    createdAt: createdTs,
    lastUpdated: now,
  };
}

export function buildDefaultGeneralUserPermissionsMap(): UserPermissionsMap {
  const modules: Record<string, boolean> = {};
  const subModules: Record<string, Record<string, boolean>> = {};
  const actions: Record<string, Record<string, boolean>> = {};

  for (const mod of CANONICAL_MODULE_REGISTRY) {
    modules[mod.moduleId] = true;
    actions[mod.moduleId] = {};
    for (const act of mod.availableActions) {
      actions[mod.moduleId][act.key] = true;
    }
    if (mod.subModules) {
      subModules[mod.moduleId] = {};
      for (const sub of mod.subModules) {
        subModules[mod.moduleId][sub.key] = true;
      }
    }
  }
  return { modules, subModules, actions };
}

// Full Permission Matrix compatibility helpers
export interface FullPermissionMatrix {
  actions: Record<string, Record<string, boolean>>;
  subModules: Record<string, Record<string, Record<string, boolean>>>;
}

export function buildEmptyFullPermissionMatrix(): FullPermissionMatrix {
  return { actions: {}, subModules: {} };
}

export function buildProductionManagerFullMatrix(): FullPermissionMatrix {
  const actions: Record<string, Record<string, boolean>> = {};
  const subModules: Record<string, Record<string, Record<string, boolean>>> = {};
  for (const mod of CANONICAL_MODULE_REGISTRY) {
    actions[mod.moduleId] = {};
    for (const act of mod.availableActions) {
      actions[mod.moduleId][act.key] = true;
    }
    if (mod.subModules) {
      subModules[mod.moduleId] = {};
      for (const sub of mod.subModules) {
        subModules[mod.moduleId][sub.key] = {};
        for (const sAct of sub.actions) {
          subModules[mod.moduleId][sub.key][sAct] = true;
        }
      }
    }
  }
  return { actions, subModules };
}

export function resolveFullPermissionMatrix(user: UserProfile | null | undefined): FullPermissionMatrix {
  if (!user) {
    return buildEmptyFullPermissionMatrix();
  }
  if (isProductionManager(user)) {
    return buildProductionManagerFullMatrix();
  }
  if (!isGeneralUser(user)) {
    return buildEmptyFullPermissionMatrix();
  }

  const matrix = buildEmptyFullPermissionMatrix();
  for (const mod of CANONICAL_MODULE_REGISTRY) {
    if (mod.moduleId === 'user_management') continue;
    matrix.actions[mod.moduleId] = {};
    for (const act of mod.availableActions) {
      matrix.actions[mod.moduleId][act.key] = evaluatePermission(user, mod.moduleId, act.key).allowed;
    }
    if (mod.subModules) {
      matrix.subModules[mod.moduleId] = {};
      for (const sub of mod.subModules) {
        matrix.subModules[mod.moduleId][sub.key] = {};
        for (const sAct of sub.actions) {
          matrix.subModules[mod.moduleId][sub.key][sAct] = evaluatePermission(
            user,
            mod.moduleId,
            sAct,
            { subModule: sub.key }
          ).allowed;
        }
      }
    }
  }
  return matrix;
}

export function resolveEffectivePermissions(user: UserProfile | null | undefined): Record<string, Record<string, boolean>> {
  const matrix = resolveFullPermissionMatrix(user);
  return matrix.actions;
}

export function sanitizePermissionsForPersistence(rawPermissions: any, role?: string): UserPermissionsMap {
  if (role === 'Production Manager') {
    return {};
  }

  if (!isPlainObject(rawPermissions)) {
    return buildCanonicalGeneralUserV3Permissions('all_off');
  }

  const syntheticUser: UserProfile = {
    userId: '__sanitize__',
    fullName: 'Sanitize',
    email: 'sanitize@local',
    role: 'General User',
    farmScope: 'SELECTED',
    assignedFarmIds: ['__scope__'],
    accountStatus: 'Active',
    createdDate: '',
    permissions: rawPermissions,
  };

  const matrix = resolveFullPermissionMatrix(syntheticUser);
  return fullMatrixToPermissionsMap(matrix);
}

export function fullMatrixToPermissionsMap(matrix: FullPermissionMatrix): UserPermissionsMap {
  const modules: Record<string, boolean> = {};
  const subModules: Record<string, Record<string, Record<string, boolean>>> = {};
  const actions: Record<string, Record<string, boolean>> = {};

  for (const mod of CANONICAL_MODULE_REGISTRY) {
    if (mod.moduleId === 'user_management') continue;

    const modActions: Record<string, boolean> = {};
    const rawModActs = matrix.actions?.[mod.moduleId] || {};

    if (mod.subModules && mod.subModules.length > 0) {
      subModules[mod.moduleId] = {};
      const rawModSubs = matrix.subModules?.[mod.moduleId] || {};
      for (const sub of mod.subModules) {
        subModules[mod.moduleId][sub.key] = {};
        const rawSubActs = rawModSubs[sub.key];
        for (const sAct of sub.actions) {
          const isAllowed = isPlainObject(rawSubActs)
            ? rawSubActs[sAct] === true
            : typeof rawSubActs === 'boolean'
            ? rawSubActs && rawModActs[sAct] === true
            : false;
          subModules[mod.moduleId][sub.key][sAct] = isAllowed;
        }
      }
      for (const act of mod.availableActions) {
        const declaringSubs = mod.subModules.filter((s) => s.actions.includes(act.key));
        if (declaringSubs.length > 0) {
          modActions[act.key] = declaringSubs.some(
            (s) => subModules[mod.moduleId]?.[s.key]?.[act.key] === true
          );
        } else {
          modActions[act.key] = rawModActs[act.key] === true;
        }
      }
    } else {
      for (const act of mod.availableActions) {
        modActions[act.key] = rawModActs[act.key] === true;
      }
    }

    actions[mod.moduleId] = modActions;
    modules[mod.moduleId] = Object.values(modActions).some((v) => v === true);
  }

  return { modules, subModules, actions };
}

export function buildCanonicalGeneralUserV3Permissions(
  mode: 'all_on' | 'all_off' = 'all_on'
): UserPermissionsMap {
  const isOn = mode === 'all_on';
  const modules: Record<string, boolean> = {};
  const subModules: Record<string, Record<string, Record<string, boolean>>> = {};
  const actions: Record<string, Record<string, boolean>> = {};

  for (const mod of CANONICAL_MODULE_REGISTRY) {
    if (mod.moduleId === 'user_management') continue;

    modules[mod.moduleId] = isOn;
    actions[mod.moduleId] = {};
    for (const act of mod.availableActions) {
      actions[mod.moduleId][act.key] = isOn;
    }

    if (mod.subModules && mod.subModules.length > 0) {
      subModules[mod.moduleId] = {};
      for (const sub of mod.subModules) {
        subModules[mod.moduleId][sub.key] = {};
        for (const sAct of sub.actions) {
          subModules[mod.moduleId][sub.key][sAct] = isOn;
        }
      }
    }
  }

  return { modules, subModules, actions };
}

export function hydrateUserPermissionsForEditor(user: UserProfile | null | undefined): UserPermissionsMap {
  if (!user) {
    return buildCanonicalGeneralUserV3Permissions('all_off');
  }
  if (user.role === 'Production Manager') {
    return buildCanonicalGeneralUserV3Permissions('all_on');
  }
  const matrix = resolveFullPermissionMatrix(user);
  return fullMatrixToPermissionsMap(matrix);
}

export interface PermissionSummaryCounts {
  enabledModules: number;
  totalModules: number;
  enabledSubModules: number;
  totalSubModules: number;
  enabledActions: number;
  totalActions: number;
}

export function summarizeV3Permissions(
  rawPermissions: UserPermissionsMap | undefined | null,
  role: SystemRole
): PermissionSummaryCounts {
  const configurableModules = CANONICAL_MODULE_REGISTRY.filter((m) => m.moduleId !== 'user_management');
  let totalSubModules = 0;
  let totalActions = 0;

  for (const mod of configurableModules) {
    if (mod.subModules && mod.subModules.length > 0) {
      totalSubModules += mod.subModules.length;
      for (const sub of mod.subModules) {
        totalActions += sub.actions.length;
      }
    } else {
      totalActions += mod.availableActions.length;
    }
  }

  if (role === 'Production Manager') {
    return {
      enabledModules: CANONICAL_MODULE_REGISTRY.length,
      totalModules: CANONICAL_MODULE_REGISTRY.length,
      enabledSubModules: totalSubModules,
      totalSubModules,
      enabledActions: totalActions + (CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === 'user_management')?.availableActions.length || 0),
      totalActions: totalActions + (CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === 'user_management')?.availableActions.length || 0),
    };
  }

  const normalized = sanitizePermissionsForPersistence(rawPermissions, 'General User');
  let enabledModules = 0;
  let enabledSubModules = 0;
  let enabledActions = 0;

  for (const mod of configurableModules) {
    const modEnabled = normalized.modules?.[mod.moduleId] === true;
    if (modEnabled) enabledModules++;

    if (mod.subModules && mod.subModules.length > 0) {
      for (const sub of mod.subModules) {
        const subMap = normalized.subModules?.[mod.moduleId]?.[sub.key];
        let subHasAny = false;
        if (isPlainObject(subMap)) {
          for (const sAct of sub.actions) {
            if (modEnabled && subMap[sAct] === true) {
              enabledActions++;
              subHasAny = true;
            }
          }
        }
        if (subHasAny) enabledSubModules++;
      }
    } else {
      const actMap = normalized.actions?.[mod.moduleId];
      if (isPlainObject(actMap)) {
        for (const act of mod.availableActions) {
          if (modEnabled && actMap[act.key] === true) {
            enabledActions++;
          }
        }
      }
    }
  }

  return {
    enabledModules,
    totalModules: configurableModules.length,
    enabledSubModules,
    totalSubModules,
    enabledActions,
    totalActions,
  };
}

export function needsPermissionMigration(_rawUser: any): boolean {
  return false;
}

export function migrateUserAuthorizationRecord(rawUser: UserProfile, _actorName?: string): UserProfile {
  return rawUser;
}

export function getDefaultRolePermissions(_role?: string): Record<string, Record<string, boolean>> {
  const full: Record<string, Record<string, boolean>> = {};
  for (const mod of CANONICAL_MODULE_REGISTRY) {
    full[mod.moduleId] = {};
    for (const act of mod.availableActions) {
      full[mod.moduleId][act.key] = true;
    }
  }
  return full;
}

