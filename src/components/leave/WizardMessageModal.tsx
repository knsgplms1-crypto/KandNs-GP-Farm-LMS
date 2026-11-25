import React, { useEffect } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Info,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import { formatDate } from '../../utils/dateUtils';

export type WizardModalCategory = 'error' | 'warning' | 'success' | 'info';

export interface WizardModalRecordItem {
  leaveId: string;
  leaveStartDate: string;
  leaveEndDate?: string;
  expectedReturnDate: string;
  status: string;
}

export interface WizardModalMetaItem {
  label: string;
  value: string;
}

export interface WizardModalAction {
  label: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'warning';
  onClick?: () => void | Promise<void>;
}

export interface WizardMessageModalData {
  category: WizardModalCategory;
  title: string;
  message: string;
  iconType?: 'default' | 'forfeit' | 'unforfeit';
  employeeSummary?: {
    employeeName: string;
    employeeId: string;
    farm?: string;
  };
  records?: WizardModalRecordItem[];
  metaCard?: {
    heading: string;
    title: string;
    details: WizardModalMetaItem[];
  };
  primaryAction?: WizardModalAction;
  secondaryAction?: WizardModalAction;
  busy?: boolean;
  busyLabel?: string;
}

interface WizardMessageModalProps {
  modal: WizardMessageModalData | null;
  onClose: () => void;
}

const CATEGORY_STYLES: Record<
  WizardModalCategory,
  {
    badgeLabel: string;
    badgeClass: string;
    cardBorder: string;
    iconWrapper: string;
    titleColor: string;
    messageColor: string;
    summaryBox: string;
    recordsBorder: string;
    defaultPrimaryVariant: 'danger' | 'warning' | 'success' | 'primary';
  }
> = {
  error: {
    badgeLabel: 'Error',
    badgeClass: 'bg-rose-100 text-rose-800 border border-rose-300',
    cardBorder: 'border-rose-300',
    iconWrapper: 'bg-rose-100 border border-rose-300 text-rose-600',
    titleColor: 'text-rose-950',
    messageColor: 'text-slate-700',
    summaryBox: 'bg-rose-50/80 border border-rose-200 text-rose-900',
    recordsBorder: 'border-rose-200',
    defaultPrimaryVariant: 'danger',
  },
  warning: {
    badgeLabel: 'Warning',
    badgeClass: 'bg-amber-100 text-amber-900 border border-amber-300',
    cardBorder: 'border-amber-300',
    iconWrapper: 'bg-amber-100 border border-amber-300 text-amber-700',
    titleColor: 'text-amber-950',
    messageColor: 'text-slate-700',
    summaryBox: 'bg-amber-50/80 border border-amber-200 text-amber-950',
    recordsBorder: 'border-amber-200',
    defaultPrimaryVariant: 'warning',
  },
  success: {
    badgeLabel: 'Success',
    badgeClass: 'bg-emerald-100 text-emerald-800 border border-emerald-300',
    cardBorder: 'border-emerald-300',
    iconWrapper: 'bg-emerald-100 border border-emerald-300 text-emerald-700',
    titleColor: 'text-emerald-950',
    messageColor: 'text-slate-700',
    summaryBox: 'bg-emerald-50/80 border border-emerald-200 text-emerald-950',
    recordsBorder: 'border-emerald-200',
    defaultPrimaryVariant: 'success',
  },
  info: {
    badgeLabel: 'Information',
    badgeClass: 'bg-blue-100 text-blue-800 border border-blue-300',
    cardBorder: 'border-blue-300',
    iconWrapper: 'bg-blue-100 border border-blue-300 text-blue-600',
    titleColor: 'text-blue-950',
    messageColor: 'text-slate-700',
    summaryBox: 'bg-blue-50/80 border border-blue-200 text-blue-950',
    recordsBorder: 'border-blue-200',
    defaultPrimaryVariant: 'primary',
  },
};

const getButtonClass = (variant: WizardModalAction['variant']) => {
  switch (variant) {
    case 'danger':
      return 'px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5';
    case 'warning':
      return 'px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5';
    case 'success':
      return 'px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5';
    case 'secondary':
      return 'px-5 py-2.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5';
    case 'primary':
    default:
      return 'px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5';
  }
};

export const WizardMessageModal: React.FC<WizardMessageModalProps> = ({ modal, onClose }) => {
  useEffect(() => {
    if (!modal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [modal]);

  if (!modal) return null;

  const theme = CATEGORY_STYLES[modal.category];
  const hasRecords = Boolean(modal.records && modal.records.length > 0);
  const isBusy = Boolean(modal.busy);

  const renderIcon = () => {
    if (modal.iconType === 'forfeit') {
      return <Ban className="w-6 h-6" />;
    }
    if (modal.iconType === 'unforfeit') {
      return <RotateCcw className="w-6 h-6" />;
    }
    switch (modal.category) {
      case 'success':
        return <CheckCircle2 className="w-6 h-6" />;
      case 'warning':
        return <AlertTriangle className="w-6 h-6" />;
      case 'error':
        return <XCircle className="w-6 h-6" />;
      case 'info':
      default:
        return <Info className="w-6 h-6" />;
    }
  };

  const primaryLabel = isBusy && modal.busyLabel ? modal.busyLabel : modal.primaryAction?.label || 'OK';
  const primaryVariant = modal.primaryAction?.variant || theme.defaultPrimaryVariant;

  const handlePrimary = () => {
    if (isBusy) return;
    if (modal.primaryAction?.onClick) {
      modal.primaryAction.onClick();
    } else {
      onClose();
    }
  };

  const handleSecondary = () => {
    if (isBusy) return;
    if (modal.secondaryAction?.onClick) {
      modal.secondaryAction.onClick();
    } else {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wizard-message-modal-title"
    >
      <div
        className={`bg-white rounded-2xl shadow-2xl border-2 ${theme.cardBorder} ${
          hasRecords ? 'max-w-2xl' : 'max-w-md'
        } w-full max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150 relative`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Scrollable Content Body */}
        <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
          {/* Header with Status Icon, Category Badge, Title & Close X */}
          <div className="flex items-start gap-3.5 pr-8">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-2xs ${theme.iconWrapper}`}
            >
              {renderIcon()}
            </div>
            <div className="flex-1 min-w-0">
              <div className="mb-1">
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${theme.badgeClass}`}
                >
                  {theme.badgeLabel}
                </span>
              </div>
              <h4
                id="wizard-message-modal-title"
                className={`text-base font-extrabold leading-snug ${theme.titleColor}`}
              >
                {modal.title}
              </h4>
              <p className={`text-xs mt-1.5 font-medium leading-relaxed break-words ${theme.messageColor}`}>
                {modal.message}
              </p>
            </div>
          </div>

          {/* Close 'X' Button */}
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer disabled:opacity-40"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>

          {/* Optional Employee Summary Strip */}
          {modal.employeeSummary && (
            <div
              className={`flex flex-wrap items-center gap-2 text-xs rounded-xl px-3 py-2 font-medium ${theme.summaryBox}`}
            >
              <span>
                Employee: <strong className="font-bold text-slate-900">{modal.employeeSummary.employeeName}</strong>
              </span>
              <span>•</span>
              <span>
                ID: <strong className="font-mono font-bold text-blue-700">{modal.employeeSummary.employeeId}</strong>
              </span>
              {modal.employeeSummary.farm && (
                <>
                  <span>•</span>
                  <span>
                    Farm: <strong className="font-bold text-slate-800">{modal.employeeSummary.farm}</strong>
                  </span>
                </>
              )}
            </div>
          )}

          {/* Optional Metadata Card (e.g., Forfeit / Unforfeit Confirmation Details) */}
          {modal.metaCard && (
            <div className={`p-3.5 rounded-2xl space-y-1.5 text-xs ${theme.summaryBox}`}>
              <div>
                <span className="text-[10px] uppercase font-bold block tracking-wider opacity-80">
                  {modal.metaCard.heading}
                </span>
                <span className="font-bold text-slate-900 text-sm">{modal.metaCard.title}</span>
              </div>
              {modal.metaCard.details.length > 0 && (
                <div className={`pt-1.5 border-t ${theme.recordsBorder} space-y-1 text-[11px] text-slate-600`}>
                  {modal.metaCard.details.map((d, idx) => (
                    <div key={`${d.label}-${idx}`} className="flex justify-between items-center gap-2">
                      <span>{d.label}:</span>
                      <strong className="font-mono text-slate-800">{d.value}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Optional Outstanding Records List (Pending Leave Closure) */}
          {hasRecords && modal.records && (
            <div className={`pt-3 border-t ${theme.recordsBorder} space-y-2`}>
              <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wider block">
                Outstanding Unclosed Leave Record{modal.records.length > 1 ? 's' : ''}:
              </span>
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {modal.records.map((r) => (
                  <div
                    key={r.leaveId}
                    className={`flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 border ${theme.recordsBorder} rounded-xl text-xs font-mono shadow-2xs`}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-md border border-blue-200">
                        {r.leaveId}
                      </span>
                      <span className="text-slate-700 font-sans text-xs">
                        Start Date: <strong className="font-mono text-slate-900">{formatDate(r.leaveStartDate)}</strong>
                      </span>
                      <span className="text-slate-700 font-sans text-xs">
                        End Date / Expected Return:{' '}
                        <strong className="font-mono text-slate-900">
                          {formatDate(r.leaveEndDate || r.expectedReturnDate)}
                        </strong>
                      </span>
                    </div>
                    <span
                      className={`font-sans text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                        r.status === 'Overdue'
                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                          : r.status === 'Active'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-blue-100 text-blue-800 border-blue-300'
                      }`}
                    >
                      {r.status} (Closure Pending)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-end gap-2.5 shrink-0">
          {modal.secondaryAction && (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleSecondary}
              className={getButtonClass(modal.secondaryAction.variant || 'secondary')}
            >
              <span>{modal.secondaryAction.label}</span>
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={handlePrimary}
            className={getButtonClass(primaryVariant)}
          >
            {modal.iconType === 'forfeit' && <Ban className="w-3.5 h-3.5" />}
            {modal.iconType === 'unforfeit' && <RotateCcw className="w-3.5 h-3.5" />}
            <span>{primaryLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
