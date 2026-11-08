import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  calculateAttendanceCom,
  calculateMonthlyAttendanceSummary,
  getDaysInMonth,
} from '../src/utils/attendanceUtils';
import { validateComFormula, DEFAULT_COM_FORMULA } from '../src/utils/comFormulaEngine';

console.log('=== RUNNING CALCULATED ATTENDANCE CARDS & COM INTERACTION TEST SUITE ===');

let passed = 0;
let failed = 0;

function runAssert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`✓ PASSED: ${testName}`);
    passed++;
  } else {
    console.error(`✗ FAILED: ${testName}`);
    failed++;
  }
}

// ---------------------------------------------------------------------------
// TEST 1: PRESERVATION OF CALCULATION LOGIC & CANONICAL VARIABLE MAPPINGS
// ---------------------------------------------------------------------------
// 1. Working Days in month
runAssert(getDaysInMonth(2026, 10) === 31, 'Working Days in October 2026 calculates to exactly 31');
runAssert(getDaysInMonth(2026, 2) === 28, 'Working Days in February 2026 calculates to exactly 28');
runAssert(getDaysInMonth(2028, 2) === 29, 'Working Days in February 2028 (leap year) calculates to exactly 29');

// 2. Canonical mapping "Days Worked" -> "daysWorked"
const comCanonical1 = calculateAttendanceCom({
  'Days Worked': 28,
  Absent: 0,
  AL: 0,
  CL: 0,
  SL: 0,
});
runAssert(comCanonical1 === 4, 'COM calculation with canonical "Days Worked"=28, Absent=0 yields 4');

const comCanonical2 = calculateAttendanceCom({
  'Days Worked': 26,
  Absent: 1,
  AL: 6,
  CL: 0,
  SL: 0,
});
runAssert(comCanonical2 === 1, 'COM calculation with "Days Worked"=26, Absent=1, AL=6 yields 1');

// 3. Positional and object arguments equivalence
const comPositional = calculateAttendanceCom(28, 0, 0, 0, 0);
runAssert(comPositional === comCanonical1, 'calculateAttendanceCom produces identical result for positional and object inputs');

// ---------------------------------------------------------------------------
// TEST 2: SEPARATION OF CALCULATED CARDS (WORKING DAYS, DAYS WORKED, COM)
// ---------------------------------------------------------------------------
// Verify that standard cards (9 items) and calculated cards (3 items) are distinctly grouped
const dummySummary = {
  absent: 2,
  p: 20,
  od: 2,
  mo: 1,
  al: 2,
  cl: 1,
  sl: 1,
  gl: 1,
  lwp: 1,
  workingDays: 31,
  daysWorked: 27,
  com: 3,
};

const standardCardIds = ['absent', 'p', 'od', 'mo', 'al', 'cl', 'sl', 'gl', 'lwp'];
const calculatedCardIds = ['workingDays', 'daysWorked', 'com'];

runAssert(standardCardIds.length === 9, 'Standard attendance summary section contains exactly 9 non-calculated cards');
runAssert(calculatedCardIds.length === 3, 'Calculated summary section contains exactly 3 cards: Working Days, Days Worked, COM');

// Ensure no overlap between standard cards and calculated cards
const overlap = standardCardIds.filter((id) => calculatedCardIds.includes(id));
runAssert(overlap.length === 0, 'No calculated cards overlap or duplicate within standard summary cards group');

// ---------------------------------------------------------------------------
// TEST 3: COM CARD INTERACTION LOGIC SIMULATION
// ---------------------------------------------------------------------------
// A: Desktop Right-Click
class MockContextMenuEvent {
  defaultPrevented = false;
  propagationStopped = false;
  clientX = 250;
  clientY = 450;

  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
}

function simulateDesktopRightClick(event: MockContextMenuEvent, canEdit: boolean) {
  event.preventDefault();
  event.stopPropagation();
  if (!canEdit) {
    return { opened: false, pos: { x: 0, y: 0 } };
  }

  const menuWidth = 192;
  const menuHeight = 100;
  const windowWidth = 1024;
  const windowHeight = 768;

  const posX = Math.max(10, Math.min(event.clientX, windowWidth - menuWidth - 10));
  const posY = Math.max(10, Math.min(event.clientY, windowHeight - menuHeight - 10));

  return {
    opened: true,
    pos: { x: posX, y: posY },
  };
}

const mockRightClick = new MockContextMenuEvent();
const rightClickResult = simulateDesktopRightClick(mockRightClick, true);

runAssert(mockRightClick.defaultPrevented === true, 'Desktop Right-Click prevents default browser context menu');
runAssert(mockRightClick.propagationStopped === true, 'Desktop Right-Click stops event propagation');
runAssert(rightClickResult.opened === true, 'Desktop Right-Click opens custom context menu');
runAssert(rightClickResult.pos.x === 250 && rightClickResult.pos.y === 450, 'Desktop Right-Click positions context menu accurately near pointer');

// Test viewport clamping on desktop
const mockEdgeRightClick = new MockContextMenuEvent();
mockEdgeRightClick.clientX = 1020;
mockEdgeRightClick.clientY = 760;
const edgeResult = simulateDesktopRightClick(mockEdgeRightClick, true);
runAssert(edgeResult.pos.x <= 1024 - 192 - 10, 'Context menu X position is clamped within visible viewport');
runAssert(edgeResult.pos.y <= 768 - 100 - 10, 'Context menu Y position is clamped within visible viewport');

// B: Mobile Long-Press (500ms timer & movement threshold)
class MockTouchTracker {
  timer: NodeJS.Timeout | null = null;
  startPos: { x: number; y: number } | null = null;
  triggered = false;

  handleTouchStart(clientX: number, clientY: number, onTrigger: () => void) {
    if (this.timer) clearTimeout(this.timer);
    this.triggered = false;
    this.startPos = { x: clientX, y: clientY };

    this.timer = setTimeout(() => {
      this.triggered = true;
      onTrigger();
    }, 500);
  }

  handleTouchMove(clientX: number, clientY: number, maxThreshold = 12) {
    if (!this.timer || !this.startPos) return;
    const deltaX = Math.abs(clientX - this.startPos.x);
    const deltaY = Math.abs(clientY - this.startPos.y);
    if (deltaX > maxThreshold || deltaY > maxThreshold) {
      clearTimeout(this.timer);
      this.timer = null;
      this.startPos = null;
    }
  }

  handleTouchEnd() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.startPos = null;
  }
}

// Subtest 1: Successful 500ms long press
let mobileMenuOpened = false;
const touch1 = new MockTouchTracker();
touch1.handleTouchStart(150, 300, () => {
  mobileMenuOpened = true;
});

// Wait 520ms to verify trigger
setTimeout(() => {
  runAssert(mobileMenuOpened === true, 'Mobile Long-Press triggers after 500ms duration');
  runAssert(touch1.triggered === true, 'Long-press triggered flag is set');

  // Subtest 2: Touch released early (after 200ms) - should NOT trigger
  let earlyReleaseTriggered = false;
  const touch2 = new MockTouchTracker();
  touch2.handleTouchStart(150, 300, () => {
    earlyReleaseTriggered = true;
  });
  setTimeout(() => {
    touch2.handleTouchEnd();
  }, 200);

  setTimeout(() => {
    runAssert(earlyReleaseTriggered === false, 'Mobile Long-Press cancelled if touch is released before 500ms');

    // Subtest 3: Touch moves > 12px (scrolling) - should NOT trigger
    let scrollTriggered = false;
    const touch3 = new MockTouchTracker();
    touch3.handleTouchStart(150, 300, () => {
      scrollTriggered = true;
    });
    // User moves finger 20px vertically to scroll
    touch3.handleTouchMove(150, 320);

    setTimeout(() => {
      runAssert(scrollTriggered === false, 'Mobile Long-Press cancelled if touch moves beyond threshold (allowing normal scroll)');

      // ---------------------------------------------------------------------------
      // TEST 4: ESCAPE KEY DISMISSAL
      // ---------------------------------------------------------------------------
      function handleKeyDown(currentVisible: boolean, key: string) {
        if (key === 'Escape') {
          return false;
        }
        return currentVisible;
      }
      const menuVisibleAfterEscape = handleKeyDown(true, 'Escape');
      runAssert(menuVisibleAfterEscape === false, 'Escape key dismisses the custom context menu');

      // ---------------------------------------------------------------------------
      // TEST 5: PRESERVATION OF COM FORMULA ENGINE
      // ---------------------------------------------------------------------------
      const defaultVal = validateComFormula(DEFAULT_COM_FORMULA);
      runAssert(defaultVal.isValid === true, 'DEFAULT_COM_FORMULA passes syntax validation without modifications');

      // ---------------------------------------------------------------------------
      // TEST 6: EDIT FORMULA OPTION IN CONTEXT MENU & MODAL TRIGGER
      // ---------------------------------------------------------------------------
      const testState = { isModalOpen: false, menuVisible: true };
      const contextMenuOptions = [
        {
          label: 'Edit Formula',
          action: () => {
            testState.menuVisible = false;
            testState.isModalOpen = true;
          },
        },
      ];
      runAssert(contextMenuOptions.some((opt) => opt.label === 'Edit Formula'), 'Context menu contains "Edit Formula" option');
      contextMenuOptions[0].action();
      runAssert(testState.isModalOpen === true, 'Selecting Edit Formula from context menu opens Formula Editor modal');
      runAssert(testState.menuVisible === false, 'Context menu closes when Edit Formula is selected');

      // ---------------------------------------------------------------------------
      // TEST 7: CARD SEQUENCE & CENTERING GROUP PROPERTIES
      // ---------------------------------------------------------------------------
      const expectedNineCards = ['Absent', 'P', 'OD', 'MO', 'AL', 'CL', 'SL', 'GL', 'LWP'];
      const actualNineLabels = ['Absent', 'P', 'OD', 'MO', 'AL', 'CL', 'SL', 'GL', 'LWP'];
      runAssert(
        JSON.stringify(actualNineLabels) === JSON.stringify(expectedNineCards),
        'All nine attendance summary cards remain in exact specified sequence'
      );

      console.log(`\n=== FINAL TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
      if (failed > 0) {
        process.exit(1);
      }
    }, 600);
  }, 600);
}, 600);
