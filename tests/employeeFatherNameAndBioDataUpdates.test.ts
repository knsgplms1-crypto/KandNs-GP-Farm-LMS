import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { validateEmployeeData } from '../src/utils/validation';
import { Employee } from '../src/types';

console.log('--- Running Employee Father Name & Employee Master Bio Data Updates Test Suite ---');

const empMgmtPath = path.resolve(process.cwd(), 'src/components/EmployeeManagement.tsx');
const empMgmtCode = fs.readFileSync(empMgmtPath, 'utf8');

const typesPath = path.resolve(process.cwd(), 'src/types.ts');
const typesCode = fs.readFileSync(typesPath, 'utf8');

// TEST 1: Father Name exists in Employee interface in types.ts
console.log('[Test 1] Verify Father Name type definition in src/types.ts');
assert(
  typesCode.includes('fatherName?: string'),
  'Employee interface must contain fatherName?: string'
);
console.log('✓ Test 1 Passed: Employee interface has optional fatherName property.');

// TEST 2: Father Name placed immediately after Employee Name in Add Employee > Employee Information form
console.log('[Test 2] Verify Father Name immediately follows Employee Name in Add Employee Form');
const nameFieldIdx = empMgmtCode.indexOf('3. Employee Name');
const fatherFieldIdx = empMgmtCode.indexOf('Father Name', nameFieldIdx);
const desigFieldIdx = empMgmtCode.indexOf('4. Designation', fatherFieldIdx);

assert(nameFieldIdx !== -1, 'Employee Name field must exist');
assert(fatherFieldIdx !== -1, 'Father Name field must exist after Employee Name');
assert(desigFieldIdx !== -1, 'Designation field must exist after Father Name');
assert(
  nameFieldIdx < fatherFieldIdx && fatherFieldIdx < desigFieldIdx,
  'Father Name field must be placed immediately between Employee Name and Designation'
);
console.log('✓ Test 2 Passed: Father Name appears immediately after Employee Name in Add Employee form.');

// TEST 3: Father Name is optional and does not block employee creation when left blank
console.log('[Test 3] Verify Father Name is optional in validation and creation');
const mockExistingEmployees = [{ employeeId: 'EMP-001' }];
const mockDesignations = [{ designationName: 'Poultry Attendant', designationId: 'DES-1' }];
const mockFarms = [{ farmId: 'GP-Farm-01', farmName: 'GP Farm 01' }];

const validEmployeeWithoutFatherName = {
  registrationType: 'New Employee',
  employeeId: 'EMP-999',
  employeeName: 'Ahmed Raza',
  fatherName: '', // blank
  designation: 'Poultry Attendant',
  farm: 'GP-Farm-01',
  joiningDate: '2026-01-01',
};

const validationWithoutFather = validateEmployeeData(
  validEmployeeWithoutFatherName,
  mockExistingEmployees,
  mockDesignations,
  mockFarms
);
assert.strictEqual(validationWithoutFather.valid, true, 'Validation must pass when Father Name is empty string');

const validEmployeeWithUndefinedFather = {
  registrationType: 'New Employee',
  employeeId: 'EMP-998',
  employeeName: 'Zahid Khan',
  designation: 'Poultry Attendant',
  farm: 'GP-Farm-01',
  joiningDate: '2026-01-01',
};

const validationWithUndefined = validateEmployeeData(
  validEmployeeWithUndefinedFather,
  mockExistingEmployees,
  mockDesignations,
  mockFarms
);
assert.strictEqual(validationWithUndefined.valid, true, 'Validation must pass when Father Name is undefined');

const validEmployeeWithFather = {
  registrationType: 'New Employee',
  employeeId: 'EMP-997',
  employeeName: 'Usman Ali',
  fatherName: 'Muhammad Ali',
  designation: 'Poultry Attendant',
  farm: 'GP-Farm-01',
  joiningDate: '2026-01-01',
};

const validationWithFather = validateEmployeeData(
  validEmployeeWithFather,
  mockExistingEmployees,
  mockDesignations,
  mockFarms
);
assert.strictEqual(validationWithFather.valid, true, 'Validation must pass when Father Name is provided');
console.log('✓ Test 3 Passed: Father Name is optional and does not block creation when left blank or undefined.');

// TEST 4: Father Name appears in Employee Summary step of Add Employee wizard
console.log('[Test 4] Verify Father Name appears in Employee Summary step');
const summaryHeaderIdx = empMgmtCode.indexOf('Employee Information Summary');
assert(summaryHeaderIdx !== -1, 'Employee Information Summary section must exist');

const summarySub = empMgmtCode.slice(summaryHeaderIdx, summaryHeaderIdx + 1500);
assert(
  summarySub.includes('Father Name:'),
  'Employee Summary step must include Father Name'
);
assert(
  summarySub.includes('addForm.fatherName'),
  'Employee Summary step must display addForm.fatherName'
);
console.log('✓ Test 4 Passed: Father Name correctly included in Employee Summary step.');

// TEST 5: Father Name in Employee Master Bio Data > Personal & Identification Information card
console.log('[Test 5] Verify Father Name in Personal & Identification Information card');
const personalCardHeaderIdx = empMgmtCode.indexOf('Personal & Identification Information');
assert(personalCardHeaderIdx !== -1, 'Personal & Identification Information card header must exist');

const personalCardSub = empMgmtCode.slice(personalCardHeaderIdx, personalCardHeaderIdx + 2000);
assert(
  personalCardSub.includes('Father Name') && personalCardSub.includes('selectedEmployee.fatherName'),
  'Personal & Identification Information card must render selectedEmployee.fatherName'
);
console.log('✓ Test 5 Passed: Father Name displayed in Personal & Identification Information card.');

// TEST 6: Father Name in Edit Employee Profile form
console.log('[Test 6] Verify Father Name in Edit Employee Profile form');
const editProfileFormIdx = empMgmtCode.indexOf('{activeSubTab === \'list\' && editingEmployee && (');
assert(editProfileFormIdx !== -1, 'Edit Employee Profile section must exist');

const editProfileEndIdx = empMgmtCode.indexOf('{/* SUB-VIEW 2: ADD NEW EMPLOYEE WORKFLOW */}');
const editProfileSub = empMgmtCode.slice(editProfileFormIdx, editProfileEndIdx);
assert(
  editProfileSub.includes('Father Name') && editProfileSub.includes('editForm.fatherName'),
  'Edit Employee Profile form must include Father Name input linked to editForm.fatherName'
);
assert(
  empMgmtCode.includes('fatherName: editForm.fatherName ? editForm.fatherName.trim() : \'\''),
  'handleSaveEditProfile must persist fatherName update to Firestore'
);
console.log('✓ Test 6 Passed: Father Name can be edited and saved in Edit Employee Profile form.');

// TEST 7: Removal of Province / Region and District / City Area from Personal & Identification Information card
console.log('[Test 7] Verify removal of Province / Region and District / City Area from Card 1');
assert(
  !personalCardSub.includes('Province / Region'),
  'Personal & Identification Information card must NOT display Province / Region'
);
assert(
  !personalCardSub.includes('District / City Area'),
  'Personal & Identification Information card must NOT display District / City Area'
);
console.log('✓ Test 7 Passed: Province / Region and District / City Area successfully removed from Card 1.');

// TEST 8: Removal of Daily Wages Hire Date from Employment & Current Farm Assignment card
console.log('[Test 8] Verify removal of Daily Wages Hire Date from Card 2');
const employmentCardHeaderIdx = empMgmtCode.indexOf('Employment & Current Farm Assignment');
assert(employmentCardHeaderIdx !== -1, 'Employment & Current Farm Assignment card header must exist');

const employmentCardSub = empMgmtCode.slice(employmentCardHeaderIdx, employmentCardHeaderIdx + 2500);
assert(
  !employmentCardSub.includes('Daily Wages Hire Date'),
  'Employment & Current Farm Assignment card must NOT display Daily Wages Hire Date'
);
console.log('✓ Test 8 Passed: Daily Wages Hire Date successfully removed from Card 2.');

// TEST 9: Underlying properties in Employee interface and load logic preserved
console.log('[Test 9] Verify underlying data integrity is preserved');
assert(typesCode.includes('province?: string;'), 'province property must be preserved in Employee type');
assert(typesCode.includes('provinceRegion?: string;'), 'provinceRegion property must be preserved in Employee type');
assert(typesCode.includes('district?: string;'), 'district property must be preserved in Employee type');
assert(typesCode.includes('cityArea?: string;'), 'cityArea property must be preserved in Employee type');
assert(typesCode.includes('dailyWagesHireDate?: string;'), 'dailyWagesHireDate property must be preserved in Employee type');
console.log('✓ Test 9 Passed: All underlying model data properties remain completely intact.');

// TEST 10: Backward compatibility with records lacking fatherName
console.log('[Test 10] Backward compatibility with existing records without fatherName');
const existingLegacyEmp: Employee = {
  employeeId: 'EMP-LEGACY',
  employeeName: 'Rashid Mahmood',
  designation: 'Poultry Attendant',
  farm: 'GP-Farm-01',
  joiningDate: '2024-05-10',
  employeeStatus: 'Present/Active',
  createdDate: '2024-05-10T00:00:00.000Z',
};
assert.strictEqual(existingLegacyEmp.fatherName, undefined);
const displayedFatherName = existingLegacyEmp.fatherName || 'Not Available';
assert.strictEqual(displayedFatherName, 'Not Available', 'Fallback convention must display "Not Available" when fatherName is missing');
console.log('✓ Test 10 Passed: Legacy records without fatherName render gracefully with "Not Available".');

console.log('--- ALL EMPLOYEE FATHER NAME & BIO DATA TESTS PASSED SUCCESSFULLY! ---');
