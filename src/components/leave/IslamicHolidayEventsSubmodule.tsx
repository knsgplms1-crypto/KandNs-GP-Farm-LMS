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
import {
  ISLAMIC_HOLIDAY_KEYS,
  HOLIDAY_KEY_DEFAULTS,
  getSuggestedIslamicHolidayDate,
  validateIslamicHolidayEvent,
} from '../../utils/islamicLeaveUtils';
import { removeUndefinedFields } from '../../utils/formUtils';
import {
  Moon,
  Plus,
  RefreshCw,
  Edit2,
  Trash2,
  X,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Info,
  Clock,
  Sparkles,
  Search,
} from 'lucide-react';

export const DEFAULT_FINANCIAL_YEARS = [
  'FY-2024-25',
  'FY-2025-26',
  'FY-2026-27',
  'FY-2027-28',
  'FY-2028-29',
];

export const IslamicHolidayEventsSubmodule: React.FC = () => {
  const { userProfile } = useAuth();
  const isPM = userProfile?.role === 'Production Manager';

  // Master Data
  const [events, setEvents] = useState<IslamicHolidayEvent[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [financialYears, setFinancialYears] = useState<string[]>(DEFAULT_FINANCIAL_YEARS);
  const [selectedFY, setSelectedFY] = useState<string>('FY-2026-27');

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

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
    financialYearId: string;
    holidayKey: IslamicHolidayKey;
    relatedLeaveTypeId: string;
    eventName: string;
    approvedDays: number;
    gregorianDates: string[];
    hijriDates: string[];
    status: 'Active' | 'Inactive';
  }>({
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
      // Fetch FY list from Firestore if available
      const fySnap = await getDocs(collection(db, 'FinancialYears'));
      if (!fySnap.empty) {
        const fyList = fySnap.docs.map((d) => d.id).sort();
        if (fyList.length > 0) setFinancialYears(fyList);
      }

      // Fetch Leave Types to match Islamic Holiday leave types
      const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
      const ltList = ltSnap.docs.map((d) => d.data() as LeaveType);
      setLeaveTypes(ltList);

      // Fetch Islamic Holiday Events
      const evSnap = await getDocs(collection(db, 'IslamicHolidayEvents'));
      const evList = evSnap.docs.map((d) => d.data() as IslamicHolidayEvent);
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
  }, []);

  // Filtered Events for display
  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (selectedFY !== 'ALL' && ev.financialYearId !== selectedFY) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = (ev.eventName || '').toLowerCase().includes(q);
        const matchKey = (ev.holidayKey || '').toLowerCase().includes(q);
        const matchLt = (ev.relatedLeaveTypeId || '').toLowerCase().includes(q);
        if (!matchName && !matchKey && !matchLt) return false;
      }
      return true;
    });
  }, [events, selectedFY, searchQuery]);

  // Handle Holiday Key Change in Modal Form
  const handleHolidayKeyChange = (newKey: IslamicHolidayKey, fy = formData.financialYearId) => {
    const defaults = HOLIDAY_KEY_DEFAULTS[newKey];
    const relatedLt = leaveTypes.find(
      (lt) =>
        lt.category === 'Islamic Holidays' &&
        (lt.leaveTypeId.includes(newKey) || (lt.leaveCode && lt.leaveCode.toUpperCase() === newKey))
    );

    const defaultDays = defaults ? defaults.defaultDays : 3;
    const suggestion = getSuggestedIslamicHolidayDate(newKey, fy, defaultDays);

    const hijriDescs = Array.from({ length: defaultDays }, (_, i) => `${i + 1} Day`);

    setFormData({
      ...formData,
      holidayKey: newKey,
      relatedLeaveTypeId: relatedLt ? relatedLt.leaveTypeId : `LT-ISL-${newKey}`,
      eventName: defaults ? defaults.eventName : newKey,
      approvedDays: defaultDays,
      gregorianDates: suggestion.suggestedDates,
      hijriDates: hijriDescs,
    });
  };

  // Handle Approved Days Change
  const handleApprovedDaysChange = (days: number) => {
    const numDays = Math.max(1, Math.min(30, days || 1));
    const suggestion = getSuggestedIslamicHolidayDate(formData.holidayKey, formData.financialYearId, numDays);

    // Adjust date arrays to length N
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

  // Auto-fill suggested dates for current form state
  const handleRecalculateSuggestions = () => {
    const suggestion = getSuggestedIslamicHolidayDate(
      formData.holidayKey,
      formData.financialYearId,
      formData.approvedDays
    );
    setFormData((prev) => ({
      ...prev,
      gregorianDates: suggestion.suggestedDates,
    }));
  };

  // Open Add Modal
  const handleOpenAdd = () => {
    const defaultKey: IslamicHolidayKey = 'EID_UL_FITR';
    const defaults = HOLIDAY_KEY_DEFAULTS[defaultKey];
    const suggestion = getSuggestedIslamicHolidayDate(defaultKey, selectedFY, defaults.defaultDays);

    const relatedLt = leaveTypes.find(
      (lt) =>
        lt.category === 'Islamic Holidays' &&
        (lt.leaveTypeId.includes(defaultKey) || (lt.leaveCode && lt.leaveCode.toUpperCase() === defaultKey))
    );

    setFormData({
      financialYearId: selectedFY !== 'ALL' ? selectedFY : 'FY-2026-27',
      holidayKey: defaultKey,
      relatedLeaveTypeId: relatedLt ? relatedLt.leaveTypeId : `LT-ISL-${defaultKey}`,
      eventName: defaults.eventName,
      approvedDays: defaults.defaultDays,
      gregorianDates: suggestion.suggestedDates,
      hijriDates: ['1 Shawwal', '2 Shawwal', '3 Shawwal'],
      status: 'Active',
    });
    setIsEditing(false);
    setModalError(null);
    setShowModal(true);
  };

  // Open Edit Modal
  const handleOpenEdit = (ev: IslamicHolidayEvent) => {
    const days = ev.approvedDays || ev.declaredDays || ev.eventDates?.length || 1;
    const dates = ev.gregorianDates && ev.gregorianDates.length === days
      ? ev.gregorianDates
      : ev.eventDates && ev.eventDates.length === days
      ? ev.eventDates
      : Array.from({ length: days }, (_, i) => ev.eventDates?.[i] || '');

    setFormData({
      financialYearId: ev.financialYearId,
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

  // Save Event to Firestore
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPM) {
      setModalError('Only Production Managers can configure Islamic Holiday Events.');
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

    const eventId = `${formData.financialYearId}_${formData.holidayKey}`;
    const sortedDates = [...formData.gregorianDates].sort();
    const startDate = sortedDates[0];
    const endDate = sortedDates[sortedDates.length - 1];

    const payload: IslamicHolidayEvent = {
      eventId,
      financialYearId: formData.financialYearId,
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
      createdBy: isEditing ? (events.find((e) => e.eventId === eventId)?.createdBy || userProfile?.fullName || 'Production Manager') : (userProfile?.fullName || 'Production Manager'),
      createdDate: isEditing ? (events.find((e) => e.eventId === eventId)?.createdDate || new Date().toISOString()) : new Date().toISOString(),
    };

    const validation = validateIslamicHolidayEvent(payload);
    if (!validation.valid) {
      setModalError(validation.errorMessage || 'Invalid event data.');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      await setDoc(doc(db, 'IslamicHolidayEvents', eventId), removeUndefinedFields(payload), { merge: true });

      setNotification({
        type: 'success',
        text: `Islamic Holiday Event "${payload.eventName}" (${payload.financialYearId}) saved successfully.`,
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

  // Toggle Status
  const handleToggleStatus = async (ev: IslamicHolidayEvent) => {
    if (!isPM) return;
    const nextStatus = ev.status === 'Active' ? 'Inactive' : 'Active';
    try {
      await updateDoc(doc(db, 'IslamicHolidayEvents', ev.eventId), {
        status: nextStatus,
        lastUpdated: new Date().toISOString(),
        lastUpdatedBy: userProfile?.fullName || 'Production Manager',
      });
      setNotification({
        type: 'success',
        text: `Event "${ev.eventName}" status set to ${nextStatus}.`,
      });
      await loadData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update status: ' + (err.message || '') });
    }
  };

  // Delete Event
  const handleDelete = async () => {
    if (!isPM || !deletingEvent) return;
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'IslamicHolidayEvents', deletingEvent.eventId));
      setNotification({
        type: 'success',
        text: `Islamic Holiday Event "${deletingEvent.eventName}" deleted successfully.`,
      });
      setDeletingEvent(null);
      await loadData();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to delete event: ' + (err.message || '') });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Moon className="w-5 h-5 text-purple-600" />
            Islamic Holiday Events
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure Financial Year specific Islamic Holiday dates and company approved leave day entitlements.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          {isPM && (
            <button
              type="button"
              onClick={handleOpenAdd}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Holiday Event</span>
            </button>
          )}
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

      {/* Filter and Search Bar */}
      <div className="p-4 bg-white border border-slate-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">Financial Year:</label>
          <select
            value={selectedFY}
            onChange={(e) => setSelectedFY(e.target.value)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
          >
            <option value="ALL">All Financial Years</option>
            {financialYears.map((fy) => (
              <option key={fy} value={fy}>
                {fy}
              </option>
            ))}
          </select>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search events or leave types..."
            className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 transition"
          />
        </div>
      </div>

      {/* Events Table / Grid */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[750px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Financial Year</th>
                <th className="py-3 px-4">Holiday / Event</th>
                <th className="py-3 px-4">Related Leave Type</th>
                <th className="py-3 px-4 text-center">Approved Days</th>
                <th className="py-3 px-4">Calendar Date(s)</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredEvents.map((ev) => {
                const days = ev.approvedDays || ev.declaredDays || ev.eventDates?.length || 0;
                const datesList = ev.gregorianDates || ev.eventDates || [];

                return (
                  <tr key={ev.eventId} className="hover:bg-purple-50/20 transition">
                    <td className="py-3 px-4 font-mono font-bold text-purple-700">
                      {ev.financialYearId}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900 flex items-center gap-1.5">
                        <Moon className="w-3.5 h-3.5 text-purple-600 shrink-0" />
                        <span>{ev.eventName}</span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400">{ev.holidayKey}</span>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      {ev.relatedLeaveTypeId || `LT-ISL-${ev.holidayKey}`}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800">
                        {days} {days === 1 ? 'Day' : 'Days'}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1">
                        {datesList.map((dStr, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-mono border border-slate-200"
                          >
                            <Calendar className="w-3 h-3 text-slate-400" />
                            {dStr}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          ev.status === 'Active'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-slate-100 text-slate-500 border border-slate-200'
                        }`}
                      >
                        {ev.status || 'Active'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {isPM && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(ev)}
                              className="p-1.5 text-purple-600 hover:bg-purple-50 rounded-lg transition cursor-pointer"
                              title="Edit Event Configuration"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleStatus(ev)}
                              className={`p-1.5 rounded-lg transition cursor-pointer text-xs font-semibold ${
                                ev.status === 'Active'
                                  ? 'text-amber-600 hover:bg-amber-50'
                                  : 'text-emerald-600 hover:bg-emerald-50'
                              }`}
                              title={ev.status === 'Active' ? 'Deactivate Event' : 'Activate Event'}
                            >
                              {ev.status === 'Active' ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingEvent(ev)}
                              className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                              title="Delete Event"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredEvents.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <Moon className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs">No Islamic Holiday Events found for the selected filter.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-xl border border-slate-200 space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Moon className="w-5 h-5 text-purple-600" />
                <span>{isEditing ? 'Edit Islamic Holiday Event' : 'Configure New Islamic Holiday Event'}</span>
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
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Financial Year <span className="text-rose-500">*</span>
                  </label>
                  <select
                    disabled={isEditing}
                    value={formData.financialYearId}
                    onChange={(e) => {
                      const fy = e.target.value;
                      setFormData((prev) => ({ ...prev, financialYearId: fy }));
                      handleHolidayKeyChange(formData.holidayKey, fy);
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold text-purple-800 disabled:opacity-60"
                  >
                    {financialYears.map((fy) => (
                      <option key={fy} value={fy}>
                        {fy}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Holiday Event Key <span className="text-rose-500">*</span>
                  </label>
                  <select
                    disabled={isEditing}
                    value={formData.holidayKey}
                    onChange={(e) => handleHolidayKeyChange(e.target.value as IslamicHolidayKey)}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono disabled:opacity-60"
                  >
                    {ISLAMIC_HOLIDAY_KEYS.map((key) => (
                      <option key={key} value={key}>
                        {HOLIDAY_KEY_DEFAULTS[key]?.eventName || key} ({key})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Holiday / Event Display Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.eventName}
                    onChange={(e) => setFormData({ ...formData, eventName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Related Leave Type ID
                  </label>
                  <input
                    type="text"
                    value={formData.relatedLeaveTypeId}
                    onChange={(e) => setFormData({ ...formData, relatedLeaveTypeId: e.target.value })}
                    placeholder="e.g. LT-ISL-EID_UL_FITR"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono text-slate-700"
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
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold text-purple-700 focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                    required
                  />
                  <p className="text-[10px] text-slate-400 mt-0.5">Company approved duration for this event in days.</p>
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
              <div className="p-4 bg-purple-50/50 border border-purple-200/80 rounded-2xl space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-purple-200/60">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-purple-600" />
                    <span className="text-xs font-bold text-slate-900">
                      Approved Event Dates ({formData.approvedDays} {formData.approvedDays === 1 ? 'Day' : 'Days'})
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleRecalculateSuggestions}
                    className="inline-flex items-center gap-1 text-[11px] text-purple-700 hover:text-purple-900 font-semibold cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Auto-Suggest Dates</span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-600">
                  Select the exact Gregorian calendar date for each approved leave day of this holiday event:
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-1">
                  {Array.from({ length: formData.approvedDays }, (_, idx) => (
                    <div key={idx} className="p-2.5 bg-white border border-purple-200/70 rounded-xl space-y-1 shadow-2xs">
                      <label className="block text-[11px] font-bold text-purple-900">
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
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono font-medium focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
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
                  className="px-5 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : isEditing ? 'Update Event' : 'Create Event'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingEvent && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="p-2.5 bg-rose-50 rounded-xl">
                <Trash2 className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Delete Islamic Holiday Event</h3>
                <p className="text-xs text-slate-500">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Are you sure you want to delete <span className="font-bold text-slate-900">"{deletingEvent.eventName}"</span> for <span className="font-bold font-mono">{deletingEvent.financialYearId}</span>?
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingEvent(null)}
                className="px-3.5 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={isDeleting}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
