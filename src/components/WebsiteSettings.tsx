import React, { useState, useEffect } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { hasPermission } from '../utils/permissionUtils';
import { WebsiteSystemSettings as IWebsiteSettings } from '../types';
import { Globe, Shield, CheckCircle2, AlertTriangle, Save } from 'lucide-react';

export const WebsiteSettings: React.FC = () => {
  const { userProfile, systemSettings, refreshAuth } = useAuth();
  const canManageSettings = hasPermission(userProfile, 'website_settings', 'manage');
  const canEditSettings = canManageSettings;

  const [webForm, setWebForm] = useState<IWebsiteSettings>({
    companyName: systemSettings?.companyName || "K&N's GP Poultry Farm",
    websiteTitle: systemSettings?.websiteTitle || 'Leave Management System',
    companyLogo: systemSettings?.companyLogo || '',
    mainPageInformation: systemSettings?.mainPageInformation || '',
    developerName: systemSettings?.developerName || 'Sajjad Ahmad',
    developerWhatsApp: systemSettings?.developerWhatsApp || '',
    developerEmail: systemSettings?.developerEmail || '',
  });

  const [submitting, setSubmitting] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (systemSettings) {
      setWebForm({
        companyName: systemSettings.companyName || "K&N's GP Poultry Farm",
        websiteTitle: systemSettings.websiteTitle || 'Leave Management System',
        companyLogo: systemSettings.companyLogo || '',
        mainPageInformation: systemSettings.mainPageInformation || '',
        developerName: systemSettings.developerName || 'Sajjad Ahmad',
        developerWhatsApp: systemSettings.developerWhatsApp || '',
        developerEmail: systemSettings.developerEmail || '',
      });
    }
  }, [systemSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSettings) return;

    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      await setDoc(doc(db, 'WebsiteSystemSettings', 'main'), {
        ...webForm,
        lastUpdatedBy: userProfile?.fullName || userProfile?.email || 'Authorized User',
        lastUpdated: now,
      });

      setNotification({ type: 'success', text: 'Website & portal branding settings saved successfully.' });
      await refreshAuth();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to save settings: ' + (err.message || '') });
    } finally {
      setSubmitting(false);
    }
  };

  if (!canEditSettings) {
    return (
      <div className="p-8 text-center bg-white border border-slate-200 rounded-2xl max-w-md mx-auto space-y-3 shadow-sm">
        <Shield className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
        <p className="text-xs text-slate-500">
          You do not have permission (website_settings.manage) to access or modify Website Settings.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Globe className="w-5 h-5 text-blue-600" />
            Website & Portal Settings
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure system branding, navigation titles, and footer attributions for K&N's GP Farm Portal.
          </p>
        </div>
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-2 shadow-sm ${
            notification.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="font-medium">{notification.text}</span>
          </div>
          <button
            onClick={() => setNotification(null)}
            className="text-xs opacity-70 hover:opacity-100 font-bold ml-2 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Settings Form */}
      <form onSubmit={handleSave} className="max-w-2xl bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-100">
          System Branding & Information
        </h3>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Company / Organization Name</label>
          <input
            type="text"
            required
            value={webForm.companyName}
            onChange={(e) => setWebForm({ ...webForm, companyName: e.target.value })}
            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Website Title / System Subtitle</label>
          <input
            type="text"
            required
            value={webForm.websiteTitle}
            onChange={(e) => setWebForm({ ...webForm, websiteTitle: e.target.value })}
            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
          />
        </div>

        <div className="pt-2 border-t border-slate-100">
          <h4 className="text-xs font-bold text-slate-800 mb-3">Developer & Technical Attribution</h4>
          
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Lead Developer Name</label>
              <input
                type="text"
                required
                value={webForm.developerName}
                onChange={(e) => setWebForm({ ...webForm, developerName: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Developer Email</label>
              <input
                type="email"
                value={webForm.developerEmail || ''}
                onChange={(e) => setWebForm({ ...webForm, developerEmail: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Developer WhatsApp / Contact</label>
              <input
                type="text"
                value={webForm.developerWhatsApp || ''}
                onChange={(e) => setWebForm({ ...webForm, developerWhatsApp: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>
          </div>
        </div>

        <div className="pt-3">
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{submitting ? 'Saving Settings...' : 'Save Portal Settings'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
