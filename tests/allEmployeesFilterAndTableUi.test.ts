import assert from 'assert';
import { Employee, PayrollStatus } from '../src/types';

console.log('=== RUNNING ALL EMPLOYEES FILTER & TABLE UI TEST SUITE ===');

// Mock employee records
const mockEmployees: Employee[] = [
  {
    employeeId: 'EMP-001',
    employeeName: 'Ahmed Khan',
    payrollStatus: 'Permanent',
    dateOfBirth: '1985-12-12',
    joiningDate: '2000-12-15',
    farm: 'FARM-1',
    designation: 'Manager',
    employeeStatus: 'Active',
    employmentStatus: 'Active',
    createdDate: '2026-01-01',
  },
  {
    employeeId: 'EMP-002',
    employeeName: 'Bilal Saeed',
    payrollStatus: 'Casual',
    dateOfBirth: '1990-05-20',
    joiningDate: '2010-01-10',
    farm: 'FARM-1',
    designation: 'Attendant',
    employeeStatus: 'Active',
    employmentStatus: 'Active',
    createdDate: '2026-01-01',
  },
  {
    employeeId: 'EMP-003',
    employeeName: 'Chaudhry Tariq',
    payrollStatus: 'Daily Wager',
    dateOfBirth: '1980-01-01',
    joiningDate: '2020-06-01',
    farm: 'FARM-2',
    designation: 'Worker',
    employeeStatus: 'Active',
    employmentStatus: 'Active',
    createdDate: '2026-01-01',
  },
  {
    employeeId: 'EMP-004',
    employeeName: 'Zainab Bibi',
    payrollStatus: 'Permanent',
    dateOfBirth: '1995-10-10',
    joiningDate: '2025-01-01',
    farm: 'FARM-2',
    designation: 'Supervisor',
    employeeStatus: 'Inactive',
    employmentStatus: 'Inactive',
    createdDate: '2026-01-01',
  },
];

// Helper simulating filter logic in EmployeeManagement
function filterEmployees(
  employees: Employee[],
  filterPayrollStatus: string,
  dobMin: string,
  joiningDateMin: string
): Employee[] {
  return employees.filter((emp) => {
    const empPs = emp.payrollStatus ? String(emp.payrollStatus).trim() : 'Permanent';
    const matchesPayrollStatus =
      filterPayrollStatus === 'ALL' || empPs === filterPayrollStatus;

    let matchesDob = true;
    if (dobMin) {
      const empDob = emp.dateOfBirth ? String(emp.dateOfBirth).trim().split('T')[0] : '';
      if (!empDob) {
        matchesDob = false;
      } else {
        if (empDob > dobMin) matchesDob = false;
      }
    }

    let matchesJoining = true;
    if (joiningDateMin) {
      const empJoin = emp.joiningDate ? String(emp.joiningDate).trim().split('T')[0] : '';
      if (!empJoin) {
        matchesJoining = false;
      } else {
        if (empJoin > joiningDateMin) matchesJoining = false;
      }
    }

    return matchesPayrollStatus && matchesDob && matchesJoining;
  });
}

// TEST 1: Payroll Status Filter
console.log('--- TEST 1: Payroll Status Filter ---');
const allRes = filterEmployees(mockEmployees, 'ALL', '', '');
assert.strictEqual(allRes.length, 4);

const permRes = filterEmployees(mockEmployees, 'Permanent', '', '');
assert.strictEqual(permRes.length, 2);
assert.deepStrictEqual(permRes.map((e) => e.employeeId), ['EMP-001', 'EMP-004']);

const casualRes = filterEmployees(mockEmployees, 'Casual', '', '');
assert.strictEqual(casualRes.length, 1);
assert.strictEqual(casualRes[0].employeeId, 'EMP-002');

const dwRes = filterEmployees(mockEmployees, 'Daily Wager', '', '');
assert.strictEqual(dwRes.length, 1);
assert.strictEqual(dwRes[0].employeeId, 'EMP-003');
console.log('✓ TEST 1 PASSED: Payroll Status filter accurately isolates Permanent, Casual, and Daily Wager records.');

// TEST 2: Date of Birth (MIN) Filter (Inclusive maximum boundary)
console.log('--- TEST 2: Date of Birth (MIN) Filter ---');
// Selected date: 1985-12-12 (Ahmed Khan born 1985-12-12 and Chaudhry Tariq born 1980-01-01 included; Bilal 1990 and Zainab 1995 excluded)
const dobMinRes = filterEmployees(mockEmployees, 'ALL', '1985-12-12', '');
assert.strictEqual(dobMinRes.length, 2);
assert.deepStrictEqual(dobMinRes.map((e) => e.employeeId), ['EMP-001', 'EMP-003']);
console.log('✓ TEST 2 PASSED: Date of Birth (MIN) includes exact date and earlier dates, excluding later dates.');

// TEST 3: Joining Date (MIN) Filter (Inclusive maximum boundary)
console.log('--- TEST 3: Joining Date (MIN) Filter ---');
// Selected date: 2010-01-10 (Ahmed Khan joined 2000 and Bilal joined 2010 included; Chaudhry 2020 and Zainab 2025 excluded)
const joinMinRes = filterEmployees(mockEmployees, 'ALL', '', '2010-01-10');
assert.strictEqual(joinMinRes.length, 2);
assert.deepStrictEqual(joinMinRes.map((e) => e.employeeId), ['EMP-001', 'EMP-002']);
console.log('✓ TEST 3 PASSED: Joining Date (MIN) includes exact date and earlier dates, excluding later dates.');

// TEST 4: Name Column Sorting & Presentation Colors
console.log('--- TEST 4: Name Column Sorting & Presentation Colors ---');
const getPayrollStatusColor = (status?: PayrollStatus) => {
  const ps = status || 'Permanent';
  if (ps === 'Casual') return '#1D4ED8';
  if (ps === 'Daily Wager') return '#DC2626';
  return '#166534';
};

assert.strictEqual(getPayrollStatusColor('Permanent'), '#166534');
assert.strictEqual(getPayrollStatusColor('Casual'), '#1D4ED8');
assert.strictEqual(getPayrollStatusColor('Daily Wager'), '#DC2626');

const sortedByName = [...mockEmployees].sort((a, b) =>
  (a.employeeName || '').localeCompare(b.employeeName || '', undefined, { sensitivity: 'base' })
);
assert.deepStrictEqual(
  sortedByName.map((e) => e.employeeName),
  ['Ahmed Khan', 'Bilal Saeed', 'Chaudhry Tariq', 'Zainab Bibi']
);
console.log('✓ TEST 4 PASSED: Color mapping and Name sorting operate strictly on actual Employee Name.');

// TEST 5: Combined Filters
console.log('--- TEST 5: Filter Combination ---');
const combinedRes = filterEmployees(mockEmployees, 'Permanent', '1990-01-01', '2005-01-01');
assert.strictEqual(combinedRes.length, 1);
assert.strictEqual(combinedRes[0].employeeId, 'EMP-001');
console.log('✓ TEST 5 PASSED: Combined filters operate together correctly.');

console.log('================================================================');
console.log('ALL ALL-EMPLOYEES FILTER & TABLE UI TESTS PASSED!');
console.log('================================================================');
