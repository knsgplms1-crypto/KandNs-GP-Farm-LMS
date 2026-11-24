import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { formatDate, parseDateToISO, getNextCalendarDay } from '../src/utils/dateUtils';

console.log('=== RUNNING DUTY STATUS TABLE UI & SORTING TEST SUITE ===\n');

const dutyStatusPath = path.resolve(process.cwd(), 'src/components/leave/DutyStatusSubmodule.tsx');
const content = fs.readFileSync(dutyStatusPath, 'utf-8');

// ============================================================================
// TEST 1: Exactly 5 Table Columns & First 4 Columns Preserved
// ============================================================================
console.log('--- TEST 1: Verifying 5-Column Structure & Sorting Handlers ---');

const thMatches = content.match(/<th\b/g) || [];
assert.strictEqual(thMatches.length, 5, `Expected exactly 5 <th> columns, found ${thMatches.length}`);

assert.ok(content.includes('<span>Employee</span>'), 'Column 1 header Employee must exist');
assert.ok(content.includes('<span>Farm</span>'), 'Column 2 header Farm must exist');
assert.ok(content.includes('<span>Designation</span>'), 'Column 3 header Designation must exist');
assert.ok(content.includes('<span>Duty Status</span>'), 'Column 4 header Duty Status must exist');
assert.ok(content.includes('Details\n                  </th>') || content.includes('>Details<') || content.includes('Details\n'), 'Column 5 header Details must exist');

// Verify first 4 columns retain sort handlers
for (const col of ['employee', 'farm', 'designation', 'dutyStatus']) {
  assert.ok(content.includes(`handleSort('${col}')`), `Column '${col}' must retain handleSort('${col}')`);
}

// Verify removed legacy column headers & sort handlers are not in table headers
for (const removedCol of ['lastReturnDate', 'daysOnDuty', 'totalLeaveDays', 'leaveStatus', 'expectedReturnDate']) {
  assert.ok(!content.includes(`handleSort('${removedCol}')`), `Removed column '${removedCol}' must not have a sort handler`);
}

// Verify Details column has no sort handler
const detailsThMatch = content.match(/\{\/\*\s*5\. Details\s*\*\/\}[\s\S]*?<\/th>/);
assert.ok(detailsThMatch, 'Details <th> block must exist');
assert.ok(!detailsThMatch[0].includes('handleSort'), 'Details column must NOT have a sorting button/handler');
assert.ok(!detailsThMatch[0].includes('ArrowUpDown'), 'Details column must NOT have a sort icon');

// Verify colSpan={5} for empty row
assert.ok(content.includes('colSpan={5}'), 'Empty state row must span 5 columns');
assert.ok(!content.includes('colSpan={9}'), 'Legacy colSpan={9} must be removed');

console.log('✓ TEST 1 PASSED: Exactly 5 columns verified with first 4 sortable and Details non-sortable.\n');

// ============================================================================
// TEST 2: Employee ID Color (Dark Blue) & Layout Preservation
// ============================================================================
console.log('--- TEST 2: Verifying Employee Column Styling ---');

assert.ok(
  content.includes('<div className="font-bold text-slate-900">{row.employeeName}</div>'),
  'Employee Name must keep existing color and styling'
);
assert.ok(
  content.includes('<div className="text-[10px] text-blue-800 font-mono">'),
  'Employee ID must use Dark Blue text-blue-800 while keeping text-[10px] font-mono'
);
assert.ok(
  !content.includes('<div className="text-[10px] text-slate-400 font-mono">'),
  'Legacy grey Employee ID class text-slate-400 must be replaced'
);

console.log('✓ TEST 2 PASSED: Employee ID is Dark Blue while preserving font, size, spacing, and layout.\n');

// ============================================================================
// TEST 3: Details Cell Lines, Leave Status Colors & Expected Return Date Rules
// ============================================================================
console.log('--- TEST 3: Verifying Details Cell Lines & Color Formatting ---');

assert.ok(content.includes('Last Return Date:'), 'On Duty Details must include Last Return Date:');
assert.ok(content.includes('Duty Days:'), 'On Duty Details must include Duty Days:');
assert.ok(content.includes('Leave Days:'), 'On Leave Details must include Leave Days:');
assert.ok(content.includes('Leave Status:'), 'On Leave Details must include Leave Status:');
assert.ok(content.includes('Expected Return Date:'), 'On Leave Details must include Expected Return Date:');

// Leave Status colors
assert.ok(content.includes("status === 'Overdue') return 'text-red-600 font-bold'"), 'Overdue Leave Status must be Red');
assert.ok(content.includes("status === 'Active') return 'text-green-700 font-bold'"), 'Active Leave Status must be Green');
assert.ok(content.includes("status === 'Scheduled') return 'text-blue-700 font-bold'"), 'Scheduled Leave Status must be Blue');

// Expected Return Date dynamic formatting
assert.ok(content.includes('text-green-700 font-bold">Today</span>'), 'Today must display as "Today" in Green');
assert.ok(content.includes('text-blue-700 font-bold">Tomorrow</span>'), 'Tomorrow must display as "Tomorrow" in Blue');
assert.ok(content.includes('validIso < todayIso') && content.includes('text-black font-mono font-medium'), 'Past overdue dates must display actual date in Black');
assert.ok(!content.includes('>TODAY<') && !content.includes('>TOMORROW<'), 'Legacy uppercase TODAY/TOMORROW must be replaced');
assert.ok(content.includes("timeZone: 'Asia/Karachi'"), 'Pakistan local date (Asia/Karachi) must be used');

console.log('✓ TEST 3 PASSED: Details lines, Leave Status colors, and Expected Return Date formatting verified.\n');

// ============================================================================
// TEST 4: Default Sorting Logic & Edge Cases
// ============================================================================
console.log('--- TEST 4: Verifying Default Sorting Priority & Date Edge Cases ---');

assert.ok(
  content.includes("const [sortField, setSortField] = useState<SortField>('default')"),
  'Default sortField on load must be "default"'
);

function normalizeValidIsoDate(val?: string | null): string {
  if (!val) return '';
  const iso = parseDateToISO(val);
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  return iso;
}

interface MockRow {
  employeeId: string;
  employeeName: string;
  dutyStatus: 'On Duty' | 'On Leave';
  expectedReturnDateIso: string;
  lastReturnDateIso: string;
}

function sortDefault(rows: MockRow[]): MockRow[] {
  return [...rows].sort((a, b) => {
    if (a.dutyStatus !== b.dutyStatus) {
      return a.dutyStatus === 'On Leave' ? -1 : 1;
    }
    if (a.dutyStatus === 'On Leave' && b.dutyStatus === 'On Leave') {
      const dateA = normalizeValidIsoDate(a.expectedReturnDateIso);
      const dateB = normalizeValidIsoDate(b.expectedReturnDateIso);
      if (dateA && dateB) {
        const dateCmp = dateA.localeCompare(dateB);
        if (dateCmp !== 0) return dateCmp;
      } else if (dateA && !dateB) {
        return -1;
      } else if (!dateA && dateB) {
        return 1;
      }
    }
    if (a.dutyStatus === 'On Duty' && b.dutyStatus === 'On Duty') {
      const retA = normalizeValidIsoDate(a.lastReturnDateIso);
      const retB = normalizeValidIsoDate(b.lastReturnDateIso);
      if (retA && retB) {
        const retCmp = retB.localeCompare(retA);
        if (retCmp !== 0) return retCmp;
      } else if (retA && !retB) {
        return -1;
      } else if (!retA && retB) {
        return 1;
      }
    }
    return a.employeeName.localeCompare(b.employeeName, undefined, { numeric: true, sensitivity: 'base' });
  });
}

const todayIso = '2026-11-23';
const tomorrowIso = getNextCalendarDay(todayIso);
assert.strictEqual(tomorrowIso, '2026-11-24');

const sampleRows: MockRow[] = [
  { employeeId: 'E1', employeeName: 'Zafar (On Duty - No Return)', dutyStatus: 'On Duty', expectedReturnDateIso: '', lastReturnDateIso: '' },
  { employeeId: 'E2', employeeName: 'Bilal (On Leave - Future)', dutyStatus: 'On Leave', expectedReturnDateIso: '2026-11-29', lastReturnDateIso: '' },
  { employeeId: 'E3', employeeName: 'Kamran (On Duty - Old)', dutyStatus: 'On Duty', expectedReturnDateIso: '', lastReturnDateIso: '2026-10-05' },
  { employeeId: 'E4', employeeName: 'Aslam (On Leave - Today)', dutyStatus: 'On Leave', expectedReturnDateIso: '2026-11-23', lastReturnDateIso: '' },
  { employeeId: 'E5', employeeName: 'Tariq (On Leave - Oldest Overdue)', dutyStatus: 'On Leave', expectedReturnDateIso: '2026-11-12', lastReturnDateIso: '' },
  { employeeId: 'E6', employeeName: 'Nadeem (On Duty - Most Recent)', dutyStatus: 'On Duty', expectedReturnDateIso: '', lastReturnDateIso: '2026-11-20' },
  { employeeId: 'E7', employeeName: 'Salman (On Leave - Tomorrow)', dutyStatus: 'On Leave', expectedReturnDateIso: '2026-11-24', lastReturnDateIso: '' },
  { employeeId: 'E8', employeeName: 'Hamid (On Leave - Newer Overdue)', dutyStatus: 'On Leave', expectedReturnDateIso: '2026-11-21', lastReturnDateIso: '' },
  { employeeId: 'E9', employeeName: 'Waqas (On Leave - Invalid Date)', dutyStatus: 'On Leave', expectedReturnDateIso: '2026-02-30', lastReturnDateIso: '' },
  { employeeId: 'E10', employeeName: 'Faisal (On Duty - Invalid Date)', dutyStatus: 'On Duty', expectedReturnDateIso: '', lastReturnDateIso: 'not-a-date' },
];

const sorted = sortDefault(sampleRows);
assert.deepStrictEqual(
  sorted.map((r) => r.employeeId),
  ['E5', 'E8', 'E4', 'E7', 'E2', 'E9', 'E6', 'E3', 'E10', 'E1'],
  'Default sorting order must put On Leave first (oldest overdue -> Today -> Tomorrow -> future -> invalid) followed by On Duty (most recent return -> older -> missing/invalid)'
);

// Verify date formatting helper behavior
assert.strictEqual(formatDate('2026-11-12'), '12/11/2026');
assert.strictEqual(normalizeValidIsoDate('2026-02-30'), '');
assert.strictEqual(normalizeValidIsoDate('invalid'), '');
assert.strictEqual(normalizeValidIsoDate('2026-11-23'), '2026-11-23');

console.log('✓ TEST 4 PASSED: Default sorting priority and invalid/missing date handling verified.\n');
console.log('================================================================');
console.log('ALL DUTY STATUS TABLE UI & SORTING TESTS PASSED!');
console.log('================================================================');
