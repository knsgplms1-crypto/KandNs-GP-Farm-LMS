import {
  collection,
  getDocs,
  query,
  where,
  QueryDocumentSnapshot,
  DocumentData,
} from 'firebase/firestore';
import { db } from '../firebase';
import { UserProfile } from '../types';
import { getEffectiveFarmScopeIds, isInActiveFarmScope } from './permissionUtils';

/**
 * Builds case variants for farm IDs (e.g., 'GP-01' -> ['GP-01', 'gp-01']) so Firestore `in`
 * queries match both canonical uppercase IDs and any lowercase legacy field values.
 */
function buildFarmQueryTokens(farmIds: string[]): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const id of farmIds) {
    const clean = (id || '').trim();
    if (!clean) continue;
    const dedupKey = clean.toLowerCase();
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      tokens.push(clean);
    }
  }
  return tokens;
}

/**
 * Fetches documents from a farm-scoped Firestore collection using single-field `where(farmField, '==', ...)`
 * or `where(farmField, 'in', ...)` queries whenever the user is scoped to specific farms or has selected a single active farm.
 * Falls back to full-collection scan ONLY when the user has Company-Wide ('ALL') active scope.
 */
export async function queryByActiveFarmScope<T = DocumentData>(
  collectionName: string,
  farmField: string,
  userProfile: UserProfile | null | undefined,
  selectedFarmId?: string | null
): Promise<T[]> {
  if (!userProfile) return [];

  const effectiveScope = getEffectiveFarmScopeIds(userProfile, selectedFarmId);

  if (effectiveScope === 'ALL') {
    const snap = await getDocs(collection(db, collectionName));
    return snap.docs.map((d) => ({ ...d.data(), docId: d.id } as unknown as T));
  }

  if (effectiveScope.length === 0) {
    return [];
  }

  const tokens = buildFarmQueryTokens(effectiveScope);
  if (tokens.length === 0) return [];

  let snapshots;
  if (tokens.length === 1) {
    snapshots = [
      await getDocs(query(collection(db, collectionName), where(farmField, '==', tokens[0]))),
    ];
  } else {
    const chunks: string[][] = [];
    for (let i = 0; i < tokens.length; i += 30) {
      chunks.push(tokens.slice(i, i + 30));
    }

    snapshots = await Promise.all(
      chunks.map((chunk) =>
        getDocs(query(collection(db, collectionName), where(farmField, 'in', chunk)))
      )
    );
  }

  const byId = new Map<string, T>();
  for (const snap of snapshots) {
    snap.forEach((docSnap: QueryDocumentSnapshot<DocumentData>) => {
      const data = { ...docSnap.data(), docId: docSnap.id } as unknown as T & Record<string, any>;
      const recordFarm = data?.[farmField] || data?.farmId || data?.farm || '';
      if (isInActiveFarmScope(userProfile, selectedFarmId, recordFarm)) {
        byId.set(docSnap.id, data);
      }
    });
  }

  return Array.from(byId.values());
}
