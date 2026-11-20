import {
  collection,
  doc,
  getDoc,
  setDoc,
  getDocs,
} from 'firebase/firestore';
import { db, auth } from '../firebase';
import { LeaveType, IslamicHolidayEvent, IslamicHolidayKey } from '../types';
import {
  getPreviousAndCurrentHijriYears,
  getHijriYearNumber,
  getFinancialYearIdForHijriYear,
  generateDefaultIslamicHolidayEventsForYear,
  isIslamicCategory,
  ISLAMIC_HOLIDAY_KEYS,
} from './islamicLeaveUtils';
import { removeUndefinedFields } from './formUtils';
import { parseApiJsonResponse } from './apiResponse';

export interface SyncIslamicEventsResult {
  currentHijriYear: string;
  previousHijriYear: string;
  currentHijriNum: number;
  previousHijriNum: number;
  newlyInitializedCount: number;
  existingCount: number;
  events: IslamicHolidayEvent[];
}

/**
 * Ensures that all required Islamic Holiday Event documents for the current Hijri year
 * exist in the Firestore database.
 *
 * Rules:
 * - Fully automatic: Production Managers do NOT have to click Save Configuration.
 * - Idempotent: Never overwrites existing configurations or creates duplicates.
 * - Deterministic document IDs: `${hNum}_${holidayKey}`.
 * - Preserves all historical records for previous Hijri years.
 */
export async function ensureCurrentHijriYearEventsInitialized({
  existingEvents = [],
  leaveTypes = [],
  isProductionManager = false,
  userFullName,
}: {
  existingEvents?: IslamicHolidayEvent[];
  leaveTypes?: LeaveType[];
  isProductionManager?: boolean;
  userFullName?: string;
}): Promise<SyncIslamicEventsResult> {
  const { curHijriNum, curHijriYear, prevHijriNum, prevHijriYear } = getPreviousAndCurrentHijriYears();

  // 1. Filter active Islamic leave types from Leave Types master
  const activeIslamicLeaveTypes = (leaveTypes || []).filter(
    (lt) => lt.status === 'Active' && isIslamicCategory(lt)
  );

  // 2. Generate required default cards for the current Hijri year
  const proposedCurrentEvents = generateDefaultIslamicHolidayEventsForYear(
    curHijriNum,
    activeIslamicLeaveTypes
  );

  const mergedEventsMap = new Map<string, IslamicHolidayEvent>();
  existingEvents.forEach((ev) => {
    if (ev.eventId) {
      mergedEventsMap.set(ev.eventId, ev);
    }
  });

  const missingEventsToPersist: IslamicHolidayEvent[] = [];

  for (const proposed of proposedCurrentEvents) {
    const docId = proposed.eventId;
    const existing = existingEvents.find((ev) => {
      if (ev.eventId === docId) return true;
      if (ev.holidayKey === proposed.holidayKey) {
        const evH = ev.hijriYear
          ? getHijriYearNumber(ev.hijriYear)
          : ev.startDate
          ? getHijriYearNumber(ev.startDate)
          : undefined;
        if (evH === curHijriNum) return true;
      }
      return false;
    });

    if (existing) {
      mergedEventsMap.set(existing.eventId || docId, existing);
    } else {
      missingEventsToPersist.push(proposed);
      mergedEventsMap.set(docId, proposed);
    }
  }

  let newlyInitializedCount = 0;

  // 3. Persist missing events to Firestore if authorized as Production Manager
  if (missingEventsToPersist.length > 0 && isProductionManager) {
    for (const eventToSave of missingEventsToPersist) {
      try {
        const docRef = doc(db, 'IslamicHolidayEvents', eventToSave.eventId);
        // Idempotency: verify document existence in Firestore before writing
        const snap = await getDoc(docRef);
        if (!snap.exists()) {
          const payload = {
            ...eventToSave,
            createdBy: userFullName ? `System Auto-Init (${userFullName})` : 'System Auto-Init',
            createdDate: new Date().toISOString(),
          };
          await setDoc(docRef, removeUndefinedFields(payload), { merge: false });
          newlyInitializedCount++;
          console.log(
            `[ISLAMIC AUTO-INIT CLIENT] Persisted missing event document: ${eventToSave.eventId} (${eventToSave.eventName})`
          );
        }
      } catch (err) {
        console.warn(`[ISLAMIC AUTO-INIT CLIENT] Could not auto-persist ${eventToSave.eventId}:`, err);
      }
    }
  }

  // 4. Background ping to server auto-init endpoint for server-level audit & synchronization
  if (isProductionManager) {
    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      if (token) {
        fetch('/api/islamic-holidays/auto-init', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ targetHNum: curHijriNum }),
        })
          .then((res) => parseApiJsonResponse(res, 'Islamic holiday auto-init failed'))
          .catch((syncErr) => {
            console.warn('[ISLAMIC AUTO-INIT] Backend sync notice:', syncErr?.message || syncErr);
          });
      }
    } catch {
      // Non-blocking
    }
  }

  return {
    currentHijriYear: curHijriYear,
    previousHijriYear: prevHijriYear,
    currentHijriNum: curHijriNum,
    previousHijriNum: prevHijriNum,
    newlyInitializedCount,
    existingCount: proposedCurrentEvents.length - missingEventsToPersist.length,
    events: Array.from(mergedEventsMap.values()),
  };
}
