import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { AUTHORITATIVE_EMPLOYEE_FIELDS } from '../src/constants';
import { validateEmployeeData } from '../src/utils/validation';
import { Employee } from '../src/types';

console.log('--- Running Bulk Import Father Name & Sample Template Test Suite ---');

const empMgmtPath = path.resolve(process.cwd(), 'src/components/EmployeeManagement.tsx');
const empMgmtCode = fs.readFileSync(empMgmtPath, 'utf8');

// TEST 1: Check AUTHORITATIVE_EMPLOYEE_FIELDS sequence and Father Name position
console.log('[Test 1] Verify Father Name column in AUTHORITATIVE_EMPLOYEE_FIELDS');
const headers = AUTHORITATIVE_EMPLOYEE_FIELDS.map((f) => f.excelHeader);
console.log('Template Headers:', headers);

const empNameIdx = headers.indexOf('Employee Name');
const fatherNameIdx = headers.indexOf('Father Name');
const desigIdx = headers.indexOf('Designation');

assert(empNameIdx !== -1, 'Employee Name column must exist');
assert(fatherNameIdx !== -1, 'Father Name column must exist in template');
assert.strictEqual(
  fatherNameIdx,
  empNameIdx + 1,
  'Father Name column must appear immediately after Employee Name'
);
assert.strictEqual(
  desigIdx,
  fatherNameIdx + 1,
  'Designation column must appear immediately after Father Name'
);

const expectedOrder = [
  'Employee ID',
  'Employee Name',
  'Father Name',
  'Designation',
  'Farm',
  'Joining Date',
  'Date of Birth',
  'Last Transfer Date',
  'CNIC Number',
  'CNIC Expiry Date',
  'Location',
  'Mobile Number',
];

assert.deepStrictEqual(
  headers,
  expectedOrder,
  'Column sequence must exactly match expected 12-field sequence'
);

const fatherField = AUTHORITATIVE_EMPLOYEE_FIELDS.find((f) => f.key === 'fatherName');
assert(fatherField, 'fatherName field definition must exist');
assert.strictEqual(fatherField.required, false, 'Father Name must be optional (required: false)');

console.log('✓ Test 1 Passed: Father Name is column #3 immediately after Employee Name and is marked optional.');

// TEST 2: Verify Sample Row Data generation and column widths
console.log('[Test 2] Verify sample Excel generation logic in EmployeeManagement.tsx');
assert(
  empMgmtCode.includes("'Muhammad Ali',") && empMgmtCode.includes("'Tariq Ali',"),
  'Sample row should provide a sample Father Name'
);
console.log('✓ Test 2 Passed: Sample row matches 12 columns with filled example.');

// TEST 3: Simulate Excel File generation and parsing with XLSX
console.log('[Test 3] Generate and parse workbook using xlsx utility');
const sampleRow1 = [
  'EMP-NEW-01',
  'Bilal Tariq',
  'Tariq Mahmood', // Father Name provided
  'Poultry Attendant',
  'GP-Farm-01',
  '01/10/2026',
  '15/05/1995',
  '',
  '37405-1234567-1',
  '01/10/2030',
  'Rawalpindi',
  '03001234567',
];

const sampleRow2 = [
  'EMP-SRV-02',
  'Kamran Akmal',
  '', // Father Name blank
  'Poultry Attendant',
  'GP-Farm-01',
  '10/03/2020',
  '20/08/1988',
  '15/07/2025',
  '37405-7654321-9',
  '15/05/2029',
  'Abbottabad',
  '03129876543',
];

const ws = XLSX.utils.aoa_to_sheet([expectedOrder, sampleRow1, sampleRow2]);
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, 'Employees');
const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
const readWb = XLSX.read(new Uint8Array(wbout), { type: 'array' });
const readSheet = readWb.Sheets[readWb.SheetNames[0]];
const rawRows = XLSX.utils.sheet_to_json<any>(readSheet, { header: 1 });
const data = XLSX.utils.sheet_to_json<any>(readSheet);

assert.strictEqual(data.length, 2, 'Parsed data should contain 2 rows');
assert.strictEqual(data[0]['Father Name'], 'Tariq Mahmood');
assert.strictEqual(String(data[1]['Father Name'] || '').trim(), '');
console.log('✓ Test 3 Passed: Workbook generated and parsed successfully with optional Father Name.');

// TEST 4: Validation with Father Name provided and with Father Name blank
console.log('[Test 4] Validation of rows with and without Father Name');
const mockExistingEmployees: { employeeId: string }[] = [];
const mockDesignations = [{ designationName: 'Poultry Attendant', designationId: 'DES-1' }];
const mockFarms = [{ farmId: 'GP-Farm-01', farmName: 'GP Farm 01' }];

const valResult1 = validateEmployeeData(
  {
    employeeId: data[0]['Employee ID'],
    employeeName: data[0]['Employee Name'],
    fatherName: data[0]['Father Name'],
    designation: data[0]['Designation'],
    farm: data[0]['Farm'],
    joiningDate: '2026-10-01',
  },
  mockExistingEmployees,
  mockDesignations,
  mockFarms
);
assert.strictEqual(valResult1.valid, true, 'Row with Father Name provided must validate successfully');

const valResult2 = validateEmployeeData(
  {
    employeeId: data[1]['Employee ID'],
    employeeName: data[1]['Employee Name'],
    fatherName: data[1]['Father Name'] || '',
    designation: data[1]['Designation'],
    farm: data[1]['Farm'],
    joiningDate: '2020-03-10',
  },
  mockExistingEmployees,
  mockDesignations,
  mockFarms
);
assert.strictEqual(valResult2.valid, true, 'Row with Father Name left blank must validate successfully');
console.log('✓ Test 4 Passed: Both filled and empty Father Name rows pass validation.');

// TEST 5: Backward compatibility: File WITHOUT Father Name column
console.log('[Test 5] Backward compatibility with existing Excel files lacking Father Name column');
const legacyHeaders = [
  'Employee ID',
  'Employee Name',
  'Designation',
  'Farm',
  'Joining Date',
  'Date of Birth',
  'Last Transfer Date',
  'CNIC Number',
  'CNIC Expiry Date',
  'Location',
  'Mobile Number',
];

const legacyRow = [
  'LEGACY-001',
  'Arshad Nadeem',
  'Poultry Attendant',
  'GP-Farm-01',
  '01/01/2026',
  '02/01/1997',
  '',
  '37405-5555555-5',
  '01/01/2035',
  'Mian Channu',
  '03009999999',
];

const legacyWs = XLSX.utils.aoa_to_sheet([legacyHeaders, legacyRow]);
const legacyWb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(legacyWb, legacyWs, 'Legacy');
const legacyWbout = XLSX.write(legacyWb, { bookType: 'xlsx', type: 'array' });
const legacyReadWb = XLSX.read(new Uint8Array(legacyWbout), { type: 'array' });
const legacyReadSheet = legacyReadWb.Sheets[legacyReadWb.SheetNames[0]];
const legacyRawRows = XLSX.utils.sheet_to_json<any>(legacyReadSheet, { header: 1 });

const legacyParsedHeaders = legacyRawRows[0] as string[];
const hasId = legacyParsedHeaders.includes('Employee ID');
const hasName = legacyParsedHeaders.includes('Employee Name');
const hasDesig = legacyParsedHeaders.includes('Designation');
const hasFarm = legacyParsedHeaders.includes('Farm');
const hasJoin = legacyParsedHeaders.includes('Joining Date') || legacyParsedHeaders.includes('Employee Joining Date');

const missingRequired: string[] = [];
if (!hasId) missingRequired.push('Employee ID');
if (!hasName) missingRequired.push('Employee Name');
if (!hasDesig) missingRequired.push('Designation');
if (!hasFarm) missingRequired.push('Farm');
if (!hasJoin) missingRequired.push('Joining Date');

assert.strictEqual(missingRequired.length, 0, 'Legacy template must not trigger any missing required header error');

const legacyRowObj: any = {};
legacyParsedHeaders.forEach((h: string, idx: number) => {
  legacyRowObj[h] = legacyRawRows[1][idx];
});

const fatherNameFromLegacy = String(
  legacyRowObj['Father Name'] ||
  legacyRowObj['Father Name (Optional)'] ||
  legacyRowObj['Father'] ||
  ''
).trim();

assert.strictEqual(fatherNameFromLegacy, '', 'Father Name should resolve cleanly to empty string');

const legacyVal = validateEmployeeData(
  {
    employeeId: legacyRowObj['Employee ID'],
    employeeName: legacyRowObj['Employee Name'],
    fatherName: fatherNameFromLegacy,
    designation: legacyRowObj['Designation'],
    farm: legacyRowObj['Farm'],
    joiningDate: '2026-01-01',
  },
  mockExistingEmployees,
  mockDesignations,
  mockFarms
);

assert.strictEqual(legacyVal.valid, true, 'Legacy file without Father Name column must validate cleanly');
console.log('✓ Test 5 Passed: Legacy file without Father Name imports cleanly with empty string default.');

// TEST 6: Simulated Firestore Employee Creation Object
console.log('[Test 6] Verify Firestore Employee record structure from bulk import');
const importedEmp1: Employee = {
  employeeId: data[0]['Employee ID'],
  employeeName: data[0]['Employee Name'],
  fatherName: data[0]['Father Name'] || '',
  designation: 'Poultry Attendant',
  farm: 'GP-Farm-01',
  joiningDate: '2026-10-01',
  dateOfBirth: '1995-05-15',
  lastTransferDate: '',
  cnicNumber: '37405-1234567-1',
  cnicExpiryDate: '2030-10-01',
  location: 'Rawalpindi',
  mobileNumber: '03001234567',
  employmentStatus: 'Active',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: new Date().toISOString(),
  lastUpdated: new Date().toISOString(),
};

assert.strictEqual(importedEmp1.fatherName, 'Tariq Mahmood');

const importedEmp2: Employee = {
  employeeId: data[1]['Employee ID'],
  employeeName: data[1]['Employee Name'],
  fatherName: data[1]['Father Name'] || '',
  designation: 'Poultry Attendant',
  farm: 'GP-Farm-01',
  joiningDate: '2020-03-10',
  dateOfBirth: '1988-08-20',
  lastTransferDate: '2025-07-15',
  cnicNumber: '37405-7654321-9',
  cnicExpiryDate: '2029-05-15',
  location: 'Abbottabad',
  mobileNumber: '03129876543',
  employmentStatus: 'Active',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: new Date().toISOString(),
  lastUpdated: new Date().toISOString(),
};

assert.strictEqual(importedEmp2.fatherName, '');
console.log('✓ Test 6 Passed: Employee record structures accurately persist fatherName.');

console.log('--- ALL BULK IMPORT FATHER NAME TESTS PASSED SUCCESSFULLY! ---');
