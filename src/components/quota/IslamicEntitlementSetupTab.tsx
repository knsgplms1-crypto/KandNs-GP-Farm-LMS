import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  FinancialYear,
  IslamicHolidayEvent,
  IslamicHolidayKey,
} from '../../types';
import {
  HOLIDAY_KEY_DEFAULTS,
  ISLAMIC_HOLIDAY_KEYS,
  validateIslamicHolidayEvent,
  getSuggestedIslamicHolidayDate,
} from '../../utils/islamicLeaveUtils';
import { DateInput } from '../common/DateInput';
import { removeUndefinedFields } from '../../utils/formUtils';
import {
  Moon,
  Calendar,
  Save,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Sparkles,
  RefreshCw,
  Info,
  ShieldCheck,
  CalendarCheck,
} from 'lucide-react';

interface IslamicEntitlementSetupTabProps {
  financialYears: FinancialYear[];
  selectedFYId: string;
  onSelectFY: (fyId: string) => void;
  isPM: boolean;
  isGuest?: boolean;
  userName: string;
  onRefreshData?: () => void;
}

export const IslamicEntitlementSetupTab: React.FC<IslamicEntitlementSetupTabProps> = ({
  financialYears,
  selectedFYId,
  onSelectFY,
  isPM,
  isGuest,
  userName,
  onRefreshData,
}) => {
  const [islamicEvents, setIslamicEvents] = useState<IslamicHolidayEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<IslamicHolidayKey | null>(null);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Form states per holiday key for the selected FY
  const [formState, setFormState] = useState<
    Record<
      IslamicHolidayKey,
      {
        declaredDays: number | string;
        eventDates: string[];
        startDate: string;
        endDate: string;
        status: 'Active' | 'Inactive';
        isConfigured: boolean;
      }
    >
  >({
    MUHARRAM: { declaredDays: 2, eventDates: ['', ''], startDate: '', endDate: '', status: 'Active', isConfigured: false },
    RABI_UL_AWWAL: { declaredDays: 1, eventDates: [''], startDate: '', endDate: '', status: 'Active', isConfigured: false },
    EID_UL_FITR: { declaredDays: 3, eventDates: ['', '', ''], startDate: '', endDate: '', status: 'Active', isConfigured: false },
    EID_UL_ADHA: { declaredDays: 3, eventDates: ['', '', ''], startDate: '', endDate: '', status: 'Active', isConfigured: false },
  });

  const loadEvents = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'IslamicHolidayEvents'));
      const list = snap.docs.map((d) => d.data() as IslamicHolidayEvent);
      setIslamicEvents(list);
    } catch (err: any) {
      console.error('Failed to load IslamicHolidayEvents:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, []);

  // Update form state when selected FY or islamicEvents change
  useEffect(() => {
    const newFormState = { ...formState };

    for (const hKey of ISLAMIC_HOLIDAY_KEYS) {
      const existing = islamicEvents.find(
        (e) => e.financialYearId === selectedFYId && e.holidayKey === hKey
      );

      if (existing) {
        newFormState[hKey] = {
          declaredDays: existing.declaredDays,
          eventDates: existing.eventDates || [],
          startDate: existing.startDate || '',
          endDate: existing.endDate || '',
          status: existing.status || 'Active',
          isConfigured: true,
        };
      } else {
        const defDays = HOLIDAY_KEY_DEFAULTS[hKey].defaultDays;
        newFormState[hKey] = {
          declaredDays: defDays,
          eventDates: Array(defDays).fill(''),
          startDate: '',
          endDate: '',
          status: 'Active',
          isConfigured: false,
        };
      }
    }

    setFormState(newFormState);
  }, [selectedFYId, islamicEvents]);

  // Handle Company Allowed / Entitled Days change
  const handleDeclaredDaysChange = (hKey: IslamicHolidayKey, valStr: string) => {
    const parsed = parseInt(valStr, 10);
    const count = isNaN(parsed) || parsed < 1 ? 1 : Math.min(30, parsed);

    setFormState((prev) => {
      const currentDates = [...(prev[hKey]?.eventDates || [])];
      let newDates: string[] = [];
      if (currentDates.length >= count) {
        newDates = currentDates.slice(0, count);
      } else {
        newDates = [...currentDates];
        while (newDates.length < count) {
          // If previous date exists, suggest next day
          const lastDate = newDates[newDates.length - 1];
          if (lastDate && /^\d{4}-\d{2}-\d{2}$/.test(lastDate)) {
            const nextD = new Date(lastDate);
            nextD.setDate(nextD.getDate() + 1);
            newDates.push(nextD.toISOString().split('T')[0]);
          } else {
            newDates.push('');
          }
        }
      }

      const validFiltered = newDates.filter(Boolean).sort();

      return {
        ...prev,
        [hKey]: {
          ...prev[hKey],
          declaredDays: valStr,
          eventDates: newDates,
          startDate: validFiltered[0] || newDates[0] || '',
          endDate: validFiltered[validFiltered.length - 1] || newDates[newDates.length - 1] || '',
        },
      };
    });
  };

  // Handle individual final company date edit
  const handleEventDateChange = (hKey: IslamicHolidayKey, index: number, dateVal: string) => {
    setFormState((prev) => {
      const dates = [...(prev[hKey]?.eventDates || [])];
      dates[index] = dateVal;
      const sorted = dates.filter(Boolean).sort();
      return {
        ...prev,
        [hKey]: {
          ...prev[hKey],
          eventDates: dates,
          startDate: sorted[0] || dates[0] || '',
          endDate: sorted[sorted.length - 1] || dates[dates.length - 1] || '',
        },
      };
    });
  };

  // Apply suggested Islamic calendar dates
  const handleApplySuggestedDate = (hKey: IslamicHolidayKey) => {
    const daysNum = parseInt(String(formState[hKey]?.declaredDays), 10) || HOLIDAY_KEY_DEFAULTS[hKey].defaultDays;
    const suggestion = getSuggestedIslamicHolidayDate(hKey, selectedFYId, daysNum);

    setFormState((prev) => ({
      ...prev,
      [hKey]: {
        ...prev[hKey],
        eventDates: [...suggestion.suggestedDates],
        startDate: suggestion.suggestedStartDate,
        endDate: suggestion.suggestedDates[suggestion.suggestedDates.length - 1] || suggestion.suggestedStartDate,
      },
    }));

    setNotification({
      type: 'success',
      text: `Applied suggested dates for ${HOLIDAY_KEY_DEFAULTS[hKey].eventName} (${suggestion.hijriDescription}). You may review or adjust them before saving.`,
    });
  };

  // Quick Start Date Range helper
  const handleQuickStartDateRange = (hKey: IslamicHolidayKey, startStr: string) => {
    if (!startStr) return;
    const numDays = parseInt(String(formState[hKey].declaredDays), 10) || 1;
    const dates: string[] = [];
    const baseDate = new Date(startStr);

    for (let i = 0; i < numDays; i++) {
      const d = new Date(baseDate);
      d.setDate(d.getDate() + i);
      dates.push(d.toISOString().split('T')[0]);
    }

    setFormState((prev) => ({
      ...prev,
      [hKey]: {
        ...prev[hKey],
        eventDates: dates,
        startDate: dates[0],
        endDate: dates[dates.length - 1],
      },
    }));
  };

  // Save / Update Final Company Holiday Configuration
  const handleSaveEvent = async (hKey: IslamicHolidayKey) => {
    if (!isPM || isGuest) {
      setNotification({
        type: 'error',
        text: 'Authorization Required: Only the Production Manager can configure Islamic Holiday entitlements.',
      });
      return;
    }

    const state = formState[hKey];
    const declaredDaysNum = parseInt(String(state.declaredDays), 10);

    if (isNaN(declaredDaysNum) || declaredDaysNum <= 0) {
      setNotification({
        type: 'error',
        text: 'Validation Error: Company Allowed / Entitled Days must be a positive integer greater than 0.',
      });
      return;
    }

    const validDates = state.eventDates.filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d));
    if (validDates.length !== declaredDaysNum) {
      setNotification({
        type: 'error',
        text: `Date Count Mismatch: Please specify all ${declaredDaysNum} final Gregorian holiday dates for ${HOLIDAY_KEY_DEFAULTS[hKey].eventName}. (${validDates.length}/${declaredDaysNum} provided)`,
      });
      return;
    }

    const sortedDates = [...validDates].sort();
    const eventId = `${selectedFYId}_${hKey}`;
    const now = new Date().toISOString();

    const payload: IslamicHolidayEvent = {
      eventId,
      financialYearId: selectedFYId,
      holidayKey: hKey,
      eventName: HOLIDAY_KEY_DEFAULTS[hKey].eventName,
      category: 'Islamic Holidays',
      declaredDays: declaredDaysNum,
      eventDates: sortedDates,
      startDate: sortedDates[0],
      endDate: sortedDates[sortedDates.length - 1],
      status: state.status,
      createdBy: userName,
      createdDate: now,
      lastUpdated: now,
    };

    const valRes = validateIslamicHolidayEvent(payload);
    if (!valRes.valid) {
      setNotification({ type: 'error', text: valRes.errorMessage || 'Invalid event configuration.' });
      return;
    }

    setSavingKey(hKey);
    setNotification(null);

    try {
      await setDoc(doc(db, 'IslamicHolidayEvents', eventId), removeUndefinedFields(payload), { merge: true });

      setIslamicEvents((prev) => {
        const filtered = prev.filter((e) => e.eventId !== eventId);
        return [...filtered, payload];
      });

      setNotification({
        type: 'success',
        text: `Company policy for "${HOLIDAY_KEY_DEFAULTS[hKey].eventName}" in ${selectedFYId} (${declaredDaysNum} Company Allowed Days) saved successfully.`,
      });

      if (onRefreshData) onRefreshData();
    } catch (err: any) {
      console.error('Failed to save Islamic Holiday event:', err);
      setNotification({
        type: 'error',
        text: 'Failed to save Islamic Holiday configuration: ' + (err?.message || ''),
      });
    } finally {
      setSavingKey(null);
    }
  };

  const selectedFY = financialYears.find((f) => f.id === selectedFYId);

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="p-5 bg-white border border-slate-200 rounded-2xl flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-700 shrink-0 shadow-xs">
            <Moon className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">Islamic Holiday Policy & Entitlement Setup</h3>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                Company Policy Driven
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure company-approved entitled days and official Gregorian festival dates independently for each Financial Year.
            </p>
          </div>
        </div>

        {/* Financial Year Selector */}
        <div className="flex items-center gap-2.5 bg-slate-50 p-2 rounded-xl border border-slate-200 shrink-0">
          <label className="text-xs font-bold text-slate-700 whitespace-nowrap flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-purple-600" />
            Financial Year:
          </label>
          <select
            value={selectedFYId}
            onChange={(e) => onSelectFY(e.target.value)}
            className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 shadow-xs cursor-pointer"
          >
            {financialYears.map((fy) => (
              <option key={fy.id} value={fy.id}>
                {fy.yearName || fy.id} [{fy.status}]
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Policy Information Notice */}
      <div className="p-4 bg-purple-50/70 border border-purple-200 rounded-2xl text-xs text-purple-900 flex items-start gap-3 shadow-2xs">
        <Info className="w-4 h-4 text-purple-700 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <span className="font-bold block text-purple-950">Company Policy Governance:</span>
          <p className="text-slate-600 leading-relaxed">
            Islamic Holiday leave duration is defined by company policy and is configurable per Financial Year (e.g., 3 days in FY 2026-27, 4 days in FY 2027-28).
            System dates are suggested via Islamic calendar astronomical calculation. The Production Manager reviews, confirms, or adjusts the dates to establish the authoritative company dates.
          </p>
        </div>
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 shadow-sm ${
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
            <span className="font-medium">{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="cursor-pointer text-xs font-bold">
            ✕
          </button>
        </div>
      )}

      {/* Grid of the 4 Master Islamic Holiday Events */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {ISLAMIC_HOLIDAY_KEYS.map((hKey) => {
          const info = HOLIDAY_KEY_DEFAULTS[hKey];
          const state = formState[hKey];
          const existing = islamicEvents.find(
            (e) => e.financialYearId === selectedFYId && e.holidayKey === hKey
          );
          const isSaving = savingKey === hKey;
          const allowedDaysNum = parseInt(String(state?.declaredDays), 10) || info.defaultDays;
          const suggestion = getSuggestedIslamicHolidayDate(hKey, selectedFYId, allowedDaysNum);

          return (
            <div
              key={hKey}
              className={`p-5 bg-white border rounded-2xl space-y-4 shadow-sm transition ${
                existing ? 'border-purple-200 ring-1 ring-purple-100' : 'border-slate-200'
              }`}
            >
              {/* Event Header */}
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-purple-50 text-purple-700 rounded-xl border border-purple-200">
                    <Moon className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">{info.eventName}</h4>
                    <span className="text-[10px] font-mono text-slate-400">{hKey}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      existing
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}
                  >
                    {existing ? 'Configured' : 'Not Configured'}
                  </span>
                </div>
              </div>

              {/* Islamic Calendar Suggested Date Section */}
              <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-xl space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs text-slate-700 font-semibold">
                    <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                    <span>Suggested Date (Hijri Calculation):</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleApplySuggestedDate(hKey)}
                    disabled={!isPM || isGuest}
                    className="px-2.5 py-1 text-[11px] font-bold bg-purple-600 hover:bg-purple-700 text-white rounded-lg transition cursor-pointer shadow-2xs flex items-center gap-1 disabled:opacity-50"
                  >
                    <CalendarCheck className="w-3 h-3" />
                    <span>Use Suggested Date</span>
                  </button>
                </div>
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-purple-900 font-bold">{suggestion.suggestedStartDate}</span>
                  <span className="text-[11px] text-slate-500">{suggestion.hijriDescription}</span>
                </div>
              </div>

              {/* Form Controls */}
              <div className="space-y-4">
                {/* Company Allowed / Entitled Days */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Company Allowed / Entitled Days <span className="text-rose-500">*</span>
                  </label>
                  <p className="text-[11px] text-slate-400 mb-1.5">
                    Number of approved leave days granted by company policy for this Financial Year.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={state?.declaredDays ?? info.defaultDays}
                      onChange={(e) => handleDeclaredDaysChange(hKey, e.target.value)}
                      disabled={!isPM || isGuest}
                      className="w-24 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500"
                    />
                    {/* Presets */}
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5, 6].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => handleDeclaredDaysChange(hKey, String(preset))}
                          disabled={!isPM || isGuest}
                          className={`px-2.5 py-1 text-[10px] font-bold rounded-lg border transition cursor-pointer ${
                            Number(state?.declaredDays) === preset
                              ? 'bg-purple-600 text-white border-purple-600'
                              : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                          }`}
                        >
                          {preset}d
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Quick Start Date Input */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Quick Start Date Generator:
                  </label>
                  <DateInput
                    value={state?.startDate || ''}
                    onChange={(e) => handleQuickStartDateRange(hKey, e.target.value)}
                    placeholder="YYYY-MM-DD"
                    className="w-full"
                  />
                </div>

                {/* Final Company Holiday Dates */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Final Company Date(s) ({state?.eventDates?.length || 1} Days Required):
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {(state?.eventDates || ['']).map((dVal, idx) => (
                      <div key={idx} className="space-y-0.5">
                        <span className="text-[10px] font-semibold text-slate-500 block">
                          Day {idx + 1}:
                        </span>
                        <DateInput
                          value={dVal || ''}
                          onChange={(e) => handleEventDateChange(hKey, idx, e.target.value)}
                          placeholder="YYYY-MM-DD"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Summary Box */}
                {state?.startDate && state?.endDate && (
                  <div className="p-2.5 bg-purple-50/60 border border-purple-200/80 rounded-xl text-xs flex items-center justify-between font-mono text-purple-900">
                    <span className="text-[11px] font-semibold text-slate-600">Company Date Range:</span>
                    <span className="font-bold">
                      {state.startDate} → {state.endDate} ({state.declaredDays} Days)
                    </span>
                  </div>
                )}

                {/* Action Save Button */}
                {isPM && !isGuest && (
                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleSaveEvent(hKey)}
                      className="px-4 py-2 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{isSaving ? 'Saving Configuration...' : 'Save Configuration'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
