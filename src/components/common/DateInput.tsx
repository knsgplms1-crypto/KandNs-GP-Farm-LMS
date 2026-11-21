import React, { useState, useEffect, useRef } from 'react';
import { Calendar } from 'lucide-react';
import { formatDate, parseDateToISO, isValidDDMMYYYY } from '../../utils/dateUtils';

export interface DateInputValidityState {
  isValid: boolean;
  isEmpty: boolean;
  rawText: string;
  error?: string;
}

export interface DateInputProps {
  value?: string | null;
  onChange?: (e: { target: { value: string; name?: string } }) => void;
  onValidityChange?: (state: DateInputValidityState) => void;
  preserveInvalidInput?: boolean;
  resetSignal?: number | string;
  name?: string;
  id?: string;
  placeholder?: string;
  className?: string;
  required?: boolean;
  disabled?: boolean;
  title?: string;
  min?: string;
  max?: string;
}

export const DateInput: React.FC<DateInputProps> = ({
  value,
  onChange,
  onValidityChange,
  preserveInvalidInput = false,
  resetSignal,
  name,
  id,
  placeholder = 'DD/MM/YYYY',
  className = '',
  required = false,
  disabled = false,
  title,
  min,
  max,
}) => {
  // Convert incoming value (whether ISO 'YYYY-MM-DD' or 'DD/MM/YYYY') to 'DD/MM/YYYY' for display
  const getDisplayValue = (val: string | null | undefined): string => {
    if (!val) return '';
    return formatDate(val, '');
  };

  const [textValue, setTextValue] = useState<string>(() => getDisplayValue(value));
  const hiddenDateInputRef = useRef<HTMLInputElement>(null);

  const notifyValidity = (rawText: string) => {
    if (!onValidityChange) return;
    const trimmed = rawText.trim();
    if (!trimmed) {
      onValidityChange({
        isValid: !required,
        isEmpty: true,
        rawText: '',
        error: required ? 'Date is required.' : undefined,
      });
      return;
    }
    if (trimmed.length === 10 && isValidDDMMYYYY(trimmed)) {
      onValidityChange({
        isValid: true,
        isEmpty: false,
        rawText: trimmed,
      });
      return;
    }
    onValidityChange({
      isValid: false,
      isEmpty: false,
      rawText: trimmed,
      error:
        trimmed.length < 10
          ? 'Please enter a complete date in DD/MM/YYYY format.'
          : 'Invalid or impossible calendar date. Please enter a valid DD/MM/YYYY date.',
    });
  };

  // Sync internal display whenever external prop value or explicit resetSignal changes
  useEffect(() => {
    const nextDisplay = getDisplayValue(value);
    setTextValue(nextDisplay);
    notifyValidity(nextDisplay);
  }, [value, resetSignal]);

  // Convert an ISO min/max to valid native date input format
  const getNativeDateLimit = (limit?: string): string | undefined => {
    if (!limit) return undefined;
    return parseDateToISO(limit) || undefined;
  };

  const emitChange = (isoValue: string) => {
    if (onChange) {
      onChange({
        target: {
          value: isoValue,
          name: name || '',
        },
      });
    }
  };

  // Handle typing and pasting in the text field (DD/MM/YYYY format)
  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputRaw = e.target.value;
    const trimmedInput = inputRaw.trim();

    // Support pasting ISO 'YYYY-MM-DD' or 'DD-MM-YYYY' cleanly
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(trimmedInput)) {
      const converted = formatDate(trimmedInput, '');
      const iso = isValidDDMMYYYY(converted) ? parseDateToISO(converted) : '';
      if (iso) {
        setTextValue(converted);
        emitChange(iso);
        notifyValidity(converted);
        return;
      }
    }

    // Normalize dashes to slashes when pasting DD-MM-YYYY
    let raw = /^\d{1,2}-\d{1,2}-\d{4}$/.test(trimmedInput)
      ? trimmedInput.replace(/-/g, '/')
      : inputRaw;

    // Filter to allowed characters: digits and slashes
    raw = raw.replace(/[^\d\/]/g, '');

    // Auto-formatting helper for digits typed sequentially
    const digitsOnly = raw.replace(/\D/g, '');
    let formatted = raw;

    // If user is typing digits without manually typing slashes
    if (!raw.includes('/') && digitsOnly.length > 2) {
      if (digitsOnly.length <= 4) {
        formatted = `${digitsOnly.slice(0, 2)}/${digitsOnly.slice(2)}`;
      } else {
        formatted = `${digitsOnly.slice(0, 2)}/${digitsOnly.slice(2, 4)}/${digitsOnly.slice(4, 8)}`;
      }
    } else {
      formatted = raw.slice(0, 10);
    }

    setTextValue(formatted);

    if (formatted === '') {
      emitChange('');
      notifyValidity('');
      return;
    }

    // If exactly 10 characters and matches valid DD/MM/YYYY, emit ISO
    if (formatted.length === 10 && isValidDDMMYYYY(formatted)) {
      const iso = parseDateToISO(formatted);
      if (iso) {
        emitChange(iso);
        notifyValidity(formatted);
        return;
      }
    }

    // Invalid or incomplete manual entry: notify parent and avoid keeping stale valid ISO when preserveInvalidInput is enabled
    if (preserveInvalidInput) {
      emitChange('');
    }
    notifyValidity(formatted);
  };

  const handleBlur = () => {
    if (!textValue) {
      emitChange('');
      notifyValidity('');
      return;
    }
    // If complete and valid DD/MM/YYYY, ensure ISO is emitted
    if (isValidDDMMYYYY(textValue)) {
      const iso = parseDateToISO(textValue);
      emitChange(iso);
      notifyValidity(textValue);
    } else if (textValue.trim().length > 0) {
      if (preserveInvalidInput) {
        emitChange('');
        notifyValidity(textValue);
      } else {
        // Legacy fallback: reset back to prop value display
        const fallbackDisplay = getDisplayValue(value);
        setTextValue(fallbackDisplay);
        notifyValidity(fallbackDisplay);
      }
    }
  };

  // Handle calendar picker selection
  const handleCalendarPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const pickedISO = e.target.value; // 'YYYY-MM-DD'
    if (pickedISO) {
      const formatted = formatDate(pickedISO, '');
      setTextValue(formatted);
      emitChange(pickedISO);
      notifyValidity(formatted);
    } else {
      setTextValue('');
      emitChange('');
      notifyValidity('');
    }
  };

  const openCalendar = () => {
    if (disabled) return;
    if (hiddenDateInputRef.current) {
      if (typeof hiddenDateInputRef.current.showPicker === 'function') {
        try {
          hiddenDateInputRef.current.showPicker();
          return;
        } catch {
          // Fallback to focus/click
        }
      }
      hiddenDateInputRef.current.focus();
      hiddenDateInputRef.current.click();
    }
  };

  // Convert current value to ISO for the hidden native picker
  const currentIso = parseDateToISO(value) || '';

  return (
    <div className="relative flex items-center w-full min-h-[38px]">
      <input
        type="text"
        id={id}
        name={name}
        value={textValue}
        onChange={handleTextChange}
        onBlur={handleBlur}
        placeholder={placeholder}
        title={title || 'Format: DD/MM/YYYY'}
        required={required}
        disabled={disabled}
        maxLength={10}
        autoComplete="off"
        className={`w-full font-medium tracking-wide ${className}`}
        style={{ paddingRight: '36px' }}
      />

      {/* Calendar Icon Button — Perfectly Vertically Centered */}
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        onClick={openCalendar}
        title="Open Calendar Picker"
        className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 hover:text-slate-600 focus:outline-none disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors shrink-0 border-0 bg-transparent p-0 w-4 h-4 z-10 leading-none"
      >
        <Calendar className="w-4 h-4 shrink-0 block" />
      </button>

      {/* Hidden native date picker used for reliable cross-browser date selection popup */}
      <input
        type="date"
        ref={hiddenDateInputRef}
        value={currentIso}
        min={getNativeDateLimit(min)}
        max={getNativeDateLimit(max)}
        onChange={handleCalendarPick}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only absolute pointer-events-none opacity-0"
      />
    </div>
  );
};
