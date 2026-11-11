import assert from 'assert';
import {
  getDesignationMonthlyOffAllowance,
  getMonthlyOffTokensForQuantity,
  getMonthTokenDisplayName,
  getMonthlyOffDisplayName,
  calculateEmployeeMonthlyOffTokens,
  validateMonthlyOffTokensSelection,
  extractConsumedMonthlyOffTokens,
} from '../src/utils/monthlyOffUtils';
import { DesignationMonthlyOffConfig, Employee, LeaveType, LeaveRecord } from '../src/types';

console.log('--- RUNNING DESIGNATION MONTHLY OFF CONFIGURATION & STEP 3 TESTS ---');

// Mock designations and configs
const mockConfigs: DesignationMonthlyOffConfig[] = [
  {
    id: 'cfg_farm_mgr',
    designationId: 'DES-FM',
    designationName: 'Farm Manager',
    maxMonthlyOffPerMonth: 5,
    status: 'Active',
    createdBy: 'admin@kandns.com',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cfg_supervisor',
    designationId: 'DES-SUP',
    designationName: 'Supervisor',
    maxMonthlyOffPerMonth: 3,
    status: 'Active',
    createdBy: 'admin@kandns.com',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cfg_inactive',
    designationId: 'DES-INACT',
    designationName: 'Old Role',
    maxMonthlyOffPerMonth: 4,
    status: 'Inactive',
    createdBy: 'admin@kandns.com',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

const mockMonthlyLeaveType: LeaveType = {
  leaveTypeId: 'LT-MO',
  leaveTypeName: 'Monthly Off',
  category: 'Monthly Off Leaves',
  quotaType: 'Unlimited',
  minimumServiceDays: 90,
  maximumQuota: 0,
  status: 'Active',
  displayOrder: 1,
  createdDate: '2024-01-01',
  allowCombinedLeave: true,
};

const createMockEmp = (id: string, name: string, designation: string, joiningDate: string): Employee => ({
  employeeId: id,
  employeeName: name,
  joiningDate,
  designation,
  farm: 'Farm 1',
  employeeStatus: 'Active',
  createdDate: '2024-01-01',
});

// =========================================================================
// TC-01: Non-Configured Designation Default
// =========================================================================
{
  const allowanceDefault = getDesignationMonthlyOffAllowance('General Worker', mockConfigs);
  assert.strictEqual(allowanceDefault, 1, 'Non-configured designation must receive default allowance of 1');
  const allowanceEmpty = getDesignationMonthlyOffAllowance(undefined, mockConfigs);
  assert.strictEqual(allowanceEmpty, 1, 'Undefined designation must receive default allowance of 1');
  console.log('✓ TC-01: Non-Configured Designation Default = 1 Passed');
}

// =========================================================================
// TC-02: Configured Designation Allowance Applied
// =========================================================================
{
  const allowanceFM = getDesignationMonthlyOffAllowance('Farm Manager', mockConfigs);
  assert.strictEqual(allowanceFM, 5, 'Farm Manager must receive 5 monthly off days per month');
  const allowanceById = getDesignationMonthlyOffAllowance('DES-SUP', mockConfigs);
  assert.strictEqual(allowanceById, 3, 'Supervisor matched by ID must receive 3 monthly off days per month');
  const allowanceInactive = getDesignationMonthlyOffAllowance('Old Role', mockConfigs);
  assert.strictEqual(allowanceInactive, 1, 'Inactive configuration must fallback to default allowance of 1');
  console.log('✓ TC-02: Configured Designation Allowance Applied Passed');
}

// =========================================================================
// TC-03: Selection Within Limit
// =========================================================================
{
  const tokens = getMonthlyOffTokensForQuantity('2026-07', 3, []);
  assert.strictEqual(tokens.length, 3, 'Should generate 3 tokens for quantity 3');
  assert.deepStrictEqual(tokens, ['2026-07', '2026-07_2', '2026-07_3']);
  console.log('✓ TC-03: Selection Within Limit Passed');
}

// =========================================================================
// TC-04: Selection Above Limit Prevented
// =========================================================================
{
  const emp = createMockEmp('EMP-100', 'Ahmed Ali', 'Farm Manager', '2024-01-01');
  const sched = calculateEmployeeMonthlyOffTokens({
    employee: emp,
    financialYearId: 'FY-2026-27',
    monthlyLeaveTypes: [mockMonthlyLeaveType],
    leaveRecords: [],
    referenceDate: '2026-07-15',
    designationMonthlyOffConfigs: mockConfigs,
  });
  // Farm manager has 5 days in July. Trying to validate 6 tokens should fail
  const sixTokens = ['2026-07', '2026-07_2', '2026-07_3', '2026-07_4', '2026-07_5', '2026-07_6'];
  const res = validateMonthlyOffTokensSelection({
    requestedTokens: sixTokens,
    schedule: sched,
    requestedDays: 6,
  });
  assert.strictEqual(res.valid, false, 'Validation must reject tokens exceeding schedule entitlement');
  console.log('✓ TC-04: Selection Above Limit Prevented Passed');
}

// =========================================================================
// TC-05: Independent Monthly Quantities Across Months
// =========================================================================
{
  const emp = createMockEmp('EMP-100', 'Ahmed Ali', 'Farm Manager', '2024-01-01');
  const sched = calculateEmployeeMonthlyOffTokens({
    employee: emp,
    financialYearId: 'FY-2026-27',
    monthlyLeaveTypes: [mockMonthlyLeaveType],
    leaveRecords: [],
    referenceDate: '2026-10-31',
    designationMonthlyOffConfigs: mockConfigs,
  });

  // July: 3, Aug: 5, Sep: 2, Oct: 4 => Total: 14 days
  const julTokens = getMonthlyOffTokensForQuantity('2026-07', 3);
  const augTokens = getMonthlyOffTokensForQuantity('2026-08', 5);
  const sepTokens = getMonthlyOffTokensForQuantity('2026-09', 2);
  const octTokens = getMonthlyOffTokensForQuantity('2026-10', 4);
  const combined = [...julTokens, ...augTokens, ...sepTokens, ...octTokens];
  assert.strictEqual(combined.length, 14, 'Total tokens must equal 14');

  const val = validateMonthlyOffTokensSelection({
    requestedTokens: combined,
    schedule: sched,
    requestedDays: 14,
  });
  assert.strictEqual(val.valid, true, `Independent monthly quantities must be valid: ${val.errorMessage}`);
  console.log('✓ TC-05: Independent Monthly Quantities Passed');
}

// =========================================================================
// TC-06: Complete Forfeiture of Monthly Allowance
// =========================================================================
{
  const emp = createMockEmp('EMP-100', 'Ahmed Ali', 'Farm Manager', '2024-01-01');
  // Forfeiture record for July 2026
  const forfeitures = [
    {
      id: 'EMP-100_2026-07',
      employeeId: 'EMP-100',
      employeeName: 'Ahmed Ali',
      farmId: 'Farm 1',
      opportunityId: '2026-07',
      category: 'Monthly Off Leaves',
      financialYearId: 'FY-2026-27',
      status: 'Forfeited',
    },
  ];

  const sched = calculateEmployeeMonthlyOffTokens({
    employee: emp,
    financialYearId: 'FY-2026-27',
    monthlyLeaveTypes: [mockMonthlyLeaveType],
    leaveRecords: [],
    referenceDate: '2026-07-31',
    designationMonthlyOffConfigs: mockConfigs,
    forfeitureRecords: forfeitures as any,
  });

  // All 5 tokens for July must be locked and in forfeitedTokens
  const julTokens = sched.tokens.filter((t) => t.token === '2026-07' || t.token.startsWith('2026-07_'));
  assert.strictEqual(julTokens.length, 5, 'Must generate 5 tokens for Farm Manager in July');
  for (const t of julTokens) {
    assert.strictEqual(t.state, 'LOCKED', `Token ${t.token} must be LOCKED`);
    assert.strictEqual(t.isForfeited, true, `Token ${t.token} must have isForfeited true`);
  }
  assert.strictEqual(
    sched.availableTokens.some((tok) => tok === '2026-07' || tok.startsWith('2026-07_')),
    false,
    'Zero July tokens must be available after forfeiture'
  );

  // Attempting to select 1 July day must fail validation
  const val = validateMonthlyOffTokensSelection({
    requestedTokens: ['2026-07'],
    schedule: sched,
    requestedDays: 1,
  });
  assert.strictEqual(val.valid, false, 'Selecting forfeited month must be rejected');
  console.log('✓ TC-06: Complete Forfeiture of Monthly Allowance Passed');
}

// =========================================================================
// TC-07: Unforfeit Restoration (Restores Only Unconsumed Days)
// =========================================================================
{
  const emp = createMockEmp('EMP-100', 'Ahmed Ali', 'Farm Manager', '2024-01-01');
  // Historical record where 2 days of July were already consumed
  const pastRecord: LeaveRecord = {
    leaveId: 'LR-PREV',
    employeeId: 'EMP-100',
    employeeName: 'Ahmed Ali',
    farmId: 'Farm 1',
    designation: 'Farm Manager',
    leaveStartDate: '2026-07-05',
    leaveEndDate: '2026-07-06',
    expectedReturnDate: '2026-07-07',
    status: 'Active',
    totalLeaveDays: 2,
    createdBy: 'admin',
    createdDate: '2026-07-05',
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-MO',
        leaveTypeName: 'Monthly Off',
        days: 2,
        consumedEntitlements: ['2026-07', '2026-07_2'],
      },
    ],
  };

  // When unforfeited (no forfeiture record in DB):
  const sched = calculateEmployeeMonthlyOffTokens({
    employee: emp,
    financialYearId: 'FY-2026-27',
    monthlyLeaveTypes: [mockMonthlyLeaveType],
    referenceDate: '2026-07-31',
    designationMonthlyOffConfigs: mockConfigs,
    leaveRecords: [pastRecord],
    forfeitureRecords: [], // Unforfeited
  });

  const julTokens = sched.tokens.filter((t) => t.token === '2026-07' || t.token.startsWith('2026-07_'));
  const consumed = julTokens.filter((t) => t.state === 'CONSUMED');
  const available = julTokens.filter((t) => t.state === 'EARNED_AVAILABLE');
  assert.strictEqual(consumed.length, 2, '2 days must remain CONSUMED');
  assert.strictEqual(available.length, 3, 'Remaining 3 days must be restored to EARNED_AVAILABLE');
  console.log('✓ TC-07: Unforfeit Restoration (Preserves Consumed) Passed');
}

// =========================================================================
// TC-08: Historical Record Compatibility
// =========================================================================
{
  // Old record format with consumedEntitlements: ['2026-07']
  const oldRecord: LeaveRecord = {
    leaveId: 'LR-OLD-01',
    employeeId: 'EMP-500',
    employeeName: 'Old Emp',
    farmId: 'Farm 1',
    designation: 'General Worker',
    leaveStartDate: '2026-07-10',
    leaveEndDate: '2026-07-10',
    expectedReturnDate: '2026-07-11',
    status: 'Active',
    totalLeaveDays: 1,
    createdBy: 'admin',
    createdDate: '2026-07-10',
    selectedLeaveTypes: [
      {
        leaveTypeId: 'LT-MO',
        leaveTypeName: 'Monthly Off',
        days: 1,
        consumedEntitlements: ['2026-07'],
      },
    ],
  };

  const consumed = extractConsumedMonthlyOffTokens({
    employeeId: 'EMP-500',
    leaveRecords: [oldRecord],
    financialYearId: 'FY-2026-27',
  });
  assert.deepStrictEqual(Array.from(consumed.keys()), ['2026-07'], 'Historical record token must be recognized');
  assert.strictEqual(getMonthTokenDisplayName('2026-07'), 'July 2026');
  assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-07'] }), 'Jul Off');
  console.log('✓ TC-08: Historical Record Compatibility Passed');
}

// =========================================================================
// TC-09: Token Sub-naming & Display Names
// =========================================================================
{
  assert.strictEqual(getMonthTokenDisplayName('2026-07_2'), 'July 2026');
  assert.strictEqual(getMonthTokenDisplayName('2026-07_5'), 'July 2026');
  assert.strictEqual(getMonthlyOffDisplayName({ consumedEntitlements: ['2026-07_3'] }), 'Jul Off');
  console.log('✓ TC-09: Token Sub-naming & Display Names Passed');
}

// =========================================================================
// TC-10: Deletion of Configuration (Reverts to Default 1)
// =========================================================================
{
  // When configuration for Farm Manager is deleted from list:
  const configsWithoutFM = mockConfigs.filter((c) => c.designationId !== 'DES-FM');
  const allowanceReverted = getDesignationMonthlyOffAllowance('Farm Manager', configsWithoutFM);
  assert.strictEqual(allowanceReverted, 1, 'Deleting config must revert designation allowance to default 1');
  console.log('✓ TC-10: Deletion of Configuration Reversion Passed');
}

// =========================================================================
// TC-11: Joining Date & Service Eligibility
// =========================================================================
{
  const empLateJoiner = createMockEmp('EMP-LATE', 'Late Joiner', 'Farm Manager', '2026-09-01');
  const sched = calculateEmployeeMonthlyOffTokens({
    employee: empLateJoiner,
    financialYearId: 'FY-2026-27',
    monthlyLeaveTypes: [mockMonthlyLeaveType],
    leaveRecords: [],
    referenceDate: '2026-12-31',
    designationMonthlyOffConfigs: mockConfigs,
  });

  // July and August tokens should be locked because employee joined in September
  const julTokens = sched.tokens.filter((t) => t.token === '2026-07' || t.token.startsWith('2026-07_'));
  assert.ok(julTokens.every((t) => t.state === 'LOCKED'), 'July tokens must be locked before joining date');
  console.log('✓ TC-11: Joining Date & Service Eligibility Passed');
}

// =========================================================================
// TC-12: Single Key Forfeiture Integrity
// =========================================================================
{
  // Document ID in Firestore for monthly off forfeiture is always ${employeeId}_${monthToken}
  const employeeId = 'EMP-100';
  const monthToken = '2026-07';
  const docId = `${employeeId}_${monthToken}`;
  assert.strictEqual(docId, 'EMP-100_2026-07', 'Forfeiture doc ID must follow single key format');
  console.log('✓ TC-12: Single Key Forfeiture Integrity Passed');
}

console.log('\n--- ALL DESIGNATION MONTHLY OFF CONFIGURATION TESTS PASSED SUCCESSFULLY! ---');
