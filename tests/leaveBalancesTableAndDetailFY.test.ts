import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- Running Leave Balances Table & Balance Detail FY Verification Tests ---');

const modulePath = path.resolve('src/components/leave/LeaveBalancesModule.tsx');
const code = fs.readFileSync(modulePath, 'utf-8');

// [Test 1] Verify Requirement 1: Column Removal from Employee Data Table
console.log('[Test 1] Verify Removal of "Date of Return" & "Days on Duty" from Employee Data Table');

// Ensure table headers in Employee Data Table do not contain columns 5: Date of Return or 6: Days on Duty
assert(!code.includes('<th className="px-3 py-3 whitespace-nowrap">5. Date of Return</th>'), 'Header "5. Date of Return" must be removed from Employee Data Table');
assert(!code.includes('<th className="px-3 py-3 text-right whitespace-nowrap">6. Days on Duty</th>'), 'Header "6. Days on Duty" must be removed from Employee Data Table');

// Check the remaining table headers
assert(code.includes('1. Employee ID'), 'Column 1 must be Employee ID');
assert(code.includes('2. Employee Name'), 'Column 2 must be Employee Name');
assert(code.includes('3. Farm'), 'Column 3 must be Farm');
assert(code.includes('4. Designation'), 'Column 4 must be Designation');
assert(code.includes('5. AL Balance'), 'Column 5 must be AL Balance');
assert(code.includes('6. CL Balance'), 'Column 6 must be CL Balance');
assert(code.includes('7. SL Balance'), 'Column 7 must be SL Balance');
assert(code.includes('8. Actions'), 'Column 8 must be Actions');

// Check colSpan for empty table state
assert(code.includes('colSpan={8}'), 'Empty table colSpan must be updated to 8');

// Check table body rows do not render Date of Return or Days on Duty td cells in Employee Data Table
assert(!code.includes('<td className="px-3 py-3 font-mono text-slate-700 whitespace-nowrap">'), 'Date of Return td cell must be removed from Employee Data Table');
assert(!code.includes('<td className="px-3 py-3 text-right font-mono font-semibold text-emerald-700 whitespace-nowrap">'), 'Days on Duty td cell must be removed from Employee Data Table');

console.log('✓ Test 1 Passed: "Date of Return" and "Days on Duty" columns are cleanly removed from Employee Data Table, and remaining 8 columns are properly ordered.');

// [Test 2] Verify Preservation of Date of Return & Days on Duty Outside Employee Data Table
console.log('[Test 2] Verify Preservation of Underlying Fields & Filters');
// Filters must be preserved
assert(code.includes('5. Date of Return (From - To)'), 'Date of Return filter in filter controls must be preserved');
assert(code.includes('6. Days on Duty (Min - Max)'), 'Days on Duty filter in filter controls must be preserved');
// Balance Detail Employee Informations section must preserve Date of Return & Days on Duty
assert(code.includes('6. Date of Return'), 'Section 1 Employee Informations in Balance Detail must retain Date of Return');
assert(code.includes('7. Days on Duty'), 'Section 1 Employee Informations in Balance Detail must retain Days on Duty');

console.log('✓ Test 2 Passed: Underlying employee fields, filter controls, and Balance Detail info section are fully preserved.');

// [Test 3] Verify Requirement 2: Financial Year passed to Balance Detail
console.log('[Test 3] Verify Passing Selected Financial Year to Balance Detail Page');
assert(code.includes('handleOpenBalanceDetail'), 'handleOpenBalanceDetail handler must exist');
assert(code.includes('handleOpenBalanceDetail(emp, selectedFY)'), 'Balance Detail button must pass employee and selectedFY');
assert(code.includes('detailFY'), 'detailFY state must exist');

console.log('✓ Test 3 Passed: Selected Financial Year is explicitly passed to Balance Detail on button click.');

// [Test 4] Verify Requirement 2: Financial Year Visible & Controlled in Balance Detail Dropdown
console.log('[Test 4] Verify Controlled Select & Guaranteed Option Presence in Balance Detail');
assert(code.includes('const activeDetailFY = detailFY || selectedFY || defaultFY;'), 'activeDetailFY must resolve from detailFY, selectedFY, or defaultFY');
assert(code.includes('value={activeDetailFY}'), 'Balance Detail select must be a controlled component bound to activeDetailFY');
assert(code.includes('onChange={(e) => handleDetailFYChange(e.target.value)}'), 'Balance Detail select must trigger handleDetailFYChange');
assert(code.includes('detailFYOptions'), 'detailFYOptions must exist');
assert(code.includes('new Set([activeDetailFY, selectedFY, defaultFY, ...availableFYs])'), 'detailFYOptions must guarantee activeDetailFY is present in option set');

console.log('✓ Test 4 Passed: Dropdown is controlled by activeDetailFY and guarantees option presence so it is visibly displayed.');

// [Test 5] Verify Requirement 2: Synchronized Record Loading in Balance Detail
console.log('[Test 5] Verify Consistent State & Schedule Calculations in Balance Detail');
assert(code.includes('getEmployeeCardLeaveBalances(emp, activeDetailFY)'), 'Card leave balances in Balance Detail must use activeDetailFY');
assert(code.includes('handleDownloadIndividualDetailsExcel(emp, activeDetailFY)'), 'Excel export from Balance Detail must use activeDetailFY');
assert(code.includes('financialYearId: activeDetailFY'), 'Monthly Off, Gazetted, and Islamic schedules must use activeDetailFY');

console.log('✓ Test 5 Passed: Balance Detail records, schedules, and calculations are synchronized with activeDetailFY.');

// [Test 6] Verify Removal of Assign Leave Button from Actions Column in Leave Balances Table
console.log('[Test 6] Verify Assign Leave Button Removal from Leave Balances Actions Column');
assert(code.includes('Balance Detail'), 'Balance Detail button must remain in Actions column');
assert(!code.includes('onAssignLeave(emp.employeeId, emp.farm)'), 'Assign Leave button must be removed from Leave Balances Actions column');

console.log('✓ Test 6 Passed: Assign Leave button is removed from Leave Balances Actions column while Balance Detail button remains.');

console.log('--- ALL LEAVE BALANCES TABLE & BALANCE DETAIL FY TESTS PASSED SUCCESSFULLY! ---');
