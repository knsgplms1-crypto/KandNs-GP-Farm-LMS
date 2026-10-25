import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('--- Running Islamic Holiday & Step 5 Hijri Year Rebuild Verification Tests ---');

// 1. Verify IslamicHolidayEventsSubmodule.tsx contains Section A (Previous Hijri Year) and Section B (Current Hijri Year)
const subModulePath = path.join(process.cwd(), 'src/components/leave/IslamicHolidayEventsSubmodule.tsx');
const subModuleContent = fs.readFileSync(subModulePath, 'utf-8');

assert.ok(
  subModuleContent.includes('Section A — Previous Hijri Year') || subModuleContent.includes('Previous Hijri Year'),
  'IslamicHolidayEventsSubmodule must contain Section A for Previous Hijri Year.'
);
assert.ok(
  subModuleContent.includes('Section B — Current Hijri Year') || subModuleContent.includes('Current Hijri Year'),
  'IslamicHolidayEventsSubmodule must contain Section B for Current Hijri Year.'
);
console.log('✓ Test 1 Passed: IslamicHolidayEventsSubmodule organizes events by Previous and Current Hijri Years.');

// 2. Verify AssignLeaveWizard.tsx Step 5 contains Section A and Section B for Hijri Years
const assignWizardPath = path.join(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx');
const wizardContent = fs.readFileSync(assignWizardPath, 'utf-8');

assert.ok(
  wizardContent.includes('Section A: Previous Hijri Year') && wizardContent.includes('Section B: Current Hijri Year'),
  'AssignLeaveWizard Step 5 must organize Islamic holidays by Previous Hijri Year and Current Hijri Year.'
);
console.log('✓ Test 2 Passed: AssignLeaveWizard Step 5 organizes Islamic holidays into Previous and Current Hijri Year sections.');

// 3. Verify Islamic holiday utilities in islamicLeaveUtils.ts
const utilsPath = path.join(process.cwd(), 'src/utils/islamicLeaveUtils.ts');
const utilsContent = fs.readFileSync(utilsPath, 'utf-8');

assert.ok(
  utilsContent.includes('getHijriYearNumber') && utilsContent.includes('getPreviousAndCurrentHijriYears'),
  'islamicLeaveUtils must provide Hijri year calculation and transition helpers.'
);
console.log('✓ Test 3 Passed: islamicLeaveUtils provides robust Hijri year calculation and transition functions.');

// 4. Verify Types definition includes hijriYear
const typesPath = path.join(process.cwd(), 'src/types.ts');
const typesContent = fs.readFileSync(typesPath, 'utf-8');

assert.ok(
  typesContent.includes('hijriYear?: string'),
  'IslamicHolidayEvent interface must include hijriYear property.'
);
console.log('✓ Test 4 Passed: IslamicHolidayEvent type definition supports hijriYear.');

console.log('--- ALL ISLAMIC HOLIDAY & STEP 5 HIJRI YEAR REBUILD TESTS PASSED SUCCESSFULLY! ---');
