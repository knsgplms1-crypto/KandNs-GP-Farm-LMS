import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { hasSubModulePermission } from '../../utils/permissionUtils';
import {
  AttendanceCalendarColors,
  CalendarCardColorConfig,
} from '../../types';
import {
  ATTENDANCE_STATUS_KEYS,
  DEFAULT_CALENDAR_CARD_COLORS,
  PRESET_COLOR_PALETTE,
  PalettePreset,
  getEffectiveCalendarCardColors,
  getHighContrastTextColor,
  getCardBorderColor,
  saveAttendanceSettingsToDb,
} from '../../utils/attendanceColorUtils';
import {
  Palette,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Save,
  Loader2,
  Calendar,
  Sparkles,
  ChevronDown,
  X,
  Info,
  Clock,
  Check,
  ShieldAlert,
} from 'lucide-react';

interface AttendanceSettingsSubmoduleProps {
  currentColors: AttendanceCalendarColors;
  onSettingsSaved: (newColors: AttendanceCalendarColors) => void;
  isLoading?: boolean;
}

export const AttendanceSettingsSubmodule: React.FC<AttendanceSettingsSubmoduleProps> = ({
  currentColors,
  onSettingsSaved,
  isLoading = false,
}) => {
  const { userProfile } = useAuth();
  const userName = userProfile?.fullName || 'Authorized Staff';
  const canManage = hasSubModulePermission(userProfile, 'attendance', 'attendance_settings', 'settings');

  // Working draft state of the 13 card colors
  const [draftColors, setDraftColors] = useState<AttendanceCalendarColors>(() =>
    getEffectiveCalendarCardColors(currentColors)
  );

  // Keep baseline of the last saved state to detect changes and support cancellation
  const [lastSavedColors, setLastSavedColors] = useState<AttendanceCalendarColors>(() =>
    getEffectiveCalendarCardColors(currentColors)
  );

  // Dropdown open states for individual entries: key -> boolean
  const [activePickerKey, setActivePickerKey] = useState<string | null>(null);

  // Workflow states
  const [showSaveConfirmModal, setShowSaveConfirmModal] = useState(false);
  const [showCancelConfirmModal, setShowCancelConfirmModal] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const pickerRef = useRef<HTMLDivElement>(null);

  // Sync draft whenever parent currentColors change
  useEffect(() => {
    const effective = getEffectiveCalendarCardColors(currentColors);
    setDraftColors(effective);
    setLastSavedColors(effective);
  }, [currentColors]);

  // Close picker dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setActivePickerKey(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Compute whether there are pending unsaved changes
  const hasUnsavedChanges = useMemo(() => {
    for (const key of ATTENDANCE_STATUS_KEYS) {
      const draft = draftColors[key];
      const saved = lastSavedColors[key];
      if (!draft || !saved) return true;
      if (
        draft.bgColor.toLowerCase() !== saved.bgColor.toLowerCase() ||
        draft.textColor.toLowerCase() !== saved.textColor.toLowerCase()
      ) {
        return true;
      }
    }
    return false;
  }, [draftColors, lastSavedColors]);

  // Count changed entries
  const changedCount = useMemo(() => {
    let count = 0;
    for (const key of ATTENDANCE_STATUS_KEYS) {
      const draft = draftColors[key];
      const saved = lastSavedColors[key];
      if (
        draft &&
        saved &&
        (draft.bgColor.toLowerCase() !== saved.bgColor.toLowerCase() ||
          draft.textColor.toLowerCase() !== saved.textColor.toLowerCase())
      ) {
        count++;
      }
    }
    return count;
  }, [draftColors, lastSavedColors]);

  // Change color for a specific entry
  const handleSelectColor = (key: string, hexBg: string) => {
    const sanitizedBg = hexBg.startsWith('#') ? hexBg : `#${hexBg}`;
    const highContrastText = getHighContrastTextColor(sanitizedBg);
    const borderColor = getCardBorderColor(sanitizedBg);

    setDraftColors((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        bgColor: sanitizedBg,
        textColor: highContrastText,
        borderColor: borderColor,
      },
    }));

    setSaveSuccess(false);
    setSaveError(null);
  };

  // Reset a single entry to system default
  const handleResetSingleEntry = (e: React.MouseEvent, key: string) => {
    e.stopPropagation();
    const defaultColor = DEFAULT_CALENDAR_CARD_COLORS[key];
    if (defaultColor) {
      setDraftColors((prev) => ({
        ...prev,
        [key]: { ...defaultColor },
      }));
    }
    setSaveSuccess(false);
    setSaveError(null);
  };

  // Reset all 13 entries to system default
  const handleResetAllToDefaults = () => {
    setDraftColors(getEffectiveCalendarCardColors(DEFAULT_CALENDAR_CARD_COLORS));
    setSaveSuccess(false);
    setSaveError(null);
  };

  // =========================================================
  // CANCEL WORKFLOW
  // =========================================================
  const handleInitiateCancel = () => {
    if (hasUnsavedChanges) {
      setShowCancelConfirmModal(true);
    } else {
      // Discard and restore last saved state
      setDraftColors(getEffectiveCalendarCardColors(lastSavedColors));
      setSaveSuccess(false);
      setSaveError(null);
    }
  };

  const handleConfirmCancel = () => {
    setDraftColors(getEffectiveCalendarCardColors(lastSavedColors));
    setShowCancelConfirmModal(false);
    setActivePickerKey(null);
    setSaveSuccess(false);
    setSaveError(null);
  };

  // =========================================================
  // SAVE CHANGES WORKFLOW
  // =========================================================
  const handleInitiateSave = () => {
    if (!canManage) {
      setSaveError('You do not have permission to modify Attendance Settings.');
      return;
    }
    setSaveError(null);
    setShowSaveConfirmModal(true);
  };

  const handleConfirmSave = async () => {
    setShowSaveConfirmModal(false);
    setIsSaving(true);
    setSaveError(null);

    try {
      // 1. Persist to Firestore
      await saveAttendanceSettingsToDb(draftColors, userName);

      // 2. Update local state
      const effective = getEffectiveCalendarCardColors(draftColors);
      setLastSavedColors(effective);
      setDraftColors(effective);

      // 3. Notify parent AttendanceManagement module for immediate reactive update
      onSettingsSaved(effective);

      // 4. Show success indicator
      setSaveSuccess(true);
      setTimeout(() => {
        setSaveSuccess(false);
      }, 5000);
    } catch (err: any) {
      console.error('[ATTENDANCE SETTINGS SAVE ERROR]:', err);
      setSaveError(
        err?.message || 'Failed to save attendance settings to the database. Your pending changes have been preserved.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin mx-auto" />
        <p className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
          Loading Attendance Settings...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12 animate-fadeIn" ref={pickerRef}>
      {/* Submodule Header Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Palette className="w-5 h-5 text-blue-600" />
            <span>Attendance Settings</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure system-wide attendance card colors and attendance rule behaviors.
          </p>
        </div>

        {/* Global Action Status Pill */}
        <div className="flex items-center gap-2">
          {hasUnsavedChanges ? (
            <span className="px-3 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-full text-xs font-bold flex items-center gap-1.5 shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              <span>{changedCount} unsaved change{changedCount > 1 ? 's' : ''}</span>
            </span>
          ) : (
            <span className="px-3 py-1 bg-slate-100 text-slate-600 border border-slate-200 rounded-full text-xs font-semibold flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span>All changes saved</span>
            </span>
          )}
        </div>
      </div>

      {/* Access Warning if user lacks settings permission */}
      {!canManage && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3 text-xs text-amber-900 shadow-2xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
          <div>
            <strong className="block font-bold">Read-Only Mode</strong>
            <span>
              You have view access to Attendance Settings. Saving changes requires Attendance Settings permission.
            </span>
          </div>
        </div>
      )}

      {/* Save Success Banner */}
      {saveSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between gap-3 text-xs text-emerald-900 shadow-2xs animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <strong className="block font-bold text-emerald-950">Settings Saved Successfully</strong>
              <span>
                All calendar card colors have been updated and persistently saved. They are now actively applied across all attendance calendars.
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSaveSuccess(false)}
            className="text-emerald-700 hover:text-emerald-900 text-xs font-bold p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Save Error Banner */}
      {saveError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex items-center justify-between gap-3 text-xs text-rose-900 shadow-2xs animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            <div>
              <strong className="block font-bold text-rose-950">Saving Failed</strong>
              <span>{saveError}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className="text-rose-700 hover:text-rose-900 text-xs font-bold p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* ========================================================= */}
      {/* SECTION: Compensatory Off Rules */}
      {/* ========================================================= */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-base font-bold text-slate-900 tracking-tight">
            Compensatory Off Rules
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure rules governing employee compensatory off accrual and compensatory leave assignments.
          </p>
        </div>

        {/* Empty Section Body as specified */}
        <div className="p-6 bg-slate-50/70 border border-dashed border-slate-200 rounded-xl text-center space-y-1.5">
          <Clock className="w-6 h-6 text-slate-400 mx-auto opacity-70" />
          <p className="text-xs font-medium text-slate-600">
            Compensatory Off Rules will be configured here in a future update.
          </p>
          <span className="text-[11px] text-slate-400">
            No active compensatory off rules are currently defined.
          </span>
        </div>
      </div>

      {/* ========================================================= */}
      {/* SECTION: Monthly Off Rules */}
      {/* ========================================================= */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-base font-bold text-slate-900 tracking-tight">
            Monthly Off Rules
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure monthly off entitlement quotas, allocation parameters, and carry-forward rules.
          </p>
        </div>

        {/* Empty Section Body as specified */}
        <div className="p-6 bg-slate-50/70 border border-dashed border-slate-200 rounded-xl text-center space-y-1.5">
          <Calendar className="w-6 h-6 text-slate-400 mx-auto opacity-70" />
          <p className="text-xs font-medium text-slate-600">
            Monthly Off Rules will be configured here in a future update.
          </p>
          <span className="text-[11px] text-slate-400">
            Standard monthly off leave types are managed through Quota Management and Leave Types.
          </span>
        </div>
      </div>

      {/* ========================================================= */}
      {/* SECTION: Calendar Card Colors */}
      {/* ========================================================= */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5">
        <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 tracking-tight">
              Calendar Card Colors
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Customize the display colors for all 13 attendance codes. Colors apply across all attendance calendars.
            </p>
          </div>

          <button
            type="button"
            onClick={handleResetAllToDefaults}
            disabled={!canManage || isSaving}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-xl transition flex items-center gap-1.5 cursor-pointer disabled:opacity-40 self-start sm:self-center"
            title="Restore all 13 card colors to system defaults"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to Defaults</span>
          </button>
        </div>

        {/* 13 Attendance Status Entries Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {ATTENDANCE_STATUS_KEYS.map((key) => {
            const entry = draftColors[key] || DEFAULT_CALENDAR_CARD_COLORS[key];
            const defaultEntry = DEFAULT_CALENDAR_CARD_COLORS[key];
            const isModified =
              entry.bgColor.toLowerCase() !== defaultEntry.bgColor.toLowerCase();
            const isOpen = activePickerKey === key;

            return (
              <div
                key={key}
                className={`relative bg-slate-50/80 border rounded-2xl p-3.5 transition-all space-y-3 ${
                  isOpen
                    ? 'border-blue-500 ring-2 ring-blue-500/20 shadow-sm'
                    : isModified
                    ? 'border-amber-300 bg-amber-50/20'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                {/* Header: Code Badge + Full Description */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {/* Live miniature color preview badge */}
                    <div
                      style={{
                        backgroundColor: entry.bgColor,
                        color: entry.textColor,
                        borderColor: entry.borderColor,
                      }}
                      className="w-10 h-7 rounded-lg border font-mono font-extrabold text-xs flex items-center justify-center shadow-2xs shrink-0 select-none"
                    >
                      {entry.code}
                    </div>

                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-900">
                          {entry.code} - {entry.description}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 font-mono">
                        {entry.bgColor.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  {/* Reset single entry button if modified */}
                  {isModified && (
                    <button
                      type="button"
                      onClick={(e) => handleResetSingleEntry(e, key)}
                      disabled={!canManage || isSaving}
                      className="text-[10px] text-amber-700 hover:text-amber-900 bg-amber-100 hover:bg-amber-200 px-1.5 py-0.5 rounded font-semibold transition cursor-pointer"
                      title="Reset this status to system default color"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {/* Color Selector Trigger Button */}
                <div>
                  <button
                    type="button"
                    onClick={() => setActivePickerKey(isOpen ? null : key)}
                    disabled={!canManage || isSaving}
                    className="w-full px-3 py-2 bg-white border border-slate-300 hover:border-slate-400 rounded-xl text-xs font-medium text-slate-800 flex items-center justify-between gap-2 shadow-2xs transition cursor-pointer disabled:opacity-50"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-4 h-4 rounded-full border shadow-2xs shrink-0"
                        style={{
                          backgroundColor: entry.bgColor,
                          borderColor: entry.borderColor,
                        }}
                      />
                      <span className="font-mono text-xs">{entry.bgColor.toUpperCase()}</span>
                    </div>

                    <div className="flex items-center gap-1 text-slate-400">
                      <span className="text-[11px] font-sans">Choose Color</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          isOpen ? 'rotate-180 text-blue-600' : ''
                        }`}
                      />
                    </div>
                  </button>
                </div>

                {/* Popover / Expandable Color Picker Panel */}
                {isOpen && (
                  <div className="pt-2 border-t border-slate-200/80 space-y-3 animate-fadeIn">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                        Color Palette
                      </span>
                      <button
                        type="button"
                        onClick={() => setActivePickerKey(null)}
                        className="text-slate-400 hover:text-slate-600 p-0.5"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Presets Grid */}
                    <div className="grid grid-cols-7 gap-1.5">
                      {PRESET_COLOR_PALETTE.map((preset) => {
                        const isSelected =
                          preset.bgColor.toLowerCase() === entry.bgColor.toLowerCase();
                        return (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() => handleSelectColor(key, preset.bgColor)}
                            title={preset.name}
                            style={{
                              backgroundColor: preset.bgColor,
                              borderColor: preset.borderColor,
                            }}
                            className={`w-7 h-7 rounded-lg border shadow-2xs cursor-pointer flex items-center justify-center transition-transform hover:scale-110 ${
                              isSelected ? 'ring-2 ring-blue-600 ring-offset-1 scale-105' : ''
                            }`}
                          >
                            {isSelected && (
                              <Check
                                className="w-3.5 h-3.5 drop-shadow"
                                style={{ color: preset.textColor }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* Custom Hex Color Picker Input */}
                    <div className="pt-1.5 border-t border-slate-200/60 flex items-center justify-between gap-2">
                      <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1.5">
                        <span>Custom Color:</span>
                      </label>

                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={entry.bgColor}
                          onChange={(e) => handleSelectColor(key, e.target.value)}
                          disabled={!canManage || isSaving}
                          className="w-8 h-8 rounded-lg border border-slate-300 p-0.5 cursor-pointer bg-white shrink-0"
                          title="Pick custom color from palette"
                        />
                        <input
                          type="text"
                          value={entry.bgColor}
                          onChange={(e) => handleSelectColor(key, e.target.value)}
                          disabled={!canManage || isSaving}
                          maxLength={7}
                          className="w-20 px-2 py-1 text-xs font-mono font-bold uppercase bg-white border border-slate-300 rounded-lg text-slate-800 text-center"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================= */}
      {/* GLOBAL CONTROLS BAR: Exactly ONE Cancel and ONE Save Changes */}
      {/* ========================================================= */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4 sticky bottom-4 z-20">
        <div className="text-xs text-slate-500 text-center sm:text-left">
          {hasUnsavedChanges ? (
            <span className="font-semibold text-amber-800 flex items-center gap-1.5 justify-center sm:justify-start">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <span>You have {changedCount} unsaved configuration change{changedCount > 1 ? 's' : ''}.</span>
            </span>
          ) : (
            <span>No pending configuration changes.</span>
          )}
        </div>

        {/* The two strictly required global buttons */}
        <div className="flex items-center gap-3 w-full sm:w-auto">
          {/* 1. Global Cancel Button */}
          <button
            type="button"
            onClick={handleInitiateCancel}
            disabled={isSaving}
            className="flex-1 sm:flex-initial px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>

          {/* 2. Global Save Changes Button */}
          <button
            type="button"
            onClick={handleInitiateSave}
            disabled={!canManage || isSaving || !hasUnsavedChanges}
            className={`flex-1 sm:flex-initial px-6 py-2.5 rounded-xl text-xs font-bold shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed ${
              saveSuccess
                ? 'bg-emerald-600 text-white'
                : hasUnsavedChanges && canManage
                ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm'
                : 'bg-slate-200 text-slate-400'
            }`}
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving Changes...</span>
              </>
            ) : saveSuccess ? (
              <>
                <Check className="w-4 h-4" />
                <span>Changes Saved!</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Save Changes</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ========================================================= */}
      {/* CONFIRMATION MODAL: Save Changes */}
      {/* ========================================================= */}
      {showSaveConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 animate-fadeIn">
            <div className="flex items-center gap-3 text-blue-600">
              <Palette className="w-6 h-6 shrink-0" />
              <h3 className="font-bold text-slate-900 text-base">Save Attendance Settings</h3>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to save these attendance configuration changes?
            </p>

            <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-2xl text-xs text-blue-900 space-y-1">
              <span className="font-bold block">Scope & Impact:</span>
              <p>
                {changedCount > 0
                  ? `${changedCount} customized calendar card color(s) will be persistently saved and applied across all existing, new, and future attendance registers.`
                  : 'Configuration will be persistently saved to the database.'}
              </p>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowSaveConfirmModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
              >
                No, Go Back
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Confirm & Save</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* CONFIRMATION MODAL: Cancel Unsaved Changes */}
      {/* ========================================================= */}
      {showCancelConfirmModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 animate-fadeIn">
            <div className="flex items-center gap-3 text-amber-600">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="font-bold text-slate-900 text-base">Discard Unsaved Changes?</h3>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              You have <strong>{changedCount} unsaved configuration change{changedCount > 1 ? 's' : ''}</strong> that will be discarded.
              Are you sure you want to discard your changes and restore the last saved settings?
            </p>

            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowCancelConfirmModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Continue Editing
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Discard Changes</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
