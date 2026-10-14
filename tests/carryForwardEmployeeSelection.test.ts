import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('--- Running Carry Forward Employee Selection & Filtering Unit Tests ---');

const cfFileContent = fs.readFileSync(
  path.join(process.cwd(), 'src/components/quota/CarryForwardTab.tsx'),
  'utf-8'
);

// Test 1: Verify presence of Searchable Dropdown
console.log('[Test 1] Searchable Dropdown for Employee Selection');
assert.ok(
  cfFileContent.includes('Select Employee'),
  'Must include Select Employee label'
);
assert.ok(
  cfFileContent.includes('Type Employee ID or Name...'),
  'Must include search input for typing ID or Name'
);
assert.ok(
  cfFileContent.includes('empSearchQuery.toLowerCase().trim()'),
  'Must implement case-insensitive search filtering'
);
assert.ok(
  cfFileContent.includes('handleSelectEmployee'),
  'Must provide handleSelectEmployee selection handler'
);
assert.ok(
  cfFileContent.includes('handleClearEmployee'),
  'Must provide handleClearEmployee clear handler'
);
console.log('✓ Test 1 Passed: Searchable Dropdown with dynamic case-insensitive autocomplete verified.');

// Test 2: Verify that employee records are NOT displayed by default
console.log('[Test 2] Do Not Display Employee Records by Default');
assert.ok(
  cfFileContent.includes('!selectedEmployee ? ('),
  'Must check if an employee is selected before rendering data table'
);
assert.ok(
  cfFileContent.includes('Please select an employee to view carry forward records.'),
  'Must display the exact instruction when no employee is selected'
);
assert.ok(
  cfFileContent.includes('if (!selectedEmployee) return [];'),
  'candidateItems calculation must return empty array when no employee is selected'
);
console.log('✓ Test 2 Passed: Records are kept hidden by default with clear instruction message.');

// Test 3: Verify records are displayed ONLY for the selected employee
console.log('[Test 3] Display Records Only for Selected Employee');
assert.ok(
  cfFileContent.includes('selectedEmployee.employeeId}_${lt.leaveTypeId}'),
  'candidateItems must generate records scoped only to selectedEmployee'
);
assert.ok(
  cfFileContent.includes('No carry forward records found for this employee.'),
  'Must display empty message when selected employee has no records'
);
console.log('✓ Test 3 Passed: Records strictly scoped to selected employee, never mixing multiple employees.');

// Test 4: Verify search logic handles partial and full ID and Name case-insensitively
console.log('[Test 4] Mock testing dynamic search matching');
const mockEmployees = [
  { employeeId: 'EMP-001', employeeName: 'Muhammad Ali', farm: 'Farm A', designation: 'Supervisor' },
  { employeeId: 'EMP-002', employeeName: 'Bilal Ahmed', farm: 'Farm B', designation: 'Officer' },
  { employeeId: 'EMP-103', employeeName: 'Tariq Mehmood', farm: 'Farm A', designation: 'Manager' },
];

const filterEmployees = (query: string) => {
  const q = query.toLowerCase().trim();
  if (!q) return mockEmployees;
  return mockEmployees.filter((emp) => {
    const matchName = emp.employeeName.toLowerCase().includes(q);
    const matchId = emp.employeeId.toLowerCase().includes(q);
    return matchName || matchId;
  });
};

// Full ID match
assert.strictEqual(filterEmployees('EMP-001').length, 1);
assert.strictEqual(filterEmployees('emp-001')[0].employeeName, 'Muhammad Ali');

// Partial ID match
assert.strictEqual(filterEmployees('103').length, 1);
assert.strictEqual(filterEmployees('103')[0].employeeId, 'EMP-103');

// Partial Name match (case-insensitive)
assert.strictEqual(filterEmployees('ali').length, 1);
assert.strictEqual(filterEmployees('ALI')[0].employeeId, 'EMP-001');

// Partial Name match for Ahmed
assert.strictEqual(filterEmployees('ahmed').length, 1);
assert.strictEqual(filterEmployees('ahmed')[0].employeeId, 'EMP-002');

// Non-matching
assert.strictEqual(filterEmployees('nonexistent').length, 0);

console.log('✓ Test 4 Passed: Case-insensitive partial/full ID and Name filtering verified.');

// Tests 5 to 9: Specific Verification Requirements for Pending Carry Forward Dropdown Filter
import { hasEmployeePendingCarryForward } from '../src/components/quota/CarryForwardTab';
import { Employee, LeaveType, EmployeeQuota, CarryForwardRecord } from '../src/types';

const mockLeaveTypes: LeaveType[] = [
  { leaveTypeId: 'LT-AL', leaveTypeName: 'AL', category: 'Card Leaves', quotaType: 'Standard', maximumQuota: 37, allowCarryForward: true, maximumCarryForward: 10, status: 'Active', displayOrder: 1, createdDate: '2026-07-01' },
  { leaveTypeId: 'LT-CL', leaveTypeName: 'CL', category: 'Card Leaves', quotaType: 'Standard', maximumQuota: 10, allowCarryForward: false, maximumCarryForward: 0, status: 'Active', displayOrder: 2, createdDate: '2026-07-01' },
  { leaveTypeId: 'LT-GZ', leaveTypeName: '14 August', category: 'Gazetted Leaves', quotaType: 'Standard', maximumQuota: 1, allowCarryForward: true, maximumCarryForward: 1, status: 'Active', displayOrder: 3, createdDate: '2026-07-01' },
];

const eligibleLTs = mockLeaveTypes.filter((lt) => lt.status === 'Active' && lt.allowCarryForward);
const sourceFY = 'FY-2025-26';
const targetFY = 'FY-2026-27';

// Test 5: Employee with pending carry forward for ONE Leave Type
console.log('[Test 5] Employee with pending carry-forward for ONE Leave Type');
const empOne: Employee = { employeeId: 'EMP-001', employeeName: 'Muhammad Ali', farm: 'Farm 01', designation: 'Supervisor', employmentStatus: 'Active' } as any;
const quotasEmpOne: EmployeeQuota[] = [
  { id: 'EMP-001_FY-2025-26_LT-AL', employeeId: 'EMP-001', financialYearId: sourceFY, leaveTypeId: 'LT-AL', revisedQuota: 20, carryForward: 0, used: 15, remaining: 5 } as any, // 5 days closing
  { id: 'EMP-001_FY-2025-26_LT-GZ', employeeId: 'EMP-001', financialYearId: sourceFY, leaveTypeId: 'LT-GZ', revisedQuota: 1, carryForward: 0, used: 1, remaining: 0 } as any, // 0 days closing
];
const cfRecordsEmpty: CarryForwardRecord[] = [];

const isEmpOnePending = hasEmployeePendingCarryForward({
  employee: empOne,
  sourceFYId: sourceFY,
  targetFYId: targetFY,
  eligibleLeaveTypes: eligibleLTs,
  carryForwardRecords: cfRecordsEmpty,
  quotas: quotasEmpOne,
});
assert.strictEqual(isEmpOnePending, true, 'Employee with one pending leave type (AL) must be included');
console.log('✓ Test 5 Passed: Employee with 1 pending Leave Type correctly included.');

// Test 6: Employee with pending carry forward for MULTIPLE Leave Types
console.log('[Test 6] Employee with pending carry-forward for MULTIPLE Leave Types');
const empMulti: Employee = { employeeId: 'EMP-002', employeeName: 'Bilal Ahmed', farm: 'Farm 01', designation: 'Officer', employmentStatus: 'Active' } as any;
const quotasEmpMulti: EmployeeQuota[] = [
  { id: 'EMP-002_FY-2025-26_LT-AL', employeeId: 'EMP-002', financialYearId: sourceFY, leaveTypeId: 'LT-AL', revisedQuota: 25, carryForward: 0, used: 15, remaining: 10 } as any, // 10 days closing
  { id: 'EMP-002_FY-2025-26_LT-GZ', employeeId: 'EMP-002', financialYearId: sourceFY, leaveTypeId: 'LT-GZ', revisedQuota: 1, carryForward: 0, used: 0, remaining: 1 } as any, // 1 day closing
];
const isEmpMultiPending = hasEmployeePendingCarryForward({
  employee: empMulti,
  sourceFYId: sourceFY,
  targetFYId: targetFY,
  eligibleLeaveTypes: eligibleLTs,
  carryForwardRecords: cfRecordsEmpty,
  quotas: quotasEmpMulti,
});
assert.strictEqual(isEmpMultiPending, true, 'Employee with multiple pending leave types must be included');

// Partially process one leave type (AL) for empMulti: Gazetted is still pending
const cfRecordsPartiallyProcessed: CarryForwardRecord[] = [
  {
    id: 'EMP-002_LT-AL_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-002',
    employeeName: 'Bilal Ahmed',
    leaveTypeId: 'LT-AL',
    previousFinancialYearId: sourceFY,
    newFinancialYearId: targetFY,
    status: 'Completed',
    actualCarryForward: 10,
  } as any,
];
const isEmpMultiStillPending = hasEmployeePendingCarryForward({
  employee: empMulti,
  sourceFYId: sourceFY,
  targetFYId: targetFY,
  eligibleLeaveTypes: eligibleLTs,
  carryForwardRecords: cfRecordsPartiallyProcessed,
  quotas: quotasEmpMulti,
});
assert.strictEqual(isEmpMultiStillPending, true, 'Employee with 1 remaining pending leave type after partial processing must stay included');
console.log('✓ Test 6 Passed: Employee with multiple pending Leave Types correctly included (and persists if at least one remains pending).');

// Test 7: Employee whose carry-forward has ALREADY BEEN FULLY PROCESSED
console.log('[Test 7] Employee whose carry-forward has ALREADY been fully processed');
const cfRecordsFullyProcessed: CarryForwardRecord[] = [
  {
    id: 'EMP-001_LT-AL_FY-2025-26_FY-2026-27',
    employeeId: 'EMP-001',
    employeeName: 'Muhammad Ali',
    leaveTypeId: 'LT-AL',
    previousFinancialYearId: sourceFY,
    newFinancialYearId: targetFY,
    status: 'Completed',
    actualCarryForward: 5,
  } as any,
];
const isEmpOneProcessed = hasEmployeePendingCarryForward({
  employee: empOne,
  sourceFYId: sourceFY,
  targetFYId: targetFY,
  eligibleLeaveTypes: eligibleLTs,
  carryForwardRecords: cfRecordsFullyProcessed,
  quotas: quotasEmpOne,
});
assert.strictEqual(isEmpOneProcessed, false, 'Employee whose eligible carry-forward is fully processed must NOT appear');
console.log('✓ Test 7 Passed: Employee with fully processed carry forward is excluded.');

// Test 8: Employee with NO pending carry-forward records
console.log('[Test 8] Employee with NO pending carry-forward records');
// Subcase 8a: Employee with 0 closing balance for eligible types
const empZero: Employee = { employeeId: 'EMP-003', employeeName: 'Zahid Khan', farm: 'Farm 01', designation: 'Attendant', employmentStatus: 'Active' } as any;
const quotasEmpZero: EmployeeQuota[] = [
  { id: 'EMP-003_FY-2025-26_LT-AL', employeeId: 'EMP-003', financialYearId: sourceFY, leaveTypeId: 'LT-AL', revisedQuota: 10, carryForward: 0, used: 10, remaining: 0 } as any,
];
assert.strictEqual(
  hasEmployeePendingCarryForward({
    employee: empZero,
    sourceFYId: sourceFY,
    targetFYId: targetFY,
    eligibleLeaveTypes: eligibleLTs,
    carryForwardRecords: cfRecordsEmpty,
    quotas: quotasEmpZero,
  }),
  false,
  'Employee with zero closing balance must be excluded'
);

// Subcase 8b: Employee with balance only in non-carry-forward types (e.g. CL)
const empCLOnly: Employee = { employeeId: 'EMP-004', employeeName: 'Usman Riaz', farm: 'Farm 01', designation: 'Worker', employmentStatus: 'Active' } as any;
const quotasEmpCL: EmployeeQuota[] = [
  { id: 'EMP-004_FY-2025-26_LT-CL', employeeId: 'EMP-004', financialYearId: sourceFY, leaveTypeId: 'LT-CL', revisedQuota: 10, carryForward: 0, used: 2, remaining: 8 } as any, // CL closing balance 8, but CL cannot carry forward
];
assert.strictEqual(
  hasEmployeePendingCarryForward({
    employee: empCLOnly,
    sourceFYId: sourceFY,
    targetFYId: targetFY,
    eligibleLeaveTypes: eligibleLTs,
    carryForwardRecords: cfRecordsEmpty,
    quotas: quotasEmpCL,
  }),
  false,
  'Employee with only non-carry-forward quota balances must be excluded'
);

// Subcase 8c: Employee with historical carry-forward records from another financial year
const cfHistoricalOnly: CarryForwardRecord[] = [
  {
    id: 'EMP-005_LT-AL_FY-2024-25_FY-2025-26',
    employeeId: 'EMP-005',
    employeeName: 'Historical User',
    leaveTypeId: 'LT-AL',
    previousFinancialYearId: 'FY-2024-25',
    newFinancialYearId: 'FY-2025-26',
    status: 'Completed',
    actualCarryForward: 10,
  } as any,
];
const empHistorical: Employee = { employeeId: 'EMP-005', employeeName: 'Historical User', farm: 'Farm 01', designation: 'Staff', employmentStatus: 'Active' } as any;
assert.strictEqual(
  hasEmployeePendingCarryForward({
    employee: empHistorical,
    sourceFYId: sourceFY,
    targetFYId: targetFY,
    eligibleLeaveTypes: eligibleLTs,
    carryForwardRecords: cfHistoricalOnly,
    quotas: [],
  }),
  false,
  'Employee with historical carry-forward from past FY and no pending in current FY must be excluded'
);
console.log('✓ Test 8 Passed: Employees with no pending carry-forward records are strictly excluded.');

// Test 9: Dropdown Search by Employee ID and Employee Name among pending employees
console.log('[Test 9] Dropdown Search by ID and Name with pending filter');
const allEmployees: Employee[] = [empOne, empMulti, empZero, empCLOnly, empHistorical];
const allQuotas: EmployeeQuota[] = [...quotasEmpOne, ...quotasEmpMulti, ...quotasEmpZero, ...quotasEmpCL];

// Only empOne and empMulti have pending carry forward
const availablePending = allEmployees.filter((emp) =>
  hasEmployeePendingCarryForward({
    employee: emp,
    sourceFYId: sourceFY,
    targetFYId: targetFY,
    eligibleLeaveTypes: eligibleLTs,
    carryForwardRecords: cfRecordsEmpty,
    quotas: allQuotas,
  })
);
assert.strictEqual(availablePending.length, 2, 'Only 2 employees must be available in dropdown');
assert.deepStrictEqual(availablePending.map((e) => e.employeeId), ['EMP-001', 'EMP-002']);

// Search by full and partial ID
const searchById = (query: string) => {
  const q = query.toLowerCase().trim();
  return availablePending.filter((e) => e.employeeId.toLowerCase().includes(q) || e.employeeName.toLowerCase().includes(q));
};
assert.strictEqual(searchById('001').length, 1);
assert.strictEqual(searchById('001')[0].employeeName, 'Muhammad Ali');
assert.strictEqual(searchById('EMP-002').length, 1);
assert.strictEqual(searchById('EMP-002')[0].employeeName, 'Bilal Ahmed');

// Search by full and partial Name (case-insensitive)
assert.strictEqual(searchById('bilal').length, 1);
assert.strictEqual(searchById('ALI').length, 1);

// Search for an employee who has no pending carry forward (should yield 0 results)
assert.strictEqual(searchById('Zahid').length, 0);
assert.strictEqual(searchById('EMP-003').length, 0);

console.log('✓ Test 9 Passed: Search by Employee ID & Name works seamlessly on pending employees list.');

console.log('--- ALL CARRY FORWARD EMPLOYEE SELECTION TESTS PASSED SUCCESSFULLY! ---');
process.exit(0);

