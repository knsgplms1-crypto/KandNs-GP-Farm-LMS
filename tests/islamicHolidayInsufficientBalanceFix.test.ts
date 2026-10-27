import assert from 'node:assert';
import {
  Employee,
  LeaveType,
  IslamicHolidayEvent,
} from '../src/types';
import {
  calculateEmployeeIslamicSchedule,
  IslamicHolidaysScheduleResult,
} from '../src/utils/islamicLeaveUtils';

console.log('--- Running Islamic Holiday Insufficient Balance Fix Test Suite ---');

// 1. Fixtures
const mockEmployee: Employee = {
  employeeId: 'EMP-001',
  employeeName: 'Muhammad Ahmad',
  farm: 'Farm Alpha',
  designation: 'Supervisor',
  joiningDate: '2023-01-01',
  employeeStatus: 'Active',
  dutyStatus: 'Present / On Duty',
  createdDate: '2023-01-01',
};

const canonicalIslamicTypes: LeaveType[] = [
  {
    leaveTypeId: 'LT-ISL-MUHARRAM',
    leaveTypeName: 'Muharram',
    leaveCode: 'MUH',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 2,
    maxAllowedPerRequest: 2,
    minimumServiceDays: 0,
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
    status: 'Active',
    displayOrder: 30,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-ISL-RABI_UL_AWWAL',
    leaveTypeName: '12 Rabi-ul-Awwal',
    leaveCode: 'RABI',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 0,
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
    status: 'Active',
    displayOrder: 31,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    leaveCode: 'EUF',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 5,
    maxAllowedPerRequest: 5,
    minimumServiceDays: 0,
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
    status: 'Active',
    displayOrder: 32,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-ISL-EID_UL_ADHA',
    leaveTypeName: 'Eid-ul-Adha',
    leaveCode: 'EUA',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 5,
    maxAllowedPerRequest: 5,
    minimumServiceDays: 0,
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
    status: 'Active',
    displayOrder: 33,
    createdDate: '2026-01-01',
  },
  {
    leaveTypeId: 'LT-ISL-SHAB_E_BARAT',
    leaveTypeName: 'Shab-e-Barat',
    leaveCode: 'SBR',
    category: 'Islamic Holidays',
    quotaType: 'Standard',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 0,
    allowCarryForward: false,
    maximumCarryForward: 0,
    allowCombinedLeave: true,
    status: 'Active',
    displayOrder: 34,
    createdDate: '2026-01-01',
  },
];

const mockIslamicHolidayEvents: IslamicHolidayEvent[] = [
  {
    eventId: 'FY-2026-27_MUHARRAM',
    financialYearId: 'FY-2026-27',
    hijriYear: '1448',
    holidayKey: 'MUHARRAM',
    eventName: 'Muharram (Ashura)',
    startDate: '2026-07-25',
    endDate: '2026-07-26',
    category: 'Islamic Holidays',
    declaredDays: 2,
    approvedDays: 2,
    eventDates: ['2026-07-25', '2026-07-26'],
    status: 'Active',
    createdDate: '2026-06-01',
  },
  {
    eventId: 'FY-2026-27_RABI_UL_AWWAL',
    financialYearId: 'FY-2026-27',
    hijriYear: '1448',
    holidayKey: 'RABI_UL_AWWAL',
    eventName: '12 Rabi-ul-Awwal',
    startDate: '2026-09-04',
    endDate: '2026-09-04',
    category: 'Islamic Holidays',
    declaredDays: 1,
    approvedDays: 1,
    eventDates: ['2026-09-04'],
    status: 'Active',
    createdDate: '2026-06-01',
  },
  {
    eventId: 'FY-2026-27_EID_UL_FITR',
    financialYearId: 'FY-2026-27',
    hijriYear: '1447',
    holidayKey: 'EID_UL_FITR',
    eventName: 'Eid-ul-Fitr',
    startDate: '2027-03-20',
    endDate: '2027-03-24',
    category: 'Islamic Holidays',
    declaredDays: 5,
    approvedDays: 5,
    eventDates: ['2027-03-20', '2027-03-21', '2027-03-22', '2027-03-23', '2027-03-24'],
    status: 'Active',
    createdDate: '2026-06-01',
  },
  {
    eventId: 'FY-2026-27_EID_UL_ADHA',
    financialYearId: 'FY-2026-27',
    hijriYear: '1448',
    holidayKey: 'EID_UL_ADHA',
    eventName: 'Eid-ul-Adha',
    startDate: '2027-05-27',
    endDate: '2027-05-31',
    category: 'Islamic Holidays',
    declaredDays: 5,
    approvedDays: 5,
    eventDates: ['2027-05-27', '2027-05-28', '2027-05-29', '2027-05-30', '2027-05-31'],
    status: 'Active',
    createdDate: '2026-06-01',
  },
  {
    eventId: 'FY-2026-27_SHAB_E_BARAT',
    financialYearId: 'FY-2026-27',
    hijriYear: '1448',
    holidayKey: 'SHAB_E_BARAT',
    eventName: 'Shab-e-Barat',
    startDate: '2027-02-02',
    endDate: '2027-02-02',
    category: 'Islamic Holidays',
    declaredDays: 1,
    approvedDays: 1,
    eventDates: ['2027-02-02'],
    status: 'Active',
    createdDate: '2026-06-01',
  },
];

// Helper reproducing the resolveIslamicEventInfo logic in AssignLeaveWizard
function resolveIslamicEventInfo(
  rawKey: string,
  targetFYId: string,
  events: IslamicHolidayEvent[],
  types: LeaveType[]
) {
  const isCF = rawKey.startsWith('CF_');
  const cleanKey = isCF ? rawKey.replace(/^CF_[^_]+_/, '') : rawKey;
  const isEidIslamicCategory = (lt: LeaveType) => {
    const c = (lt.category || '').toLowerCase();
    return c.includes('islamic') || c.includes('eid');
  };

  const directEvent = events.find((ev) => ev.eventId === cleanKey || ev.eventId === rawKey);
  if (directEvent) {
    const matchingLt = types.find((lt) => {
      if (!isEidIslamicCategory(lt)) return false;
      const code = (lt.leaveCode || '').toUpperCase();
      const hKey = (directEvent.holidayKey || '').toUpperCase();
      return code === hKey || hKey.includes(code) || code.includes(hKey) ||
        (lt.leaveTypeName && directEvent.eventName && lt.leaveTypeName.toLowerCase().includes(directEvent.eventName.toLowerCase()));
    }) || types.find((lt) => isEidIslamicCategory(lt) && lt.leaveTypeId === directEvent.holidayKey);

    return {
      isIslamic: true,
      event: directEvent,
      leaveType: matchingLt,
      holidayKey: directEvent.holidayKey,
      isCF,
    };
  }

  const directLt = types.find((lt) => lt.leaveTypeId === cleanKey && isEidIslamicCategory(lt));
  if (directLt) {
    const code = (directLt.leaveCode || '').toUpperCase();
    const matchingEv = events.find((ev) => {
      const hKey = (ev.holidayKey || '').toUpperCase();
      return (ev.financialYearId === targetFYId || !ev.financialYearId) &&
        (hKey === code || hKey.includes(code) || code.includes(hKey) ||
         (ev.eventName && directLt.leaveTypeName && ev.eventName.toLowerCase().includes(directLt.leaveTypeName.toLowerCase())));
    });
    return {
      isIslamic: true,
      event: matchingEv,
      leaveType: directLt,
      holidayKey: matchingEv?.holidayKey || code,
      isCF,
    };
  }

  const upper = cleanKey.toUpperCase();
  const knownKeys = ['MUHARRAM', 'RABI_UL_AWWAL', 'EID_UL_FITR', 'EID_UL_ADHA', 'SHAB_E_BARAT', 'SHAB_E_MERAJ', 'ASHURA'];
  const matchedKey = knownKeys.find((k) => upper.includes(k));
  if (matchedKey) {
    const matchingEv = events.find((ev) => {
      const hKey = (ev.holidayKey || '').toUpperCase();
      return (ev.financialYearId === targetFYId || !ev.financialYearId) &&
        (hKey === matchedKey || hKey.includes(matchedKey) || matchedKey.includes(hKey));
    });
    const matchingLt = types.find((lt) => {
      if (!isEidIslamicCategory(lt)) return false;
      const code = (lt.leaveCode || '').toUpperCase();
      return code === matchedKey || matchedKey.includes(code) ||
        (lt.leaveTypeName && matchingEv?.eventName && lt.leaveTypeName.toLowerCase().includes(matchingEv.eventName.toLowerCase()));
    });
    return {
      isIslamic: true,
      event: matchingEv,
      leaveType: matchingLt,
      holidayKey: matchedKey,
      isCF,
    };
  }

  return { isIslamic: false, event: undefined, leaveType: undefined, holidayKey: undefined, isCF: false };
}

function getIslamicLeaveRemainingBalance(
  rawKey: string,
  targetFYId: string,
  schedule: IslamicHolidaysScheduleResult | null,
  events: IslamicHolidayEvent[],
  types: LeaveType[]
): number | '—' {
  const info = resolveIslamicEventInfo(rawKey, targetFYId, events, types);
  if (!info.isIslamic) return '—';

  const isCF = rawKey.startsWith('CF_');
  if (isCF && schedule?.cfEntitlements) {
    const cfEnt = schedule.cfEntitlements.find((e: any) => e.token === rawKey || (info.holidayKey && e.token.includes(info.holidayKey)));
    if (cfEnt) return cfEnt.remainingDays;
  }

  if (schedule?.currentFyEntitlements) {
    const curEnt = schedule.currentFyEntitlements.find((e: any) =>
      (info.event && (e.eventId === info.event.eventId || e.leaveTypeId === info.event.holidayKey)) ||
      (info.leaveType && e.leaveTypeId === info.leaveType.leaveTypeId) ||
      (info.holidayKey && (e.leaveTypeId.toUpperCase().includes(info.holidayKey) || e.leaveTypeName.toUpperCase().includes(info.holidayKey)))
    );
    if (curEnt) return curEnt.remainingDays;
  }

  if (info.event && info.event.status === 'Active') {
    const approvedDays = info.event.approvedDays ?? (info.event as any).declaredDays ?? (info.event.eventDates?.length || 0);
    return approvedDays;
  }

  return '—';
}

function validateIslamicLeaveAssignment(
  rawLtId: string,
  requestedDays: number,
  targetFYId: string,
  schedule: IslamicHolidaysScheduleResult | null,
  events: IslamicHolidayEvent[],
  types: LeaveType[],
  standardEmployeeBalances: Record<string, number> = {} // Simulates empty standard quota balances
): { valid: boolean; error?: string } {
  const islInfo = resolveIslamicEventInfo(rawLtId, targetFYId, events, types);

  if (islInfo.isIslamic) {
    const remaining = getIslamicLeaveRemainingBalance(rawLtId, targetFYId, schedule, events, types);
    const evName = islInfo.leaveType?.leaveTypeName || islInfo.event?.eventName || islInfo.holidayKey || rawLtId;

    if (remaining === '—' && !islInfo.event) {
      return {
        valid: false,
        error: `Islamic Holiday entitlement for "${evName}" could not be matched with an approved event or schedule. Please check Islamic Holiday settings.`,
      };
    }

    if (islInfo.event && islInfo.event.status !== 'Active') {
      return {
        valid: false,
        error: `Islamic Holiday "${evName}" is not currently Approved. Only approved Islamic Holiday events can be assigned.`,
      };
    }

    if (typeof remaining === 'number' && requestedDays > remaining) {
      return {
        valid: false,
        error: `Insufficient leave balance for ${evName}. Available: ${remaining}, Requested: ${requestedDays}.`,
      };
    }

    return { valid: true };
  }

  // Non-Islamic Card Leave fallback (which would fail if balance was 0)
  const bal = standardEmployeeBalances[rawLtId] || 0;
  if (requestedDays > bal) {
    return {
      valid: false,
      error: `Insufficient leave balance for ${rawLtId}. Available: ${bal}, Requested: ${requestedDays}.`,
    };
  }
  return { valid: true };
}

// 2. Tests
console.log('\n[Test 1] Verify resolveIslamicEventInfo identifies all event-based Islamic Holiday IDs');
for (const ev of mockIslamicHolidayEvents) {
  const res = resolveIslamicEventInfo(ev.eventId, 'FY-2026-27', mockIslamicHolidayEvents, canonicalIslamicTypes);
  assert.strictEqual(res.isIslamic, true, `Expected ${ev.eventId} to be recognized as Islamic Holiday`);
  assert.strictEqual(res.event?.eventId, ev.eventId, `Expected eventId to match ${ev.eventId}`);
  assert.ok(res.leaveType, `Expected leaveType to be mapped for ${ev.eventId}`);
}
console.log('✓ Test 1 Passed: All Islamic Holiday event IDs (Muharram, Rabi-ul-Awwal, Eid-ul-Fitr, Eid-ul-Adha, Shab-e-Barat) correctly resolved without relying on "ISL" substring.');

console.log('\n[Test 2] Verify MUHARRAM (FY-2026-27_MUHARRAM) validation succeeds with ZERO standard quota');
const schedule = calculateEmployeeIslamicSchedule({
  employee: mockEmployee,
  financialYearId: 'FY-2026-27',
  islamicLeaveTypes: canonicalIslamicTypes,
  holidayEvents: mockIslamicHolidayEvents,
  leaveRecords: [],
});

const emptyStandardBalances: Record<string, number> = {}; // No quota record in EmployeeBalances!
const muharramResult = validateIslamicLeaveAssignment(
  'FY-2026-27_MUHARRAM',
  2,
  'FY-2026-27',
  schedule,
  mockIslamicHolidayEvents,
  canonicalIslamicTypes,
  emptyStandardBalances
);
assert.strictEqual(muharramResult.valid, true, `Validation failed: ${muharramResult.error}`);
console.log('✓ Test 2 Passed: Muharram passes validation for 2 requested days without requiring standard quota balances.');

console.log('\n[Test 3] Verify RABI_UL_AWWAL (FY-2026-27_RABI_UL_AWWAL) validation succeeds for 1 day and rejects 2 days');
const rabiValid = validateIslamicLeaveAssignment(
  'FY-2026-27_RABI_UL_AWWAL',
  1,
  'FY-2026-27',
  schedule,
  mockIslamicHolidayEvents,
  canonicalIslamicTypes,
  emptyStandardBalances
);
assert.strictEqual(rabiValid.valid, true, `Validation failed: ${rabiValid.error}`);

const rabiExceeded = validateIslamicLeaveAssignment(
  'FY-2026-27_RABI_UL_AWWAL',
  2,
  'FY-2026-27',
  schedule,
  mockIslamicHolidayEvents,
  canonicalIslamicTypes,
  emptyStandardBalances
);
assert.strictEqual(rabiExceeded.valid, false, 'Expected rejection when requested exceeds 1 approved day');
assert.ok(rabiExceeded.error?.includes('Available: 1, Requested: 2'), `Expected Available: 1, Requested: 2, got: ${rabiExceeded.error}`);
console.log('✓ Test 3 Passed: Rabi-ul-Awwal validates against authoritative approved duration (1 day) and rejects over-request.');

console.log('\n[Test 4] Verify EID_UL_FITR and EID_UL_ADHA validation across 5 approved days');
const eufResult = validateIslamicLeaveAssignment(
  'FY-2026-27_EID_UL_FITR',
  5,
  'FY-2026-27',
  schedule,
  mockIslamicHolidayEvents,
  canonicalIslamicTypes,
  emptyStandardBalances
);
assert.strictEqual(eufResult.valid, true, `Eid-ul-Fitr validation failed: ${eufResult.error}`);

const euaResult = validateIslamicLeaveAssignment(
  'FY-2026-27_EID_UL_ADHA',
  5,
  'FY-2026-27',
  schedule,
  mockIslamicHolidayEvents,
  canonicalIslamicTypes,
  emptyStandardBalances
);
assert.strictEqual(euaResult.valid, true, `Eid-ul-Adha validation failed: ${euaResult.error}`);
console.log('✓ Test 4 Passed: Eid-ul-Fitr and Eid-ul-Adha validate successfully for all 5 approved days with 0 standard quota.');

console.log('\n[Test 5] Verify SHAB_E_BARAT and additional Islamic holiday types work generically');
const sbrResult = validateIslamicLeaveAssignment(
  'FY-2026-27_SHAB_E_BARAT',
  1,
  'FY-2026-27',
  schedule,
  mockIslamicHolidayEvents,
  canonicalIslamicTypes,
  emptyStandardBalances
);
assert.strictEqual(sbrResult.valid, true, `Shab-e-Barat validation failed: ${sbrResult.error}`);
console.log('✓ Test 5 Passed: Generic Islamic holiday types validate seamlessly.');

console.log('\n[Test 6] Verify Unapproved/Inactive event returns clear error instead of falling back to 0 quota');
const unapprovedEvent: IslamicHolidayEvent = {
  eventId: 'FY-2026-27_CUSTOM_EVENT',
  financialYearId: 'FY-2026-27',
  hijriYear: '1448',
  holidayKey: 'CUSTOM_EVENT',
  eventName: 'Custom Islamic Event',
  category: 'Islamic Holidays',
  startDate: '2026-11-01',
  endDate: '2026-11-01',
  declaredDays: 1,
  approvedDays: 1,
  eventDates: ['2026-11-01'],
  status: 'Inactive', // NOT Active
  createdDate: '2026-06-01',
};
const customType: LeaveType = {
  leaveTypeId: 'LT-ISL-CUSTOM',
  leaveTypeName: 'Custom Islamic Event',
  leaveCode: 'CUSTOM_EVENT',
  category: 'Islamic Holidays',
  quotaType: 'Standard',
  maximumQuota: 1,
  maxAllowedPerRequest: 1,
  minimumServiceDays: 0,
  allowCarryForward: false,
  maximumCarryForward: 0,
  allowCombinedLeave: true,
  status: 'Active',
  displayOrder: 40,
  createdDate: '2026-01-01',
};

const unapprovedResult = validateIslamicLeaveAssignment(
  'FY-2026-27_CUSTOM_EVENT',
  1,
  'FY-2026-27',
  null,
  [...mockIslamicHolidayEvents, unapprovedEvent],
  [...canonicalIslamicTypes, customType],
  emptyStandardBalances
);
assert.strictEqual(unapprovedResult.valid, false, 'Expected inactive/unapproved event to fail validation');
assert.ok(
  unapprovedResult.error?.includes('not currently Approved'),
  `Expected clear unapproved error, got: ${unapprovedResult.error}`
);
console.log('✓ Test 6 Passed: Unapproved events cleanly return "not currently Approved" error without quota fallback.');

console.log('\n--- ALL ISLAMIC HOLIDAY INSUFFICIENT BALANCE TESTS PASSED SUCCESSFULLY! ---');
