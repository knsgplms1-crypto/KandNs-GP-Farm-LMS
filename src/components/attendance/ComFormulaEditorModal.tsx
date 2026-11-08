import React, { useState, useEffect } from 'react';
import {
  DEFAULT_COM_FORMULA,
  DISPLAY_VARIABLE_CHIPS,
  SUPPORTED_FUNCTIONS,
  validateComFormula,
} from '../../utils/comFormulaEngine';

interface ComFormulaEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentFormula: string;
  onSave: (newFormula: string) => Promise<void>;
  cardName?: string;
}

export const ComFormulaEditorModal: React.FC<ComFormulaEditorModalProps> = ({
  isOpen,
  onClose,
  currentFormula,
  onSave,
  cardName = 'COM',
}) => {
  const [formulaInput, setFormulaInput] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFormulaInput(currentFormula || DEFAULT_COM_FORMULA);
      setValidationError(null);
    }
  }, [isOpen, currentFormula]);

  if (!isOpen) return null;

  const handleInsertVariable = (varName: string) => {
    setFormulaInput((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return varName;
      return `${prev} ${varName}`;
    });
    setValidationError(null);
  };

  const handleResetDefault = () => {
    setFormulaInput(DEFAULT_COM_FORMULA);
    setValidationError(null);
  };

  const handleSave = async () => {
    const trimmed = formulaInput.trim();
    const validation = validateComFormula(trimmed);

    if (!validation.isValid) {
      setValidationError(validation.error || 'Invalid formula syntax.');
      return;
    }

    try {
      setIsSaving(true);
      setValidationError(null);
      await onSave(trimmed);
      onClose();
    } catch (err: any) {
      setValidationError(err?.message || 'Failed to save formula to database.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col my-8 transition-all">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-red-950 px-6 py-4 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-red-600/20 border border-red-500/30 flex items-center justify-center text-red-400 font-black text-sm">
              f(x)
            </div>
            <div>
              <h3 className="text-lg font-bold text-white leading-tight">COM Formula Editor</h3>
              <p className="text-xs text-slate-300">
                Configure dynamic Monthly Attendance Summary calculation logic
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isSaving}
            className="text-slate-400 hover:text-white hover:bg-slate-800/80 rounded-lg p-1.5 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5 overflow-y-auto max-h-[75vh]">
          {/* Metadata Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 text-xs text-slate-700">
            <div>
              <span className="font-semibold text-slate-500 block uppercase tracking-wider text-[10px]">
                Target Card Name
              </span>
              <span className="font-bold text-red-800 text-sm">{cardName}</span>
            </div>
            <div>
              <span className="font-semibold text-slate-500 block uppercase tracking-wider text-[10px]">
                Formula Status
              </span>
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                Active Engine Logic
              </span>
            </div>
          </div>

          {/* Current Saved Formula (Reference View) */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-600 block">
              Currently Saved Formula
            </label>
            <div className="p-3 bg-slate-100 rounded-xl border border-slate-200 font-mono text-xs text-slate-800 break-all select-all">
              {currentFormula || DEFAULT_COM_FORMULA}
            </div>
          </div>

          {/* Editable Multiline Formula Textarea */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block">
                Editable Formula Expression
              </label>
              <button
                type="button"
                onClick={handleResetDefault}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer"
              >
                Reset to Default
              </button>
            </div>
            <textarea
              rows={4}
              value={formulaInput}
              onChange={(e) => {
                setFormulaInput(e.target.value);
                setValidationError(null);
              }}
              placeholder="e.g. COM = IF((ROUNDDOWN((Days Worked+Absent)/7,0)-ROUNDDOWN((AL+CL+SL)/6,0)-Absent)<=0,0,...)"
              className="w-full p-3.5 rounded-xl border-2 border-slate-300 focus:border-red-600 focus:ring-2 focus:ring-red-500/20 font-mono text-xs text-slate-900 bg-white transition-all shadow-xs resize-y"
            />
          </div>

          {/* Variable Reference Insert Chips */}
          <div className="space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
              Click variable to insert into formula:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {DISPLAY_VARIABLE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => handleInsertVariable(chip)}
                  className="px-2.5 py-1 bg-slate-100 hover:bg-red-50 hover:text-red-700 border border-slate-200 hover:border-red-300 rounded-lg text-xs font-semibold text-slate-700 transition-colors cursor-pointer flex items-center gap-1"
                >
                  <span>+</span>
                  <span>{chip}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Function & Syntax Reference Helper */}
          <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl text-[11px] text-blue-900 space-y-1">
            <div className="font-bold flex items-center gap-1.5 text-blue-800">
              <svg className="w-4 h-4 text-blue-600 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
              </svg>
              Supported Engine Syntax
            </div>
            <p>
              <strong>Functions:</strong> {SUPPORTED_FUNCTIONS.join(', ')}
            </p>
            <p>
              <strong>Operators:</strong> <code className="bg-blue-100 px-1 rounded">+ - * / &lt;= &gt;= == != &lt; &gt; =</code>
            </p>
          </div>

          {/* Validation Error Message Box */}
          {validationError && (
            <div className="p-3.5 bg-red-50 border-2 border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2.5 animate-shake">
              <svg className="w-5 h-5 text-red-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <div>
                <span className="font-bold block">Formula Validation Error:</span>
                <span>{validationError}</span>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="bg-slate-50 border-t border-slate-200 px-6 py-4 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="px-5 py-2.5 rounded-xl bg-red-700 hover:bg-red-800 text-xs font-bold text-white shadow-md hover:shadow-lg transition-all cursor-pointer flex items-center gap-2 disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <svg className="w-4 h-4 animate-spin text-white" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <span>Validating &amp; Saving...</span>
              </>
            ) : (
              <span>Save Changes</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
