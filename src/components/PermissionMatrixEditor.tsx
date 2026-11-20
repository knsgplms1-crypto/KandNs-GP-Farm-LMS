import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  Search,
  Shield,
  Sliders,
} from 'lucide-react';
import { SystemRole, UserPermissionsMap } from '../types';
import {
  CANONICAL_MODULE_REGISTRY,
  SystemModuleDescriptor,
  buildCanonicalGeneralUserV3Permissions,
  summarizeV3Permissions,
} from '../utils/permissionUtils';
import {
  toggleModuleActionPermission,
  toggleModulePermission,
  toggleSubModuleActionPermission,
  toggleSubModulePermission,
} from '../services/userManagementService';

interface PermissionMatrixEditorProps {
  role: SystemRole;
  permissions: UserPermissionsMap;
  onChange: (nextPermissions: UserPermissionsMap) => void;
  locked?: boolean;
  lockReason?: string;
  assignedFarmCount?: number;
  title?: string;
  subtitle?: string;
  maxHeightClass?: string;
}

const CATEGORIES: Array<'ALL' | SystemModuleDescriptor['category']> = [
  'ALL',
  'Operations',
  'Administration',
  'System',
];

export const PermissionMatrixEditor: React.FC<PermissionMatrixEditorProps> = ({
  role,
  permissions,
  onChange,
  locked = false,
  lockReason,
  assignedFarmCount = 0,
  title = 'Module, Submodule & Action Permissions',
  subtitle = 'Configure granular module, submodule, and action-level access for this General User.',
  maxHeightClass = 'max-h-[420px]',
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | SystemModuleDescriptor['category']>('ALL');
  const [moduleSearch, setModuleSearch] = useState('');
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({});

  const summary = useMemo(
    () => summarizeV3Permissions(permissions, role),
    [permissions, role]
  );

  const visibleModules = useMemo(() => {
    const q = moduleSearch.trim().toLowerCase();
    return CANONICAL_MODULE_REGISTRY.filter((mod) => {
      if (categoryFilter !== 'ALL' && mod.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const inName = mod.displayName.toLowerCase().includes(q) || mod.description.toLowerCase().includes(q);
      const inSub = mod.subModules?.some(
        (s) => s.label.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q)
      );
      const inAct = mod.availableActions.some(
        (a) => a.label.toLowerCase().includes(q) || a.key.toLowerCase().includes(q)
      );
      return inName || inSub || inAct;
    });
  }, [categoryFilter, moduleSearch]);

  const toggleExpand = (moduleId: string) => {
    setExpandedModules((prev) => ({ ...prev, [moduleId]: !prev[moduleId] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    for (const m of CANONICAL_MODULE_REGISTRY) {
      if (m.moduleId !== 'user_management') {
        next[m.moduleId] = true;
      }
    }
    setExpandedModules(next);
  };

  const collapseAll = () => {
    setExpandedModules({});
  };

  if (role === 'Production Manager') {
    return (
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 space-y-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-emerald-950">Full Company-Wide Authorization Active</h4>
            <p className="text-xs text-emerald-800 mt-0.5 leading-relaxed">
              Production Managers hold unrestricted access across all {summary.totalModules} modules, all submodules, all actions, and every farm company-wide. Granular restrictions apply only to General User accounts.
            </p>
          </div>
        </div>
        {lockReason && (
          <div className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>{lockReason}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 md:p-5 space-y-4">
      {/* Header & Bulk Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-emerald-600" />
            <span>{title}</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        {!locked && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onChange(buildCanonicalGeneralUserV3Permissions('all_on'))}
              className="px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
            >
              Grant All Allowed
            </button>
            <button
              type="button"
              onClick={() => onChange(buildCanonicalGeneralUserV3Permissions('all_off'))}
              className="px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors"
            >
              Revoke All
            </button>
            <button
              type="button"
              onClick={expandAll}
              className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
            >
              Expand All
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors"
            >
              Collapse
            </button>
          </div>
        )}
      </div>

      {locked && lockReason && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium rounded-xl px-3.5 py-2.5 flex items-center gap-2">
          <Lock className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{lockReason}</span>
        </div>
      )}

      {/* Search & Category Filter */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={moduleSearch}
            onChange={(e) => setModuleSearch(e.target.value)}
            placeholder="Filter modules, submodules, or actions..."
            className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        <div className="flex items-center gap-1 overflow-x-auto">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                categoryFilter === cat
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {cat === 'ALL' ? 'All Categories' : cat}
            </button>
          ))}
        </div>
      </div>

      {/* Permission Matrix List */}
      <div className={`space-y-2.5 overflow-y-auto pr-1 ${maxHeightClass}`}>
        {visibleModules.map((mod) => {
          const isPmExclusive = mod.moduleId === 'user_management';
          const isModOn = !isPmExclusive && permissions.modules?.[mod.moduleId] === true;
          const isExpanded = Boolean(expandedModules[mod.moduleId]);

          // Count enabled actions in this module
          let totalModActions = 0;
          let enabledModActions = 0;
          if (!isPmExclusive) {
            if (mod.subModules && mod.subModules.length > 0) {
              for (const sub of mod.subModules) {
                for (const sAct of sub.actions) {
                  totalModActions++;
                  if (isModOn && permissions.subModules?.[mod.moduleId]?.[sub.key]?.[sAct] === true) {
                    enabledModActions++;
                  }
                }
              }
            } else {
              for (const act of mod.availableActions) {
                totalModActions++;
                if (isModOn && permissions.actions?.[mod.moduleId]?.[act.key] === true) {
                  enabledModActions++;
                }
              }
            }
          }

          return (
            <div
              key={mod.moduleId}
              className={`bg-white border rounded-xl p-3.5 shadow-sm transition-colors ${
                isPmExclusive
                  ? 'border-slate-200 bg-slate-50/70 opacity-75'
                  : isModOn
                  ? 'border-emerald-200'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start sm:items-center gap-3">
                  <input
                    type="checkbox"
                    checked={isModOn}
                    disabled={locked || isPmExclusive}
                    onChange={(e) => onChange(toggleModulePermission(permissions, mod.moduleId, e.target.checked))}
                    className="w-4 h-4 mt-0.5 sm:mt-0 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 disabled:opacity-50"
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 text-sm">{mod.displayName}</span>
                      <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                        {mod.category}
                      </span>
                      {isPmExclusive ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                          <Lock className="w-3 h-3" />
                          PM Exclusive
                        </span>
                      ) : (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                            enabledModActions > 0
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {enabledModActions}/{totalModActions} actions
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">{mod.description}</p>
                  </div>
                </div>

                {!isPmExclusive && (
                  <button
                    type="button"
                    onClick={() => toggleExpand(mod.moduleId)}
                    className="text-xs text-slate-600 hover:text-emerald-700 flex items-center gap-1 font-semibold px-2 py-1 rounded-lg hover:bg-slate-100"
                  >
                    <span>
                      {mod.subModules && mod.subModules.length > 0
                        ? `Submodules & Actions (${mod.subModules.length})`
                        : `Actions (${mod.availableActions.length})`}
                    </span>
                    {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                )}
              </div>

              {/* Expanded Submodules & Actions */}
              {!isPmExclusive && isExpanded && (
                <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5 pl-2 sm:pl-6">
                  {!locked && (
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500 font-medium">
                        {isModOn ? 'Configure individual permissions below:' : 'Enable any item below to activate this module:'}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onChange(toggleModulePermission(permissions, mod.moduleId, true))}
                          className="text-emerald-700 font-semibold hover:underline"
                        >
                          Select All
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() => onChange(toggleModulePermission(permissions, mod.moduleId, false))}
                          className="text-rose-600 font-semibold hover:underline"
                        >
                          Clear Module
                        </button>
                      </div>
                    </div>
                  )}

                  {mod.subModules && mod.subModules.length > 0 ? (
                    <div className="space-y-2">
                      {mod.subModules.map((sub) => {
                        const subActionMap = permissions.subModules?.[mod.moduleId]?.[sub.key] || {};
                        const enabledInSub = sub.actions.filter(
                          (aKey) => isModOn && subActionMap[aKey] === true
                        ).length;
                        const isSubAnyOn = enabledInSub > 0;

                        return (
                          <div
                            key={sub.key}
                            className={`p-3 rounded-xl border transition-colors ${
                              isSubAnyOn
                                ? 'bg-emerald-50/40 border-emerald-200'
                                : 'bg-slate-50 border-slate-200'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={isSubAnyOn}
                                  disabled={locked}
                                  onChange={(e) =>
                                    onChange(
                                      toggleSubModulePermission(
                                        permissions,
                                        mod.moduleId,
                                        sub.key,
                                        e.target.checked
                                      )
                                    )
                                  }
                                  className="w-3.5 h-3.5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 disabled:opacity-50"
                                />
                                <span className="text-xs font-bold text-slate-800">{sub.label}</span>
                              </label>
                              <span className="text-[11px] text-slate-500">
                                {enabledInSub}/{sub.actions.length} enabled
                              </span>
                            </div>
                            {sub.description && (
                              <p className="text-[11px] text-slate-500 mb-2 pl-5">{sub.description}</p>
                            )}
                            <div className="flex flex-wrap gap-1.5 pl-5">
                              {sub.actions.map((actKey) => {
                                const actMeta = mod.availableActions.find((a) => a.key === actKey);
                                const isActChecked = isModOn && subActionMap[actKey] === true;
                                return (
                                  <button
                                    key={actKey}
                                    type="button"
                                    disabled={locked}
                                    onClick={() =>
                                      onChange(
                                        toggleSubModuleActionPermission(
                                          permissions,
                                          mod.moduleId,
                                          sub.key,
                                          actKey,
                                          !isActChecked
                                        )
                                      )
                                    }
                                    title={actMeta?.description || actKey}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all disabled:opacity-60 ${
                                      isActChecked
                                        ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                                    }`}
                                  >
                                    {isActChecked && <Check className="w-3 h-3" />}
                                    <span>{actMeta?.label || actKey}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {mod.availableActions.map((act) => {
                        const isActChecked = isModOn && permissions.actions?.[mod.moduleId]?.[act.key] === true;
                        return (
                          <button
                            key={act.key}
                            type="button"
                            disabled={locked}
                            onClick={() =>
                              onChange(
                                toggleModuleActionPermission(
                                  permissions,
                                  mod.moduleId,
                                  act.key,
                                  !isActChecked
                                )
                              )
                            }
                            title={act.description}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all disabled:opacity-60 ${
                              isActChecked
                                ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                                : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {isActChecked && <Check className="w-3.5 h-3.5" />}
                            <span>{act.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Pre-Save Configuration Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="font-bold text-slate-800">Permission Configuration Summary</div>
        <div className="flex flex-wrap items-center gap-3 text-slate-600 font-medium">
          <span>
            Farms:{' '}
            <strong className={assignedFarmCount > 0 ? 'text-emerald-700' : 'text-rose-600'}>
              {assignedFarmCount} assigned
            </strong>
          </span>
          <span>
            Modules:{' '}
            <strong className="text-slate-900">
              {summary.enabledModules}/{summary.totalModules}
            </strong>
          </span>
          <span>
            Submodules:{' '}
            <strong className="text-slate-900">
              {summary.enabledSubModules}/{summary.totalSubModules}
            </strong>
          </span>
          <span>
            Actions:{' '}
            <strong className="text-slate-900">
              {summary.enabledActions}/{summary.totalActions}
            </strong>
          </span>
        </div>
      </div>
    </div>
  );
};
