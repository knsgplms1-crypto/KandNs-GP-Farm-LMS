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

export const validateLeaveQuota = (
  value: string | number,
  leaveTypeName: string,
  maxAllowed: number,
  quotaType: 'Standard' | 'Unlimited'
): ValidationResult => {
  if (quotaType === 'Unlimited') return { valid: true };
  
  return validateField(value, {
    required: true,
    type: 'integer',
    min: 0,
    max: maxAllowed,
    label: `${leaveTypeName} quota`
  });
};

export interface EmployeeInputData {
  registrationType?: string;
  employeeId: string;
  employeeName: string;
  designation: string;
  farm: string;
  joiningDate: string;
  dateOfBirth?: string;
  dailyWagesHireDate?: string;
  lastTransferDate?: string;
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

  // 8. Daily Wages Hire Date (Optional, validate date if provided)
  const dwDate = (data.dailyWagesHireDate || '').trim();
  if (dwDate) {
    const pDate = parseFlexibleDate(dwDate);
    if (!pDate.valid || !pDate.isoDate) {
      errors.push(`Invalid Daily Wages Hire Date "${dwDate}". Expected format: DD/MM/YYYY or YYYY-MM-DD.`);
    }
  }

  // 9. Last Transfer Date (Conditional on registrationType)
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

  // 10. Province (Optional - blank allowed)
  // 11. District (Optional - blank allowed)
  // 12. City / Area (Optional - blank allowed)

  return {
    valid: errors.length === 0,
    error: errors.length > 0 ? errors[0] : undefined,
    errors,
  };
};

