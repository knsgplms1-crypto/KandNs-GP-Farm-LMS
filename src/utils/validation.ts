export * from './dateUtils';

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export const validateField = (
  value: string | number,
  rules: {
    required?: boolean;
    type?: 'integer' | 'decimal' | 'text';
    min?: number;
    max?: number;
    label: string;
  }
): ValidationResult => {
  const strValue = String(value).trim();

  if (rules.required && strValue === '') {
    return { valid: false, error: `${rules.label} is required.` };
  }

  if (strValue === '') return { valid: true }; // Optional field is empty

  if (rules.type === 'integer') {
    const num = Number(strValue);
    if (isNaN(num) || !Number.isInteger(num)) {
      return { valid: false, error: `${rules.label} must be a whole number.` };
    }
  }

  if (rules.type === 'decimal') {
    if (isNaN(Number(strValue))) {
      return { valid: false, error: `${rules.label} must be a valid number.` };
    }
  }

  const num = Number(strValue);
  if (rules.min !== undefined && num < rules.min) {
    return { valid: false, error: `${rules.label} must be at least ${rules.min}.` };
  }
  if (rules.max !== undefined && num > rules.max) {
    return { valid: false, error: `${rules.label} cannot exceed ${rules.max}.` };
  }

  return { valid: true };
};

export interface ParsedDateResult {
  valid: boolean;
  isoDate: string; // YYYY-MM-DD
  displayDate: string; // DD/MM/YYYY
  raw: string;
}

export const parseFlexibleDate = (raw: any): ParsedDateResult => {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { valid: true, isoDate: '', displayDate: '', raw: '' };
  }

  // Handle JS Date object
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return { valid: false, isoDate: '', displayDate: '', raw: String(raw) };
    const yyyy = raw.getFullYear();
    const mm = String(raw.getMonth() + 1).padStart(2, '0');
    const dd = String(raw.getDate()).padStart(2, '0');
    return { valid: true, isoDate: `${yyyy}-${mm}-${dd}`, displayDate: `${dd}/${mm}/${yyyy}`, raw: `${dd}/${mm}/${yyyy}` };
  }

  const str = String(raw).trim();

  // Handle Excel numeric date serials (e.g. 45931)
  if (typeof raw === 'number' || (/^\d{4,6}$/.test(str) && !isNaN(Number(str)))) {
    const num = Number(str);
    // Excel epoch 1899-12-30 (accounting for 1900 leap year bug)
    const excelEpochMs = Date.UTC(1899, 11, 30);
    const dateMs = excelEpochMs + Math.round(num * 86400000);
    const d = new Date(dateMs);
    if (!isNaN(d.getTime())) {
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      if (yyyy >= 1900 && yyyy <= 2100) {
        return { valid: true, isoDate: `${yyyy}-${mm}-${dd}`, displayDate: `${dd}/${mm}/${yyyy}`, raw: str };
      }
    }
  }

  // Match DD/MM/YYYY or DD-MM-YYYY
  const ddmmyyyyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (ddmmyyyyMatch) {
    const day = parseInt(ddmmyyyyMatch[1], 10);
    const month = parseInt(ddmmyyyyMatch[2], 10);
    const year = parseInt(ddmmyyyyMatch[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
      const testDate = new Date(year, month - 1, day);
      if (testDate.getFullYear() === year && testDate.getMonth() === month - 1 && testDate.getDate() === day) {
        const yyyy = String(year);
        const mm = String(month).padStart(2, '0');
        const dd = String(day).padStart(2, '0');
        return { valid: true, isoDate: `${yyyy}-${mm}-${dd}`, displayDate: `${dd}/${mm}/${yyyy}`, raw: str };
      }
    }
    return { valid: false, isoDate: '', displayDate: '', raw: str };
  }

  // Match YYYY-MM-DD or YYYY/MM/DD
  const yyyymmddMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (yyyymmddMatch) {
    const year = parseInt(yyyymmddMatch[1], 10);
    const month = parseInt(yyyymmddMatch[2], 10);
    const day = parseInt(yyyymmddMatch[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 && year <= 2100) {
      const testDate = new Date(year, month - 1, day);
      if (testDate.getFullYear() === year && testDate.getMonth() === month - 1 && testDate.getDate() === day) {
        const yyyy = String(year);
        const mm = String(month).padStart(2, '0');
        const dd = String(day).padStart(2, '0');
        return { valid: true, isoDate: `${yyyy}-${mm}-${dd}`, displayDate: `${dd}/${mm}/${yyyy}`, raw: str };
      }
    }
    return { valid: false, isoDate: '', displayDate: '', raw: str };
  }

  // Fallback check standard date parsing
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    if (yyyy >= 1900 && yyyy <= 2100) {
      return { valid: true, isoDate: `${yyyy}-${mm}-${dd}`, displayDate: `${dd}/${mm}/${yyyy}`, raw: str };
    }
  }

  return { valid: false, isoDate: '', displayDate: '', raw: str };
};

/**
 * Helper to retrieve the authoritative Maximum Quota for any Leave Type.
 * Dynamically reads the LeaveType configuration object without hardcoding names.
 */
export const getLeaveTypeMaxQuota = (lt: {
  quotaType?: 'Standard' | 'Unlimited';
  maximumQuota?: number;
  totalQuota?: number;
  defaultQuota?: number;
}): { isUnlimited: boolean; maxQuota: number } => {
  const isUnlimited = lt.quotaType === 'Unlimited';
  if (isUnlimited) {
    return { isUnlimited: true, maxQuota: Infinity };
  }
  const maxQuota =
    lt.maximumQuota !== undefined && lt.maximumQuota !== null
      ? Number(lt.maximumQuota)
      : lt.totalQuota !== undefined && lt.totalQuota !== null
      ? Number(lt.totalQuota)
      : Number(lt.defaultQuota || 0);
  return { isUnlimited: false, maxQuota: isNaN(maxQuota) ? 0 : maxQuota };
};

/**
 * Validates a single assigned employee leave quota against a Leave Type's configuration.
 *
 * Rules:
 * - Empty string, undefined, or null is treated as 0 (valid).
 * - Negative values are rejected.
 * - Non-integer values are rejected.
 * - If quotaType is Unlimited: any non-negative integer is accepted (no numeric max limit).
 * - If quotaType is Standard: 0 <= Assigned Quota <= Maximum Quota.
 * - If usedDays is provided: Assigned Quota cannot be less than usedDays.
 */
export const validateAssignedLeaveQuota = (
  value: string | number | undefined | null,
  leaveType: {
    leaveTypeId?: string;
    leaveTypeName: string;
    quotaType?: 'Standard' | 'Unlimited';
    maximumQuota?: number;
    totalQuota?: number;
    defaultQuota?: number;
  },
  usedDays?: number
): ValidationResult => {
  // Empty, null, or undefined is treated as 0
  if (value === undefined || value === null || String(value).trim() === '') {
    if (usedDays !== undefined && usedDays > 0) {
      return {
        valid: false,
        error: `New quota for ${leaveType.leaveTypeName} (0) cannot be less than used leave (${usedDays}).`,
      };
    }
    return { valid: true };
  }

  const str = String(value).trim();
  const num = Number(str);

  if (isNaN(num) || !Number.isInteger(num)) {
    return {
      valid: false,
      error: `Assigned quota for ${leaveType.leaveTypeName} must be a whole number.`,
    };
  }

  if (num < 0) {
    return {
      valid: false,
      error: `Assigned quota cannot be negative for ${leaveType.leaveTypeName}.`,
    };
  }

  if (usedDays !== undefined && num < usedDays && leaveType.quotaType !== 'Unlimited') {
    return {
      valid: false,
      error: `New quota for ${leaveType.leaveTypeName} (${num}) cannot be less than used leave (${usedDays}).`,
    };
  }

  const { isUnlimited, maxQuota } = getLeaveTypeMaxQuota(leaveType);

  if (!isUnlimited && num > maxQuota) {
    return {
      valid: false,
      error: `Assigned quota cannot exceed the maximum quota of ${maxQuota} for ${leaveType.leaveTypeName}.`,
    };
  }

  return { valid: true };
};

export interface BatchQuotaValidationResult {
  valid: boolean;
  error?: string;
  errors: string[];
  invalidFieldIds: string[];
}

/**
 * Centralized batch validator for employee leave quotas.
 * Every part of the application that creates, edits, imports, or changes employee leave quotas
 * must use this centralized validation logic.
 */
export const validateBatchLeaveQuotas = (
  quotas: { [ltId: string]: number | string | undefined | null },
  leaveTypes: Array<{
    leaveTypeId: string;
    leaveTypeName: string;
    quotaType?: 'Standard' | 'Unlimited';
    maximumQuota?: number;
    totalQuota?: number;
    defaultQuota?: number;
  }>,
  balances?: Array<{
    leaveTypeId: string;
    used?: number;
    totalQuota?: number;
  }>
): BatchQuotaValidationResult => {
  const errors: string[] = [];
  const invalidFieldIds: string[] = [];

  for (const lt of leaveTypes) {
    const rawVal = quotas[lt.leaveTypeId];
    const bal = balances?.find((b) => b.leaveTypeId === lt.leaveTypeId);
    const usedDays = bal?.used || 0;

    const res = validateAssignedLeaveQuota(rawVal, lt, usedDays);
    if (!res.valid) {
      errors.push(res.error!);
      invalidFieldIds.push(lt.leaveTypeId);
    }
  }

  return {
    valid: errors.length === 0,
    error: errors.length > 0 ? errors[0] : undefined,
    errors,
    invalidFieldIds,
  };
};

/**
 * Legacy wrapper preserved for backward compatibility.
 */
export const validateLeaveQuota = (
  value: string | number,
  leaveTypeName: string,
  maxAllowed: number,
  quotaType: 'Standard' | 'Unlimited'
): ValidationResult => {
  return validateAssignedLeaveQuota(value, {
    leaveTypeName,
    quotaType,
    maximumQuota: maxAllowed,
  });
};

export interface EmployeeInputData {
  registrationType?: string;
  employeeId: string;
  employeeName: string;
  fatherName?: string;
  designation: string;
  farm: string;
  joiningDate: string;
  dateOfBirth?: string;
  lastTransferDate?: string;
  cnicNumber?: string;
  cnicExpiryDate?: string;
  location?: string;
  mobileNumber?: string;
  province?: string;
  district?: string;
  cityArea?: string;
}

export interface EmployeeValidationResult {
  valid: boolean;
  error?: string;
  errors: string[];
}

export const validateEmployeeData = (
  data: EmployeeInputData,
  existingEmployees: { employeeId: string }[],
  validDesignations: { designationName: string; designationId?: string }[],
  validFarms: { farmId: string; farmName?: string }[]
): EmployeeValidationResult => {
  const errors: string[] = [];

  // 1. Employee Registration Type (Required, must be 'New Employee' or 'Already in Service')
  const regType = (data.registrationType || '').trim();
  if (!regType) {
    errors.push('Employee Registration Type is required.');
  } else if (regType !== 'New Employee' && regType !== 'Already in Service') {
    errors.push('Employee Registration Type must be "New Employee" or "Already in Service".');
  }

  // 2. Employee ID (Required, unique)
  const empId = (data.employeeId || '').trim();
  if (!empId) {
    errors.push('Employee ID is required.');
  } else {
    const isDup = existingEmployees.some((e) => e.employeeId.toLowerCase() === empId.toLowerCase());
    if (isDup) {
      errors.push('Employee ID already exists. Please enter a unique Employee ID.');
    }
  }

  // 3. Employee Name (Required)
  const empName = (data.employeeName || '').trim();
  if (!empName) {
    errors.push('Employee Name is required.');
  }

  // 4. Designation (Required, must match existing designation list)
  const desig = (data.designation || '').trim();
  if (!desig) {
    errors.push('Designation is required.');
  } else if (
    validDesignations.length > 0 &&
    !validDesignations.some(
      (d) =>
        d.designationName.toLowerCase() === desig.toLowerCase() ||
        (d.designationId && d.designationId.toLowerCase() === desig.toLowerCase())
    )
  ) {
    errors.push(`Invalid designation "${desig}". Must match an existing Designation.`);
  }

  // 5. Farm (Required, must match existing farm list)
  const farm = (data.farm || '').trim();
  if (!farm) {
    errors.push('Farm is required.');
  } else if (
    validFarms.length > 0 &&
    !validFarms.some(
      (f) =>
        f.farmId.toLowerCase() === farm.toLowerCase() ||
        (f.farmName && f.farmName.toLowerCase() === farm.toLowerCase())
    )
  ) {
    errors.push(`Invalid farm "${farm}". Must match an existing Farm ID or Name.`);
  }

  // 6. Joining Date (Required, valid date)
  const joinDate = (data.joiningDate || '').trim();
  if (!joinDate) {
    errors.push('Joining Date is required.');
  } else {
    const pDate = parseFlexibleDate(joinDate);
    if (!pDate.valid || !pDate.isoDate) {
      errors.push(`Invalid Joining Date "${joinDate}". Expected format: DD/MM/YYYY or YYYY-MM-DD.`);
    }
  }

  // 7. Date of Birth (Optional, validate date if provided)
  const dob = (data.dateOfBirth || '').trim();
  if (dob) {
    const pDate = parseFlexibleDate(dob);
    if (!pDate.valid || !pDate.isoDate) {
      errors.push(`Invalid Date of Birth "${dob}". Expected format: DD/MM/YYYY or YYYY-MM-DD.`);
    }
  }

  // 8. Last Transfer Date (Conditional on registrationType)
  const tfDate = (data.lastTransferDate || '').trim();
  if (regType === 'New Employee') {
    if (tfDate) {
      errors.push('Last Transfer Date must be empty when Employee Registration Type is "New Employee".');
    }
  } else if (regType === 'Already in Service') {
    if (tfDate) {
      const pDate = parseFlexibleDate(tfDate);
      if (!pDate.valid || !pDate.isoDate) {
        errors.push(`Invalid Last Transfer Date "${tfDate}". Expected format: DD/MM/YYYY or YYYY-MM-DD.`);
      }
    }
  }

  // 9. CNIC Number (Optional - no restrictions, blank allowed)
  // 10. CNIC Expiry Date (Optional - validate date if provided)
  const cnicExp = (data.cnicExpiryDate || '').trim();
  if (cnicExp) {
    const pDate = parseFlexibleDate(cnicExp);
    if (!pDate.valid || !pDate.isoDate) {
      errors.push(`Invalid CNIC Expiry Date "${cnicExp}". Expected format: DD/MM/YYYY or YYYY-MM-DD.`);
    }
  }
  // 11. Location (Optional - no restrictions, blank allowed)
  // 12. Mobile Number (Optional - no restrictions, blank allowed)

  return {
    valid: errors.length === 0,
    error: errors.length > 0 ? errors[0] : undefined,
    errors,
  };
};

