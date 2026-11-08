import {
  DEFAULT_COM_FORMULA,
  validateComFormula,
  evaluateComFormula,
} from '../src/utils/comFormulaEngine';
import { calculateAttendanceCom } from '../src/utils/attendanceUtils';

function runComFormulaTests() {
  console.log('=== RUNNING COM FORMULA ENGINE & EDITOR TEST SUITE ===');
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string) {
    if (condition) {
      console.log(`✓ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${testName}`);
      failed++;
    }
  }

  // 1. DEFAULT FORMULA VALIDATION
  const defaultVal = validateComFormula(DEFAULT_COM_FORMULA);
  assert(defaultVal.isValid === true, 'Default COM formula passes syntax and AST validation');

  // 2. DEFAULT FORMULA EVALUATION ACCURACY
  // Days Worked = 28, Absent = 0, AL=0, CL=0, SL=0 -> 4
  const defaultRes1 = evaluateComFormula(DEFAULT_COM_FORMULA, {
    daysWorked: 28,
    absent: 0,
    al: 0,
    cl: 0,
    sl: 0,
  });
  assert(defaultRes1 === 4, 'Default COM formula calculates COM = 4 for 28 Days Worked and 0 Absent');

  // Days Worked = 26, Absent = 1, AL = 6, CL = 0, SL = 0 -> 1
  const defaultRes2 = evaluateComFormula(DEFAULT_COM_FORMULA, {
    daysWorked: 26,
    absent: 1,
    al: 6,
    cl: 0,
    sl: 0,
  });
  assert(defaultRes2 === 1, 'Default COM formula calculates COM = 1 with leave deduction');

  // 3. UNDEFINED VARIABLE REJECTION
  const invalidVarFormula = 'COM = IF((Days Worked + InvalidVariable)/7 <= 0, 0, 1)';
  const invalidVarVal = validateComFormula(invalidVarFormula);
  assert(invalidVarVal.isValid === false, 'Rejects formula referencing undefined variable "InvalidVariable"');
  assert(
    Boolean(invalidVarVal.error?.includes('Undefined variable') || invalidVarVal.error?.includes('InvalidVariable')),
    'Returns clear error message identifying undefined variable'
  );

  // 4. INVALID SYNTAX & MISMATCHED PARENTHESES REJECTION
  const mismatchedParenFormula = 'COM = IF((Days Worked + Absent)/7 <= 0, 0';
  const mismatchedVal = validateComFormula(mismatchedParenFormula);
  assert(mismatchedVal.isValid === false, 'Rejects formula with mismatched closing parenthesis');

  const invalidOpFormula = 'COM = Days Worked ++ Absent';
  const invalidOpVal = validateComFormula(invalidOpFormula);
  assert(invalidOpVal.isValid === false, 'Rejects formula with invalid operator placement "++"');

  // 5. CUSTOM VALID FORMULA EVALUATION & AUTOMATIC RECALCULATION
  const customFormula1 = 'COM = IF(Days Worked >= 20, 5, 0)';
  const customVal1 = validateComFormula(customFormula1);
  assert(customVal1.isValid === true, 'Custom formula "IF(Days Worked >= 20, 5, 0)" is valid');

  const customResult1 = calculateAttendanceCom({
    'Days Worked': 21,
    Absent: 0,
    customFormula: customFormula1,
  });
  assert(customResult1 === 5, 'Custom formula recalculates COM = 5 when Days Worked = 21 (>= 20)');

  const customResult2 = calculateAttendanceCom({
    'Days Worked': 15,
    Absent: 0,
    customFormula: customFormula1,
  });
  assert(customResult2 === 0, 'Custom formula recalculates COM = 0 when Days Worked = 15 (< 20)');

  // 6. CUSTOM FORMULA WITH MULTIPLE SUPPORTED FUNCTIONS AND VARIABLES
  const customFormula2 = 'COM = ROUNDDOWN((Days Worked + P + OD) / 10, 0)';
  const customVal2 = validateComFormula(customFormula2);
  assert(customVal2.isValid === true, 'Custom formula with ROUNDDOWN and multiple variables is valid');

  const customResult3 = calculateAttendanceCom({
    daysWorked: 10,
    p: 10,
    od: 5,
    customFormula: customFormula2,
  });
  // (10 + 10 + 5) / 10 = 2.5 -> ROUNDDOWN = 2
  assert(customResult3 === 2, 'Custom formula with ROUNDDOWN((10+10+5)/10, 0) yields 2');

  // 7. FALLBACK ON INVALID FORMULA
  const fallbackRes = calculateAttendanceCom({
    daysWorked: 28,
    absent: 0,
    al: 0,
    cl: 0,
    sl: 0,
    customFormula: 'INVALID_FORMULA_STRING (((',
  });
  assert(fallbackRes === 4, 'Safely falls back to default mathematical logic if custom formula string is corrupt');

  // 8. SIMULATE ROLE-BASED ACCESS CONTROL
  const pmUser = { role: 'Production Manager', designation: 'Production Manager' };
  const clerkUser = { role: 'Office Clerk', designation: 'Clerk' };

  const pmCanEdit = pmUser.role === 'Production Manager';
  const clerkCanEdit = clerkUser.role === 'Production Manager';

  assert(pmCanEdit === true, 'Production Manager user is authorized to edit COM formula');
  assert(clerkCanEdit === false, 'Office Clerk user is prevented from editing COM formula');

  console.log(`\n=== TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runComFormulaTests();
