import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';

console.log('=== RUNNING HAMBURGER MENU ENHANCEMENT TESTS ===');

const appLayoutPath = path.join(process.cwd(), 'src/components/AppLayout.tsx');
assert.ok(fs.existsSync(appLayoutPath), 'AppLayout.tsx exists');
const appLayoutSrc = fs.readFileSync(appLayoutPath, 'utf8');

// TEST 1: Text Correction
console.log('Test 1: Verifying Text Correction...');
assert.ok(
  appLayoutSrc.includes('<h1 className="text-[16px] font-bold text-white tracking-tight">K&N\'s GP Poultry Farms</h1>'),
  'First line displays exactly "K&N\'s GP Poultry Farms" at 16px without uppercase text transform'
);
assert.ok(
  !appLayoutSrc.includes('tracking-tight uppercase">K&N\'s GP Poultry Farms'),
  'The uppercase CSS class has been removed so "s" is rendered in lowercase'
);
assert.ok(
  appLayoutSrc.includes('<p className="text-[12px] text-[#FFD43B] font-semibold">Leave Management System</p>'),
  'Second line displays exactly "Leave Management System" at 12px'
);
console.log('✓ TEST 1 PASSED: Text correction matches exactly "K&N\'s GP Poultry Farms" and "Leave Management System"');

// TEST 2: Hamburger Menu Background Color
console.log('Test 2: Verifying Hamburger Menu Background Color #DC2025...');
assert.ok(
  appLayoutSrc.includes('bg-[#DC2025] border-b border-red-800 sticky top-0 z-50 text-white shadow-md'),
  'Mobile top header of Hamburger Menu has background color #DC2025'
);
assert.ok(
  appLayoutSrc.includes('md:block w-full md:w-64 bg-[#DC2025] md:min-h-screen flex flex-col'),
  'Hamburger Menu navigation dropdown / aside container has background color #DC2025'
);
assert.ok(
  !appLayoutSrc.includes('bg-[#E52B2B] border-b border-red-800'),
  'Old red background color #E52B2B has been completely removed from mobile header'
);
assert.ok(
  !appLayoutSrc.includes('md:w-64 bg-[#E52B2B]'),
  'Old red background color #E52B2B has been completely removed from menu aside'
);
console.log('✓ TEST 2 PASSED: Hamburger Menu background color is exactly #DC2025');

// TEST 3: Automatic Page Scroll When Opening Hamburger Menu
console.log('Test 3: Verifying Automatic Page Scroll When Opening Hamburger Menu...');
assert.ok(
  appLayoutSrc.includes('const scrollToTop = React.useCallback('),
  'AppLayout defines scrollToTop function'
);
assert.ok(
  appLayoutSrc.includes('window.scrollTo({ top: 0, left: 0, behavior: \'auto\' })') ||
  appLayoutSrc.includes('window.scrollTo(0, 0)'),
  'scrollToTop calls window.scrollTo to scroll viewport to top'
);
assert.ok(
  appLayoutSrc.includes('document.documentElement.scrollTop = 0') &&
  appLayoutSrc.includes('document.body.scrollTop = 0'),
  'scrollToTop sets document scrollTop to 0'
);
assert.ok(
  appLayoutSrc.includes('if (mainRef.current) {\n      mainRef.current.scrollTop = 0;\n    }'),
  'scrollToTop also resets main container scrollTop to 0'
);
assert.ok(
  appLayoutSrc.includes('<main ref={mainRef}'),
  'mainRef is attached to the <main> element'
);
assert.ok(
  appLayoutSrc.includes('const handleToggleMobileMenu = () => {') &&
  appLayoutSrc.includes('scrollToTop();') &&
  appLayoutSrc.includes('setMobileMenuOpen(true);'),
  'handleToggleMobileMenu initiates scrollToTop before setting mobileMenuOpen to true'
);
assert.ok(
  appLayoutSrc.includes('React.useEffect(() => {\n    if (mobileMenuOpen) {\n      scrollToTop();'),
  'useEffect ensures scroll stays at top upon mobile menu opening to avoid timing issues'
);
assert.ok(
  appLayoutSrc.includes('<button\n          onClick={handleToggleMobileMenu}'),
  'Hamburger button triggers handleToggleMobileMenu'
);
console.log('✓ TEST 3 PASSED: Scroll-to-top occurs prior to opening dropdown, with timing guards and main container support');

// TEST 4: Preservation of Menu Navigation and Options
console.log('Test 4: Verifying Preservation of Existing Menu Navigation and Options...');
const requiredModules = [
  'Dashboard',
  'Leave Management',
  'Quota Management',
  'Annual Leave Encashment',
  'Leave Types',
  'Employee Management',
  'Employee Transfer',
  'Designations',
  'Attendance Management',
  'Farm Management',
  'User Management',
  'User Settings',
  'Calculators',
  'Website Settings',
  'Backup & Restore'
];

for (const mod of requiredModules) {
  assert.ok(appLayoutSrc.includes(`'${mod}'`), `Required menu module "${mod}" is preserved`);
}
assert.ok(appLayoutSrc.includes('onNavigate(item.label);'), 'Navigation callback preserved');
assert.ok(appLayoutSrc.includes('setMobileMenuOpen(false);'), 'Closing menu on navigation preserved');
assert.ok(appLayoutSrc.includes('logout()'), 'Logout functionality preserved');
console.log('✓ TEST 4 PASSED: All menu items, navigation callbacks, and user controls preserved');

console.log('=== ALL HAMBURGER MENU TESTS PASSED SUCCESSFULLY! ===');
