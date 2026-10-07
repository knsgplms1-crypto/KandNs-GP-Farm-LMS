import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { LeaveType, LeaveCategory, GazettedHolidayEvent, FinancialYear } from '../types';
import {
  MONTHLY_OFF_LEAVE_TYPE_ID,
  PROTECTED_MONTHLY_OFF_DEFINITION,
  OFFICIAL_ISLAMIC_LEAVE_TYPES,
} from '../constants';
import { hasPermission } from '../utils/permissionUtils';
import { selectOnFocus } from '../utils/formUtils';
import { validateLeaveQuota, validateField } from '../utils/validation';
import {
  deriveFixedGazettedDate,
  isGazettedCategory,
  KNOWN_GAZETTED_FIXED_DATES,
  parseMonthDayFromName,
} from '../utils/gazettedLeaveUtils';
import { isIslamicCategory } from '../utils/islamicLeaveUtils';
import { getFinancialYearDateRange } from '../utils/leaveCalculations';
import { DateInput } from './common/DateInput';
import { IslamicEntitlementSetupTab } from './quota/IslamicEntitlementSetupTab';
import {
  Layers,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  AlertTriangle,
  X,
  Edit2,
  Shield,
  Clock,
  Trash2,
  Calendar,
  Sparkles,
  Save,
  RotateCcw,
  Moon,
} from 'lucide-react';

export const LeaveTypesModule: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';
  const canManageLeaveTypes = hasPermission(userProfile, 'leave_types', 'manage');

  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [loading, setLoading] = useState(true);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [activeSubTab, setActiveSubTab] = useState<'definitions' | 'gazetted_calendar' | 'islamic_calendar'>('definitions');
  const [financialYears, setFinancialYears] = useState<FinancialYear[]>([]);
  const [selectedFYId, setSelectedFYId] = useState<string>('FY-2026-27');
  const [gazettedEvents, setGazettedEvents] = useState<GazettedHolidayEvent[]>([]);
  const [eventDateInputs, setEventDateInputs] = useState<{ [ltId: string]: string }>({});
  const [savingEventLtId, setSavingEventLtId] = useState<string | null>(null);

  // Filters & Search
  const [ltSearchQuery, setLtSearchQuery] = useState('');
  const [ltCategoryFilter, setLtCategoryFilter] = useState<'ALL' | LeaveCategory>('ALL');

  // Modal State
  const [showLtModal, setShowLtModal] = useState(false);
  const [isEditingModal, setIsEditingModal] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [savingLt, setSavingLt] = useState(false);

  // Delete Action State
  const [deletingLt, setDeletingLt] = useState<LeaveType | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [ltForm, setLtForm] = useState<{
    leaveTypeId: string;
    leaveTypeName: string;
    leaveCode: string;
    category: LeaveCategory;
    quotaType: 'Standard' | 'Unlimited';
    maximumQuota: number | string;
    maxAllowedPerRequest: number | string;
    allowCombinedLeave: boolean;
    allowCarryForward: boolean;
    maximumCarryForward: number | string;
    minimumServiceDays: number | string;
    expiryRule: string;
    displayOrder: number | string;
    status: 'Active' | 'Inactive';
    isProtected?: boolean;
    accrualType?: 'Annual' | 'MonthlyRecurring' | 'Unlimited';
    createdBy?: string;
    createdDate?: string;
  }>({
    leaveTypeId: '',
    leaveTypeName: '',
    leaveCode: '',
    category: 'Card Leaves',
    quotaType: 'Standard',
    maximumQuota: '5',
    maxAllowedPerRequest: '5',
    allowCombinedLeave: true,
    allowCarryForward: false,
    maximumCarryForward: '0',
    minimumServiceDays: '1',
    expiryRule: 'None',
    displayOrder: '1',
    status: 'Active',
    isProtected: false,
    accrualType: 'Annual',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const rawList = ltSnap.docs.map((d) => ({
        id: d.id,
        ref: d.ref,
        data: d.data() as LeaveType,
      }));

      // In-line safe migration:
      // 1. Migrate Eid category to 'Islamic Holidays' if needed.
      // 2. Backfill missing minimumServiceDays: AL = 365, all others = 1.
      const migratedList: LeaveType[] = [];
      const pendingUpdates: Promise<any>[] = [];

      for (const item of rawList) {
        const lt = item.data;
        const rawCat = lt.category as string;
        const isEidRelated =
          rawCat === 'Eid Leaves' ||
          rawCat === 'Eid Leave' ||
          (lt.leaveTypeName && lt.leaveTypeName.toLowerCase().includes('eid'));

        const needsCatMigration = rawCat === 'Eid Leaves' || rawCat === 'Eid Leave' || (isEidRelated && rawCat !== 'Islamic Holidays');
        const needsMinServiceBackfill = lt.minimumServiceDays === undefined || lt.minimumServiceDays === null || isNaN(lt.minimumServiceDays);

        const targetCat = needsCatMigration ? ('Islamic Holidays' as LeaveCategory) : lt.category;
        const targetMinService = needsMinServiceBackfill
          ? (lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001' ? 365 : 1)
          : lt.minimumServiceDays!;

        const isMonthlyOff = lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || (lt.leaveTypeName && lt.leaveTypeName.toLowerCase().trim() === 'monthly off');
        const isProtectedType = isMonthlyOff || !!lt.isProtected;
        const targetAccrualType = isMonthlyOff ? 'MonthlyRecurring' : (lt.accrualType || 'Annual');

        const updatedLt: LeaveType = {
          ...lt,
          category: targetCat,
          minimumServiceDays: targetMinService,
          isProtected: isProtectedType ? true : false,
          accrualType: targetAccrualType,
        };
        migratedList.push(updatedLt);

        if (isPM && (needsCatMigration || needsMinServiceBackfill)) {
          const updatePayload: Record<string, any> = {
            lastUpdated: new Date().toISOString(),
            lastUpdatedBy: userProfile?.fullName || 'Production Manager',
          };
          if (needsCatMigration) {
            updatePayload.category = 'Islamic Holidays';
          }
          if (needsMinServiceBackfill) {
            updatePayload.minimumServiceDays = targetMinService;
          }
          pendingUpdates.push(
            updateDoc(item.ref, updatePayload).catch((e) =>
              console.warn('Non-blocking LeaveType backfill notice:', e)
            )
          );
        }
      }

      if (pendingUpdates.length > 0) {
        await Promise.all(pendingUpdates);
      }

      // 3. Ensure Protected Monthly Off exists in LeaveTypes
      const hasMonthlyOff = migratedList.some(
        (l) => l.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || l.leaveTypeName.toLowerCase().trim() === 'monthly off'
      );
      if (!hasMonthlyOff) {
        const moDocRef = doc(db, 'LeaveTypes', MONTHLY_OFF_LEAVE_TYPE_ID);
        const moData: LeaveType = {
          ...(PROTECTED_MONTHLY_OFF_DEFINITION as LeaveType),
          createdDate: new Date().toISOString(),
          lastUpdated: new Date().toISOString(),
        };
        migratedList.push(moData);
        if (isPM) {
          await setDoc(moDocRef, moData, { merge: true }).catch((e) =>
            console.warn('Non-blocking Monthly Off creation:', e)
          );
        }
      } else {
        // Guarantee isProtected and accrualType flags
        migratedList.forEach((l) => {
          if (l.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID || l.leaveTypeName.toLowerCase().trim() === 'monthly off') {
            l.isProtected = true;
            l.accrualType = 'MonthlyRecurring';
          }
        });
      }

      // 4. Ensure Exactly Seven Official Gazetted Leave Types exist and remove obsolete ones
      const OFFICIAL_GAZETTED_NAMES = [
        '14 August',
        '9 November',
        '25 December',
        '5 February',
        '23 March',
        '1 May',
        '28 May',
      ];
      const OFFICIAL_GAZETTED_IDS = new Set([
        'LT-GZ-14AUG',
        'LT-GZ-9NOV',
        'LT-GZ-25DEC',
        'LT-GZ-5FEB',
        'LT-GZ-23MAR',
        'LT-GZ-1MAY',
        'LT-GZ-28MAY',
      ]);

      const obsoleteGazettedDocs: LeaveType[] = [];

      migratedList.forEach((gt) => {
        const nameLower = (gt.leaveTypeName || '').toLowerCase().trim();
        const isOfficialName = OFFICIAL_GAZETTED_NAMES.some((off) => off.toLowerCase() === nameLower);
        const isOfficialId = OFFICIAL_GAZETTED_IDS.has(gt.leaveTypeId);

        const isGaz = isGazettedCategory(gt) ||
          nameLower.includes('muharram') ||
          nameLower.includes('26 aug') ||
          gt.leaveTypeId.startsWith('LT-GZ-');

        if (isGaz && (!isOfficialName || !isOfficialId)) {
          obsoleteGazettedDocs.push(gt);
        }
      });

      // Remove obsolete Gazetted Leave Types from migratedList and delete from Firestore if PM
      if (obsoleteGazettedDocs.length > 0) {
        const obsoleteIds = new Set(obsoleteGazettedDocs.map((d) => d.leaveTypeId));
        for (let i = migratedList.length - 1; i >= 0; i--) {
          if (obsoleteIds.has(migratedList[i].leaveTypeId)) {
            migratedList.splice(i, 1);
          }
        }

        if (isPM) {
          for (const obs of obsoleteGazettedDocs) {
            await deleteDoc(doc(db, 'LeaveTypes', obs.leaveTypeId)).catch((e) =>
              console.warn('Obsolete Gazetted type deletion:', e)
            );
          }
        }
      }

      // Seed missing official Gazetted Leave Types
      for (let idx = 0; idx < OFFICIAL_GAZETTED_NAMES.length; idx++) {
        const officialName = OFFICIAL_GAZETTED_NAMES[idx];
        const exists = migratedList.some(
          (l) => isGazettedCategory(l) && l.leaveTypeName.toLowerCase().trim() === officialName.toLowerCase()
        );

        if (!exists) {
          const codeMap: Record<string, string> = {
            '14 August': '14AUG',
            '9 November': '9NOV',
            '25 December': '25DEC',
            '5 February': '5FEB',
            '23 March': '23MAR',
            '1 May': '1MAY',
            '28 May': '28MAY',
          };
          const cleanCode = codeMap[officialName] || officialName.replace(/\s+/g, '').toUpperCase();
          const targetId = `LT-GZ-${cleanCode}`;

          const newGaz: LeaveType = {
            leaveTypeId: targetId,
            leaveTypeName: officialName,
            leaveCode: cleanCode,
            category: 'Gazetted Leaves',
            quotaType: 'Standard',
            maximumQuota: 1,
            totalQuota: 1,
            maxAllowedPerRequest: 1,
            allowCombinedLeave: true,
            allowCarryForward: true,
            maximumCarryForward: 1,
            minimumServiceDays: 1,
            expiryRule: 'Fiscal Year End',
            status: 'Active',
            displayOrder: 20 + idx,
            isProtected: true,
            accrualType: 'Annual',
            createdBy: 'System Official',
            createdDate: new Date().toISOString(),
            lastUpdated: new Date().toISOString(),
          };

          migratedList.push(newGaz);
          if (isPM) {
            await setDoc(doc(db, 'LeaveTypes', targetId), newGaz, { merge: true }).catch((e) =>
              console.warn('Non-blocking Gazetted LeaveType seed notice:', e)
            );
          }
        } else {
          // Guarantee official Gazetted Leave Types have isProtected = true and correct properties
          migratedList.forEach((l) => {
            if (isGazettedCategory(l) && l.leaveTypeName.toLowerCase().trim() === officialName.toLowerCase()) {
              l.isProtected = true;
              l.category = 'Gazetted Leaves';
              l.quotaType = 'Standard';
              l.maximumQuota = 1;
              l.maxAllowedPerRequest = 1;
              l.allowCombinedLeave = true;
              l.allowCarryForward = true;
              l.maximumCarryForward = 1;
              l.accrualType = 'Annual';
            }
          });
        }
      }

      // 5. Ensure Exactly Four Master Islamic Holiday Leave Types exist in LeaveTypes
      for (const islDef of OFFICIAL_ISLAMIC_LEAVE_TYPES) {
        const exists = migratedList.some(
          (l) =>
            l.leaveTypeId === islDef.leaveTypeId ||
            (isIslamicCategory(l) && l.leaveTypeName.toLowerCase().trim() === islDef.leaveTypeName.toLowerCase().trim())
        );

        if (!exists) {
          migratedList.push(islDef);
          if (isPM) {
            await setDoc(doc(db, 'LeaveTypes', islDef.leaveTypeId), islDef, { merge: true }).catch((e) =>
              console.warn('Non-blocking Islamic LeaveType seed notice:', e)
            );
          }
        } else {
          // Guarantee category is Islamic Holidays, isProtected is true, and accrualType is Annual
          migratedList.forEach((l) => {
            if (
              l.leaveTypeId === islDef.leaveTypeId ||
              (isIslamicCategory(l) && l.leaveTypeName.toLowerCase().trim() === islDef.leaveTypeName.toLowerCase().trim())
            ) {
              l.category = 'Islamic Holidays';
              l.isProtected = true;
              l.accrualType = 'Annual';
            }
          });
        }
      }

      migratedList.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(migratedList);

      // Fetch FinancialYears
      const fySnap = await getDocs(collection(db, 'FinancialYears'));
      const fyList = fySnap.docs.map((d) => d.data() as FinancialYear);
      fyList.sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
      setFinancialYears(fyList);
      if (fyList.length > 0) {
        const currentFY = fyList.find((f) => f.status === 'Current') || fyList[0];
        setSelectedFYId(currentFY.id);
      }

      // Fetch GazettedHolidayEvents
      const gazSnap = await getDocs(collection(db, 'GazettedHolidayEvents'));
      const gList = gazSnap.docs.map((d) => d.data() as GazettedHolidayEvent);
      setGazettedEvents(gList);
    } catch (err: any) {
      console.error('Failed to load leave types:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveGazettedEventDate = async (lt: LeaveType, customDate: string) => {
    if (!isPM) {
      setNotification({ type: 'error', text: 'Only the Production Manager can configure Gazetted Holiday event dates.' });
      return;
    }
    if (!customDate || !/^\d{4}-\d{2}-\d{2}$/.test(customDate)) {
      setNotification({ type: 'error', text: 'Please provide a valid event date in YYYY-MM-DD format.' });
      return;
    }

    setSavingEventLtId(lt.leaveTypeId);
    setNotification(null);

    try {
      const eventYear = parseInt(customDate.split('-')[0], 10);
      const eventId = `${selectedFYId}_${lt.leaveTypeId}`;
      const now = new Date().toISOString();

      const eventData: GazettedHolidayEvent = {
        eventId,
        leaveTypeId: lt.leaveTypeId,
        eventName: lt.leaveTypeName,
        year: eventYear,
        eventDate: customDate,
        category: lt.category,
        status: 'Active',
        financialYearId: selectedFYId,
        createdBy: userProfile?.fullName || 'Production Manager',
        createdDate: now,
        lastUpdated: now,
      };

      await setDoc(doc(db, 'GazettedHolidayEvents', eventId), eventData, { merge: true });

      setGazettedEvents((prev) => {
        const filtered = prev.filter((e) => e.eventId !== eventId);
        return [...filtered, eventData];
      });

      setNotification({
        type: 'success',
        text: `Annual Event Date for "${lt.leaveTypeName}" in ${selectedFYId} successfully saved to ${customDate}.`,
      });
    } catch (err: any) {
      console.error('Failed to save gazetted event date:', err);
      setNotification({
        type: 'error',
        text: 'Failed to save event date: ' + (err?.message || ''),
      });
    } finally {
      setSavingEventLtId(null);
    }
  };

  const handleAutoPopulateFixedGazettedEvents = async (fyId: string) => {
    if (!isPM) return;
    setLoading(true);
    setNotification(null);

    try {
      const gazLeaveTypes = leaveTypes.filter((l) => isGazettedCategory(l) && l.status === 'Active');
      const batch = writeBatch(db);
      const now = new Date().toISOString();
      const updatedEvents: GazettedHolidayEvent[] = [...gazettedEvents];
      let writeCount = 0;

      for (const lt of gazLeaveTypes) {
        const fixedDate = deriveFixedGazettedDate(lt.leaveTypeName, fyId);
        if (fixedDate) {
          const eventId = `${fyId}_${lt.leaveTypeId}`;
          const eventYear = parseInt(fixedDate.split('-')[0], 10);
          const eventData: GazettedHolidayEvent = {
            eventId,
            leaveTypeId: lt.leaveTypeId,
            eventName: lt.leaveTypeName,
            year: eventYear,
            eventDate: fixedDate,
            category: lt.category,
            status: 'Active',
            financialYearId: fyId,
            createdBy: userProfile?.fullName || 'Production Manager',
            createdDate: now,
            lastUpdated: now,
          };

          batch.set(doc(db, 'GazettedHolidayEvents', eventId), eventData, { merge: true });
          const idx = updatedEvents.findIndex((e) => e.eventId === eventId);
          if (idx >= 0) {
            updatedEvents[idx] = eventData;
          } else {
            updatedEvents.push(eventData);
          }
          writeCount++;
        }
      }

      if (writeCount > 0) {
        await batch.commit();
        setGazettedEvents(updatedEvents);
        setNotification({
          type: 'success',
          text: `Successfully initialized ${writeCount} annual Gazetted Holiday events for ${fyId}.`,
        });
      } else {
        setNotification({
          type: 'success',
          text: `All fixed-date Gazetted Holiday events for ${fyId} are already up-to-date.`,
        });
      }
    } catch (err: any) {
      console.error('Failed to auto-populate fixed gazetted events:', err);
      setNotification({
        type: 'error',
        text: 'Failed to auto-populate events: ' + (err?.message || ''),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [userProfile]);

  const generateNextLeaveTypeId = (currentTypes: LeaveType[]): string => {
    let maxNum = 0;
    currentTypes.forEach((lt) => {
      const match = lt.leaveTypeId?.match(/^LT-(\d+)$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > maxNum) {
          maxNum = num;
        }
      }
    });
    const nextNum = maxNum + 1;
    return `LT-${String(nextNum).padStart(3, '0')}`;
  };

  const handleOpenAddLtModal = () => {
    const nextId = generateNextLeaveTypeId(leaveTypes);
    setLtForm({
      leaveTypeId: nextId,
      leaveTypeName: '',
      leaveCode: '',
      category: 'Card Leaves',
      quotaType: 'Standard',
      maximumQuota: 5,
      maxAllowedPerRequest: 5,
      allowCombinedLeave: true,
      allowCarryForward: false,
      maximumCarryForward: 0,
      minimumServiceDays: 1,
      expiryRule: 'None',
      displayOrder: leaveTypes.length + 1,
      status: 'Active',
      isProtected: false,
      accrualType: 'Annual',
    });
    setIsEditingModal(false);
    setModalError(null);
    setShowLtModal(true);
  };

  const handleOpenEditLtModal = (lt: LeaveType) => {
    const isMonthlyOff =
      lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID ||
      (lt.leaveTypeName && lt.leaveTypeName.toLowerCase().trim() === 'monthly off') ||
      lt.category === 'Monthly Off Leaves';
    const isGazetted = isGazettedCategory(lt);
    const isIslamic = isIslamicCategory(lt);
    const isProtected = !!lt.isProtected || isMonthlyOff || isGazetted || isIslamic;

    let initialCategory: LeaveCategory = lt.category;
    if (lt.category === 'Eid Leaves' || (lt.category as string) === 'Eid Leave' || isIslamic) {
      initialCategory = 'Islamic Holidays';
    } else if (isGazetted) {
      initialCategory = 'Gazetted Leaves';
    } else if (isMonthlyOff) {
      initialCategory = 'Monthly Off Leaves';
    }

    const maxQ =
      lt.maximumQuota ??
      lt.totalQuota ??
      lt.defaultQuota ??
      (lt.quotaType === 'Unlimited' ? 0 : isMonthlyOff ? 12 : isGazetted ? 1 : isIslamic ? 3 : 5);

    setLtForm({
      leaveTypeId: lt.leaveTypeId,
      leaveTypeName: lt.leaveTypeName,
      leaveCode: lt.leaveCode || (isMonthlyOff ? 'MO' : lt.leaveTypeName),
      category: initialCategory,
      quotaType: isMonthlyOff || isGazetted ? 'Standard' : lt.quotaType,
      maximumQuota: isMonthlyOff ? 12 : isGazetted ? 1 : lt.quotaType === 'Unlimited' ? 'Unlimited' : maxQ,
      maxAllowedPerRequest: isGazetted ? 1 : isMonthlyOff ? 12 : (lt.maxAllowedPerRequest ?? (lt.quotaType === 'Unlimited' ? 999999 : maxQ)),
      allowCombinedLeave: lt.allowCombinedLeave !== false,
      allowCarryForward: !!lt.allowCarryForward,
      maximumCarryForward: lt.maximumCarryForward ?? (lt.leaveTypeName === 'AL' ? 10 : isGazetted ? 1 : 0),
      minimumServiceDays: lt.minimumServiceDays ?? (lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001' ? 365 : 1),
      expiryRule: lt.expiryRule || (lt.leaveTypeName === 'AL' || isProtected ? 'Fiscal Year End' : 'None'),
      displayOrder: lt.displayOrder || 0,
      status: lt.status,
      isProtected: isProtected ? true : false,
      accrualType: isMonthlyOff ? 'MonthlyRecurring' : 'Annual',
      createdBy: lt.createdBy || 'Production Manager',
      createdDate: lt.createdDate || new Date().toISOString(),
    });
    setIsEditingModal(true);
    setModalError(null);
    setShowLtModal(true);
  };

  const handleSaveLeaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    if (!isPM) {
      setModalError('Only the Production Manager can perform this action.');
      return;
    }

    const isMonthlyOff =
      ltForm.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID ||
      (ltForm.leaveTypeName && ltForm.leaveTypeName.toLowerCase().trim() === 'monthly off') ||
      ltForm.category === 'Monthly Off Leaves';
    const isGazetted =
      ltForm.category === 'Gazetted Leaves' ||
      isGazettedCategory(ltForm.leaveTypeName) ||
      isGazettedCategory(ltForm.category) ||
      ltForm.leaveTypeId.startsWith('LT-GZ-');
    const isIslamic =
      ltForm.category === 'Islamic Holidays' ||
      (ltForm.category as string) === 'Eid Leaves' ||
      (ltForm.category as string) === 'Eid Leave' ||
      isIslamicCategory(ltForm.leaveTypeName) ||
      isIslamicCategory(ltForm.category) ||
      OFFICIAL_ISLAMIC_LEAVE_TYPES.some((o) => o.leaveTypeId === ltForm.leaveTypeId);
    const isProtected = isMonthlyOff || isGazetted || isIslamic || !!ltForm.isProtected;

    const cleanName = isMonthlyOff ? 'Monthly Off' : ltForm.leaveTypeName.trim();
    const cleanCode = isMonthlyOff ? 'MO' : (ltForm.leaveCode || cleanName).trim();

    if (!cleanName) {
      setModalError('Leave Type Name is required.');
      return;
    }

    if (!cleanCode) {
      setModalError('Leave Code is required.');
      return;
    }

    // Do not allow creating duplicate "Monthly Off" when adding new leave type
    if (!isEditingModal && (cleanName.toLowerCase() === 'monthly off' || cleanCode.toLowerCase() === 'mo')) {
      setModalError('Monthly Off is a reserved protected system leave type. Creating duplicate Monthly Off types is prohibited.');
      return;
    }

    // Duplicate name or code check
    const duplicate = leaveTypes.some((lt) => {
      if (isEditingModal && lt.leaveTypeId === ltForm.leaveTypeId) return false;
      return (
        lt.leaveTypeName.toLowerCase().trim() === cleanName.toLowerCase() ||
        (lt.leaveCode && lt.leaveCode.toLowerCase().trim() === cleanCode.toLowerCase())
      );
    });

    if (duplicate) {
      setModalError('A Leave Type with the same name or leave code already exists. Please enter a unique name and code.');
      return;
    }

    // Calculate maximum quota and total quota safely by category
    let calculatedMaxQuota: number;
    let calculatedTotalQuota: number;
    if (isMonthlyOff) {
      calculatedMaxQuota = 12;
      calculatedTotalQuota = 12;
    } else if (isGazetted) {
      calculatedMaxQuota = 1;
      calculatedTotalQuota = 1;
    } else if (ltForm.quotaType === 'Unlimited') {
      calculatedMaxQuota = 0;
      calculatedTotalQuota = 0;
    } else {
      calculatedMaxQuota = Number(ltForm.maximumQuota || 0);
      calculatedTotalQuota = Number(ltForm.maximumQuota || 0);
    }

    const maxReqNum = isMonthlyOff ? 12 : isGazetted ? 1 : Number(ltForm.maxAllowedPerRequest || 0);

    if (!isMonthlyOff && !isGazetted && ltForm.quotaType === 'Standard') {
      const maxQuotaRes = validateField(ltForm.maximumQuota, {
        required: true,
        type: 'integer',
        min: 0,
        label: 'Maximum Quota',
      });
      if (!maxQuotaRes.valid) {
        setModalError(maxQuotaRes.error!);
        return;
      }
    }

    if (!isMonthlyOff && !isGazetted) {
      const maxReqRes = validateField(ltForm.maxAllowedPerRequest, {
        required: true,
        type: 'integer',
        min: 0,
        label: 'Maximum Allowed Per Request',
      });
      if (!maxReqRes.valid) {
        setModalError(maxReqRes.error!);
        return;
      }
    }

    const minServiceRes = validateField(ltForm.minimumServiceDays, {
      required: true,
      type: 'integer',
      min: 0,
      label: 'Minimum Service Days',
    });
    if (!minServiceRes.valid) {
      setModalError(minServiceRes.error!);
      return;
    }

    const dispOrderRes = validateField(ltForm.displayOrder, {
      required: true,
      type: 'integer',
      min: 0,
      label: 'Display Order',
    });
    if (!dispOrderRes.valid) {
      setModalError(dispOrderRes.error!);
      return;
    }

    setSavingLt(true);
    try {
      const nowIso = new Date().toISOString();
      const finalLtId = isEditingModal ? ltForm.leaveTypeId : generateNextLeaveTypeId(leaveTypes);

      const targetCategory: LeaveCategory = isMonthlyOff
        ? 'Monthly Off Leaves'
        : isGazetted
        ? 'Gazetted Leaves'
        : isIslamic
        ? 'Islamic Holidays'
        : ltForm.category;

      const targetAccrualType = isMonthlyOff ? 'MonthlyRecurring' : 'Annual';

      const ltData: LeaveType = {
        leaveTypeId: finalLtId,
        leaveTypeName: cleanName,
        leaveCode: cleanCode,
        category: targetCategory,
        quotaType: isMonthlyOff || isGazetted ? 'Standard' : ltForm.quotaType,
        maximumQuota: calculatedMaxQuota,
        totalQuota: calculatedTotalQuota,
        maxAllowedPerRequest: isGazetted ? 1 : isMonthlyOff ? 12 : maxReqNum,
        allowCombinedLeave: ltForm.allowCombinedLeave,
        allowCarryForward: ltForm.allowCarryForward,
        maximumCarryForward: ltForm.allowCarryForward ? Number(ltForm.maximumCarryForward || 0) : isGazetted ? 1 : 0,
        minimumServiceDays: Math.max(0, parseInt(String(ltForm.minimumServiceDays), 10) || 0),
        expiryRule: ltForm.expiryRule || (isProtected ? 'Fiscal Year End' : 'None'),
        displayOrder: Number(ltForm.displayOrder) || (leaveTypes.length + 1),
        status: ltForm.status,
        isProtected: isProtected ? true : false,
        accrualType: targetAccrualType,
        createdBy: isEditingModal ? (ltForm.createdBy || userProfile?.fullName || 'Production Manager') : (userProfile?.fullName || 'Production Manager'),
        createdDate: isEditingModal ? (ltForm.createdDate || nowIso) : nowIso,
        lastUpdated: nowIso,
        lastUpdatedBy: userProfile?.fullName || 'Production Manager',
      };

      // Defensively strip any undefined values before sending payload to Firestore setDoc
      const sanitizedPayload: Record<string, any> = {};
      for (const [key, val] of Object.entries(ltData)) {
        if (val !== undefined) {
          sanitizedPayload[key] = val;
        }
      }

      await setDoc(doc(db, 'LeaveTypes', finalLtId), sanitizedPayload, { merge: true });

      const successText = isEditingModal
        ? `Leave Type "${cleanName}" (${finalLtId}) updated successfully.`
        : `Leave Type "${cleanName}" (${finalLtId}) created successfully.`;

      setNotification({
        type: 'success',
        text: successText,
      });

      setShowLtModal(false);
      await loadData();
    } catch (err: any) {
      setModalError('Failed to save leave type: ' + (err.message || 'Unknown error'));
    } finally {
      setSavingLt(false);
    }
  };

  const handleToggleLeaveType = async (lt: LeaveType) => {
    if (!isPM) return;
    const newStatus = lt.status === 'Active' ? 'Inactive' : 'Active';
    try {
      await updateDoc(doc(db, 'LeaveTypes', lt.leaveTypeId), {
        status: newStatus,
        lastUpdated: new Date().toISOString(),
        lastUpdatedBy: userProfile?.fullName || 'Production Manager',
      });
      const successMsg = newStatus === 'Active'
        ? `Leave Type "${lt.leaveTypeName}" activated successfully.`
        : `Leave Type "${lt.leaveTypeName}" set to Inactive successfully.`;
      setNotification({
        type: 'success',
        text: successMsg,
      });
      await loadData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update leave type: ' + (err.message || '') });
    }
  };

  // CHANGE 1 — Delete Action Handlers
  const handleOpenDeleteLtModal = (lt: LeaveType) => {
    if (
      lt.isProtected ||
      lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID ||
      lt.leaveTypeName.toLowerCase().trim() === 'monthly off' ||
      isIslamicCategory(lt) ||
      OFFICIAL_ISLAMIC_LEAVE_TYPES.some((o) => o.leaveTypeId === lt.leaveTypeId)
    ) {
      setNotification({
        type: 'error',
        text: 'System-protected leave types cannot be deleted.',
      });
      return;
    }
    setDeletingLt(lt);
  };

  const handleConfirmDeleteLt = async () => {
    if (!isPM || !deletingLt) return;
    if (
      deletingLt.isProtected ||
      deletingLt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID ||
      deletingLt.leaveTypeName.toLowerCase().trim() === 'monthly off' ||
      isIslamicCategory(deletingLt) ||
      OFFICIAL_ISLAMIC_LEAVE_TYPES.some((o) => o.leaveTypeId === deletingLt.leaveTypeId)
    ) {
      setNotification({
        type: 'error',
        text: 'System-protected leave types cannot be deleted.',
      });
      setDeletingLt(null);
      return;
    }
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'LeaveTypes', deletingLt.leaveTypeId));
      setNotification({
        type: 'success',
        text: `Leave Type "${deletingLt.leaveTypeName}" (${deletingLt.leaveTypeId}) was deleted successfully.`,
      });
      setDeletingLt(null);
      await loadData();
    } catch (err: any) {
      console.error('Failed to delete leave type:', err);
      setNotification({
        type: 'error',
        text: 'Failed to delete leave type: ' + (err?.message || 'Error occurred.'),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Module Title Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600" />
            Dynamic Leave Type Management
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Central Single Source of Truth for Leave Type policies, maximum quotas (validation limits), request limits, combined leave, and carry-forward rules.
          </p>
        </div>

        {isPM && (
          <button
            type="button"
            onClick={handleOpenAddLtModal}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Leave Type</span>
          </button>
        )}
      </div>

      {/* Sub-Tab Switcher */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveSubTab('definitions')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeSubTab === 'definitions'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Leave Types Definition</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('gazetted_calendar')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeSubTab === 'gazetted_calendar'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>Gazetted Holiday Calendar & Annual Events</span>
          <span className="ml-1 px-1.5 py-0.5 rounded-full text-[10px] bg-white/20 text-current font-mono">
            {leaveTypes.filter((l) => isGazettedCategory(l) && l.status === 'Active').length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('islamic_calendar')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            activeSubTab === 'islamic_calendar'
              ? 'bg-purple-600 text-white shadow-xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <Moon className="w-4 h-4" />
          <span>Islamic Holidays Setup & Calendar</span>
          <span className="ml-1 px-1.5 py-0.5 rounded-full text-[10px] bg-white/20 text-current font-mono">
            4
          </span>
        </button>
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUB-TAB 1: LEAVE TYPES DEFINITIONS */}
      {activeSubTab === 'definitions' && (
        <>
          {/* Search & Category Filter Bar */}
          <div className="p-4 bg-white border border-slate-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-sm">
        <div className="relative w-full sm:w-72">
          <input
            type="text"
            value={ltSearchQuery}
            onChange={(e) => setLtSearchQuery(e.target.value)}
            placeholder="Search name, code, or ID..."
            className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
          {(
            [
              { id: 'ALL', label: 'All Categories' },
              { id: 'Card Leaves', label: 'Card Leave' },
              { id: 'Monthly Off Leaves', label: 'Monthly Off' },
              { id: 'Gazetted Leaves', label: 'Gazetted Leave' },
              { id: 'Islamic Holidays', label: 'Islamic Holidays' },
            ] as const
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setLtCategoryFilter(cat.id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                ltCategoryFilter === cat.id
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Leave Types Table / List */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[700px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 w-12 text-center">#</th>
                <th className="py-3 px-4">Leave Type</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Maximum Quota</th>
                <th className="py-3 px-4">Max / Request</th>
                <th className="py-3 px-4">Min Service Days</th>
                <th className="py-3 px-4 text-center">Combined Leave</th>
                <th className="py-3 px-4 text-center">Carry Forward</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {leaveTypes
                .filter((lt) => {
                  const matchesCat =
                    ltCategoryFilter === 'ALL' ||
                    lt.category === ltCategoryFilter ||
                    (ltCategoryFilter === 'Islamic Holidays' &&
                      (lt.category === 'Eid Leaves' || (lt.category as string) === 'Eid Leave'));
                  const q = ltSearchQuery.trim().toLowerCase();
                  const matchesQ =
                    !q ||
                    lt.leaveTypeName.toLowerCase().includes(q) ||
                    (lt.leaveCode && lt.leaveCode.toLowerCase().includes(q)) ||
                    lt.leaveTypeId.toLowerCase().includes(q);
                  return matchesCat && matchesQ;
                })
                .map((lt, idx) => {
                  const isMonthlyOff =
                    lt.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID ||
                    lt.category === 'Monthly Off Leaves' ||
                    (lt.leaveTypeName && lt.leaveTypeName.toLowerCase().trim() === 'monthly off');

                  const isGazetted = isGazettedCategory(lt);
                  const isIslamic = isIslamicCategory(lt);

                  const catLabel =
                    isMonthlyOff || lt.category === 'Monthly Off Leaves'
                      ? 'Monthly Off'
                      : isGazetted || lt.category === 'Gazetted Leaves'
                      ? 'Gazetted Leave'
                      : isIslamic || lt.category === 'Islamic Holidays' || lt.category === 'Eid Leaves' || (lt.category as string) === 'Eid Leave'
                      ? 'Islamic Holidays'
                      : 'Card Leave';

                  const isProtectedLt = !!lt.isProtected || isMonthlyOff || isGazetted || isIslamic;
                  const maxQ = lt.maximumQuota ?? lt.totalQuota ?? lt.defaultQuota ?? 0;

                  return (
                    <tr key={lt.leaveTypeId} className="hover:bg-slate-50/80 transition">
                      <td className="py-3 px-4 text-slate-400 font-mono text-[11px] text-center">
                        {lt.displayOrder || idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900">{lt.leaveTypeName}</span>
                          {lt.leaveCode && (
                            <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200">
                              {lt.leaveCode}
                            </span>
                          )}
                          {isProtectedLt && (
                            <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded border border-amber-200">
                              <Shield className="w-2.5 h-2.5" />
                              Protected
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 block">{lt.leaveTypeId}</span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border ${
                            isMonthlyOff
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : isGazetted
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : isIslamic
                              ? 'bg-purple-50 text-purple-700 border-purple-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {catLabel}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {isMonthlyOff ? (
                          <div>
                            <span className="font-semibold text-blue-700">
                              1 Day / Month
                            </span>
                            <span className="text-[10px] text-slate-400 block font-normal">Monthly Auto-Earned</span>
                          </div>
                        ) : isGazetted ? (
                          <div>
                            <span className="font-semibold text-emerald-700">
                              1 Day / Holiday
                            </span>
                            <span className="text-[10px] text-slate-400 block font-normal">Public Holiday Event</span>
                          </div>
                        ) : isIslamic ? (
                          <div>
                            <span className="font-semibold text-purple-700">
                              Company Policy
                            </span>
                            <span className="text-[10px] text-slate-400 block font-normal">FY Event Entitlement</span>
                          </div>
                        ) : lt.quotaType === 'Unlimited' ? (
                          <span className="font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-lg text-[10px] border border-purple-200">
                            Unlimited
                          </span>
                        ) : (
                          <div>
                            <span className="font-semibold text-slate-800">
                              {maxQ} Days
                            </span>
                            <span className="text-[10px] text-slate-400 block font-normal">Max allowed limit</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 font-medium">
                        {isMonthlyOff ? (
                          '1 Day / Month'
                        ) : isGazetted ? (
                          '1 Day / Request'
                        ) : isIslamic ? (
                          'FY Policy Limit'
                        ) : lt.quotaType === 'Unlimited' ? (
                          'Unlimited'
                        ) : (
                          `${lt.maxAllowedPerRequest ?? maxQ} Days`
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700 font-medium">
                        <span className="font-mono font-semibold text-slate-800">
                          {lt.minimumServiceDays ?? (lt.leaveTypeName === 'AL' || lt.leaveTypeId === 'LT-001' ? 365 : 1)}
                        </span>{' '}
                        <span className="text-[10px] text-slate-400">Days</span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        {lt.allowCombinedLeave !== false ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Allowed
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                            Not Allowed
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        {lt.allowCarryForward ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                            Yes ({lt.expiryRule || 'Fiscal Year End'})
                          </span>
                        ) : (
                          <span className="text-slate-400 text-[10px]">No</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {isPM ? (
                          <button
                            type="button"
                            onClick={() => handleToggleLeaveType(lt)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                              lt.status === 'Active'
                                ? 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                                : 'border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100'
                            }`}
                          >
                            {lt.status}
                          </button>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              lt.status === 'Active'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {lt.status}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {isPM && (
                          <div className="flex items-center justify-end gap-1.5">
                            {isIslamic && (
                              <button
                                type="button"
                                onClick={() => setActiveSubTab('islamic_calendar')}
                                className="p-1.5 text-purple-600 hover:text-purple-800 hover:bg-purple-50 rounded-lg transition cursor-pointer inline-flex items-center gap-1 font-semibold text-xs"
                                title="Configure Annual Islamic Holiday Dates & Policy"
                              >
                                <Moon className="w-3.5 h-3.5" />
                                <span>FY Policy</span>
                              </button>
                            )}
                            {isGazetted && (
                              <button
                                type="button"
                                onClick={() => setActiveSubTab('gazetted_calendar')}
                                className="p-1.5 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition cursor-pointer inline-flex items-center gap-1 font-semibold text-xs"
                                title="Configure Gazetted Holiday Calendar"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                                <span>Calendar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenEditLtModal(lt)}
                              className="p-1.5 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition cursor-pointer inline-flex items-center gap-1 font-semibold text-xs"
                              title={isMonthlyOff ? 'Configure Monthly Off Leave Type' : isProtectedLt ? 'Configure Protected Leave Type' : 'Edit Leave Type Configuration'}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>{isMonthlyOff || isProtectedLt ? 'Configure' : 'Edit'}</span>
                            </button>
                            {!isProtectedLt && !isIslamic && !isGazetted && !isMonthlyOff && (
                              <button
                                type="button"
                                onClick={() => handleOpenDeleteLtModal(lt)}
                                className="p-1.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg transition cursor-pointer inline-flex items-center gap-1 font-semibold text-xs"
                                title="Delete Leave Type"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>

        <div className="p-4 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between">
          <span>
            Historical Protection: Leave Type IDs are permanent and immutable to safeguard existing Leave Balances and Leave Records.
          </span>
          <span className="font-mono text-[11px] font-semibold text-slate-700">
            Active Types: {leaveTypes.filter((l) => l.status === 'Active').length}
          </span>
        </div>
      </div>
      </>
      )}

      {/* SUB-TAB 2: GAZETTED HOLIDAY CALENDAR & ANNUAL EVENTS */}
      {activeSubTab === 'gazetted_calendar' && (
        <div className="space-y-4">
          {/* Controls Bar */}
          <div className="p-4 bg-white border border-slate-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <label className="text-xs font-bold text-slate-700 whitespace-nowrap">Financial Year:</label>
              <select
                value={selectedFYId}
                onChange={(e) => setSelectedFYId(e.target.value)}
                className="py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-semibold cursor-pointer"
              >
                {financialYears.map((fy) => (
                  <option key={fy.id} value={fy.id}>
                    {fy.yearName} ({fy.status})
                  </option>
                ))}
              </select>
            </div>

            {isPM && (
              <button
                type="button"
                onClick={() => handleAutoPopulateFixedGazettedEvents(selectedFYId)}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>Auto-Initialize Fixed Holidays for {selectedFYId}</span>
              </button>
            )}
          </div>

          {/* Gazetted Holidays Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="bg-slate-50 px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700 uppercase tracking-wider">
              <span>Annual Gazetted Holiday Events ({selectedFYId})</span>
              <span className="text-[11px] font-normal text-slate-500 lowercase">
                system-entitlement driven · no advance consumption before holiday date
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[650px] text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Holiday / Leave Type</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Date Pattern</th>
                    <th className="py-3 px-4">Effective Event Date</th>
                    <th className="py-3 px-4">Event Status</th>
                    {isPM && <th className="py-3 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leaveTypes
                    .filter((lt) => isGazettedCategory(lt) && lt.status === 'Active')
                    .map((lt) => {
                      const eventId = `${selectedFYId}_${lt.leaveTypeId}`;
                      const savedEvent = gazettedEvents.find((e) => e.eventId === eventId || (e.leaveTypeId === lt.leaveTypeId && e.financialYearId === selectedFYId));
                      const defaultDate = deriveFixedGazettedDate(lt.leaveTypeName, selectedFYId);
                      const effectiveDate = savedEvent?.eventDate || defaultDate || '';
                      const currentDateInput = eventDateInputs[lt.leaveTypeId] ?? effectiveDate;

                      const todayStr = new Date().toISOString().split('T')[0];
                      const isPast = effectiveDate ? effectiveDate <= todayStr : false;
                      const md = parseMonthDayFromName(lt.leaveTypeName);

                      return (
                        <tr key={lt.leaveTypeId} className="hover:bg-slate-50/70 transition">
                          <td className="py-3.5 px-4 font-bold text-slate-900">
                            <div>{lt.leaveTypeName}</div>
                            <span className="text-[10px] font-mono text-slate-400">{lt.leaveTypeId}</span>
                          </td>
                          <td className="py-3.5 px-4">
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                              {lt.category}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <span className="text-[11px] font-mono text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 font-semibold inline-flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                              <span>Fixed Gregorian {md ? `(${md.day}/${md.month})` : ''}</span>
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            {isPM ? (
                              <div className="w-36">
                                <DateInput
                                  value={currentDateInput}
                                  onChange={(e) => setEventDateInputs((prev) => ({ ...prev, [lt.leaveTypeId]: e.target.value }))}
                                  placeholder="YYYY-MM-DD"
                                />
                              </div>
                            ) : (
                              <span className="font-mono font-bold text-slate-800">{effectiveDate || 'Not Set'}</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {effectiveDate ? (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  isPast
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                                }`}
                              >
                                {isPast ? 'Earned & Available' : 'Locked (Future)'}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                                Date Required
                              </span>
                            )}
                          </td>
                          {isPM && (
                            <td className="py-3.5 px-4 text-right">
                              <button
                                type="button"
                                disabled={savingEventLtId === lt.leaveTypeId || !currentDateInput}
                                onClick={() => handleSaveGazettedEventDate(lt, currentDateInput)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
                              >
                                <Save className="w-3.5 h-3.5" />
                                <span>{savingEventLtId === lt.leaveTypeId ? 'Saving...' : 'Save Date'}</span>
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: ISLAMIC HOLIDAYS SETUP & ANNUAL CALENDAR */}
      {activeSubTab === 'islamic_calendar' && (
        <IslamicEntitlementSetupTab
          financialYears={financialYears}
          selectedFYId={selectedFYId}
          onSelectFY={setSelectedFYId}
          isPM={isPM}
          userName={userProfile?.fullName || 'Production Manager'}
          onRefreshData={loadData}
        />
      )}

      {/* ADD / EDIT LEAVE TYPE MODAL */}
      {showLtModal && (() => {
        const isFormMonthlyOff =
          ltForm.leaveTypeId === MONTHLY_OFF_LEAVE_TYPE_ID ||
          (ltForm.leaveTypeName && ltForm.leaveTypeName.toLowerCase().trim() === 'monthly off') ||
          ltForm.category === 'Monthly Off Leaves';
        const isFormGazetted =
          ltForm.category === 'Gazetted Leaves' ||
          isGazettedCategory(ltForm.leaveTypeName) ||
          isGazettedCategory(ltForm.category) ||
          ltForm.leaveTypeId.startsWith('LT-GZ-');
        const isFormIslamic =
          ltForm.category === 'Islamic Holidays' ||
          (ltForm.category as string) === 'Eid Leaves' ||
          (ltForm.category as string) === 'Eid Leave' ||
          isIslamicCategory(ltForm.leaveTypeName) ||
          isIslamicCategory(ltForm.category) ||
          OFFICIAL_ISLAMIC_LEAVE_TYPES.some((o) => o.leaveTypeId === ltForm.leaveTypeId);
        const isFormSystemProtected = isFormMonthlyOff || isFormGazetted || isFormIslamic || !!ltForm.isProtected;

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl p-6 shadow-xl space-y-5 my-8">
              <div className="flex items-center justify-between pb-4 border-b border-slate-200">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-blue-100 text-blue-700 rounded-xl">
                    <Layers className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {isEditingModal ? `Edit Leave Type (${ltForm.leaveTypeId})` : 'Create New Leave Type'}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {isEditingModal
                        ? 'Update leave configuration, default quotas, and policy options.'
                        : 'Define a new dynamic Leave Type. Leave Type ID will be permanently assigned.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLtModal(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {modalError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              {/* Category-Aware Info Banner */}
              {isFormMonthlyOff ? (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs flex items-start gap-2.5">
                  <Shield className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-bold">Protected System-Managed Monthly Off</span>
                    <p className="text-[11px] text-amber-800">
                      Monthly Off is automatically earned at 1 day per eligible month. Leave name, category, and monthly accrual model are system-protected and cannot be modified. You may configure Minimum Service Days and Carry Forward policies below.
                    </p>
                  </div>
                </div>
              ) : isFormIslamic ? (
                <div className="p-3.5 bg-purple-50 border border-purple-200 rounded-xl text-purple-900 text-xs flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Moon className="w-4 h-4 text-purple-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <span className="font-bold">Islamic Holiday Event Entitlement</span>
                      <p className="text-[11px] text-purple-800">
                        Islamic Holidays are company policy event-based entitlements governed per Financial Year. You can configure master policy settings below (Service Days, Carry Forward, Combined Leave), and configure annual event dates & declared allowed days in the Islamic Holidays Calendar.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowLtModal(false);
                      setActiveSubTab('islamic_calendar');
                    }}
                    className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs rounded-lg shrink-0 transition flex items-center gap-1 cursor-pointer"
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>FY Policy & Dates</span>
                  </button>
                </div>
              ) : isFormGazetted ? (
                <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl text-blue-900 text-xs flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Calendar className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <span className="font-bold">Official Gazetted Holiday Event</span>
                      <p className="text-[11px] text-blue-800">
                        Gazetted Leaves are public holiday event-based entitlements (1 Day / Holiday). Annual holiday dates are configured per Financial Year in the Gazetted Calendar.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowLtModal(false);
                      setActiveSubTab('gazetted_calendar');
                    }}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-lg shrink-0 transition flex items-center gap-1 cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Gazetted Calendar</span>
                  </button>
                </div>
              ) : ltForm.isProtected ? (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs flex items-start gap-2.5">
                  <Shield className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-bold">Protected System Leave Type</span>
                    <p className="text-[11px] text-amber-800">
                      This core leave type is protected to ensure system integrity.
                    </p>
                  </div>
                </div>
              ) : null}

              <form onSubmit={handleSaveLeaveType} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Leave Type ID (Immutable) */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Leave Type ID <span className="text-slate-400 text-[10px] lowercase">(permanent)</span>
                    </label>
                    <input
                      type="text"
                      disabled
                      value={ltForm.leaveTypeId}
                      className="w-full py-2 px-3 bg-slate-100 border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-700 cursor-not-allowed"
                    />
                  </div>

                  {/* Status */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Status <span className="text-rose-500">*</span>
                    </label>
                    <select
                      value={ltForm.status}
                      onChange={(e) => setLtForm({ ...ltForm, status: e.target.value as any })}
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    >
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                    </select>
                  </div>

                  {/* Leave Type Name */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Leave Type Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      disabled={isEditingModal && isFormSystemProtected}
                      value={ltForm.leaveTypeName}
                      onChange={(e) => setLtForm({ ...ltForm, leaveTypeName: e.target.value })}
                      placeholder="e.g. Special Leave"
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed font-semibold"
                    />
                    {isEditingModal && isFormSystemProtected && (
                      <span className="text-[10px] text-amber-700 mt-0.5 block font-medium">Protected name</span>
                    )}
                  </div>

                  {/* Leave Code */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Leave Code <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      disabled={isEditingModal && isFormSystemProtected}
                      value={ltForm.leaveCode}
                      onChange={(e) => setLtForm({ ...ltForm, leaveCode: e.target.value })}
                      placeholder="e.g. SPL"
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed font-semibold"
                    />
                  </div>

                  {/* Category (Controlled Dropdown with 4 Choices) */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Leave Category <span className="text-rose-500">*</span>
                    </label>
                    <select
                      disabled={isEditingModal && isFormSystemProtected}
                      value={
                        ltForm.category === 'Eid Leaves' || (ltForm.category as string) === 'Eid Leave'
                          ? 'Islamic Holidays'
                          : ltForm.category
                      }
                      onChange={(e) => setLtForm({ ...ltForm, category: e.target.value as any })}
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                    >
                      <option value="Card Leaves">Card Leave</option>
                      <option value="Monthly Off Leaves">Monthly Off</option>
                      <option value="Gazetted Leaves">Gazetted Leave</option>
                      <option value="Islamic Holidays">Islamic Holidays</option>
                    </select>
                  </div>

                  {/* Quota Type */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Quota Type <span className="text-rose-500">*</span>
                    </label>
                    <select
                      disabled={isFormMonthlyOff || isFormGazetted}
                      value={ltForm.quotaType}
                      onChange={(e) =>
                        setLtForm({
                          ...ltForm,
                          quotaType: e.target.value as any,
                          maximumQuota: e.target.value === 'Unlimited' ? 'Unlimited' : (ltForm.maximumQuota === 'Unlimited' ? 5 : (ltForm.maximumQuota || 5)),
                        })
                      }
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                    >
                      <option value="Standard">Standard</option>
                      <option value="Unlimited">Unlimited</option>
                    </select>
                  </div>

                  {/* Maximum Quota (Validation Limit Only) */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                        Maximum Quota (Days) <span className="text-rose-500">*</span>
                      </label>
                      <span className="text-[10px] text-blue-600 font-medium">
                        {isFormMonthlyOff
                          ? 'Monthly Auto-Earned'
                          : isFormGazetted
                          ? '1 Day / Holiday'
                          : isFormIslamic
                          ? 'Company Policy Event'
                          : ltForm.quotaType === 'Unlimited'
                          ? 'Unlimited'
                          : 'Validation limit only'}
                      </span>
                    </div>
                    <input
                      type="text"
                      disabled={isFormMonthlyOff || isFormGazetted || ltForm.quotaType === 'Unlimited'}
                      value={
                        isFormMonthlyOff
                          ? '1 Day / Month (Auto-Earned)'
                          : isFormGazetted
                          ? '1 Day / Holiday (Public Event)'
                          : ltForm.quotaType === 'Unlimited'
                          ? 'Unlimited'
                          : ltForm.maximumQuota
                      }
                      onFocus={selectOnFocus}
                      onChange={(e) => setLtForm({ ...ltForm, maximumQuota: e.target.value })}
                      placeholder={isFormIslamic ? 'e.g. 3 or 4' : 'e.g. 37 for AL, 10 for CL, 8 for SL'}
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed font-medium"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      {isFormMonthlyOff
                        ? 'System managed: automatically earned at 1 day per eligible month.'
                        : isFormGazetted
                        ? 'Public holiday event-based: earned when the gazetted holiday date occurs.'
                        : isFormIslamic
                        ? 'Islamic Holidays are company policy events. Annual allowed days are configured per Financial Year in the Islamic Holidays Calendar.'
                        : 'Maximum limit allowed for employee assignment. Initial employee quota is always 0.'}
                    </p>
                  </div>

                  {/* Maximum Allowed Per Request */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Max Allowed Per Request <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="number"
                      min={0}
                      disabled={isFormGazetted}
                      value={isFormGazetted ? 1 : ltForm.maxAllowedPerRequest}
                      onFocus={selectOnFocus}
                      onChange={(e) => setLtForm({ ...ltForm, maxAllowedPerRequest: e.target.value })}
                      placeholder="e.g. 5"
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                    />
                  </div>

                  {/* Minimum Service Days */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700">
                        Minimum Service Days <span className="text-rose-500">*</span>
                      </label>
                      <span className="text-[10px] text-blue-600 font-medium">Default: 1</span>
                    </div>
                    <input
                      type="number"
                      min={0}
                      required
                      value={ltForm.minimumServiceDays}
                      onFocus={selectOnFocus}
                      onChange={(e) => setLtForm({ ...ltForm, minimumServiceDays: e.target.value })}
                      placeholder="e.g. 365 for AL, 1 for other types"
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      Employee service required (Joining Date → Current Date) before this leave can be assigned.
                    </p>
                  </div>

                  {/* Expiry Rule */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Expiry Rule
                    </label>
                    <select
                      value={ltForm.expiryRule}
                      onChange={(e) => setLtForm({ ...ltForm, expiryRule: e.target.value })}
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    >
                      <option value="None">None (Does Not Expire)</option>
                      <option value="Fiscal Year End">Fiscal Year End</option>
                      <option value="Calendar Year End">Calendar Year End</option>
                      <option value="Monthly End">Monthly End</option>
                    </select>
                  </div>

                  {/* Display Order */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                      Display Order
                    </label>
                    <input
                      type="number"
                      value={ltForm.displayOrder}
                      onFocus={selectOnFocus}
                      onChange={(e) => setLtForm({ ...ltForm, displayOrder: e.target.value })}
                      className="w-full py-2 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                  </div>
                </div>

                {/* Policy Checkboxes */}
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={ltForm.allowCombinedLeave}
                      onChange={(e) => setLtForm({ ...ltForm, allowCombinedLeave: e.target.checked })}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Allow in Combined Leave Requests</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={ltForm.allowCarryForward}
                      onChange={(e) => setLtForm({ ...ltForm, allowCarryForward: e.target.checked })}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Allow Carry Forward to Next Fiscal Year</span>
                  </label>

                  {ltForm.allowCarryForward && (
                    <div className="pl-6 pt-1 animate-fadeIn">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                        Maximum Carry Forward (Days)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={ltForm.maximumCarryForward}
                        onFocus={selectOnFocus}
                        onChange={(e) => setLtForm({ ...ltForm, maximumCarryForward: e.target.value })}
                        placeholder="e.g. 10 for AL"
                        className="w-48 py-1.5 px-3 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono font-bold"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">
                        Leave balance up to this maximum quantity will be eligible to carry forward into the next Financial Year. (AL default: 10).
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowLtModal(false)}
                    className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={savingLt}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {savingLt ? 'Saving Configuration...' : isEditingModal ? 'Save Changes' : 'Create Leave Type'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* CHANGE 1 — DELETE LEAVE TYPE CONFIRMATION MODAL */}
      {deletingLt && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-600 rounded-xl shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">Delete Leave Type</h3>
                <p className="text-xs text-slate-500">
                  Are you sure you want to permanently delete the leave type{' '}
                  <span className="font-semibold text-slate-800">
                    "{deletingLt.leaveTypeName}" ({deletingLt.leaveTypeId})
                  </span>
                  ? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 space-y-1">
              <div>
                <span className="font-semibold text-slate-700">Category:</span>{' '}
                {deletingLt.category === 'Eid Leaves' || (deletingLt.category as string) === 'Eid Leave'
                  ? 'Islamic Holidays'
                  : deletingLt.category}
              </div>
              <div>
                <span className="font-semibold text-slate-700">Quota Type:</span> {deletingLt.quotaType} (
                {deletingLt.quotaType === 'Unlimited' ? 'Unlimited' : `${deletingLt.maximumQuota} Days`})
              </div>
              <div>
                <span className="font-semibold text-slate-700">Status:</span> {deletingLt.status}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingLt(null)}
                className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold text-xs rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDeleteLt}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Deleting...' : 'Delete Leave Type'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
