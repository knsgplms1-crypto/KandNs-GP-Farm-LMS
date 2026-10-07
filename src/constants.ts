import { LeaveType, Designation, WebsiteSystemSettings } from './types';

export const AUTHORITATIVE_DESIGNATIONS: string[] = [
  'Artificial Insemination Supervisor',
  'Artificial Inseminator',
  'Assistant Farm Manager',
  'Bio Man',
  'Cook',
  'Driver',
  'Electrician',
  'Egg Room Attendant',
  'Egg Room Supervisor',
  'Farm Manager',
  'Farm Officer',
  'Flock Man',
  'Foreman',
  'Gardener',
  'Imam',
  'Laundryman',
  'Loader',
  'Office Boy',
  'Office Clerk',
  'Poultry Attendant',
  'Security Guard',
  'Security Incharge',
  'Security Supervisor',
  'Senior Supervisor',
  'Shed Supervisor',
  'Sweeper',
  'Washerman',
  'Welder',
];

export interface InitialLeaveTypeDefinition {
  name: string;
  category: 'Card Leaves' | 'Monthly Off Leaves' | 'Gazetted Leaves' | 'Islamic Holidays' | 'Eid Leaves';
  quotaType: 'Standard' | 'Unlimited';
  maximumQuota: number;
  allowCarryForward?: boolean;
  maximumCarryForward?: number;
}

export const MONTHLY_OFF_LEAVE_TYPE_ID = 'LT-MO';
export const MONTHLY_OFF_NAME = 'Monthly Off';

export const PROTECTED_MONTHLY_OFF_DEFINITION: LeaveType = {
  leaveTypeId: MONTHLY_OFF_LEAVE_TYPE_ID,
  leaveTypeName: MONTHLY_OFF_NAME,
  leaveCode: 'MO',
  category: 'Monthly Off Leaves',
  quotaType: 'Standard',
  maximumQuota: 12,
  totalQuota: 12,
  maxAllowedPerRequest: 12,
  allowCombinedLeave: true,
  allowCarryForward: false,
  maximumCarryForward: 0,
  minimumServiceDays: 1,
  expiryRule: 'Fiscal Year End',
  status: 'Active',
  displayOrder: 5,
  isProtected: true,
  accrualType: 'MonthlyRecurring',
  createdBy: 'System Protected',
  createdDate: '2026-07-01T00:00:00.000Z',
  lastUpdated: '2026-07-01T00:00:00.000Z',
  lastUpdatedBy: 'System',
};

export const OFFICIAL_ISLAMIC_LEAVE_TYPES: LeaveType[] = [
  {
    leaveTypeId: 'LT-ISL-MUHARRAM',
    leaveTypeName: 'Muharram',
    leaveCode: 'MUH',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 2,
    totalQuota: 2,
    maxAllowedPerRequest: 2,
    allowCombinedLeave: true,
    allowCarryForward: false,
    maximumCarryForward: 0,
    minimumServiceDays: 1,
    expiryRule: 'Fiscal Year End',
    status: 'Active',
    displayOrder: 30,
    isProtected: true,
    accrualType: 'Annual',
    createdBy: 'System Official',
    createdDate: '2026-07-01T00:00:00.000Z',
    lastUpdated: '2026-07-01T00:00:00.000Z',
    lastUpdatedBy: 'System',
  },
  {
    leaveTypeId: 'LT-ISL-RABI_UL_AWWAL',
    leaveTypeName: '12 Rabi-ul-Awwal',
    leaveCode: 'RABI',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 1,
    totalQuota: 1,
    maxAllowedPerRequest: 1,
    allowCombinedLeave: true,
    allowCarryForward: false,
    maximumCarryForward: 0,
    minimumServiceDays: 1,
    expiryRule: 'Fiscal Year End',
    status: 'Active',
    displayOrder: 31,
    isProtected: true,
    accrualType: 'Annual',
    createdBy: 'System Official',
    createdDate: '2026-07-01T00:00:00.000Z',
    lastUpdated: '2026-07-01T00:00:00.000Z',
    lastUpdatedBy: 'System',
  },
  {
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    leaveCode: 'EUF',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 5,
    totalQuota: 5,
    maxAllowedPerRequest: 5,
    allowCombinedLeave: true,
    allowCarryForward: false,
    maximumCarryForward: 0,
    minimumServiceDays: 1,
    expiryRule: 'Fiscal Year End',
    status: 'Active',
    displayOrder: 32,
    isProtected: true,
    accrualType: 'Annual',
    createdBy: 'System Official',
    createdDate: '2026-07-01T00:00:00.000Z',
    lastUpdated: '2026-07-01T00:00:00.000Z',
    lastUpdatedBy: 'System',
  },
  {
    leaveTypeId: 'LT-ISL-EID_UL_ADHA',
    leaveTypeName: 'Eid-ul-Adha',
    leaveCode: 'EUA',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 5,
    totalQuota: 5,
    maxAllowedPerRequest: 5,
    allowCombinedLeave: true,
    allowCarryForward: false,
    maximumCarryForward: 0,
    minimumServiceDays: 1,
    expiryRule: 'Fiscal Year End',
    status: 'Active',
    displayOrder: 33,
    isProtected: true,
    accrualType: 'Annual',
    createdBy: 'System Official',
    createdDate: '2026-07-01T00:00:00.000Z',
    lastUpdated: '2026-07-01T00:00:00.000Z',
    lastUpdatedBy: 'System',
  },
];

export const AUTHORITATIVE_LEAVE_TYPES: InitialLeaveTypeDefinition[] = [
  // 1-4: Card Leaves
  { name: 'AL', category: 'Card Leaves', quotaType: 'Standard', maximumQuota: 37, allowCarryForward: true, maximumCarryForward: 10 },
  { name: 'CL', category: 'Card Leaves', quotaType: 'Standard', maximumQuota: 10, allowCarryForward: false, maximumCarryForward: 0 },
  { name: 'SL', category: 'Card Leaves', quotaType: 'Standard', maximumQuota: 8, allowCarryForward: false, maximumCarryForward: 0 },
  { name: 'LWP', category: 'Card Leaves', quotaType: 'Unlimited', maximumQuota: 0, allowCarryForward: false, maximumCarryForward: 0 },

  // 5-16: Monthly Off Leaves (Maximum Quota = 1)
  { name: 'Jan Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Feb Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Mar Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Apr Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'May Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Jun Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Jul Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Aug Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Sep Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Oct Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Nov Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Dec Off', category: 'Monthly Off Leaves', quotaType: 'Standard', maximumQuota: 1 },

  // 17-23: Official Gazetted Leaves (Maximum Quota = 1 day per FY)
  { name: '14 August', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, allowCarryForward: true, maximumCarryForward: 1 },
  { name: '9 November', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, allowCarryForward: true, maximumCarryForward: 1 },
  { name: '25 December', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, allowCarryForward: true, maximumCarryForward: 1 },
  { name: '5 February', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, allowCarryForward: true, maximumCarryForward: 1 },
  { name: '23 March', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, allowCarryForward: true, maximumCarryForward: 1 },
  { name: '1 May', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, allowCarryForward: true, maximumCarryForward: 1 },
  { name: '28 May', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, allowCarryForward: true, maximumCarryForward: 1 },

  // Islamic Holidays (Event-based master LeaveTypes)
  { name: 'Muharram', category: 'Islamic Holidays', quotaType: 'Standard', maximumQuota: 2 },
  { name: '12 Rabi-ul-Awwal', category: 'Islamic Holidays', quotaType: 'Standard', maximumQuota: 1 },
  { name: 'Eid-ul-Fitr', category: 'Islamic Holidays', quotaType: 'Standard', maximumQuota: 5 },
  { name: 'Eid-ul-Adha', category: 'Islamic Holidays', quotaType: 'Standard', maximumQuota: 5 },
];

export const INITIAL_SYSTEM_SETTINGS: WebsiteSystemSettings = {
  companyName: "K&N's GP Poultry Farm",
  websiteTitle: "Leave Management System",
  developerName: "Sajjad Ahmad",
  developerEmail: "sajjad.ahmad@knsgp.com",
  developerWhatsApp: "+92 300 0000000",
  mainPageInformation: "Official Employee & Leave Management Portal for K&N's Grand Parent (GP) Poultry Farm operations.",
};

export interface AuthoritativeEmployeeField {
  fieldNumber: number;
  key: string;
  label: string;
  excelHeader: string;
  required: boolean;
  type: 'select' | 'text' | 'date';
  options?: readonly string[];
  helperText?: string;
  placeholder?: string;
}

export const AUTHORITATIVE_EMPLOYEE_FIELDS: readonly AuthoritativeEmployeeField[] = [
  {
    fieldNumber: 1,
    key: 'registrationType',
    label: 'Employee Registration Type',
    excelHeader: 'Employee Registration Type',
    required: true,
    type: 'select',
    options: ['New Employee', 'Already in Service'],
    helperText: 'Required. Options: New Employee, Already in Service.',
  },
  {
    fieldNumber: 2,
    key: 'employeeId',
    label: 'Employee ID',
    excelHeader: 'Employee ID',
    required: true,
    type: 'text',
    placeholder: 'e.g. EMP-101',
    helperText: 'Required. Unique, immutable Employee ID.',
  },
  {
    fieldNumber: 3,
    key: 'employeeName',
    label: 'Employee Name',
    excelHeader: 'Employee Name',
    required: true,
    type: 'text',
    placeholder: 'Full legal employee name',
    helperText: 'Required.',
  },
  {
    fieldNumber: 4,
    key: 'designation',
    label: 'Designation',
    excelHeader: 'Designation',
    required: true,
    type: 'select',
    helperText: 'Required. Select from active designations.',
  },
  {
    fieldNumber: 5,
    key: 'farm',
    label: 'Farm',
    excelHeader: 'Farm',
    required: true,
    type: 'select',
    helperText: 'Required. Select farm branch.',
  },
  {
    fieldNumber: 6,
    key: 'joiningDate',
    label: 'Joining Date',
    excelHeader: 'Joining Date',
    required: true,
    type: 'date',
    helperText: 'Required. Official joining date (YYYY-MM-DD).',
  },
  {
    fieldNumber: 7,
    key: 'dateOfBirth',
    label: 'Date of Birth',
    excelHeader: 'Date of Birth',
    required: false,
    type: 'date',
    helperText: 'Optional. Valid date if provided.',
  },
  {
    fieldNumber: 8,
    key: 'lastTransferDate',
    label: 'Last Transfer Date',
    excelHeader: 'Last Transfer Date',
    required: false,
    type: 'date',
    helperText: 'Conditional: Disabled for New Employee; Optional for Already in Service.',
  },
  {
    fieldNumber: 9,
    key: 'cnicNumber',
    label: 'CNIC Number',
    excelHeader: 'CNIC Number',
    required: false,
    type: 'text',
    placeholder: 'e.g. 12345-6789012-3',
    helperText: 'Optional CNIC number.',
  },
  {
    fieldNumber: 10,
    key: 'cnicExpiryDate',
    label: 'CNIC Expiry Date',
    excelHeader: 'CNIC Expiry Date',
    required: false,
    type: 'date',
    helperText: 'Optional CNIC expiry date.',
  },
  {
    fieldNumber: 11,
    key: 'location',
    label: 'Location',
    excelHeader: 'Location',
    required: false,
    type: 'text',
    placeholder: 'e.g. Rawalpindi',
    helperText: 'Optional location name.',
  },
  {
    fieldNumber: 12,
    key: 'mobileNumber',
    label: 'Mobile Number',
    excelHeader: 'Mobile Number',
    required: false,
    type: 'text',
    placeholder: 'e.g. 03001234567',
    helperText: 'Optional mobile contact number.',
  },
] as const;

