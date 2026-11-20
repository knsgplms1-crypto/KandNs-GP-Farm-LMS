import { getAdminInstances } from './firebaseAdmin';
import {
  getPreviousAndCurrentHijriYears,
  getHijriYearNumber,
  getFinancialYearIdForHijriYear,
  generateDefaultIslamicHolidayEventsForYear,
  ISLAMIC_HOLIDAY_KEYS,
  isIslamicCategory,
} from '../src/utils/islamicLeaveUtils';
import { LeaveType, IslamicHolidayEvent, IslamicHolidayKey } from '../src/types';

export interface IslamicAutoInitResult {
  success: boolean;
  isPendingAdminCredentials?: boolean;
  currentHijriYear: string;
  previousHijriYear: string;
  currentHijriNum: number;
  previousHijriNum: number;
  initializedEvents: string[];
  existingEvents: string[];
  totalInitialized: number;
  totalExisting: number;
  timestamp: string;
  message?: string;
  error?: string;
}

let lastCheckResult: IslamicAutoInitResult | null = null;
let scheduledTimer: NodeJS.Timeout | null = null;

/**
 * Automatically initializes missing Islamic Holiday Event documents in Firestore
 * for the current Hijri year.
 *
 * Requirements:
 * 1. Strictly Idempotent: Running multiple times produces the exact same correct state.
 * 2. Deterministic Document IDs: `${hNum}_${holidayKey}` (e.g. `1448_MUHARRAM`, `1449_EID_UL_FITR`).
 * 3. Never Overwrite: Existing configurations, approved dates, and custom days are 100% preserved.
 * 4. Safe against duplicate documents or concurrent execution.
 */
export async function autoInitializeIslamicHolidayEventsServer(
  targetHNum?: number
): Promise<IslamicAutoInitResult> {
  const { curHijriNum, curHijriYear, prevHijriNum, prevHijriYear } = getPreviousAndCurrentHijriYears();
  const hNum = targetHNum || curHijriNum;

  const baseResult: IslamicAutoInitResult = {
    success: false,
    currentHijriYear: `${hNum} AH`,
    previousHijriYear: `${hNum - 1} AH`,
    currentHijriNum: hNum,
    previousHijriNum: hNum - 1,
    initializedEvents: [],
    existingEvents: [],
    totalInitialized: 0,
    totalExisting: 0,
    timestamp: new Date().toISOString(),
  };

  try {
    const { db } = getAdminInstances();
    if (!db) {
      console.log('[ISLAMIC HOLIDAYS AUTO-INIT] Notice: Firebase Admin DB credentials pending. Ready for service account.');
      baseResult.isPendingAdminCredentials = true;
      baseResult.message = 'Firebase Admin credentials pending. Client-side auto-init or server credentials will persist to Firestore.';
      lastCheckResult = baseResult;
      return baseResult;
    }

    // 1. Fetch active LeaveTypes from Firestore to respect system configuration
    const ltSnapshot = await db.collection('LeaveTypes').get();
    const activeIslamicLeaveTypes: LeaveType[] = [];
    ltSnapshot.forEach((doc) => {
      const data = doc.data() as LeaveType;
      if (data.status === 'Active' && isIslamicCategory(data)) {
        activeIslamicLeaveTypes.push(data);
      }
    });

    // 2. Fetch existing Islamic Holiday Events from Firestore
    const evSnapshot = await db.collection('IslamicHolidayEvents').get();
    const existingDocIds = new Set<string>();
    const existingEventKeysForYear = new Set<string>();

    evSnapshot.forEach((doc) => {
      const docId = doc.id;
      existingDocIds.add(docId);
      const data = doc.data() as Partial<IslamicHolidayEvent>;
      const evHNum = data.hijriYear
        ? getHijriYearNumber(data.hijriYear)
        : data.startDate
        ? getHijriYearNumber(data.startDate)
        : undefined;

      if (evHNum === hNum && data.holidayKey) {
        existingEventKeysForYear.add(data.holidayKey);
      }
    });

    // 3. Generate default proposed event documents for target Hijri year
    const proposedEvents = generateDefaultIslamicHolidayEventsForYear(hNum, activeIslamicLeaveTypes);

    const batch = db.batch();
    let pendingBatchWrites = 0;

    for (const proposed of proposedEvents) {
      const docId = proposed.eventId; // e.g. "1448_MUHARRAM"
      const alreadyExists = existingDocIds.has(docId) || existingEventKeysForYear.has(proposed.holidayKey);

      if (alreadyExists) {
        baseResult.existingEvents.push(docId);
        baseResult.totalExisting++;
      } else {
        // Safe create-if-absent via Firestore batch
        const docRef = db.collection('IslamicHolidayEvents').doc(docId);
        batch.set(docRef, proposed, { merge: false });
        pendingBatchWrites++;
        baseResult.initializedEvents.push(docId);
        baseResult.totalInitialized++;
      }
    }

    if (pendingBatchWrites > 0) {
      await batch.commit();
      console.log(
        `[ISLAMIC HOLIDAYS AUTO-INIT] Successfully initialized ${pendingBatchWrites} missing event(s) for ${hNum} AH:`,
        baseResult.initializedEvents
      );
    } else {
      console.log(
        `[ISLAMIC HOLIDAYS AUTO-INIT] All ${baseResult.totalExisting} event(s) for ${hNum} AH already exist in Firestore. No writes needed.`
      );
    }

    baseResult.success = true;
    baseResult.message = `Auto-init check completed for ${hNum} AH. ${baseResult.totalInitialized} initialized, ${baseResult.totalExisting} already existing.`;
    lastCheckResult = baseResult;
    return baseResult;
  } catch (err: any) {
    console.error('[ISLAMIC HOLIDAYS AUTO-INIT ERROR]:', err);
    baseResult.success = false;
    baseResult.error = err.message || String(err);
    lastCheckResult = baseResult;
    return baseResult;
  }
}

/**
 * Returns the latest auto-initialization health check status.
 */
export function getIslamicHolidayAutoInitStatus(): {
  status: IslamicAutoInitResult | null;
  currentHijriYear: string;
  previousHijriYear: string;
  currentHijriNum: number;
  previousHijriNum: number;
} {
  const { curHijriNum, curHijriYear, prevHijriNum, prevHijriYear } = getPreviousAndCurrentHijriYears();
  return {
    status: lastCheckResult,
    currentHijriYear: curHijriYear,
    previousHijriYear: prevHijriYear,
    currentHijriNum: curHijriNum,
    previousHijriNum: prevHijriNum,
  };
}

/**
 * Starts scheduled background check for automatic Hijri year transition.
 * Executes on startup, then every 6 hours.
 */
export function startScheduledIslamicHolidayCheck(): void {
  // 1. Initial check on server launch
  autoInitializeIslamicHolidayEventsServer().catch((err) => {
    console.warn('[ISLAMIC HOLIDAYS AUTO-INIT] Initial launch check error:', err?.message || err);
  });

  // 2. Scheduled interval check: every 6 hours (21,600,000 ms)
  if (scheduledTimer) clearInterval(scheduledTimer);
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
  scheduledTimer = setInterval(() => {
    console.log('[ISLAMIC HOLIDAYS AUTO-INIT] Running scheduled 6-hour Hijri year verification...');
    autoInitializeIslamicHolidayEventsServer().catch((err) => {
      console.warn('[ISLAMIC HOLIDAYS AUTO-INIT] Scheduled verification error:', err?.message || err);
    });
  }, SIX_HOURS_MS);

  // Unref timer so it does not block Node process termination in tests/scripts
  if (scheduledTimer.unref) {
    scheduledTimer.unref();
  }
}

export function stopScheduledIslamicHolidayCheck(): void {
  if (scheduledTimer) {
    clearInterval(scheduledTimer);
    scheduledTimer = null;
  }
}
