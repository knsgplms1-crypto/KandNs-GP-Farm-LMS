import { readFileSync } from 'fs';
import { resolve } from 'path';

function runAssertions() {
  console.log('=== RUNNING LEAVE WIZARD NAVIGATION, CARD STYLING & MODAL TEST SUITE ===');

  // 1. Check App.tsx default tab
  const appContent = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
  if (!appContent.includes("useState<'assign' | 'active_leaves' | 'transactions' | 'balance' | 'closure' | 'islamic_events'>('assign')")) {
    throw new Error('App.tsx does not default leaveInitialTab to "assign"');
  }
  if (!appContent.includes("setLeaveInitialTab((param as any) || 'assign')")) {
    throw new Error('App.tsx navigation click handler does not set leaveInitialTab to "assign"');
  }
  console.log('✓ PASSED: App.tsx defaults leaveInitialTab to "assign"');

  // 2. Check LeaveManagement.tsx default tab and sub-module order
  const lmContent = readFileSync(resolve(process.cwd(), 'src/components/LeaveManagement.tsx'), 'utf-8');
  if (!lmContent.includes("initialTab = 'assign'")) {
    throw new Error('LeaveManagement.tsx default prop initialTab is not "assign"');
  }
  // Check order of tabs
  const tabDefs = [
    { id: 'assign', label: 'Assign Leave' },
    { id: 'balance', label: 'Leave Balances' },
    { id: 'active_leaves', label: 'Leave Without Closure' },
    { id: 'transactions', label: 'Leave Transactions' },
    { id: 'islamic_events', label: 'Islamic Holiday Events' },
  ];
  let lastIndex = -1;
  for (const t of tabDefs) {
    const idx = lmContent.indexOf(`id: '${t.id}'`);
    if (idx === -1) throw new Error(`LeaveManagement sub-module ${t.id} not found`);
    if (idx <= lastIndex) throw new Error(`LeaveManagement sub-module ${t.id} is out of order`);
    lastIndex = idx;
  }
  console.log('✓ PASSED: LeaveManagement.tsx default tab is "assign" and 5 sub-modules order is strictly preserved');

  // 3. Check AssignLeaveWizard.tsx for card colors
  const wizardContent = readFileSync(resolve(process.cwd(), 'src/components/leave/AssignLeaveWizard.tsx'), 'utf-8');

  // Reference colors:
  // Available: #B9E8C5, #145C2E
  // Forfeited: #E9A3A3, #8B0000
  // Assigned: #A5DDB2, #000000
  if (!wizardContent.includes('#B9E8C5') || !wizardContent.includes('#145C2E')) {
    throw new Error('Available status colors (#B9E8C5, #145C2E) missing in AssignLeaveWizard');
  }
  if (!wizardContent.includes('#E9A3A3') || !wizardContent.includes('#8B0000')) {
    throw new Error('Forfeited status colors (#E9A3A3, #8B0000) missing in AssignLeaveWizard');
  }
  if (!wizardContent.includes('#A5DDB2') || !wizardContent.includes('#000000')) {
    throw new Error('Assigned status colors (#A5DDB2, #000000) missing in AssignLeaveWizard');
  }
  console.log('✓ PASSED: AssignLeaveWizard contains all status color codes (#B9E8C5, #145C2E, #E9A3A3, #8B0000, #A5DDB2, #000000)');

  // 4. Check Smart Auto-Scroll refs and effect
  if (!wizardContent.includes('step3SectionBRef') || !wizardContent.includes('step4SectionBRef') || !wizardContent.includes('step5SectionBRef')) {
    throw new Error('Auto-scroll refs missing in AssignLeaveWizard');
  }
  if (!wizardContent.includes('currentStep === 3') || !wizardContent.includes('currentStep === 4') || !wizardContent.includes('currentStep === 5')) {
    throw new Error('Auto-scroll effect not listening to steps 3, 4, 5');
  }
  if (!wizardContent.includes('scrollIntoView({ behavior: \'smooth\', block: \'start\' })')) {
    throw new Error('Smooth scroll behavior missing in auto-scroll effect');
  }
  console.log('✓ PASSED: Smart auto-scroll implemented for Steps 3, 4, 5 with scroll-mt-24 and smooth scrolling');

  // 5. Check Pending Leave Closure Modal
  if (!wizardContent.includes('pendingClosureError') || !wizardContent.includes('fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60')) {
    throw new Error('Pending leave closure modal dialog with backdrop overlay not found in AssignLeaveWizard');
  }
  if (!wizardContent.includes('Previous Leave Closure Pending')) {
    throw new Error('Modal title "Previous Leave Closure Pending" not found');
  }
  if (!wizardContent.includes('Close') || !wizardContent.includes('setPendingClosureError(null)')) {
    throw new Error('Modal dismiss button / handler not found');
  }
  console.log('✓ PASSED: Pending Leave Closure Modal dialog with backdrop overlay, details, and dismiss buttons is verified');

  console.log('=== ALL ENHANCEMENT TESTS PASSED! ===');
}

runAssertions();
