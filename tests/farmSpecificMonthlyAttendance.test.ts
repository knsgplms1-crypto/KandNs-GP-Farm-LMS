import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import {
  AttendanceRecord,
  Employee,
  Farm,
  FarmTransferRecord,
  UserProfile,
} from '../src/types';
import {
  buildFarmSpecificAttendanceRecordId,
  buildEmployeeFarmTimeline,
  computeFarmScopedAttendanceDashboardStats,
  findDuplicateAttendanceRecord,
  hasDuplicateAttendanceRecord,
  validateEmployeeFarmAttendanceEligibility,
} from '../src/utils/attendanceUtils';
import { filterEligibleFinalizedRecords } from '../src/utils/monthlyAttendanceExport';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`✓ PASSED: ${testName}`);
    passed++;
  } else {
    console.error(`✗ FAILED: ${testName}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

console.log('=== RUNNING FARM-SPECIFIC MONTHLY ATTENDANCE & TRANSFER HISTORY TEST SUITE ===');

const farms: Farm[] = [
  {
    farmId: '32',
    farmName: 'Katarian',
    farmLocation: 'Katarian',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01',
  },
  {
    farmId: '34',
    farmName: 'Attock',
    farmLocation: 'Attock',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01',
  },
  {
    farmId: '35',
    farmName: 'Hassan Abdal',
    farmLocation: 'Hassan Abdal',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01',
  },
  {
    farmId: '40',
    farmName: 'Mandra',
    farmLocation: 'Mandra',
    farmStatus: 'Active',
    createdBy: 'PM',
    createdDate: '2026-01-01',
  },
];

const pmUser: UserProfile = {
  userId: 'pm-1',
  fullName: 'Production Manager',
  email: 'pm@example.com',
  role: 'Production Manager',
  farmScope: 'ALL',
  accountStatus: 'Active',
  createdDate: '2026-01-01',
};

const katarianUser: UserProfile = {
  userId: 'user-32',
  fullName: 'Katarian Clerk',
  email: 'k@example.com',
  role: 'General User',
  farmScope: 'SELECTED',
  assignedFarmId: '32',
  assignedFarmIds: ['32'],
  accountStatus: 'Active',
  createdDate: '2026-01-01',
};

const attockUser: UserProfile = {
  userId: 'user-34',
  fullName: 'Attock Clerk',
  email: 'a@example.com',
  role: 'General User',
  farmScope: 'SELECTED',
  assignedFarmId: '34',
  assignedFarmIds: ['34'],
  accountStatus: 'Active',
  createdDate: '2026-01-01',
};

const multiFarmUserKatarianAttock: UserProfile = {
  userId: 'user-multi',
  fullName: 'Regional Supervisor',
  email: 'multi@example.com',
  role: 'General User',
  farmScope: 'SELECTED',
  assignedFarmId: '32',
  assignedFarmIds: ['32', '34'],
  accountStatus: 'Active',
  createdDate: '2026-01-01',
};

// Employee EMP-102 transferred three times within December 2026:
// Dec 1-15: Katarian (32)
// Dec 16-25: Attock (34)
// Dec 26-31: Hassan Abdal (35) (current farm)
const emp102: Employee = {
  employeeId: 'EMP-102',
  employeeName: 'Bilal Ahmed',
  designation: 'Farm Supervisor',
  farm: '35',
  joiningDate: '2025-07-01',
  transferDate: '2026-12-26',
  onSiteAttendanceDate: '2026-12-26',
  employeeStatus: 'Active',
  employmentStatus: 'Active',
  createdDate: '2025-07-01',
};

const transferHistoryDecMultiHop: FarmTransferRecord[] = [
  {
    transferId: 'TF-001',
    employeeId: 'EMP-102',
    employeeName: 'Bilal Ahmed',
    previousFarmId: '',
    newFarmId: '32',
    previousDesignation: '',
    newDesignation: 'Farm Supervisor',
    transferDate: '2025-07-01',
    transferredBy: 'PM',
    createdDate: '2025-07-01',
  },
  {
    transferId: 'TF-002',
    employeeId: 'EMP-102',
    employeeName: 'Bilal Ahmed',
    previousFarmId: '32',
    newFarmId: '34',
    previousDesignation: 'Farm Supervisor',
    newDesignation: 'Farm Supervisor',
    transferDate: '2026-12-16',
    onSiteAttendanceDate: '2026-12-16',
    transferredBy: 'PM',
    createdDate: '2026-12-15',
  },
  {
    transferId: 'TF-003',
    employeeId: 'EMP-102',
    employeeName: 'Bilal Ahmed',
    previousFarmId: '34',
    newFarmId: '35',
    previousDesignation: 'Farm Supervisor',
    newDesignation: 'Farm Supervisor',
    transferDate: '2026-12-26',
    onSiteAttendanceDate: '2026-12-26',
    transferredBy: 'PM',
    createdDate: '2026-12-25',
  },
];

// =========================================================================
// SCENARIO 1 & 2: Multi-Farm Transfers Within Same Month & Distinct Doc IDs
// =========================================================================
{
  const timeline = buildEmployeeFarmTimeline(emp102, transferHistoryDecMultiHop, farms);
  assert(timeline.length === 3, 'S1: Timeline reconstructs all 3 chronological Farm segments');
  assert(
    timeline[0].canonicalFarmId === '32' && timeline[0].endDate === '2026-12-15',
    'S1: Segment 0 covers Katarian (32) through 2026-12-15'
  );
  assert(
    timeline[1].canonicalFarmId === '34' &&
      timeline[1].startDate === '2026-12-16' &&
      timeline[1].endDate === '2026-12-25',
    'S1: Segment 1 covers Attock (34) from 2026-12-16 to 2026-12-25'
  );
  assert(
    timeline[2].canonicalFarmId === '35' && timeline[2].startDate === '2026-12-26',
    'S1: Segment 2 covers Hassan Abdal (35) from 2026-12-26 onward'
  );

  for (const targetFarm of ['32', '34', '35']) {
    const elig = validateEmployeeFarmAttendanceEligibility({
      employee: emp102,
      targetFarmId: targetFarm,
      financialYearId: 'FY-2026-27',
      month: 'December',
      transferHistory: transferHistoryDecMultiHop,
      farms,
    });
    assert(elig.eligible === true, `S1: EMP-102 eligible for December 2026 attendance at Farm ${targetFarm}`);
  }

  const idKatarian = buildFarmSpecificAttendanceRecordId('EMP-102', 'FY-2026-27', 'December', '32', farms);
  const idAttock = buildFarmSpecificAttendanceRecordId('EMP-102', 'FY-2026-27', 'December', '34', farms);
  const idHassan = buildFarmSpecificAttendanceRecordId('EMP-102', 'FY-2026-27', 'December', '35', farms);

  assert(
    idKatarian === 'EMP-102_FY-2026-27_December_32' &&
      idAttock === 'EMP-102_FY-2026-27_December_34' &&
      idHassan === 'EMP-102_FY-2026-27_December_35',
    'S2: Document IDs include canonical Farm ID and never collide across Farms'
  );
}

// =========================================================================
// SCENARIO 3 & 4: 4-Key Duplicate Identification & Badge/Warning Parity
// =========================================================================
{
  const existingKatarianRecord: AttendanceRecord = {
    id: 'EMP-102_FY-2026-27_December_32',
    employeeId: 'EMP-102',
    employeeName: 'Bilal Ahmed',
    farmId: '32',
    designation: 'Farm Supervisor',
    financialYearId: 'FY-2026-27',
    month: 'December',
    monthNumber: 12,
    year: 2026,
    status: 'Finalized',
    manualAttendance: {},
    createdDate: '2026-12-16',
    createdBy: 'PM',
    lastModified: '2026-12-16',
  };

  // Scenario A (Same Farm): Duplicate detected -> "Record Exists" badge + warning + blocked
  const dupSameFarm = hasDuplicateAttendanceRecord([existingKatarianRecord], {
    employeeId: 'EMP-102',
    financialYearId: 'FY-2026-27',
    month: 'December',
    farmId: '32',
    farms,
  });
  assert(dupSameFarm === true, 'S3 (Scenario A): Same Employee + FY + Month + Farm 32 detects duplicate');

  // Scenario B (Different Farm): Existing record on Farm 32 MUST NOT block Farm 34 or Farm 35
  const dupAttock = hasDuplicateAttendanceRecord([existingKatarianRecord], {
    employeeId: 'EMP-102',
    financialYearId: 'FY-2026-27',
    month: 'December',
    farmId: '34',
    farms,
  });
  const dupHassan = hasDuplicateAttendanceRecord([existingKatarianRecord], {
    employeeId: 'EMP-102',
    financialYearId: 'FY-2026-27',
    month: 'December',
    farmId: '35',
    farms,
  });
  assert(
    dupAttock === false && dupHassan === false,
    'S4 (Scenario B): Existing Farm 32 attendance does NOT trigger Record Exists or block Farm 34/35'
  );

  // Scenario C (No Record): Different month (November) or different FY has no duplicate
  const dupDifferentMonth = hasDuplicateAttendanceRecord([existingKatarianRecord], {
    employeeId: 'EMP-102',
    financialYearId: 'FY-2026-27',
    month: 'November',
    farmId: '32',
    farms,
  });
  assert(dupDifferentMonth === false, 'S4 (Scenario C): Different month on Farm 32 is allowed');

  // Missing farmId fails safely (returns null rather than matching Employee+Month+FY alone!)
  const dupWithoutFarm = findDuplicateAttendanceRecord([existingKatarianRecord], {
    employeeId: 'EMP-102',
    financialYearId: 'FY-2026-27',
    month: 'December',
    farmId: '',
    farms,
  });
  assert(dupWithoutFarm === null, 'S3: Duplicate lookup never ignores Farm ID');
}

// =========================================================================
// SCENARIO 5 & 6: Unrelated Farm, Pre-Joining Month & Inactive Employee Blocks
// =========================================================================
{
  // Unrelated Farm 40 (Mandra) never assigned in December 2026
  const unrelatedElig = validateEmployeeFarmAttendanceEligibility({
    employee: emp102,
    targetFarmId: '40',
    financialYearId: 'FY-2026-27',
    month: 'December',
    transferHistory: transferHistoryDecMultiHop,
    farms,
  });
  assert(
    unrelatedElig.eligible === false && unrelatedElig.code === 'NOT_ASSIGNED_IN_MONTH',
    'S5: Attendance on unrelated Farm 40 (Mandra) is blocked by Farm Transfer History'
  );

  // January 2027 (after transfers completed to 35): Farm 32 & 34 must now be ineligible, only Farm 35 eligible!
  const katarianInJan = validateEmployeeFarmAttendanceEligibility({
    employee: emp102,
    targetFarmId: '32',
    financialYearId: 'FY-2026-27',
    month: 'January',
    transferHistory: transferHistoryDecMultiHop,
    farms,
  });
  const hassanInJan = validateEmployeeFarmAttendanceEligibility({
    employee: emp102,
    targetFarmId: '35',
    financialYearId: 'FY-2026-27',
    month: 'January',
    transferHistory: transferHistoryDecMultiHop,
    farms,
  });
  assert(
    katarianInJan.eligible === false && hassanInJan.eligible === true,
    'S5: Post-transfer month (January 2027) blocks old Farm 32 and allows new Farm 35'
  );

  // Period before Joining Date
  const newHire: Employee = {
    employeeId: 'EMP-300',
    employeeName: 'Usman Tariq',
    designation: 'Attendant',
    farm: '34',
    joiningDate: '2026-12-10',
    employeeStatus: 'Active',
    createdDate: '2026-12-10',
  };
  const beforeJoin = validateEmployeeFarmAttendanceEligibility({
    employee: newHire,
    targetFarmId: '34',
    financialYearId: 'FY-2026-27',
    month: 'November',
    transferHistory: [],
    farms,
  });
  const joinMonth = validateEmployeeFarmAttendanceEligibility({
    employee: newHire,
    targetFarmId: '34',
    financialYearId: 'FY-2026-27',
    month: 'December',
    transferHistory: [],
    farms,
  });
  assert(
    beforeJoin.eligible === false && beforeJoin.code === 'BEFORE_JOINING' && joinMonth.eligible === true,
    'S6: Period before joiningDate blocked (BEFORE_JOINING) while joining month is allowed'
  );

  // Inactive employee blocked
  const inactiveEmp: Employee = {
    ...newHire,
    employeeId: 'EMP-301',
    employeeStatus: 'Inactive',
    employmentStatus: 'Inactive',
  };
  const inactiveElig = validateEmployeeFarmAttendanceEligibility({
    employee: inactiveEmp,
    targetFarmId: '34',
    financialYearId: 'FY-2026-27',
    month: 'December',
    transferHistory: [],
    farms,
  });
  assert(
    inactiveElig.eligible === false && inactiveElig.code === 'INACTIVE_EMPLOYEE',
    'S6: Inactive employee is blocked from attendance creation'
  );
}

// =========================================================================
// SCENARIO 7 & 8: Attendance Dashboard & Export Farm-Specific Filtering
// =========================================================================
{
  const transferredEmp: Employee = {
    employeeId: 'EMP-102',
    employeeName: 'Bilal Ahmed',
    designation: 'Farm Supervisor',
    farm: '34', // Now at Attock
    joiningDate: '2026-01-01',
    transferDate: '2026-12-16',
    onSiteAttendanceDate: '2026-12-16',
    employeeStatus: 'Active',
    employmentStatus: 'Active',
    createdDate: '2026-01-01',
  };

  const twoFarmHistory: FarmTransferRecord[] = [
    {
      transferId: 'TF-A',
      employeeId: 'EMP-102',
      employeeName: 'Bilal Ahmed',
      previousFarmId: '32',
      newFarmId: '34',
      previousDesignation: 'Farm Supervisor',
      newDesignation: 'Farm Supervisor',
      transferDate: '2026-12-16',
      onSiteAttendanceDate: '2026-12-16',
      transferredBy: 'PM',
      createdDate: '2026-12-16',
    },
  ];

  const katarianDecFinalized: AttendanceRecord = {
    id: 'EMP-102_FY-2026-27_December_32',
    employeeId: 'EMP-102',
    employeeName: 'Bilal Ahmed',
    farmId: '32',
    designation: 'Farm Supervisor',
    financialYearId: 'FY-2026-27',
    month: 'December',
    monthNumber: 12,
    year: 2026,
    status: 'Finalized',
    manualAttendance: {},
    createdDate: '2026-12-15',
    createdBy: 'PM',
    lastModified: '2026-12-15',
  };

  // Attock Farm Dashboard BEFORE Attock attendance is created:
  // Katarian record MUST NOT count toward Attock!
  const attockBefore = computeFarmScopedAttendanceDashboardStats({
    employees: [transferredEmp],
    eligibleEmployees: [transferredEmp],
    attendanceRecords: [katarianDecFinalized],
    financialYearId: 'FY-2026-27',
    month: 'December',
    userProfile: attockUser,
    selectedFarmId: '34',
    farms,
    transferHistory: twoFarmHistory,
  });
  assert(
    attockBefore.attendanceCreatedCount === 0 &&
      attockBefore.finalizedCount === 0 &&
      attockBefore.notCreatedCount === 1 &&
      attockBefore.completionPercentage === 0,
    'S7: Attock Dashboard excludes Katarian December 2026 record and shows Created=0, NotCreated=1'
  );

  // Katarian Farm Dashboard even AFTER employee moved to Attock:
  // Katarian's December 2026 attendance MUST still be counted & displayed!
  const katarianStats = computeFarmScopedAttendanceDashboardStats({
    employees: [], // Transferred out of Katarian's current roster
    eligibleEmployees: [transferredEmp],
    attendanceRecords: [katarianDecFinalized],
    financialYearId: 'FY-2026-27',
    month: 'December',
    userProfile: katarianUser,
    selectedFarmId: '32',
    farms,
    transferHistory: twoFarmHistory,
  });
  assert(
    katarianStats.attendanceCreatedCount === 1 &&
      katarianStats.finalizedCount === 1 &&
      katarianStats.notCreatedCount === 0 &&
      katarianStats.completionPercentage === 100,
    'S7: Katarian Dashboard still counts Katarian December 2026 record after employee moved to Attock'
  );

  // Now Attock creates its own separate December 2026 draft attendance
  const attockDecDraft: AttendanceRecord = {
    id: 'EMP-102_FY-2026-27_December_34',
    employeeId: 'EMP-102',
    employeeName: 'Bilal Ahmed',
    farmId: '34',
    designation: 'Farm Supervisor',
    financialYearId: 'FY-2026-27',
    month: 'December',
    monthNumber: 12,
    year: 2026,
    status: 'Unfinalized',
    manualAttendance: {},
    createdDate: '2026-12-20',
    createdBy: 'PM',
    lastModified: '2026-12-20',
  };

  const attockAfterDraft = computeFarmScopedAttendanceDashboardStats({
    employees: [transferredEmp],
    eligibleEmployees: [transferredEmp],
    attendanceRecords: [katarianDecFinalized, attockDecDraft],
    financialYearId: 'FY-2026-27',
    month: 'December',
    userProfile: attockUser,
    selectedFarmId: '34',
    farms,
    transferHistory: twoFarmHistory,
  });
  assert(
    attockAfterDraft.attendanceCreatedCount === 1 &&
      attockAfterDraft.unfinalizedCount === 1 &&
      attockAfterDraft.finalizedCount === 0 &&
      attockAfterDraft.notCreatedCount === 0,
    'S7: Attock Dashboard counts only Attock draft (1 created, 1 unfinalized, 0 finalized)'
  );

  // Multi-Farm / ALL view (Katarian + Attock) counts both Farm records without inflating same-Farm duplicates
  const multiStats = computeFarmScopedAttendanceDashboardStats({
    employees: [transferredEmp],
    eligibleEmployees: [transferredEmp],
    attendanceRecords: [katarianDecFinalized, attockDecDraft],
    financialYearId: 'FY-2026-27',
    month: 'December',
    userProfile: multiFarmUserKatarianAttock,
    selectedFarmId: 'ALL_ASSIGNED',
    farms,
    transferHistory: twoFarmHistory,
  });
  assert(
    multiStats.expectedEligibleCount === 2 &&
      multiStats.attendanceCreatedCount === 2 &&
      multiStats.finalizedCount === 1 &&
      multiStats.unfinalizedCount === 1 &&
      multiStats.completionPercentage === 50,
    'S8: Multi-Farm ALL view counts 2 eligible Farm records (1 Finalized, 1 Unfinalized, 50% Finalized)'
  );

  // Export filter isolation: Attock user exporting Finalized records must NOT receive Katarian's finalized record
  const exportedForAttock = filterEligibleFinalizedRecords({
    attendanceRecords: [katarianDecFinalized],
    employees: [transferredEmp],
    userProfile: attockUser,
    selectedFarmId: '34',
    filterFarm: '34',
    filterMonth: 'December',
    filterFY: 'FY-2026-27',
    filterStatus: 'Finalized',
  });
  assert(
    exportedForAttock.length === 0,
    'S8: Export filter for Attock excludes Katarian finalized record even when emp.farm is Attock'
  );

  const exportedForPMAll = filterEligibleFinalizedRecords({
    attendanceRecords: [
      katarianDecFinalized,
      { ...attockDecDraft, status: 'Finalized' },
    ],
    employees: [transferredEmp],
    userProfile: pmUser,
    selectedFarmId: 'ALL',
    filterFarm: 'ALL',
    filterMonth: 'December',
    filterFY: 'FY-2026-27',
    filterStatus: 'Finalized',
  });
  assert(
    exportedForPMAll.length === 2,
    'S8: PM All Farms export includes both Katarian and Attock December 2026 records without collapsing across Farms'
  );
}

// =========================================================================
// SCENARIO 9 & 10: Legacy Non-Transferred Records & Historical Protection
// =========================================================================
{
  const regularEmp: Employee = {
    employeeId: 'EMP-501',
    employeeName: 'Tariq Mehmood',
    designation: 'Technician',
    farm: '32',
    joiningDate: '2024-01-01',
    employeeStatus: 'Active',
    createdDate: '2024-01-01',
  };

  // Legacy doc ID (no _farmId suffix) from historical records
  const legacyRecord: AttendanceRecord = {
    id: 'EMP-501_FY-2025-26_December',
    employeeId: 'EMP-501',
    employeeName: 'Tariq Mehmood',
    farmId: '32',
    designation: 'Technician',
    financialYearId: 'FY-2025-26',
    month: 'December',
    monthNumber: 12,
    year: 2025,
    status: 'Finalized',
    manualAttendance: {},
    createdDate: '2025-12-30',
    createdBy: 'PM',
    lastModified: '2025-12-30',
  };

  // Creating another Farm 32 record for FY-2025-26 December is STILL blocked by 4-key duplicate check
  const blockedLegacyDup = hasDuplicateAttendanceRecord([legacyRecord], {
    employeeId: 'EMP-501',
    financialYearId: 'FY-2025-26',
    month: 'December',
    farmId: '32',
    farms,
  });
  // Editing the existing legacy record (excluding its own record ID) is ALLOWED
  const editSameLegacy = hasDuplicateAttendanceRecord([legacyRecord], {
    employeeId: 'EMP-501',
    financialYearId: 'FY-2025-26',
    month: 'December',
    farmId: '32',
    farms,
    excludeRecordId: legacyRecord.id,
  });
  // Same employee & month in NEXT Financial Year (FY-2026-27) is ALLOWED
  const nextFyAllowed = hasDuplicateAttendanceRecord([legacyRecord], {
    employeeId: 'EMP-501',
    financialYearId: 'FY-2026-27',
    month: 'December',
    farmId: '32',
    farms,
  });

  assert(
    blockedLegacyDup === true && editSameLegacy === false && nextFyAllowed === false,
    'S9 & S10: Legacy doc ID blocks same-Farm duplicate, allows self-edit, and isolates Financial Year'
  );

  const regularElig = validateEmployeeFarmAttendanceEligibility({
    employee: regularEmp,
    targetFarmId: '32',
    financialYearId: 'FY-2026-27',
    month: 'December',
    transferHistory: [],
    farms,
  });
  assert(regularElig.eligible === true, 'S9: Non-transferred active employee remains eligible on assigned Farm');
}

// =========================================================================
// SCENARIO 11: Rapid / Backdated Sequential Transfers & Source Wiring Audit
// =========================================================================
{
  // Backdated transfer recorded with transferDate only (no onSiteAttendanceDate) & later transfer
  const empRapid: Employee = {
    employeeId: 'EMP-909',
    employeeName: 'Kamran Qureshi',
    designation: 'Operator',
    farm: '34',
    joiningDate: '2026-12-01',
    employeeStatus: 'Active',
    createdDate: '2026-12-01',
  };
  const rapidHistory: FarmTransferRecord[] = [
    {
      transferId: 'TF-R2',
      employeeId: 'EMP-909',
      employeeName: 'Kamran Qureshi',
      previousFarmId: '32',
      newFarmId: '34',
      previousDesignation: 'Operator',
      newDesignation: 'Operator',
      transferDate: '2026-12-20',
      transferredBy: 'PM',
      createdDate: '2026-12-21',
    },
    {
      transferId: 'TF-R1',
      employeeId: 'EMP-909',
      employeeName: 'Kamran Qureshi',
      previousFarmId: '',
      newFarmId: '32',
      previousDesignation: '',
      newDesignation: 'Operator',
      transferDate: '2026-12-01',
      transferredBy: 'PM',
      createdDate: '2026-12-01',
    },
  ];
  const rapidElig32 = validateEmployeeFarmAttendanceEligibility({
    employee: empRapid,
    targetFarmId: '32',
    financialYearId: 'FY-2026-27',
    month: 'December',
    transferHistory: rapidHistory,
    farms,
  });
  const rapidElig34 = validateEmployeeFarmAttendanceEligibility({
    employee: empRapid,
    targetFarmId: '34',
    financialYearId: 'FY-2026-27',
    month: 'December',
    transferHistory: rapidHistory,
    farms,
  });
  assert(
    rapidElig32.eligible === true && rapidElig34.eligible === true,
    'S11: Out-of-order / transferDate-only history resolves both Dec Farm assignments accurately'
  );

  // Source wiring static verification across Attendance Management files
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const wizardSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/attendance/CreateViewAttendance.tsx'),
    'utf8'
  );
  const mgmtSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/attendance/AttendanceManagement.tsx'),
    'utf8'
  );
  const dashSrc = fs.readFileSync(
    path.join(rootDir, 'src/components/attendance/AttendanceDashboard.tsx'),
    'utf8'
  );

  assert(
    wizardSrc.includes('findDuplicateAttendanceRecord') &&
      wizardSrc.includes('validateEmployeeFarmAttendanceEligibility') &&
      wizardSrc.includes('buildFarmSpecificAttendanceRecordId') &&
      wizardSrc.includes('wizardFarmId'),
    'Static: CreateViewAttendance uses 4-key duplicate check, Transfer History validation, and target Farm selection'
  );
  assert(
    !wizardSrc.includes('isTransferredEmpInScope'),
    'Static: CreateViewAttendance removed cross-farm isTransferredEmpInScope leakage'
  );
  assert(
    mgmtSrc.includes('runTransaction') &&
      mgmtSrc.includes('inFlightCreateKeysRef') &&
      mgmtSrc.includes('findDuplicateAttendanceRecord') &&
      !mgmtSrc.includes('merge: true'),
    'Static: AttendanceManagement uses transaction + concurrency guard + 4-key check without merge:true'
  );
  assert(
    dashSrc.includes('computeFarmScopedAttendanceDashboardStats'),
    'Static: AttendanceDashboard uses shared Farm-scoped computeFarmScopedAttendanceDashboardStats'
  );
}

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
if (failed > 0) {
  process.exit(1);
}
