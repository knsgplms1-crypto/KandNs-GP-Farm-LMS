import React, { useState, useEffect, useRef } from 'react';
import { Calendar, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import {
  formatMonthYearDisplay,
  parseMonthYearToken,
  getCurrentMonthYearToken,
  MONTH_NAMES_SHORT,
} from '../../utils/dateUtils';

export interface MonthYearPickerProps {
  value: string; // Token in 'YYYY-MM' or 'MMM YYYY' format
  onChange: (value: string) => void;
  name?: string;
  id?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  minYear?: number;
  maxYear?: number;
  'data-testid'?: string;
}

export const MonthYearPicker: React.FC<MonthYearPickerProps> = ({
  value,
  onChange,
  name,
  id,
  placeholder = 'Select Month',
  className = '',
  disabled = false,
  minYear = 2020,
  maxYear = 2035,
  'data-testid': testId,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  // Normalized value (YYYY-MM)
  const normalizedValue = parseMonthYearToken(value) || getCurrentMonthYearToken();
  const displayValue = formatMonthYearDisplay(normalizedValue);

  // Internal year navigation for the popover
  const currentToken = getCurrentMonthYearToken();
  const [currYearStr, currMonthStr] = currentToken.split('-');
  const currentYearNum = parseInt(currYearStr, 10);
  const currentMonthNum = parseInt(currMonthStr, 10);

  const initialYear = normalizedValue ? parseInt(normalizedValue.split('-')[0], 10) : currentYearNum;
  const [viewYear, setViewYear] = useState<number>(initialYear || currentYearNum);

  // Sync viewYear when prop value changes
  useEffect(() => {
    if (normalizedValue) {
      const y = parseInt(normalizedValue.split('-')[0], 10);
      if (!isNaN(y)) {
        setViewYear(y);
      }
    }
  }, [normalizedValue]);

  // Handle clicking outside to close
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleSelectMonth = (monthIndex: number) => {
    const monthPadded = String(monthIndex + 1).padStart(2, '0');
    const selectedToken = `${viewYear}-${monthPadded}`;
    onChange(selectedToken);
    setIsOpen(false);
  };

  const handleSelectCurrentMonth = () => {
    const token = getCurrentMonthYearToken();
    setViewYear(currentYearNum);
    onChange(token);
    setIsOpen(false);
  };

  // Currently selected month (if viewYear matches)
  const selectedYear = normalizedValue ? parseInt(normalizedValue.split('-')[0], 10) : -1;
  const selectedMonth = normalizedValue ? parseInt(normalizedValue.split('-')[1], 10) : -1;

  // Generate list of selectable years for dropdown
  const yearOptions: number[] = [];
  for (let y = minYear; y <= maxYear; y++) {
    yearOptions.push(y);
  }

  return (
    <div ref={containerRef} className="relative inline-block w-full">
      {/* Trigger Button styled like input */}
      <button
        type="button"
        id={id}
        name={name}
        data-testid={testId}
        data-month-value={normalizedValue}
        data-month-display={displayValue}
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className={`w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 flex items-center justify-between gap-1.5 transition text-left cursor-pointer disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed ${className}`}
      >
        <div className="flex items-center gap-1.5 truncate">
          <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="font-semibold text-slate-800 truncate">
            {displayValue || placeholder}
          </span>
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {/* Floating Month & Year Selector Popover */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="Month and year picker"
          className="absolute top-full mt-1 left-0 z-50 w-64 bg-white border border-slate-200 rounded-2xl shadow-xl p-3 animate-in fade-in zoom-in-95 duration-100"
        >
          {/* Popover Header: Year navigation */}
          <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-slate-100">
            <button
              type="button"
              onClick={() => setViewYear((y) => Math.max(minYear, y - 1))}
              disabled={viewYear <= minYear}
              className="p-1 rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent transition cursor-pointer"
              title="Previous Year"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1">
              <select
                value={viewYear}
                onChange={(e) => setViewYear(parseInt(e.target.value, 10))}
                className="font-bold text-xs text-slate-800 bg-slate-50 hover:bg-slate-100 px-2 py-1 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setViewYear((y) => Math.min(maxYear, y + 1))}
              disabled={viewYear >= maxYear}
              className="p-1 rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:hover:bg-transparent transition cursor-pointer"
              title="Next Year"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* 12-Month Grid (4 columns x 3 rows) */}
          <div className="grid grid-cols-3 gap-1.5">
            {MONTH_NAMES_SHORT.map((mName, idx) => {
              const monthNum = idx + 1;
              const isSelected = selectedYear === viewYear && selectedMonth === monthNum;
              const isCurrent = currentYearNum === viewYear && currentMonthNum === monthNum;

              return (
                <button
                  key={mName}
                  type="button"
                  data-month-index={idx}
                  data-month-name={mName}
                  onClick={() => handleSelectMonth(idx)}
                  className={`py-2 px-1 rounded-xl text-xs font-semibold transition cursor-pointer relative ${
                    isSelected
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-blue-50 hover:text-blue-700'
                  } ${isCurrent && !isSelected ? 'ring-1 ring-blue-400 font-bold' : ''}`}
                >
                  <span>{mName}</span>
                  {isCurrent && !isSelected && (
                    <span className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-blue-600" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Quick Action: Current Month */}
          <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={handleSelectCurrentMonth}
              className="text-blue-600 hover:text-blue-700 font-semibold cursor-pointer"
            >
              This Month ({formatMonthYearDisplay(currentToken)})
            </button>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
