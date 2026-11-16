import {
  UserProfile,
  SystemRole,
  UserPermissionsMap,
  GranularModulePermission,
  PermissionEvaluationResult,
} from '../types';

/**
 * System Module Definition interface for dynamic UI rendering and registration.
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

export interface FullPermissionMatrix {
  actions: Record<string, Record<string, boolean>>;
  subModules: Record<string, Record<string, Record<string, boolean>>>;
}

/**
 * Authoritative Canonical Registry of All Modules, Submodules & Granular Actions.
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

const VALID_SYSTEM_ROLES = new Set<SystemRole>([
  'Production Manager',
  'Administrator',
  'Farm Manager',
  'Office Clerk',
]);

/**
 * Constructs a flat Default Deny matrix (all module actions set strictly to false).
 */
export function buildEmptyPermissionMatrix(): Record<string, Record<string, boolean>> {
  const empty: Record<string, Record<string, boolean>> = {};
  for (const mod of CANONICAL_MODULE_REGISTRY) {
    empty[mod.moduleId] = {};
    for (const act of mod.availableActions) {
      empty[mod.moduleId][act.key] = false;
    }
    if (mod.subModules) {
      for (const sub of mod.subModules) {
        for (const sAct of sub.actions) {
          if (!(sAct in empty[mod.moduleId])) {
            empty[mod.moduleId][sAct] = false;
          }
        }
      }
    }
  }
  return empty;
}

/**
 * Constructs a full Default Deny matrix including both module-level actions and submodule maps.
 */
export function buildEmptyFullPermissionMatrix(): FullPermissionMatrix {
  const actions: Record<string, Record<string, boolean>> = {};
  const subModules: Record<string, Record<string, Record<string, boolean>>> = {};

  for (const mod of CANONICAL_MODULE_REGISTRY) {
    actions[mod.moduleId] = {};
    for (const act of mod.availableActions) {
      actions[mod.moduleId][act.key] = false;
    }
    if (mod.subModules) {
      subModules[mod.moduleId] = {};
      for (const sub of mod.subModules) {
        subModules[mod.moduleId][sub.key] = {};
        for (const sAct of sub.actions) {
          subModules[mod.moduleId][sub.key][sAct] = false;
        }
      }
    }
  }

  return { actions, subModules };
}

/**
 * Constructs a full-grant matrix exclusively for active Production Managers.
 */
export function buildProductionManagerFullPermissions(): Record<string, Record<string, boolean>> {
  const full: Record<string, Record<string, boolean>> = {};
  for (const mod of CANONICAL_MODULE_REGISTRY) {
    full[mod.moduleId] = {};
    for (const act of mod.availableActions) {
      full[mod.moduleId][act.key] = true;
    }
    if (mod.subModules) {
      for (const sub of mod.subModules) {
        for (const sAct of sub.actions) {
          full[mod.moduleId][sAct] = true;
        }
      }
    }
  }
  return full;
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

/**
 * Administrator default baseline under strict DEFAULT DENY + EXPLICIT GRANT.
 * No operational or administrative permissions are implicitly enabled.
 */
export function buildDefaultAdministratorPermissions(): Record<string, Record<string, boolean>> {
  return buildEmptyPermissionMatrix();
}

/**
 * Default Baseline Permission Templates for System Roles.
 * Strict Default Deny policy: all non-Production Manager roles start with every action false.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<SystemRole, Record<string, Record<string, boolean>>> = {
  'Production Manager': buildProductionManagerFullPermissions(),
  'Administrator': buildEmptyPermissionMatrix(),
  'Farm Manager': buildEmptyPermissionMatrix(),
  'Office Clerk': buildEmptyPermissionMatrix(),
};

/**
 * Returns default baseline permissions for a given role.
 */
export function getDefaultRolePermissions(role: SystemRole): Record<string, Record<string, boolean>> {
  if (role === 'Production Manager') {
    return buildProductionManagerFullPermissions();
  }
  return buildEmptyPermissionMatrix();
}

/**
 * Resolves both module-level action flags and submodule-level flags under strict DEFAULT DENY.
 * Any missing, undefined, null, non-boolean, malformed, or unknown key evaluates to `false`.
 */
export function resolveFullPermissionMatrix(
  user: UserProfile | null | undefined
): FullPermissionMatrix {
  if (!user || !VALID_SYSTEM_ROLES.has(user.role)) {
    return buildEmptyFullPermissionMatrix();
  }

  const status = user.accountStatus || user.status || 'Active';
  if (status === 'Inactive') {
    return buildEmptyFullPermissionMatrix();
  }

  if (user.role === 'Production Manager') {
    return buildProductionManagerFullMatrix();
  }

  const matrix = buildEmptyFullPermissionMatrix();
  const rawPerms = user.permissions;

  if (!rawPerms || typeof rawPerms !== 'object' || Array.isArray(rawPerms)) {
    return matrix;
  }

  for (const mod of CANONICAL_MODULE_REGISTRY) {
    // Hard invariant: User Management is strictly exclusive to Production Manager
    if (mod.moduleId === 'user_management') {
      continue;
    }

    const rawMod = (rawPerms as Record<string, any>)[mod.moduleId];
    if (!rawMod || typeof rawMod !== 'object' || Array.isArray(rawMod)) {
      continue;
    }

    const rawActionsObj: Record<string, unknown> =
      'actions' in rawMod &&
      rawMod.actions &&
      typeof rawMod.actions === 'object' &&
      !Array.isArray(rawMod.actions)
        ? rawMod.actions
        : rawMod;

    const rawSubModulesObj: Record<string, unknown> | null =
      'subModules' in rawMod &&
      rawMod.subModules &&
      typeof rawMod.subModules === 'object' &&
      !Array.isArray(rawMod.subModules)
        ? rawMod.subModules
        : null;

    if (mod.subModules && mod.subModules.length > 0) {
      if (rawSubModulesObj) {
        // Explicit v2 submodule map is authoritative
        for (const sub of mod.subModules) {
          const rawSub = rawSubModulesObj[sub.key];
          if (!rawSub || typeof rawSub !== 'object' || Array.isArray(rawSub)) {
            continue;
          }
          for (const sAct of sub.actions) {
            matrix.subModules[mod.moduleId][sub.key][sAct] =
              (rawSub as Record<string, unknown>)[sAct] === true;
          }
        }

        // Roll up module-level action flags across submodules
        for (const act of mod.availableActions) {
          const declaringSubModules = mod.subModules.filter((s) => s.actions.includes(act.key));
          if (declaringSubModules.length > 0) {
            matrix.actions[mod.moduleId][act.key] = declaringSubModules.some(
              (s) => matrix.subModules[mod.moduleId][s.key][act.key] === true
            );
          } else {
            matrix.actions[mod.moduleId][act.key] = rawActionsObj[act.key] === true;
          }
        }
      } else {
        // Shorthand / legacy flat map (no subModules key): ONLY explicitly `=== true` actions apply
        for (const act of mod.availableActions) {
          matrix.actions[mod.moduleId][act.key] = rawActionsObj[act.key] === true;
        }
        for (const sub of mod.subModules) {
          for (const sAct of sub.actions) {
            matrix.subModules[mod.moduleId][sub.key][sAct] = rawActionsObj[sAct] === true;
          }
        }
      }
    } else {
      for (const act of mod.availableActions) {
        matrix.actions[mod.moduleId][act.key] = rawActionsObj[act.key] === true;
      }
    }
  }

  return matrix;
}

/**
 * Resolves effective module-level action permissions under strict DEFAULT DENY.
 */
export function resolveEffectivePermissions(
  user: UserProfile | null | undefined
): Record<string, Record<string, boolean>> {
  return resolveFullPermissionMatrix(user).actions;
}

/**
 * Normalizes and sanitizes any permission payload into strict boolean v2 `{ actions, subModules? }` format.
 * Any missing, undefined, null, non-boolean, or unknown flags are rejected / set to false.
 */
export function sanitizePermissionsForPersistence(
  rawPermissions: unknown,
  role: SystemRole
): UserPermissionsMap {
  if (role === 'Production Manager') {
    const pm = buildProductionManagerFullMatrix();
    const out: UserPermissionsMap = {};
    for (const mod of CANONICAL_MODULE_REGISTRY) {
      out[mod.moduleId] = mod.subModules
        ? { actions: { ...pm.actions[mod.moduleId] }, subModules: { ...pm.subModules[mod.moduleId] } }
        : { actions: { ...pm.actions[mod.moduleId] } };
    }
    return out;
  }

  const pseudoUser: UserProfile = {
    userId: 'sanitize-temp',
    fullName: 'Sanitize',
    email: '',
    role,
    assignedFarmId: '',
    accountStatus: 'Active',
    createdDate: '',
    permissions:
      rawPermissions && typeof rawPermissions === 'object' && !Array.isArray(rawPermissions)
        ? (rawPermissions as UserPermissionsMap)
        : undefined,
  };

  const resolved = resolveFullPermissionMatrix(pseudoUser);
  const sanitized: UserPermissionsMap = {};

  for (const mod of CANONICAL_MODULE_REGISTRY) {
    if (mod.subModules) {
      const subCopy: Record<string, Record<string, boolean>> = {};
      for (const sub of mod.subModules) {
        subCopy[sub.key] = { ...resolved.subModules[mod.moduleId][sub.key] };
      }
      sanitized[mod.moduleId] = {
        actions: { ...resolved.actions[mod.moduleId] },
        subModules: subCopy,
      };
    } else {
      sanitized[mod.moduleId] = {
        actions: { ...resolved.actions[mod.moduleId] },
      };
    }
  }

  return sanitized;
}

/**
 * Evaluates permission with structured denial reason diagnostics.
 */
export function evaluatePermission(
  user: UserProfile | null | undefined,
  module: string,
  action: string,
  context?: { farmId?: string | null; subModule?: string | null }
): PermissionEvaluationResult {
  if (!user) {
    return { allowed: false, reason: 'UNAUTHENTICATED', detail: 'No active user profile.' };
  }

  const status = user.accountStatus || user.status;
  if (status === 'Inactive') {
    return { allowed: false, reason: 'INACTIVE_ACCOUNT', detail: 'Account is Inactive.' };
  }

  if (!VALID_SYSTEM_ROLES.has(user.role)) {
    return { allowed: false, reason: 'INVALID_ROLE', detail: `Unknown role "${String(user.role)}".` };
  }

  if (module === 'user_management') {
    if (user.role === 'Production Manager') {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'PM_EXCLUSIVE',
      detail: 'User Management is exclusively restricted to Production Manager.',
    };
  }

  if (user.role === 'Production Manager') {
    const modDef = CANONICAL_MODULE_REGISTRY.find((m) => m.moduleId === module);
    if (!modDef) {
      return { allowed: false, reason: 'MODULE_DENIED', detail: `Unknown module "${module}".` };
    }
    if (context?.subModule) {
      const subDef = modDef.subModules?.find((s) => s.key === context.subModule);
      if (!subDef) {
        return {
          allowed: false,
          reason: 'SUBMODULE_DENIED',
          detail: `Unknown submodule "${context.subModule}".`,
        };
      }
      if (!subDef.actions.includes(action)) {
        return {
          allowed: false,
          reason: 'ACTION_DENIED',
          detail: `Unknown action "${action}" in submodule "${context.subModule}".`,
        };
      }
    } else if (!modDef.availableActions.some((a) => a.key === action)) {
      return {
        allowed: false,
        reason: 'ACTION_DENIED',
        detail: `Unknown action "${action}" in module "${module}".`,
      };
    }
    return { allowed: true };
  }

  // Farm scope is evaluated independently from module grants
  if (context?.farmId) {
    if (!canAccessFarm(user, context.farmId)) {
      return {
        allowed: false,
        reason: 'FARM_SCOPE_DENIED',
        detail: `Farm "${context.farmId}" is outside authorized farm scope.`,
      };
    }
  }

  const matrix = resolveFullPermissionMatrix(user);

  if (context?.subModule) {
    const modSubs = matrix.subModules[module];
    if (!modSubs || !modSubs[context.subModule]) {
      return {
        allowed: false,
        reason: 'SUBMODULE_DENIED',
        detail: `Submodule "${module}.${context.subModule}" is not granted.`,
      };
    }
    if (modSubs[context.subModule][action] === true) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'SUBMODULE_DENIED',
      detail: `Submodule action "${module}.${context.subModule}.${action}" is denied.`,
    };
  }

  const modActions = matrix.actions[module];
  if (!modActions) {
    return { allowed: false, reason: 'MODULE_DENIED', detail: `Module "${module}" is denied.` };
  }

  if (modActions[action] === true) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'ACTION_DENIED',
    detail: `Action "${module}.${action}" is denied.`,
  };
}

/**
 * Centralized Canonical Permission Checking Helper (strict Default Deny).
 */
export function hasPermission(
  user: UserProfile | null | undefined,
  module: string,
  action: string,
  context?: { farmId?: string | null; subModule?: string | null }
): boolean {
  return evaluatePermission(user, module, action, context).allowed;
}

/**
 * Granular Submodule Permission Checking Helper (strict Default Deny).
 */
export function hasSubModulePermission(
  user: UserProfile | null | undefined,
  module: string,
  subModule: string,
  action: string,
  context?: { farmId?: string | null }
): boolean {
  return evaluatePermission(user, module, action, {
    farmId: context?.farmId,
    subModule,
  }).allowed;
}

/**
 * Checks whether a user has at least one explicitly enabled action (or submodule action) in a module.
 */
export function hasAnyModulePermission(
  user: UserProfile | null | undefined,
  module: string
): boolean {
  if (!user || !VALID_SYSTEM_ROLES.has(user.role)) return false;

  const status = user.accountStatus || user.status;
  if (status === 'Inactive') {
    return false;
  }

  if (module === 'user_management') {
    return user.role === 'Production Manager';
  }

  const matrix = resolveFullPermissionMatrix(user);
  const modActions = matrix.actions[module];
  if (modActions && Object.values(modActions).some((allowed) => allowed === true)) {
    return true;
  }

  const modSubs = matrix.subModules[module];
  if (modSubs) {
    return Object.values(modSubs).some((subActions) =>
      Object.values(subActions).some((allowed) => allowed === true)
    );
  }

  return false;
}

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
 * - Farm Manager and Office Clerk NEVER have All Farms access even if fields are empty or tampered.
 */
export function hasAllFarmsAccess(user: UserProfile | null | undefined): boolean {
  if (!user || !VALID_SYSTEM_ROLES.has(user.role)) return false;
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
    return cleanAssignedIds.length === 0 || isExplicitAllFarmsToken(assignedPrimary) || assignedPrimary === '';
  }

  const hasExplicitAllToken =
    isExplicitAllFarmsToken(assignedPrimary) ||
    (Array.isArray(user.assignedFarmIds) && user.assignedFarmIds.some((f) => isExplicitAllFarmsToken(f)));

  if (hasExplicitAllToken && cleanAssignedIds.length === 0) {
    return true;
  }

  return assignedPrimary === '' && cleanAssignedIds.length === 0;
}

/**
 * Normalizes a requested active farm selection against the user's actual farm scope.
 * Prevents tampered UI or stale local state from pointing to an unauthorized farm.
 */
export function normalizeSelectedFarmId(
  user: UserProfile | null | undefined,
  candidateFarmId?: string | null
): string {
  if (!user) return '';
  const candidate = (candidateFarmId || '').trim();

  if (hasAllFarmsAccess(user)) {
    if (!candidate || isExplicitAllFarmsToken(candidate)) {
      return 'ALL';
    }
    return candidate;
  }

  const assigned = getUserAssignedFarmIds(user);
  if (assigned.length === 0) {
    return '';
  }

  if (assigned.length === 1) {
    return assigned[0];
  }

  if (candidate && isExplicitAllFarmsToken(candidate)) {
    return 'ALL_ASSIGNED';
  }

  const matched = assigned.find((id) => id.toLowerCase() === candidate.toLowerCase());
  return matched || assigned[0];
}

/**
 * Resolves the effective farm IDs in play for the user's current active farm selection.
 * Returns `'ALL'` only for Company-Wide users viewing All Farms.
 */
export function getEffectiveFarmScopeIds(
  user: UserProfile | null | undefined,
  selectedFarmId?: string | null
): 'ALL' | string[] {
  if (!user || !VALID_SYSTEM_ROLES.has(user.role)) return [];
  const status = user.accountStatus || user.status;
  if (status === 'Inactive') return [];

  const candidate = (selectedFarmId || '').trim();

  if (hasAllFarmsAccess(user)) {
    if (!candidate || isExplicitAllFarmsToken(candidate)) {
      return 'ALL';
    }
    return [candidate];
  }

  const assigned = getUserAssignedFarmIds(user);
  if (assigned.length === 0) {
    return [];
  }

  if (!candidate || candidate === 'ALL_ASSIGNED' || isExplicitAllFarmsToken(candidate)) {
    // Multi-farm users viewing "All Assigned Farms" or default initial load
    return assigned;
  }

  const matched = assigned.find((id) => id.toLowerCase() === candidate.toLowerCase());
  if (!matched) {
    // Candidate farm is outside user's assigned list -> fail closed
    return [];
  }
  return [matched];
}

/**
 * Checks whether a target farmId belongs to both the user's authorized scope AND the active farm selection.
 */
export function isInActiveFarmScope(
  user: UserProfile | null | undefined,
  selectedFarmId: string | null | undefined,
  targetFarmId: string | null | undefined
): boolean {
  const cleanTarget = (targetFarmId || '').trim();
  if (!cleanTarget || isExplicitAllFarmsToken(cleanTarget)) {
    return hasAllFarmsAccess(user) && (!selectedFarmId || isExplicitAllFarmsToken(selectedFarmId));
  }

  if (!canAccessFarm(user, cleanTarget)) {
    return false;
  }

  const effectiveScope = getEffectiveFarmScopeIds(user, selectedFarmId);
  if (effectiveScope === 'ALL') {
    return true;
  }

  return effectiveScope.some((id) => id.toLowerCase() === cleanTarget.toLowerCase());
}

/**
 * Filters arbitrary domain records by both authorized farm scope AND currently active farm selection.
 */
export function filterByActiveFarmScope<T>(
  items: T[],
  user: UserProfile | null | undefined,
  selectedFarmId: string | null | undefined,
  getFarmId: (item: T) => string | null | undefined
): T[] {
  if (!user || !Array.isArray(items)) return [];
  const effectiveScope = getEffectiveFarmScopeIds(user, selectedFarmId);
  if (effectiveScope === 'ALL') return items;
  if (effectiveScope.length === 0) return [];
  const allowedLower = new Set(effectiveScope.map((id) => id.toLowerCase()));
  return items.filter((item) => {
    const fId = (getFarmId(item) || '').trim().toLowerCase();
    return fId !== '' && allowedLower.has(fId);
  });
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
 */
export function canAccessFarm(
  user: UserProfile | null | undefined,
  farmId?: string | null
): boolean {
  if (!user || !VALID_SYSTEM_ROLES.has(user.role)) return false;

  const status = user.accountStatus || user.status;
  if (status === 'Inactive') return false;

  if (hasAllFarmsAccess(user)) {
    return true;
  }

  const cleanTarget = (farmId || '').trim();
  if (!cleanTarget || isExplicitAllFarmsToken(cleanTarget)) {
    return false;
  }

  const assignedIds = getUserAssignedFarmIds(user);
  return assignedIds.some((f) => f.toLowerCase() === cleanTarget.toLowerCase());
}

/**
 * Calculates the number of currently active Production Managers across the user list.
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
 */
export function isFirstProductionManagerNeeded(users: UserProfile[]): boolean {
  return getActiveProductionManagersCount(users) === 0;
}

/**
 * Validates whether an administrative user action (deactivation, deletion, role change)
 * is safe against the "Last Remaining Production Manager" invariant.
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

/**
 * Determines whether a stored user document still needs v2 authorization normalization.
 */
export function needsPermissionMigration(rawUser: Partial<UserProfile> | null | undefined): boolean {
  if (!rawUser) return false;
  if (rawUser.permissionVersion !== 2) return true;
  if (!rawUser.permissions || typeof rawUser.permissions !== 'object') return true;
  if (rawUser.role === 'Farm Manager' || rawUser.role === 'Office Clerk') {
    if (rawUser.farmScope !== 'SELECTED') return true;
  }
  return false;
}

/**
 * Idempotent, non-destructive migrator that converts an existing UserProfile record to
 * Authorization Schema v2 (Strict Default Deny + Explicit Submodules + Strict Farm Scope)
 * while preserving UID, email, loginId, fullName, role, and historical metadata.
 */
export function migrateUserAuthorizationRecord(
  rawUser: UserProfile,
  actorName = 'System Migration v2'
): UserProfile {
  const role: SystemRole = VALID_SYSTEM_ROLES.has(rawUser.role) ? rawUser.role : 'Office Clerk';
  const cleanAssignedIds = getUserAssignedFarmIds(rawUser);

  let farmScope: 'ALL' | 'SELECTED' = 'SELECTED';
  let assignedFarmId = cleanAssignedIds[0] || '';
  let assignedFarmIds = [...cleanAssignedIds];
  let farmName = rawUser.farmName || '';

  if (role === 'Production Manager') {
    farmScope = 'ALL';
    assignedFarmId = 'ALL';
    assignedFarmIds = [];
    farmName = 'All G.P. Farms';
  } else if (role === 'Administrator') {
    const explicitlySelected =
      rawUser.farmScope === 'SELECTED' || cleanAssignedIds.length > 0;
    if (explicitlySelected) {
      farmScope = 'SELECTED';
      assignedFarmId = cleanAssignedIds[0] || '';
      assignedFarmIds = [...cleanAssignedIds];
    } else {
      farmScope = 'ALL';
      assignedFarmId = 'ALL';
      assignedFarmIds = [];
      farmName = 'All G.P. Farms';
    }
  } else {
    // Farm Manager and Office Clerk are ALWAYS SELECTED scope
    farmScope = 'SELECTED';
    assignedFarmId = cleanAssignedIds[0] || '';
    assignedFarmIds = [...cleanAssignedIds];
    if (isExplicitAllFarmsToken(farmName)) {
      farmName = assignedFarmId;
    }
  }

  const normalizedPermissions = sanitizePermissionsForPersistence(rawUser.permissions, role);
  const now = new Date().toISOString();

  return {
    ...rawUser,
    role,
    farmScope,
    assignedFarmId,
    assignedFarmIds,
    farmId: assignedFarmId,
    farmName,
    permissions: normalizedPermissions,
    permissionVersion: 2,
    permissionUpdatedAt: rawUser.permissionUpdatedAt || now,
    permissionUpdatedBy: rawUser.permissionUpdatedBy || actorName,
    lastUpdated: now,
  };
}
