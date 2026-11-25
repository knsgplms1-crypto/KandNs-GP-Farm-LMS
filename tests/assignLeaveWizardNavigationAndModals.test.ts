import { readFileSync } from 'fs';
import { resolve } from 'path';

function runTests() {
  console.log('=== RUNNING ASSIGN LEAVE WIZARD NAVIGATION & CENTRALIZED MODAL TEST SUITE ===\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`✓ PASSED: ${testName}`);
      passed++;
    } else {
      console.error(`✗ FAILED: ${testName}${detail ? ` (${detail})` : ''}`);
      failed++;
    }
  }

  const wizardContent = readFileSync(
    resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx'),
    'utf-8'
  );
  const modalContent = readFileSync(
    resolve(process.cwd(), 'src/components/leave/WizardMessageModal.tsx'),
    'utf-8'
  );
  const lmContent = readFileSync(
    resolve(process.cwd(), 'src/components/LeaveManagement.tsx'),
    'utf-8'
  );

  // 1. Separate bottom footer removed; inline step navigation present for Steps 1-6
  assert(
    !wizardContent.includes('Total Allocated') &&
      !wizardContent.includes('Wizard Bottom Controls'),
    '1A: Separate bottom footer section ("Total Allocated" / "Wizard Bottom Controls") removed'
  );

  // 1B. Shared Sticky Bottom Action Bar for Steps 1-5 and Step 6 inline navigation
  assert(
    wizardContent.includes('currentStep >= 1 && currentStep <= 5 && renderStickyBottomActionBar(currentStep)') &&
      wizardContent.includes('renderStepNavigation(6)'),
    '1B: Shared Sticky Bottom Action Bar rendered for Steps 1-5 and inline navigation preserved for Step 6'
  );

  // 2. Cumulative Leave Days Counter, "Next" label, exact button colors & sticky layout
  assert(
    wizardContent.includes('renderCumulativeDaysCounter()') &&
      wizardContent.includes('data-wizard-days-counter="true"') &&
      wizardContent.includes('{totalAssignedDays}') &&
      wizardContent.includes('Days') &&
      !wizardContent.includes('Days Selected'),
    '2A: Cumulative Leave Days Counter rendered inside shared sticky bar using totalAssignedDays and "Days" label (no "Selected")'
  );

  assert(
    wizardContent.includes('<span>Next</span>') &&
      !wizardContent.includes('<span>Next Step</span>'),
    '2B: "Next Step" button label replaced with compact "Next" across Steps 1-5'
  );

  assert(
    wizardContent.includes('bg-[#16A34A]') &&
      wizardContent.includes('bg-[#2563EB]') &&
      wizardContent.includes('bg-[#64748B]') &&
      wizardContent.includes('data-wizard-sticky-bar="true"') &&
      wizardContent.includes('pb-24 sm:pb-28'),
    '2C: Back (#16A34A), Next (#2563EB), and Cancel (#64748B) standardized colors, sticky bar, and bottom content padding applied'
  );

  assert(
    wizardContent.includes('data-wizard-nav="step-6"') &&
      wizardContent.includes('flex flex-col gap-2.5 sm:grid sm:grid-cols-3 sm:items-center') &&
      wizardContent.includes('Assign Leave'),
    '2D: Step 6 preserves Back / Cancel / Assign Leave layout and final submission button'
  );

  // 3. Cancel closes entire wizard back to LeaveManagement landing/source tab
  assert(
    wizardContent.includes('onCancel?: () => void') &&
      wizardContent.includes('handleCancelWizard') &&
      wizardContent.includes('clearAllModals()') &&
      wizardContent.includes('resetWizardFormFields()') &&
      wizardContent.includes('onCancel()'),
    '3A: Cancel resets wizard state, clears modals, and invokes onCancel to exit wizard'
  );

  assert(
    lmContent.includes('assignSourceTab') &&
      lmContent.includes('onCancel={') &&
      lmContent.includes('handleSuccess = (msg: string, options?: { silentBanner?: boolean })'),
    '3B: LeaveManagement tracks source tab, passes onCancel to AssignLeaveWizard, and supports silentBanner'
  );

  // 4. Centralized modal system replaces inline error/warning/success banners across all 6 steps
  assert(
    !wizardContent.includes('stepError') &&
      !wizardContent.includes('stepSuccess') &&
      !wizardContent.includes('pendingClosureError') &&
      !wizardContent.includes('Leave Overlap Detected') &&
      !wizardContent.includes('Final Validation Status') &&
      !wizardContent.includes('Leave Pass Validated & Approved for Assignment') &&
      !wizardContent.includes('Validation Block: Cannot Proceed With Assignment'),
    '4A: Inline validation error, overlap, warning, and success banners removed from AssignLeaveWizard'
  );

  assert(
    wizardContent.includes('<WizardMessageModal modal={modalPresentation.modal} onClose={modalPresentation.onClose} />') &&
      wizardContent.includes('showErrorModal') &&
      wizardContent.includes('showWarningModal') &&
      wizardContent.includes('showSuccessModal') &&
      wizardContent.includes('enqueueModal') &&
      wizardContent.includes('dismissActiveModal'),
    '4B: Centralized FIFO modal queue and modal helpers wired into AssignLeaveWizard'
  );

  // 5. WizardMessageModal requirements
  assert(
    modalContent.includes("'error'") &&
      modalContent.includes("'warning'") &&
      modalContent.includes("'success'") &&
      modalContent.includes("'info'") &&
      modalContent.includes('role="dialog"') &&
      modalContent.includes('aria-modal="true"') &&
      modalContent.includes("document.body.style.overflow = 'hidden'") &&
      !modalContent.includes('onClick={onClose}\n      role="dialog"'),
    '5A: WizardMessageModal supports all 4 categories, accessible dialog attributes, scroll lock, and explicit dismissal'
  );

  // 6. Business logic preservation: non-blocking Step 1 quota warning & pending closure warning modal
  assert(
    wizardContent.includes('dedupeKey: `quota_not_configured:') &&
      wizardContent.includes('dedupeKey: `pending_closure:') &&
      wizardContent.includes('Leave Quota Not Configured') &&
      wizardContent.includes('Previous Leave Closure Pending!'),
    '6A: Step 1 missing quota warning modal (non-blocking) and Pending Leave Closure warning modal preserved'
  );

  console.log(`\n=== TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
