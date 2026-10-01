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
