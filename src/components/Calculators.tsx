import React, { useState, useEffect, useRef } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { Employee } from '../types';
import { formatDate } from '../utils/dateUtils';
import { filterByActiveFarmScope } from '../utils/permissionUtils';
import { queryByActiveFarmScope } from '../utils/farmQueryUtils';
import { DateInput } from './common/DateInput';
import { Calculator, Calendar, Clock, UserCheck, ChevronDown, X, Check } from 'lucide-react';

// Helper to get local today date avoiding timezone shift
const getLocalTodayDateStr = (): string => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Default dates for New Employee Leave Quota Calculator:
// From Date: 1 October of the current Financial Year (runs July to June)
// To Date: 30 June of the following year (end of FY period)
const getDefaultQuotaCalculatorDates = (): { fromDate: string; toDate: string } => {
  const d = new Date();
  const year = d.getFullYear();
  const month = d.getMonth() + 1; // 1-12
  // Financial Year in K&N GP Poultry runs 1 July (year) to 30 June (year + 1)
  const fyStartYear = month >= 7 ? year : year - 1;
  const fromDate = `${fyStartYear}-10-01`;
  const toDate = `${fyStartYear + 1}-06-30`;
  return { fromDate, toDate };
};

export const Calculators: React.FC = () => {
  const { userProfile, selectedFarmId, farmContextVersion } = useAuth();

  // Exactly 2 Calculators per Requirement 22:
  // 1. Service Calculator (Search Employee ID, joining date from record, as-of date past/today/future -> Y/M/D)
  // 2. New Employee Leave Quota Calculator (NOT connected to DB; Joining Date + To Date -> AL = Days × 26 / 365, CL = Days × 10 / 365, SL = Days × 8 / 365 unrounded decimal values)

  const [activeCalc, setActiveCalc] = useState<'service' | 'quota'>('service');

  // Service Calculator State
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedEmp, setSelectedEmp] = useState<Employee | null>(null);
  const [serviceAsOfDate, setServiceAsOfDate] = useState(getLocalTodayDateStr);
  const [serviceResult, setServiceResult] = useState<{ years: number; months: number; days: number } | null>(null);

  // Searchable Employee Dropdown State for Service Calculator
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [employeeSearchTerm, setEmployeeSearchTerm] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filter employees in real time by name or employee ID
  const filteredEmployees = employees.filter((e) => {
    const term = employeeSearchTerm.trim().toLowerCase();
    if (!term) return true;
    const nameMatch = (e.employeeName || '').toLowerCase().includes(term);
    const idMatch = (e.employeeId || '').toLowerCase().includes(term);
    return nameMatch || idMatch;
  });

  const handleSelectEmployee = (emp: Employee | null) => {
    if (emp) {
      setSelectedEmpId(emp.employeeId);
      setSelectedEmp(emp);
    } else {
      setSelectedEmpId('');
      setSelectedEmp(null);
    }
    setServiceResult(null);
    setIsDropdownOpen(false);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setIsDropdownOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredEmployees.length > 0) {
        handleSelectEmployee(filteredEmployees[0]);
      }
    }
  };

  // New Employee Leave Quota Calculator State (Defaults: 1 Oct of current FY -> 30 Jun of following year)
  const [quotaJoiningDate, setQuotaJoiningDate] = useState(() => getDefaultQuotaCalculatorDates().fromDate);
  const [quotaToDate, setQuotaToDate] = useState(() => getDefaultQuotaCalculatorDates().toDate);
  const [calculatedQuotas, setCalculatedQuotas] = useState<{
    days: number;
    al: number;
    cl: number;
    sl: number;
  } | null>(null);

  useEffect(() => {
    setSelectedEmpId('');
    setSelectedEmp(null);
    setServiceResult(null);
    setEmployeeSearchTerm('');
    if (!userProfile) {
      setEmployees([]);
      return;
    }
    queryByActiveFarmScope<Employee>('Employees', 'farm', userProfile, selectedFarmId)
      .then((list) => {
        setEmployees(filterByActiveFarmScope(list, userProfile, selectedFarmId, (e) => e.farm));
      })
      .catch(() => {
        setEmployees([]);
      });
  }, [userProfile, selectedFarmId, farmContextVersion]);

  // Service Calculation Handler
  const handleCalculateService = () => {
    if (!selectedEmp || !serviceAsOfDate) return;

    const start = new Date(selectedEmp.joiningDate);
    const end = new Date(serviceAsOfDate);

    if (end < start) {
      setServiceResult({ years: 0, months: 0, days: 0 });
      return;
    }

    let years = end.getFullYear() - start.getFullYear();
    let months = end.getMonth() - start.getMonth();
    let days = end.getDate() - start.getDate();

    if (days < 0) {
      months -= 1;
      const prevMonth = new Date(end.getFullYear(), end.getMonth(), 0);
      days += prevMonth.getDate();
    }
    if (months < 0) {
      years -= 1;
      months += 12;
    }

    setServiceResult({ years, months, days });
  };

  // Quota Calculator Handler
  // Inputs: Joining Date, To Date (both dates inclusive).
  // AL = Days × 26 / 365
  // CL = Days × 10 / 365
  // SL = Days × 8 / 365
  // Use unrounded decimal values.
  const handleCalculateQuota = () => {
    if (!quotaJoiningDate || !quotaToDate) return;

    const start = new Date(quotaJoiningDate);
    const end = new Date(quotaToDate);

    if (end < start) {
      setCalculatedQuotas(null);
      return;
    }

    // Both dates inclusive: diff in days + 1
    const diffTime = end.getTime() - start.getTime();
    const days = Math.floor(diffTime / (1000 * 3600 * 24)) + 1;

    const al = (days * 26) / 365;
    const cl = (days * 10) / 365;
    const sl = (days * 8) / 365;

    setCalculatedQuotas({ days, al, cl, sl });
  };

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Calculator className="w-5 h-5 text-blue-600" />
            Official Calculators
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Utility calculators for Service Tenures and Pro-rated Leave Quota determinations.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveCalc('service')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
              activeCalc === 'service'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            1. Service Calculator
          </button>
          <button
            onClick={() => setActiveCalc('quota')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
              activeCalc === 'quota'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            2. New Employee Quota Calculator
          </button>
        </div>
      </div>

      {/* CALCULATOR 1: SERVICE CALCULATOR */}
      {activeCalc === 'service' && (
        <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-sm">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-blue-600" />
              Service Calculator
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Computes exact service tenure (Years, Months, Days). Does not modify the database.
            </p>
          </div>

          <div className="space-y-4">
            {/* Searchable / Filterable Employee Dropdown */}
            <div className="relative" ref={dropdownRef}>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Select Employee
              </label>

              {/* Dropdown trigger button showing selected employee */}
              <button
                type="button"
                onClick={() => {
                  const nextState = !isDropdownOpen;
                  setIsDropdownOpen(nextState);
                  if (nextState) {
                    setTimeout(() => searchInputRef.current?.focus(), 50);
                  }
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-left flex items-center justify-between focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition cursor-pointer hover:border-slate-400"
              >
                <span className={selectedEmp ? 'font-medium text-slate-900 truncate' : 'text-slate-500'}>
                  {selectedEmp
                    ? `${selectedEmp.employeeId} - ${selectedEmp.employeeName} (${selectedEmp.farm})`
                    : '-- Choose Employee --'}
                </span>
                <div className="flex items-center gap-1.5 ml-2 shrink-0">
                  {selectedEmp && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectEmployee(null);
                        setEmployeeSearchTerm('');
                      }}
                      className="p-0.5 hover:bg-slate-200 text-slate-400 hover:text-slate-600 rounded transition cursor-pointer"
                      title="Clear selection"
                    >
                      <X className="w-3.5 h-3.5" />
                    </span>
                  )}
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 transition-transform ${
                      isDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </div>
              </button>

              {/* Integrated Search Box and Filtered Results Dropdown */}
              {isDropdownOpen && (
                <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden animate-fadeIn">
                  {/* Real-time Search Input inside Dropdown */}
                  <div className="p-2 border-b border-slate-100 bg-slate-50/80">
                    <div className="relative flex items-center">
                      <input
                        ref={searchInputRef}
                        type="text"
                        data-search-box="true"
                        value={employeeSearchTerm}
                        onChange={(e) => setEmployeeSearchTerm(e.target.value)}
                        onKeyDown={handleSearchKeyDown}
                        placeholder="Search employee name or ID (e.g. Muh)..."
                        className="w-full pl-3 pr-7 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                      />
                      {employeeSearchTerm && (
                        <button
                          type="button"
                          onClick={() => {
                            setEmployeeSearchTerm('');
                            searchInputRef.current?.focus();
                          }}
                          className="absolute right-2 text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
                          title="Clear search"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {employeeSearchTerm && (
                      <div className="mt-1 px-1 text-[11px] text-slate-500 flex justify-between">
                        <span>Matching "{employeeSearchTerm}":</span>
                        <span className="font-semibold text-blue-600">{filteredEmployees.length} found</span>
                      </div>
                    )}
                  </div>

                  {/* Filterable Employee List */}
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                    <button
                      type="button"
                      onClick={() => handleSelectEmployee(null)}
                      className="w-full px-3 py-2 text-left text-xs text-slate-500 hover:bg-slate-50 transition cursor-pointer"
                    >
                      -- Choose Employee --
                    </button>

                    {filteredEmployees.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-slate-400">
                        No employees found matching "{employeeSearchTerm}"
                      </div>
                    ) : (
                      filteredEmployees.map((e) => {
                        const isSelected = e.employeeId === selectedEmpId;
                        return (
                          <button
                            key={e.employeeId}
                            type="button"
                            onClick={() => handleSelectEmployee(e)}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between hover:bg-blue-50 transition cursor-pointer ${
                              isSelected ? 'bg-blue-50/80 font-semibold text-blue-900' : 'text-slate-800'
                            }`}
                          >
                            <div className="truncate pr-2">
                              <span className="font-mono text-blue-600 font-semibold mr-1.5">
                                {e.employeeId}
                              </span>
                              <span className="text-slate-400 mr-1.5">-</span>
                              <span>{e.employeeName}</span>
                              <span className="text-slate-400 ml-1.5 font-normal">
                                ({e.farm})
                              </span>
                            </div>
                            {isSelected && (
                              <Check className="w-4 h-4 text-blue-600 shrink-0" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {selectedEmp && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs flex justify-between">
                <div>
                  <span className="text-slate-500">Joining Date: </span>
                  <span className="font-semibold text-slate-900">{formatDate(selectedEmp.joiningDate)}</span>
                </div>
                <div>
                  <span className="text-slate-500">Designation: </span>
                  <span className="text-slate-700 font-medium">{selectedEmp.designation}</span>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Service As Of Date (Past / Today / Future)
              </label>
              <DateInput
                value={serviceAsOfDate}
                onChange={(e) => setServiceAsOfDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <button
              onClick={handleCalculateService}
              disabled={!selectedEmp}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
            >
              Calculate Service Tenure
            </button>

            {serviceResult && (
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-2">
                <span className="text-xs text-slate-500 uppercase tracking-wider block font-semibold">
                  Computed Service Length
                </span>
                <div className="flex items-center justify-center gap-6">
                  <div className="text-center">
                    <span className="text-3xl font-mono font-bold text-slate-900">{serviceResult.years}</span>
                    <span className="text-xs text-slate-500 block font-medium">Years</span>
                  </div>
                  <span className="text-2xl text-slate-300">:</span>
                  <div className="text-center">
                    <span className="text-3xl font-mono font-bold text-blue-600">{serviceResult.months}</span>
                    <span className="text-xs text-slate-500 block font-medium">Months</span>
                  </div>
                  <span className="text-2xl text-slate-300">:</span>
                  <div className="text-center">
                    <span className="text-3xl font-mono font-bold text-emerald-600">{serviceResult.days}</span>
                    <span className="text-xs text-slate-500 block font-medium">Days</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CALCULATOR 2: NEW EMPLOYEE LEAVE QUOTA CALCULATOR */}
      {activeCalc === 'quota' && (
        <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-sm">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-600" />
              New Employee Leave Quota Calculator
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Independent calculation tool. Computes unrounded pro-rated entitlements for AL, CL, and SL based on calendar tenure.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Joining Date (Inclusive)
              </label>
              <DateInput
                value={quotaJoiningDate}
                onChange={(e) => setQuotaJoiningDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                To Date (Inclusive, e.g. FY End Jun 30)
              </label>
              <DateInput
                value={quotaToDate}
                onChange={(e) => setQuotaToDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>
          </div>

          <button
            onClick={handleCalculateQuota}
            className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm transition cursor-pointer"
          >
            Compute Pro-rated Leave Quotas
          </button>

          {calculatedQuotas && (
            <div className="space-y-4 pt-4 border-t border-slate-200">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-center text-slate-700">
                Total Calendar Days in Period: <strong className="text-slate-900 font-mono font-bold">{calculatedQuotas.days} Days</strong>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-1">
                  <span className="text-xs text-slate-600 block font-semibold">Annual Leave (AL)</span>
                  <span className="text-2xl font-mono font-bold text-blue-600">
                    {calculatedQuotas.al.toFixed(4)}
                  </span>
                  <span className="text-[10px] text-slate-500 block">Days × 26 / 365</span>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-1">
                  <span className="text-xs text-slate-600 block font-semibold">Casual Leave (CL)</span>
                  <span className="text-2xl font-mono font-bold text-amber-600">
                    {calculatedQuotas.cl.toFixed(4)}
                  </span>
                  <span className="text-[10px] text-slate-500 block">Days × 10 / 365</span>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-center space-y-1">
                  <span className="text-xs text-slate-600 block font-semibold">Sick Leave (SL)</span>
                  <span className="text-2xl font-mono font-bold text-emerald-600">
                    {calculatedQuotas.sl.toFixed(4)}
                  </span>
                  <span className="text-[10px] text-slate-500 block">Days × 8 / 365</span>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 text-center italic">
                Values presented as exact unrounded decimals per Master Blueprint. Not saved to database.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
