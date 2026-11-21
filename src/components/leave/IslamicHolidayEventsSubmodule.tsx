import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { IslamicHolidayEvent, IslamicHolidayKey, LeaveType } from '../../types';
import { hasSubModulePermission } from '../../utils/permissionUtils';
import {
  ISLAMIC_HOLIDAY_KEYS,
  HOLIDAY_KEY_DEFAULTS,
  getSuggestedIslamicHolidayDate,
  validateIslamicHolidayEvent,
  getPreviousAndCurrentHijriYears,
  getHijriYearNumber,
  getFinancialYearIdForHijriYear,
  isIslamicCategory,
} from '../../utils/islamicLeaveUtils';
import { ensureCurrentHijriYearEventsInitialized } from '../../utils/islamicHolidaySync';
import { removeUndefinedFields } from '../../utils/formUtils';
import { formatDateToDDMonYYYY } from '../../utils/dateUtils';
import {
  Moon,
  RefreshCw,
  Edit2,
  Trash2,
  X,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Sparkles,
  RotateCcw,
  Check,
} from 'lucide-react';

export const IslamicHolidayEventsSubmodule: React.FC = () => {
  const { userProfile } = useAuth();
  const canManageIslamicHolidays = hasSubModulePermission(
    userProfile,
    'leaves',
    'islamic_holidays',
    'manage_islamic_holidays'
  );

  // Master Data
  const [events, setEvents] = useState<IslamicHolidayEvent[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Determine Hijri years automatically
  const { prevHijriYear, curHijriYear, prevHijriNum, curHijriNum } = useMemo(() => {
    return getPreviousAndCurrentHijriYears();
  }, []);

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Delete State
  const [deletingEvent, setDeletingEvent] = useState<IslamicHolidayEvent | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Form State
  const [formData, setFormData] = useState<{
    eventId: string;
    hijriYear: string;
    financialYearId: string;
    holidayKey: IslamicHolidayKey;
    relatedLeaveTypeId: string;
    eventName: string;
    approvedDays: number;
    gregorianDates: string[];
    hijriDates: string[];
    status: 'Active' | 'Inactive';
  }>({
    eventId: '',
    hijriYear: curHijriYear,
    financialYearId: 'FY-2026-27',
    holidayKey: 'EID_UL_FITR',
    relatedLeaveTypeId: 'LT-ISL-EID_UL_FITR',
    eventName: 'Eid-ul-Fitr',
    approvedDays: 3,
    gregorianDates: ['', '', ''],
    hijriDates: ['1 Shawwal', '2 Shawwal', '3 Shawwal'],
    status: 'Active',
  });

  // Load Data
  const loadData = async () => {
    setLoading(true);
    try {
      // Fetch Leave Types
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const ltList = ltSnap.docs.map((d) => d.data() as LeaveType);
      setLeaveTypes(ltList);

      // Fetch Islamic Holiday Events
      const evSnap = await getDocs(collection(db, 'IslamicHolidayEvents'));
      let evList = evSnap.docs.map((d) => d.data() as IslamicHolidayEvent);

      // Automatic persistence for missing current Hijri year cards:
      // Production Managers do NOT have to click Save Configuration manually!
      const syncResult = await ensureCurrentHijriYearEventsInitialized({
        existingEvents: evList,
        leaveTypes: ltList,
        isProductionManager: canManageIslamicHolidays,
        userFullName: userProfile?.fullName,
      });

      // If new cards were persisted in Firestore by authorized user, reload fresh docs
      if (syncResult.newlyInitializedCount > 0 && canManageIslamicHolidays) {
        const freshSnap = await getDocs(collection(db, 'IslamicHolidayEvents'));
        evList = freshSnap.docs.map((d) => d.data() as IslamicHolidayEvent);
      } else {
        evList = syncResult.events;
      }

      setEvents(evList);
    } catch (err: any) {
      console.error('Failed to load Islamic Holiday Events:', err);
      setNotification({ type: 'error', text: 'Failed to load data: ' + (err.message || '') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [canManageIslamicHolidays]);

  // Active Islamic Leave Types defined in Leave Types module
  const activeIslamicLeaveTypes = useMemo(() => {
    const list = leaveTypes.filter(
      (lt) => lt.status === 'Active' && isIslamicCategory(lt)
    );
    return list.sort((a, b) => (a.displayOrder ?? 99) - (b.displayOrder ?? 99));
  }, [leaveTypes]);

  // Helper to resolve or initialize event card for a given Hijri Year and LeaveType
  const resolveHijriEventCard = (hijriYearLabel: string, lt: LeaveType): {
    event: IslamicHolidayEvent;
    isSavedInFirestore: boolean;
  } => {
    const hNum = parseInt(hijriYearLabel.replace(/[^0-9]/g, ''), 10);
    const holidayKey = (lt.leaveCode && ISLAMIC_HOLIDAY_KEYS.includes(lt.leaveCode.toUpperCase() as any)
      ? lt.leaveCode.toUpperCase()
      : lt.leaveTypeId.includes('FITR') ? 'EID_UL_FITR'
      : lt.leaveTypeId.includes('ADHA') ? 'EID_UL_ADHA'
      : lt.leaveTypeId.includes('MUHARRAM') ? 'MUHARRAM'
      : lt.leaveTypeId.includes('RABI') ? 'RABI_UL_AWWAL'
      : 'EID_UL_FITR') as IslamicHolidayKey;

    // Search existing event by hijriYear, eventId, startDate or matching FY
    const match = events.find((ev) => {
      if (ev.holidayKey !== holidayKey && ev.relatedLeaveTypeId !== lt.leaveTypeId) return false;
      if (ev.eventId === `${hNum}_${holidayKey}`) return true;
      if (ev.hijriYear && ev.hijriYear.includes(String(hNum))) return true;
      if (ev.eventId && ev.eventId.startsWith(String(hNum))) return true;
      if (ev.startDate && getHijriYearNumber(ev.startDate) === hNum) return true;
      const evH = ev.financialYearId ? getHijriYearNumber(ev.financialYearId) : undefined;
      if (evH && evH === hNum) return true;
      if (hNum === 1447 && ev.financialYearId === 'FY-2025-26') return true;
      if (hNum === 1448 && ev.financialYearId === 'FY-2026-27') return true;
      return false;
    });

    if (match) {
      const days = match.approvedDays || match.declaredDays || match.eventDates?.length || 3;
      return {
        event: {
          ...match,
          hijriYear: match.hijriYear || hijriYearLabel,
          approvedDays: days,
          declaredDays: days,
          eventDates: match.eventDates && match.eventDates.length === days ? match.eventDates : (match.gregorianDates || []),
          gregorianDates: match.gregorianDates && match.gregorianDates.length === days ? match.gregorianDates : (match.eventDates || []),
        },
        isSavedInFirestore: true,
      };
    }

    // Auto-initialize proposed event record for this Hijri year
    const defaults = HOLIDAY_KEY_DEFAULTS[holidayKey];
    const defaultDays = lt.maxAllowedPerRequest || defaults?.defaultDays || 3;
    const suggestion = getSuggestedIslamicHolidayDate(holidayKey, hijriYearLabel, defaultDays);

    const generatedId = `${hNum}_${holidayKey}`;
    const proposed: IslamicHolidayEvent = {
      eventId: generatedId,
      financialYearId: getFinancialYearIdForHijriYear(hNum),
      hijriYear: hijriYearLabel,
      holidayKey,
      eventName: defaults?.eventName || lt.leaveTypeName,
      category: 'Islamic Holidays',
      declaredDays: defaultDays,
      approvedDays: defaultDays,
      eventDates: suggestion.suggestedDates,
      gregorianDates: suggestion.suggestedDates,
      hijriDates: Array.from({ length: defaultDays }, (_, i) => `${i + 1} Day`),
      startDate: suggestion.suggestedStartDate,
      endDate: suggestion.suggestedDates[suggestion.suggestedDates.length - 1] || suggestion.suggestedStartDate,
      status: 'Active',
      relatedLeaveTypeId: lt.leaveTypeId,
      createdBy: 'System Auto-Init',
      createdDate: new Date().toISOString(),
    };

    return {
      event: proposed,
      isSavedInFirestore: false,
    };
  };

  // Section A Cards (Previous Hijri Year)
  const prevYearCards = useMemo(() => {
    return activeIslamicLeaveTypes.map((lt) => resolveHijriEventCard(prevHijriYear, lt)).filter((card) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      return (
        card.event.eventName.toLowerCase().includes(q) ||
        card.event.holidayKey.toLowerCase().includes(q)
      );
    });
  }, [activeIslamicLeaveTypes, events, prevHijriYear, searchQuery]);

  // Section B Cards (Current Hijri Year)
  const curYearCards = useMemo(() => {
    return activeIslamicLeaveTypes.map((lt) => resolveHijriEventCard(curHijriYear, lt)).filter((card) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      return (
        card.event.eventName.toLowerCase().includes(q) ||
        card.event.holidayKey.toLowerCase().includes(q)
      );
    });
  }, [activeIslamicLeaveTypes, events, curHijriYear, searchQuery]);

  // Open Edit Modal for a card
  const handleOpenEdit = (ev: IslamicHolidayEvent, hYear: string) => {
    const days = ev.approvedDays || ev.declaredDays || ev.eventDates?.length || 3;
    const dates = ev.gregorianDates && ev.gregorianDates.length === days
      ? ev.gregorianDates
      : ev.eventDates && ev.eventDates.length === days
      ? ev.eventDates
      : Array.from({ length: days }, (_, i) => ev.eventDates?.[i] || '');

    setFormData({
      eventId: ev.eventId,
      hijriYear: ev.hijriYear || hYear,
      financialYearId: ev.financialYearId || getFinancialYearIdForHijriYear(parseInt(hYear.replace(/[^0-9]/g, ''), 10) || curHijriNum),
      holidayKey: ev.holidayKey,
      relatedLeaveTypeId: ev.relatedLeaveTypeId || `LT-ISL-${ev.holidayKey}`,
      eventName: ev.eventName,
      approvedDays: days,
      gregorianDates: dates,
      hijriDates: ev.hijriDates && ev.hijriDates.length === days ? ev.hijriDates : Array.from({ length: days }, (_, i) => `Day ${i + 1}`),
      status: ev.status || 'Active',
    });
    setIsEditing(true);
    setModalError(null);
    setShowModal(true);
  };

  // Handle Approved Days Change inside Edit Modal
  const handleApprovedDaysChange = (days: number) => {
    const numDays = Math.max(1, Math.min(30, days || 1));
    const suggestion = getSuggestedIslamicHolidayDate(formData.holidayKey, formData.hijriYear, numDays);

    const updatedGregorian = [...formData.gregorianDates];
    const updatedHijri = [...formData.hijriDates];

    if (numDays > updatedGregorian.length) {
      for (let i = updatedGregorian.length; i < numDays; i++) {
        updatedGregorian.push(suggestion.suggestedDates[i] || '');
        updatedHijri.push(`Day ${i + 1}`);
      }
    } else {
      updatedGregorian.length = numDays;
      updatedHijri.length = numDays;
    }

    setFormData({
      ...formData,
      approvedDays: numDays,
      gregorianDates: updatedGregorian,
      hijriDates: updatedHijri,
    });
  };

  // Auto-suggest dates inside Modal
  const handleRecalculateSuggestions = () => {
    const suggestion = getSuggestedIslamicHolidayDate(
      formData.holidayKey,
      formData.hijriYear,
      formData.approvedDays
    );
    setFormData((prev) => ({
      ...prev,
      gregorianDates: suggestion.suggestedDates,
    }));
  };

  // Save Event to Firestore
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageIslamicHolidays) {
      setModalError('You do not have permission to configure Islamic Holiday Events.');
      return;
    }

    if (!formData.eventName.trim()) {
      setModalError('Holiday / Event Name is required.');
      return;
    }

    // Check all dates filled
    for (let i = 0; i < formData.approvedDays; i++) {
      if (!formData.gregorianDates[i] || !formData.gregorianDates[i].trim()) {
        setModalError(`Please select a valid date for Day ${i + 1}.`);
        return;
      }
    }

    const hNum = parseInt(formData.hijriYear.replace(/[^0-9]/g, ''), 10) || 1448;
    const docId = formData.eventId || `${hNum}_${formData.holidayKey}`;
    const sortedDates = [...formData.gregorianDates].sort();
    const startDate = sortedDates[0];
    const endDate = sortedDates[sortedDates.length - 1];

    const payload: IslamicHolidayEvent = {
      eventId: docId,
      financialYearId: formData.financialYearId,
      hijriYear: formData.hijriYear,
      holidayKey: formData.holidayKey,
      eventName: formData.eventName.trim(),
      category: 'Islamic Holidays',
      declaredDays: Number(formData.approvedDays),
      approvedDays: Number(formData.approvedDays),
      eventDates: formData.gregorianDates,
      gregorianDates: formData.gregorianDates,
      hijriDates: formData.hijriDates,
      startDate,
      endDate,
      relatedLeaveTypeId: formData.relatedLeaveTypeId,
      status: formData.status,
      lastUpdated: new Date().toISOString(),
      lastUpdatedBy: userProfile?.fullName || 'Production Manager',
      createdBy: events.find((e) => e.eventId === docId)?.createdBy || userProfile?.fullName || 'Production Manager',
      createdDate: events.find((e) => e.eventId === docId)?.createdDate || new Date().toISOString(),
    };

    const validation = validateIslamicHolidayEvent(payload);
    if (!validation.valid) {
      setModalError(validation.errorMessage || 'Invalid event data.');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      await setDoc(doc(db, 'IslamicHolidayEvents', docId), removeUndefinedFields(payload), { merge: true });

      setNotification({
        type: 'success',
        text: `Islamic Holiday Event "${payload.eventName}" for ${payload.hijriYear} saved successfully.`,
      });
      setShowModal(false);
      await loadData();
    } catch (err: any) {
      console.error('Failed to save Islamic Holiday Event:', err);
      setModalError('Failed to save event: ' + (err.message || ''));
    } finally {
      setSaving(false);
    }
  };

  // Render Card
  const renderCard = (card: { event: IslamicHolidayEvent; isSavedInFirestore: boolean }, hYearLabel: string) => {
    const ev = card.event;
    const days = ev.approvedDays || ev.declaredDays || ev.eventDates?.length || 0;
    const datesList = ev.gregorianDates || ev.eventDates || [];

    return (
      <div
        key={ev.eventId}
        className="bg-[#EAF3FF] border-2 border-[#173B73] rounded-2xl p-5 shadow-2xs hover:shadow-md transition space-y-4 flex flex-col justify-between"
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Moon className="w-4 h-4 text-[#173B73] shrink-0" />
                <h3 className="font-bold text-[#0F294E] text-sm">{ev.eventName}</h3>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-[#173B73] border border-[#173B73]/35 font-mono">
                  {hYearLabel}
                </span>
                <span className="text-[10px] font-mono text-slate-600">{ev.holidayKey}</span>
              </div>
            </div>

            <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-white text-[#173B73] border border-[#173B73]/40 shrink-0">
              {days} {days === 1 ? 'Day' : 'Days'} Approved
            </span>
          </div>

          {/* Approved Calendar Dates List */}
          <div className="p-3 bg-white/85 border border-[#173B73]/25 rounded-xl space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold text-[#173B73]">
              <span className="uppercase tracking-wider">Approved Gregorian Calendar Dates</span>
              <span>{datesList.length} Date{datesList.length === 1 ? '' : 's'}</span>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-1">
              {datesList.map((dStr, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EAF3FF] border border-[#173B73]/35 text-[#173B73] text-xs font-mono font-bold shadow-2xs"
                >
                  <Calendar className="w-3 h-3 text-[#173B73]" />
                  {formatDateToDDMonYYYY(dStr)}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Card Footer & Actions */}
        <div className="pt-3 border-t border-[#173B73]/20 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                ev.status === 'Active'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-slate-100 text-slate-500 border border-slate-200'
              }`}
            >
              {ev.status || 'Active'}
            </span>
            {card.isSavedInFirestore ? (
              <span className="text-[10px] font-semibold text-emerald-600 flex items-center gap-0.5">
                <Check className="w-3 h-3" /> Saved
              </span>
            ) : (
              <span className="text-[10px] font-semibold text-amber-600 italic">
                Auto-Initialized
              </span>
            )}
          </div>

          {canManageIslamicHolidays && (
            <button
              type="button"
              onClick={() => handleOpenEdit(ev, hYearLabel)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#173B73] hover:bg-[#1E4E96] active:bg-[#122E5B] text-[#FFFFFF] border border-[#0F2952] hover:border-[#173B73] focus:outline-none focus:ring-2 focus:ring-[#173B73]/35 rounded-xl text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
            >
              <Edit2 className="w-3.5 h-3.5" />
              <span>Edit Configuration</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Moon className="w-5 h-5 text-[#173B73]" />
            Islamic Holiday Events Module
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure approved Islamic holiday leave durations and calendar dates organized automatically by Hijri year.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Data</span>
          </button>
        </div>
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
          <button onClick={() => setNotification(null)} className="cursor-pointer text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search Bar */}
      <div className="p-4 bg-white border border-slate-200 rounded-2xl flex items-center justify-between gap-3 shadow-2xs">
        <div className="relative w-full sm:w-80">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Islamic holiday events..."
            className="w-full pl-3 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#173B73]/20 focus:border-[#173B73] transition"
          />
        </div>
        <div className="text-xs text-[#173B73] font-bold bg-[#EAF3FF] px-3 py-1.5 rounded-xl border border-[#173B73]/40">
          Current Hijri Year: {curHijriYear}
        </div>
      </div>

      {loading ? (
        <div className="p-12 text-center bg-white border border-slate-200 rounded-2xl">
          <RefreshCw className="w-6 h-6 text-[#173B73] animate-spin mx-auto mb-2" />
          <p className="text-xs text-slate-500">Loading Islamic Holiday Events...</p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* SECTION A — Previous Hijri Year */}
          <div className="space-y-4 p-5 rounded-2xl bg-white border-2 border-[#000000]">
            <div className="flex items-center justify-between border-b border-[#173B73]/20 pb-3">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-[#173B73]" />
                <div>
                  <h2 className="text-sm font-bold text-[#0F294E] uppercase tracking-wider">
                    Section A — Previous Hijri Year ({prevHijriYear})
                  </h2>
                  <p className="text-[11px] text-slate-600">
                    Historical event records and approved durations for {prevHijriYear}.
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-[#EAF3FF] text-[#173B73] border border-[#173B73]/40">
                {prevYearCards.length} Event Cards
              </span>
            </div>

            {prevYearCards.length === 0 ? (
              <div className="p-8 text-center bg-[#EAF3FF]/40 border border-dashed border-[#173B73]/40 rounded-xl text-xs text-[#173B73]">
                No Islamic holiday cards found for previous Hijri year ({prevHijriYear}).
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-4">
                {prevYearCards.map((card) => renderCard(card, prevHijriYear))}
              </div>
            )}
          </div>

          {/* SECTION B — Current Hijri Year */}
          <div className="space-y-4 p-5 rounded-2xl bg-white border-2 border-[#000000]">
            <div className="flex items-center justify-between border-b border-[#173B73]/20 pb-3">
              <div className="flex items-center gap-2">
                <Moon className="w-5 h-5 text-[#173B73]" />
                <div>
                  <h2 className="text-sm font-bold text-[#0F294E] uppercase tracking-wider">
                    Section B — Current Hijri Year ({curHijriYear})
                  </h2>
                  <p className="text-[11px] text-slate-600">
                    Active event configurations and approved durations for {curHijriYear}.
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-extrabold bg-[#EAF3FF] text-[#173B73] border border-[#173B73]/40">
                {curYearCards.length} Event Cards
              </span>
            </div>

            {curYearCards.length === 0 ? (
              <div className="p-8 text-center bg-[#EAF3FF]/40 border border-dashed border-[#173B73]/40 rounded-xl text-xs text-[#173B73]">
                No Islamic holiday cards found for current Hijri year ({curHijriYear}).
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-4">
                {curYearCards.map((card) => renderCard(card, curHijriYear))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-xl border border-slate-200 space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Moon className="w-5 h-5 text-[#173B73]" />
                <span>Configure {formData.eventName} ({formData.hijriYear})</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Hijri Year</label>
                  <input
                    type="text"
                    disabled
                    value={formData.hijriYear}
                    className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-mono font-bold text-[#173B73]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Holiday Event Key
                  </label>
                  <input
                    type="text"
                    disabled
                    value={formData.holidayKey}
                    className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-mono text-slate-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Holiday / Event Display Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.eventName}
                    onChange={(e) => setFormData({ ...formData, eventName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-[#173B73]/20 focus:border-[#173B73] font-bold"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Approved Leave Days <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={formData.approvedDays}
                    onChange={(e) => handleApprovedDaysChange(parseInt(e.target.value, 10) || 1)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-extrabold text-[#173B73] focus:ring-2 focus:ring-[#173B73]/20 focus:border-[#173B73]"
                    required
                  />
                  <p className="text-[10px] text-slate-400 mt-0.5">Approved day count according to company policy.</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              {/* Dynamic Individual Date Fields Section */}
              <div className="p-4 bg-[#EAF3FF] border border-[#173B73]/40 rounded-2xl space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[#173B73]/20">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-[#173B73]" />
                    <span className="text-xs font-bold text-[#0F294E]">
                      Approved Calendar Dates ({formData.approvedDays} {formData.approvedDays === 1 ? 'Day' : 'Days'})
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleRecalculateSuggestions}
                    className="inline-flex items-center gap-1 text-[11px] text-[#173B73] hover:text-[#1E4E96] font-semibold cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Auto-Suggest Dates</span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-600">
                  Select the exact Gregorian calendar date for each approved day of this Islamic holiday event:
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-1">
                  {Array.from({ length: formData.approvedDays }, (_, idx) => (
                    <div key={idx} className="p-2.5 bg-white border border-[#173B73]/30 rounded-xl space-y-1 shadow-2xs">
                      <label className="block text-[11px] font-bold text-[#173B73]">
                        Day {idx + 1} Date <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="date"
                        value={formData.gregorianDates[idx] || ''}
                        onChange={(e) => {
                          const updated = [...formData.gregorianDates];
                          updated[idx] = e.target.value;
                          setFormData({ ...formData, gregorianDates: updated });
                        }}
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono font-medium focus:ring-2 focus:ring-[#173B73]/20 focus:border-[#173B73]"
                        required
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-[#173B73] hover:bg-[#1E4E96] active:bg-[#122E5B] text-[#FFFFFF] border border-[#0F2952] hover:border-[#173B73] focus:outline-none focus:ring-2 focus:ring-[#173B73]/35 rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Configuration'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
