import assert from 'node:assert';
import {
  getEffectiveCurrentFarmStartDate,
  calculateTimeInCurrentFarm,
  calculateTimeSpentAtFarm,
  matchesTimeInCurrentFarmFilter,
} from '../src/utils/serviceCalculator';
import { FarmTransferRecord } from '../src/types';

console.log('--- Running Time in Current Farm & Filter Test Suite ---');

const targetDate = new Date(2026, 9, 10); // Oct 10, 2026

// Scenario 1: Employee never transferred (uses original company joining date)
console.log('[Scenario 1] Employee never transferred');
const empNeverTransferred = {
  employeeId: 'EMP-001',
  farm: 'GP-Farm-01',
  joiningDate: '2024-10-05', // 2 years, 0 months, 5 days before Oct 10, 2026
};
const res1 = calculateTimeInCurrentFarm(empNeverTransferred, [], targetDate);
assert.strictEqual(res1, '2 Years, 0 Months, 5 Days', `Expected '2 Years, 0 Months, 5 Days', got '${res1}'`);
console.log('✓ Scenario 1 Passed:', res1);

// Scenario 2: Employee transferred once
console.log('[Scenario 2] Employee transferred once');
const empTransferredOnce = {
  employeeId: 'EMP-002',
  farm: 'GP-Farm-02',
  joiningDate: '2020-01-01', // Company joining date should NOT be used
};
const transfersEmp2: FarmTransferRecord[] = [
  {
    transferId: 'TF-001',
    employeeId: 'EMP-002',
    employeeName: 'Ahmed Ali',
    previousFarmId: 'GP-Farm-01',
    newFarmId: 'GP-Farm-02',
    previousDesignation: 'Worker',
    newDesignation: 'Supervisor',
    transferDate: '2025-04-10', // 1 year, 6 months, 0 days before Oct 10, 2026
    transferredBy: 'PM',
    createdDate: '2025-04-10T00:00:00.000Z',
  },
];
const res2 = calculateTimeInCurrentFarm(empTransferredOnce, transfersEmp2, targetDate);
assert.strictEqual(res2, '1 Year, 6 Months, 0 Days', `Expected '1 Year, 6 Months, 0 Days', got '${res2}'`);
console.log('✓ Scenario 2 Passed:', res2);

// Scenario 3: Employee transferred multiple times (latest transfer to current farm used)
console.log('[Scenario 3] Employee transferred multiple times');
const empTransferredMulti = {
  employeeId: 'EMP-003',
  farm: 'GP-Farm-03',
  joiningDate: '2018-05-01',
};
const transfersEmp3: FarmTransferRecord[] = [
  {
    transferId: 'TF-101',
    employeeId: 'EMP-003',
    employeeName: 'Zahid Khan',
    previousFarmId: 'GP-Farm-01',
    newFarmId: 'GP-Farm-02',
    previousDesignation: 'Worker',
    newDesignation: 'Worker',
    transferDate: '2021-01-10',
    transferredBy: 'PM',
    createdDate: '2021-01-10T00:00:00.000Z',
  },
  {
    transferId: 'TF-102',
    employeeId: 'EMP-003',
    employeeName: 'Zahid Khan',
    previousFarmId: 'GP-Farm-02',
    newFarmId: 'GP-Farm-03',
    previousDesignation: 'Worker',
    newDesignation: 'Senior Worker',
    transferDate: '2023-08-01', // 3 years, 2 months, 9 days before Oct 10, 2026
    transferredBy: 'PM',
    createdDate: '2023-08-01T00:00:00.000Z',
  },
];
const res3 = calculateTimeInCurrentFarm(empTransferredMulti, transfersEmp3, targetDate);
// 2023-08-01 to 2026-10-10:
// 2023 to 2026 = 3 years (2026-08-01)
// Aug to Oct = 2 months (2026-10-01)
// Oct 1 to Oct 10 = 9 days
assert.strictEqual(res3, '3 Years, 2 Months, 9 Days', `Expected '3 Years, 2 Months, 9 Days', got '${res3}'`);
console.log('✓ Scenario 3 Passed:', res3);

// Scenario 4: Transferred back to a previous farm (latest transfer establishing current farm is authoritative)
console.log('[Scenario 4] Transferred back to earlier farm');
const empTransferredBack = {
  employeeId: 'EMP-004',
  farm: 'GP-Farm-01',
  joiningDate: '2019-01-01',
};
const transfersEmp4: FarmTransferRecord[] = [
  {
    transferId: 'TF-201',
    employeeId: 'EMP-004',
    employeeName: 'Farhan',
    previousFarmId: 'GP-Farm-01',
    newFarmId: 'GP-Farm-02',
    previousDesignation: 'Worker',
    newDesignation: 'Worker',
    transferDate: '2022-01-01',
    transferredBy: 'PM',
    createdDate: '2022-01-01T00:00:00.000Z',
  },
  {
    transferId: 'TF-202',
    employeeId: 'EMP-004',
    employeeName: 'Farhan',
    previousFarmId: 'GP-Farm-02',
    newFarmId: 'GP-Farm-01', // Transferred back to Farm 01 on Sep 20, 2026
    previousDesignation: 'Worker',
    newDesignation: 'Worker',
    transferDate: '2026-09-20', // 20 days before Oct 10, 2026
    transferredBy: 'PM',
    createdDate: '2026-09-20T00:00:00.000Z',
  },
];
const res4 = calculateTimeInCurrentFarm(empTransferredBack, transfersEmp4, targetDate);
assert.strictEqual(res4, '0 Years, 0 Months, 20 Days', `Expected '0 Years, 0 Months, 20 Days', got '${res4}'`);
console.log('✓ Scenario 4 Passed:', res4);

// Scenario 5: Future effective transfer date returns 'Not Started'
console.log('[Scenario 5] Future effective transfer date');
const empFutureTransfer = {
  employeeId: 'EMP-005',
  farm: 'GP-Farm-02',
  joiningDate: '2022-01-01',
};
const transfersEmp5: FarmTransferRecord[] = [
  {
    transferId: 'TF-301',
    employeeId: 'EMP-005',
    employeeName: 'Kamran',
    previousFarmId: 'GP-Farm-01',
    newFarmId: 'GP-Farm-02',
    previousDesignation: 'Worker',
    newDesignation: 'Supervisor',
    transferDate: '2027-01-01', // in the future relative to Oct 10, 2026
    transferredBy: 'PM',
    createdDate: '2026-10-01T00:00:00.000Z',
  },
];
const res5 = calculateTimeInCurrentFarm(empFutureTransfer, transfersEmp5, targetDate);
assert.strictEqual(res5, 'Not Started', `Expected 'Not Started', got '${res5}'`);
console.log('✓ Scenario 5 Passed: Future date returns Not Started');

// Scenario 6: Missing or invalid effective date returns 'N/A'
console.log('[Scenario 6] Missing or invalid effective date');
const empInvalid = {
  employeeId: 'EMP-006',
  farm: '',
  joiningDate: '',
};
const res6 = calculateTimeInCurrentFarm(empInvalid, [], targetDate);
assert.strictEqual(res6, 'N/A', `Expected 'N/A', got '${res6}'`);
console.log('✓ Scenario 6 Passed: Missing date returns N/A');

// Scenario 7: Time in Current Farm Filter validation
console.log('[Scenario 7] Time in Current Farm Filter logic');
// Emp4: 0 Years, 0 Months, 20 Days -> '<1M'
assert.strictEqual(matchesTimeInCurrentFarmFilter(empTransferredBack, transfersEmp4, '<1M', targetDate), true, 'Emp4 should match <1M');
assert.strictEqual(matchesTimeInCurrentFarmFilter(empTransferredBack, transfersEmp4, '1M-6M', targetDate), false, 'Emp4 should not match 1M-6M');

// Emp2: 1 Year, 6 Months, 0 Days -> '1Y-3Y'
assert.strictEqual(matchesTimeInCurrentFarmFilter(empTransferredOnce, transfersEmp2, '1Y-3Y', targetDate), true, 'Emp2 should match 1Y-3Y');
assert.strictEqual(matchesTimeInCurrentFarmFilter(empTransferredOnce, transfersEmp2, '3Y-5Y', targetDate), false, 'Emp2 should not match 3Y-5Y');

// Emp3: 3 Years, 2 Months, 9 Days -> '3Y-5Y'
assert.strictEqual(matchesTimeInCurrentFarmFilter(empTransferredMulti, transfersEmp3, '3Y-5Y', targetDate), true, 'Emp3 should match 3Y-5Y');
assert.strictEqual(matchesTimeInCurrentFarmFilter(empTransferredMulti, transfersEmp3, '1Y-3Y', targetDate), false, 'Emp3 should not match 1Y-3Y');

// Emp1: 2 Years, 0 Months, 5 Days -> '1Y-3Y'
assert.strictEqual(matchesTimeInCurrentFarmFilter(empNeverTransferred, [], '1Y-3Y', targetDate), true, 'Emp1 should match 1Y-3Y');

// 'ALL' matches all valid records
assert.strictEqual(matchesTimeInCurrentFarmFilter(empNeverTransferred, [], 'ALL', targetDate), true, 'Emp1 should match ALL');
assert.strictEqual(matchesTimeInCurrentFarmFilter(empTransferredOnce, transfersEmp2, 'ALL', targetDate), true, 'Emp2 should match ALL');

// Missing/Invalid safely excluded from duration ranges
assert.strictEqual(matchesTimeInCurrentFarmFilter(empInvalid, [], '<1M', targetDate), false, 'Invalid should not match <1M');
assert.strictEqual(matchesTimeInCurrentFarmFilter(empInvalid, [], '1Y-3Y', targetDate), false, 'Invalid should not match 1Y-3Y');

console.log('✓ Scenario 7 Passed: Filter evaluations accurate across all buckets.');

// Scenario 8: Employee initialized with lastTransferDate on employee creation (CHANGE 2)
console.log('[Scenario 8] Employee created with lastTransferDate as initial farm assignment');
const empWithInitialTf = {
  employeeId: 'EMP-008',
  farm: 'GP-Farm-02',
  joiningDate: '2020-01-01',
  lastTransferDate: '2023-04-10', // 3 years, 6 months, 0 days before Oct 10, 2026
};
// With no prior transfer history in collection
const res8a = calculateTimeInCurrentFarm(empWithInitialTf, [], targetDate);
assert.strictEqual(res8a, '3 Years, 6 Months, 0 Days', `Expected '3 Years, 6 Months, 0 Days', got '${res8a}'`);
console.log('✓ Scenario 8a Passed: lastTransferDate correctly used without requiring subsequent transfer.');

// With initial transfer record created by employee creation
const initRecord: FarmTransferRecord = {
  transferId: 'TF-INIT-EMP-008',
  employeeId: 'EMP-008',
  employeeName: 'Salman',
  previousFarmId: '',
  newFarmId: 'GP-Farm-02',
  previousDesignation: '',
  newDesignation: 'Worker',
  transferDate: '2023-04-10',
  transferRemarks: 'Initial Farm Assignment - Initialized from employee creation data',
  transferredBy: 'System Initialization',
  createdDate: '2023-04-10T00:00:00.000Z',
};
const res8b = calculateTimeInCurrentFarm(empWithInitialTf, [initRecord], targetDate);
assert.strictEqual(res8b, '3 Years, 6 Months, 0 Days', `Expected '3 Years, 6 Months, 0 Days', got '${res8b}'`);
console.log('✓ Scenario 8b Passed: Initial farm assignment record correctly calculates duration.');

// Scenario 9: Time Spent at Farm for historical vs current assignments (CHANGE 3)
console.log('[Scenario 9] Time Spent at Farm for Transfer History');
const empMultiHistory = {
  employeeId: 'EMP-009',
  farm: 'GP-Farm-03',
  joiningDate: '2021-01-01',
};
const historyRecords: FarmTransferRecord[] = [
  {
    transferId: 'TF-HIST-1',
    employeeId: 'EMP-009',
    employeeName: 'Tariq',
    previousFarmId: '',
    newFarmId: 'GP-Farm-01',
    previousDesignation: '',
    newDesignation: 'Worker',
    transferDate: '2022-01-10', // Start at Farm 01
    transferredBy: 'Admin',
    createdDate: '2022-01-10T00:00:00.000Z',
  },
  {
    transferId: 'TF-HIST-2',
    employeeId: 'EMP-009',
    employeeName: 'Tariq',
    previousFarmId: 'GP-Farm-01',
    newFarmId: 'GP-Farm-02',
    previousDesignation: 'Worker',
    newDesignation: 'Worker',
    transferDate: '2024-06-15', // Transferred to Farm 02 (Farm 01 ended on this date)
    transferredBy: 'Admin',
    createdDate: '2024-06-15T00:00:00.000Z',
  },
  {
    transferId: 'TF-HIST-3',
    employeeId: 'EMP-009',
    employeeName: 'Tariq',
    previousFarmId: 'GP-Farm-02',
    newFarmId: 'GP-Farm-03',
    previousDesignation: 'Worker',
    newDesignation: 'Supervisor',
    transferDate: '2025-09-20', // Transferred to Farm 03 (Current Farm, Farm 02 ended on this date)
    transferredBy: 'Admin',
    createdDate: '2025-09-20T00:00:00.000Z',
  },
];

// Historical Farm 01: from 2022-01-10 to 2024-06-15 (2 Years, 5 Months, 5 Days)
const spent1 = calculateTimeSpentAtFarm(historyRecords[0], historyRecords, empMultiHistory, targetDate);
assert.strictEqual(spent1.isCurrent, false, 'Record 1 should not be current');
assert.strictEqual(spent1.durationText, '2 Years, 5 Months, 5 Days', `Expected '2 Years, 5 Months, 5 Days', got '${spent1.durationText}'`);
console.log('✓ Scenario 9a Passed: Historical Farm 01 duration:', spent1.durationText);

// Historical Farm 02: from 2024-06-15 to 2025-09-20 (1 Year, 3 Months, 5 Days)
const spent2 = calculateTimeSpentAtFarm(historyRecords[1], historyRecords, empMultiHistory, targetDate);
assert.strictEqual(spent2.isCurrent, false, 'Record 2 should not be current');
assert.strictEqual(spent2.durationText, '1 Year, 3 Months, 5 Days', `Expected '1 Year, 3 Months, 5 Days', got '${spent2.durationText}'`);
console.log('✓ Scenario 9b Passed: Historical Farm 02 duration:', spent2.durationText);

// Current Farm 03: from 2025-09-20 to targetDate (2026-10-10) -> (1 Year, 0 Months, 20 Days)
const spent3 = calculateTimeSpentAtFarm(historyRecords[2], historyRecords, empMultiHistory, targetDate);
assert.strictEqual(spent3.isCurrent, true, 'Record 3 should be current');
assert.strictEqual(spent3.durationText, '1 Year, 0 Months, 20 Days', `Expected '1 Year, 0 Months, 20 Days', got '${spent3.durationText}'`);
console.log('✓ Scenario 9c Passed: Current Farm 03 duration:', spent3.durationText);

console.log('--- ALL TIME IN CURRENT FARM & FILTER TESTS PASSED! ---');
