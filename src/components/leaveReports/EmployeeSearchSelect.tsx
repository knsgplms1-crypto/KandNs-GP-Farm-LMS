import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Employee, Farm } from '../../types';
import { User, X, Check, Building2, Briefcase, Calendar, RotateCcw, AlertCircle } from 'lucide-react';
import { calculateTotalService } from '../../utils/serviceCalculator';

interface EmployeeSearchSelectProps {
  employees: Employee[];
  selectedEmployee: Employee | null;
  onSelectEmployee: (employee: Employee | null) => void;
  isPM: boolean;
  userFarmId: string;
  placeholder?: string;
  reportName?: string;
}

export const EmployeeSearchSelect: React.FC<EmployeeSearchSelectProps> = ({
  employees,
  selectedEmployee,
  onSelectEmployee,
  isPM,
  userFarmId,
  placeholder = 'Search by Employee Name or Employee ID (e.g. "Ali", "EMP-102")...',
  reportName = 'Report',
}) => {
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Scope employees by farm permissions if not PM
  const scopedEmployees = useMemo(() => {
    if (!isPM && userFarmId) {
      return employees.filter((e) => e.farm === userFarmId);
    }
    return employees;
  }, [employees, isPM, userFarmId]);

  // Filter matching employees based on search query
  const matchingEmployees = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return [];

    return scopedEmployees
      .filter((emp) => {
        const idMatch = (emp.employeeId || '').toLowerCase().includes(term);
        const nameMatch = (emp.employeeName || '').toLowerCase().includes(term);
        return idMatch || nameMatch;
      })
      .slice(0, 15); // Show top 15 matches for quick selection
  }, [scopedEmployees, searchTerm]);

  // Handle direct exact match on pressing Enter or input change
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const term = searchTerm.trim().toLowerCase();
      if (!term) return;

      // Check exact match first
      const exactMatch = scopedEmployees.find(
        (emp) => emp.employeeId?.toLowerCase() === term || emp.employeeName?.toLowerCase() === term
      );

      if (exactMatch) {
        handleSelect(exactMatch);
        return;
      }

      // If only one matching employee in list, select it
      if (matchingEmployees.length === 1) {
        handleSelect(matchingEmployees[0]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const handleSelect = (emp: Employee) => {
    onSelectEmployee(emp);
    setSearchTerm('');
    setIsOpen(false);
  };

  const handleClear = () => {
    onSelectEmployee(null);
    setSearchTerm('');
    setIsOpen(false);
    setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
  };

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div className="space-y-4" ref={containerRef}>
      {/* If Employee is Selected -> Show Rich Selected Card with Clear/Change Button */}
      {selectedEmployee ? (
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-blue-950 text-white rounded-2xl p-5 shadow-sm border border-slate-700/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-blue-600 border border-blue-400/30 flex items-center justify-center text-white font-extrabold text-base shadow-sm">
                {(selectedEmployee.employeeName || 'EM').slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs uppercase tracking-wider font-semibold text-blue-300">
                    Selected Employee
                  </span>
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-900/80 text-blue-200 border border-blue-700">
                    {selectedEmployee.employeeId}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      (selectedEmployee.employeeStatus || selectedEmployee.employmentStatus) === 'Inactive'
                        ? 'bg-rose-950 text-rose-300 border-rose-700'
                        : 'bg-emerald-950 text-emerald-300 border-emerald-700'
                    }`}
                  >
                    {selectedEmployee.employeeStatus || selectedEmployee.employmentStatus || 'Active'}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      (selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string)) === 'On Leave'
                        ? 'bg-amber-950 text-amber-300 border-amber-700'
                        : (selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string)) === 'Overdue'
                        ? 'bg-rose-950 text-rose-300 border-rose-700'
                        : 'bg-emerald-950 text-emerald-300 border-emerald-700'
                    }`}
                  >
                    {selectedEmployee.dutyStatus || (selectedEmployee.employeeStatus as string) || 'Present / On Duty'}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-white tracking-tight mt-0.5">
                  {selectedEmployee.employeeName}
                </h3>
              </div>
            </div>

            <button
              type="button"
              onClick={handleClear}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-xs font-semibold rounded-xl border border-slate-600 transition shadow-sm cursor-pointer self-start sm:self-center"
            >
              <RotateCcw className="w-3.5 h-3.5 text-blue-400" />
              <span>Change Employee</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3.5 mt-3.5 border-t border-slate-700/60 text-xs">
            <div>
              <span className="text-slate-400 text-[11px] block">Farm / Unit</span>
              <span className="font-semibold text-slate-200 flex items-center gap-1 mt-0.5">
                <Building2 className="w-3.5 h-3.5 text-blue-400" />
                {selectedEmployee.farm || '—'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 text-[11px] block">Designation</span>
              <span className="font-semibold text-slate-200 flex items-center gap-1 mt-0.5">
                <Briefcase className="w-3.5 h-3.5 text-blue-400" />
                {selectedEmployee.designation || '—'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 text-[11px] block">Joining Date</span>
              <span className="font-mono text-slate-200 flex items-center gap-1 mt-0.5">
                <Calendar className="w-3.5 h-3.5 text-blue-400" />
                {selectedEmployee.joiningDate || '—'}
              </span>
            </div>
            <div>
              <span className="text-slate-400 text-[11px] block">Total Service</span>
              <span className="font-semibold text-emerald-400 mt-0.5 block">
                {selectedEmployee.joiningDate ? calculateTotalService(selectedEmployee.joiningDate) : '—'}
              </span>
            </div>
          </div>
        </div>
      ) : (
        /* If No Employee Selected -> Show Employee Search Box */
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <User className="w-4 h-4 text-blue-600" />
                <span>Search and Select Employee <span className="text-rose-500">*</span></span>
              </label>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Type an Employee Name or Employee ID to locate matching employee records.
              </p>
            </div>
            <div className="text-[11px] text-slate-500">
              Scope: <span className="font-semibold text-slate-800">{isPM ? 'All Farms' : userFarmId || 'Assigned Farm'}</span> ({scopedEmployees.length} active employees)
            </div>
          </div>

          <div className="relative">
            <div className="relative flex items-center">
              <input
                ref={inputRef}
                type="text"
                data-search-box="true"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setIsOpen(true);
                }}
                onFocus={() => setIsOpen(true)}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                className="w-full pl-3 pr-10 py-2 bg-slate-50 hover:bg-white focus:bg-white border border-slate-300 focus:border-blue-500 rounded-xl text-xs text-slate-900 font-medium placeholder-slate-400 shadow-inner transition focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setIsOpen(false);
                    inputRef.current?.focus();
                  }}
                  className="absolute right-3 p-1 text-slate-400 hover:text-slate-600 rounded-lg"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Dropdown Results */}
            {isOpen && searchTerm.trim().length > 0 && (
              <div className="absolute z-30 left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl max-h-72 overflow-y-auto divide-y divide-slate-100">
                {matchingEmployees.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    <AlertCircle className="w-4 h-4 text-amber-500 mx-auto mb-1.5" />
                    No employees match &ldquo;<strong className="text-slate-800">{searchTerm}</strong>&rdquo; in {isPM ? 'any farm' : userFarmId}.
                  </div>
                ) : (
                  <div>
                    <div className="px-3 py-1.5 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 flex justify-between items-center">
                      <span>Matching Employees ({matchingEmployees.length})</span>
                      <span>Click to select ONE</span>
                    </div>
                    {matchingEmployees.map((emp) => (
                      <button
                        key={emp.employeeId}
                        type="button"
                        onClick={() => handleSelect(emp)}
                        className="w-full text-left px-3.5 py-2.5 hover:bg-blue-50/80 transition flex items-center justify-between gap-3 group cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-700 group-hover:bg-blue-600 group-hover:text-white flex items-center justify-center font-bold text-xs shrink-0 transition">
                            {(emp.employeeName || 'EM').slice(0, 2).toUpperCase()}
                          </div>
                          <div className="truncate">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-900 group-hover:text-blue-700">
                                {emp.employeeName}
                              </span>
                              <span className="font-mono text-[11px] font-bold px-1.5 py-0.2 rounded bg-slate-100 group-hover:bg-blue-100 text-blue-700 border border-slate-200">
                                {emp.employeeId}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                              {emp.farm} · {emp.designation} {emp.joiningDate ? `· Joined ${emp.joiningDate}` : ''}
                            </p>
                          </div>
                        </div>

                        <span className="shrink-0 text-[11px] font-semibold text-blue-600 opacity-0 group-hover:opacity-100 transition flex items-center gap-1">
                          <span>Select</span>
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
