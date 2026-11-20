import React, { useState, useEffect, useRef } from 'react';
import { collection, getDocs, getDoc, doc, setDoc, updateDoc, deleteDoc, query, where } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { db, storage, auth } from '../firebase';
import { useAuth, invalidateAuthFarmsCache } from '../context/AuthContext';
import { Farm } from '../types';
import { hasPermission, canAccessFarm, getAccessibleFarms, filterByActiveFarmScope } from '../utils/permissionUtils';
import { invalidateDashboardCache } from '../utils/dashboardCache';
import { parseApiJsonResponse } from '../utils/apiResponse';
import { Building2, Plus, Edit2, ShieldAlert, CheckCircle2, AlertTriangle, X, MapPin, Upload, Image as ImageIcon, Loader2, Trash2, RefreshCw } from 'lucide-react';

export const FarmManagement: React.FC = () => {
  const { userProfile, selectedFarmId, farmContextVersion, refreshAuth } = useAuth();
  const canViewFarms = hasPermission(userProfile, 'farms', 'view');
  const canAddFarm = hasPermission(userProfile, 'farms', 'add');
  const canEditFarm = hasPermission(userProfile, 'farms', 'edit');
  const canToggleFarmStatus = hasPermission(userProfile, 'farms', 'toggle_status');
  const canDeleteFarm = hasPermission(userProfile, 'farms', 'delete');

  // Delete Farm State
  const [deleteTargetFarm, setDeleteTargetFarm] = useState<Farm | null>(null);
  const [deleteCheckLoading, setDeleteCheckLoading] = useState(false);
  const [isDeletingFarm, setIsDeletingFarm] = useState(false);
  const [deleteCheckResult, setDeleteCheckResult] = useState<{
    canDelete: boolean;
    farmManagerCount: number;
    officeClerkCount: number;
    employeeCount: number;
    error?: string;
  } | null>(null);

  // 4 Submodules per Requirement 19:
  // - Add New Farm (PM only)
  // - Edit Farm Profile (PM only)
  // - Activate/Inactivate Farm (PM only)
  // - Farm Information/View (All roles for permitted farms)
  // Notice: There is NO Delete Farm feature.

  const [farms, setFarms] = useState<Farm[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'view' | 'add'>('view');

  // Add Farm State
  const [addForm, setAddForm] = useState({
    farmId: '',
    farmName: '',
    farmLocation: '',
    farmProfileImage: '',
    farmStatus: 'Active' as 'Active' | 'Inactive',
  });

  // Edit Farm State
  const [editingFarm, setEditingFarm] = useState<Farm | null>(null);
  const [editForm, setEditForm] = useState({
    farmName: '',
    farmLocation: '',
    farmProfileImage: '',
  });
  const [selectedImageFile, setSelectedImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string>('');
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Toggle Farm Status Modal State
  const [statusTargetFarm, setStatusTargetFarm] = useState<Farm | null>(null);

  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadFarms = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'Farms'));
      const list = snap.docs.map((d) => d.data() as Farm);
      const accessible = getAccessibleFarms(userProfile, list);
      setFarms(filterByActiveFarmScope(accessible, userProfile, selectedFarmId, (f) => f.farmId));
    } catch (err: any) {
      console.error('Failed to load farms:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!userProfile) return;
    loadFarms();
  }, [userProfile, selectedFarmId, farmContextVersion]);

  const handleAddFarm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAddFarm) return;
    setNotification(null);

    const fId = addForm.farmId.trim().toUpperCase();
    if (!fId || !addForm.farmName.trim() || !addForm.farmLocation.trim()) {
      setNotification({ type: 'error', text: 'Farm ID, Name, and Location are required.' });
      return;
    }

    const existingDocSnap = await getDoc(doc(db, 'Farms', fId)).catch(() => null);
    if ((existingDocSnap && existingDocSnap.exists()) || farms.some((f) => f.farmId.toLowerCase() === fId.toLowerCase())) {
      setNotification({ type: 'error', text: 'Farm ID already exists. Please choose a unique Farm ID.' });
      return;
    }

    try {
      const now = new Date().toISOString();
      const newFarm: Farm = {
        farmId: fId,
        farmName: addForm.farmName.trim(),
        farmLocation: addForm.farmLocation.trim(),
        farmProfileImage: addForm.farmProfileImage.trim() || '',
        farmStatus: addForm.farmStatus,
        createdBy: userProfile?.fullName || 'Production Manager',
        createdDate: now,
        lastUpdated: now,
      };

      await setDoc(doc(db, 'Farms', fId), newFarm);
      invalidateAuthFarmsCache();
      invalidateDashboardCache('add-farm');
      setNotification({ type: 'success', text: `Farm ${fId} created successfully!` });
      setAddForm({
        farmId: '',
        farmName: '',
        farmLocation: '',
        farmProfileImage: '',
        farmStatus: 'Active',
      });
      setActiveTab('view');
      await refreshAuth();
      await loadFarms();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to create farm: ' + (err.message || '') });
    }
  };

  const convertToBase64AndResize = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const max_size = 300; // Resize to max 300px to keep firestore doc small
          let width = img.width;
          let height = img.height;
          
          if (width > height) {
            if (width > max_size) {
              height *= max_size / width;
              width = max_size;
            }
          } else {
            if (height > max_size) {
              width *= max_size / height;
              height = max_size;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.7); // 70% quality JPEG
            resolve(dataUrl);
          } else {
            resolve(event.target?.result as string);
          }
        };
        img.onerror = () => {
          reject(new Error('Failed to load image for resizing.'));
        };
        img.src = event.target?.result as string;
      };
      reader.onerror = () => {
        reject(new Error('Failed to read file.'));
      };
      reader.readAsDataURL(file);
    });
  };

  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate format: JPG, JPEG, PNG, WEBP
    const validExtensions = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!validExtensions.includes(file.type) && !file.type.startsWith('image/')) {
      setNotification({
        type: 'error',
        text: 'Unsupported format. Please select an image file (JPG, JPEG, PNG, or WEBP).',
      });
      return;
    }

    // Validate size (e.g., 5MB limit per Requirement 4)
    const maxSizeInBytes = 5 * 1024 * 1024;
    if (file.size > maxSizeInBytes) {
      setNotification({
        type: 'error',
        text: 'File is too large. Farm Profile Image must be under 5MB.',
      });
      return;
    }

    setSelectedImageFile(file);
    const localUrl = URL.createObjectURL(file);
    setImagePreviewUrl(localUrl);
  };

  const handleRemoveSelectedImage = () => {
    setSelectedImageFile(null);
    setImagePreviewUrl('');
    setEditForm((prev) => ({ ...prev, farmProfileImage: '' }));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSaveEdit = async () => {
    if (!editingFarm || !canEditFarm || !canAccessFarm(userProfile, editingFarm.farmId)) return;
    if (!editForm.farmName.trim() || !editForm.farmLocation.trim()) {
      setNotification({ type: 'error', text: 'Farm Name and Location are required.' });
      return;
    }

    setIsUploading(true);
    setNotification(null);

    try {
      let finalImageUrl = editForm.farmProfileImage;

      // If user selected a new file from device, upload it to Firebase Storage
      if (selectedImageFile) {
        try {
          const sanitizedFileName = selectedImageFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
          const storageRef = ref(storage, `farms/${editingFarm.farmId}/${Date.now()}_${sanitizedFileName}`);
          const uploadResult = await uploadBytes(storageRef, selectedImageFile);
          finalImageUrl = await getDownloadURL(uploadResult.ref);
        } catch (storageErr: any) {
          console.warn('Firebase Storage upload failed, falling back to Base64 compression:', storageErr);
          // Fallback to secure Base64 storage in Firestore (compressed to remain <30KB)
          finalImageUrl = await convertToBase64AndResize(selectedImageFile);
        }
      }

      const farmRef = doc(db, 'Farms', editingFarm.farmId);
      await updateDoc(farmRef, {
        farmName: editForm.farmName.trim(),
        farmLocation: editForm.farmLocation.trim(),
        farmProfileImage: finalImageUrl || '',
        lastUpdated: new Date().toISOString(),
      });
      invalidateAuthFarmsCache();
      invalidateDashboardCache('edit-farm');

      setNotification({ type: 'success', text: `Farm "${editForm.farmName.trim()}" profile image uploaded and saved successfully.` });
      setEditingFarm(null);
      setSelectedImageFile(null);
      setImagePreviewUrl('');
      await refreshAuth();
      await loadFarms();
    } catch (err: any) {
      console.error('Failed to update farm:', err);
      setNotification({ type: 'error', text: 'Profile image upload failed. Please check your connection and try again.' });
    } finally {
      setIsUploading(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!statusTargetFarm || !canToggleFarmStatus || !canAccessFarm(userProfile, statusTargetFarm.farmId)) return;
    const newStatus = statusTargetFarm.farmStatus === 'Active' ? 'Inactive' : 'Active';

    try {
      const farmRef = doc(db, 'Farms', statusTargetFarm.farmId);
      await updateDoc(farmRef, {
        farmStatus: newStatus,
        lastUpdated: new Date().toISOString(),
      });
      invalidateAuthFarmsCache();
      invalidateDashboardCache('toggle-farm-status');

      setNotification({
        type: 'success',
        text: `Farm ${statusTargetFarm.farmId} status changed to ${newStatus}. Historical data preserved.`,
      });
      setStatusTargetFarm(null);
      await refreshAuth();
      await loadFarms();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update farm status: ' + (err.message || '') });
    }
  };

  const checkDependenciesSafe = async (farmId: string) => {
    if (userProfile?.role === 'Production Manager') {
      const [usersPrimarySnap, usersArraySnap, empSnap] = await Promise.all([
        getDocs(query(collection(db, 'Users'), where('assignedFarmId', '==', farmId))),
        getDocs(query(collection(db, 'Users'), where('assignedFarmIds', 'array-contains', farmId))),
        getDocs(query(collection(db, 'Employees'), where('farm', '==', farmId))),
      ]);
      const mergedUsers = new Map<string, any>();
      usersPrimarySnap.docs.forEach((d) => mergedUsers.set(d.id, d.data()));
      usersArraySnap.docs.forEach((d) => mergedUsers.set(d.id, d.data()));
      const userList = Array.from(mergedUsers.values());
      const farmManagerCount = userList.filter((u) => u.role === 'Farm Manager').length;
      const officeClerkCount = userList.filter((u) => u.role === 'Office Clerk').length;
      const employeeCount = empSnap.size;
      return {
        canDelete: farmManagerCount === 0 && officeClerkCount === 0 && employeeCount === 0,
        farmManagerCount,
        officeClerkCount,
        employeeCount,
      };
    }

    const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    const res = await fetch('/api/farms/check-dependencies', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ farmId }),
    });
    const data = await parseApiJsonResponse(res, 'Failed to verify farm dependencies');
    if (!data.success) {
      throw new Error(data.error || 'Failed to verify farm dependencies.');
    }
    const fmCount = data.hasUserDependencies ? 1 : 0;
    const empCount = data.hasEmployeeDependencies ? 1 : 0;
    return {
      canDelete: !data.hasEmployeeDependencies && !data.hasUserDependencies,
      farmManagerCount: fmCount,
      officeClerkCount: 0,
      employeeCount: empCount,
    };
  };

  // Run dependency check
  const runFarmDependencyCheck = async (farmId: string) => {
    setDeleteCheckLoading(true);
    setDeleteCheckResult(null);
    try {
      const result = await checkDependenciesSafe(farmId);
      setDeleteCheckResult(result);
    } catch (err: any) {
      console.error('Error in farm dependency check:', err);
      setDeleteCheckResult({
        canDelete: false,
        farmManagerCount: 0,
        officeClerkCount: 0,
        employeeCount: 0,
        error: err.message || 'Failed to complete safety checks.',
      });
    } finally {
      setDeleteCheckLoading(false);
    }
  };

  // Perform Delete Farm
  const handleDeleteFarm = async () => {
    if (!deleteTargetFarm || !canDeleteFarm || !canAccessFarm(userProfile, deleteTargetFarm.farmId)) return;
    setIsDeletingFarm(true);
    setNotification(null);

    try {
      const farmId = deleteTargetFarm.farmId;
      const depCheck = await checkDependenciesSafe(farmId);

      if (!depCheck.canDelete) {
        setNotification({
          type: 'error',
          text: `Deletion aborted. Dependencies exist for this farm (Users: ${depCheck.farmManagerCount + depCheck.officeClerkCount}, Employees: ${depCheck.employeeCount}).`,
        });
        setDeleteTargetFarm(null);
        setDeleteCheckResult(null);
        setIsDeletingFarm(false);
        return;
      }

      // Delete the Farm document
      await deleteDoc(doc(db, 'Farms', farmId));
      invalidateAuthFarmsCache();
      invalidateDashboardCache('delete-farm');

      setNotification({
        type: 'success',
        text: `Farm "${deleteTargetFarm.farmName}" (ID: ${farmId}) deleted successfully.`,
      });

      setDeleteTargetFarm(null);
      setDeleteCheckResult(null);
      await refreshAuth();
      await loadFarms();
    } catch (err: any) {
      console.error('Failed to delete farm:', err);
      setNotification({
        type: 'error',
        text: 'Failed to delete farm: ' + (err.message || 'Unknown error occurred.'),
      });
    } finally {
      setIsDeletingFarm(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Title & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-blue-600" />
            Farm Management
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage K&N's Grand Parent (GP) poultry farm locations, details, and active statuses.
          </p>
        </div>

        {canAddFarm && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab('view')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                activeTab === 'view'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              Farm Directory
            </button>
            <button
              onClick={() => setActiveTab('add')}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                activeTab === 'add'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white border border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              Add New Farm
            </button>
          </div>
        )}
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <span>{notification.text}</span>
          <button onClick={() => setNotification(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUBMODULE 1: FARM DIRECTORY / VIEW */}
      {activeTab === 'view' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {farms.map((f) => (
            <div
              key={f.farmId}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 hover:border-slate-300 hover:shadow-sm transition flex flex-col justify-between shadow-sm"
            >
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <span className="font-mono text-xs font-bold text-blue-700 uppercase tracking-wider block bg-blue-50 px-2 py-0.5 rounded border border-blue-200 w-fit">
                      {f.farmId}
                    </span>
                    <h3 className="text-base font-bold text-slate-900 mt-2">{f.farmName}</h3>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      f.farmStatus === 'Active'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-slate-100 border-slate-200 text-slate-600'
                    }`}
                  >
                    {f.farmStatus}
                  </span>
                </div>

                <div className="mt-3 flex items-start gap-2 text-xs text-slate-600">
                  <MapPin className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <span>{f.farmLocation}</span>
                </div>

                {f.farmProfileImage && (
                  <div className="mt-3 rounded-xl overflow-hidden h-28 bg-slate-100 border border-slate-200">
                    <img src={f.farmProfileImage} alt={f.farmName} className="w-full h-full object-cover" />
                  </div>
                )}
              </div>

              {/* Action Buttons gated by Granular Permissions */}
              {(canEditFarm || canToggleFarmStatus || canDeleteFarm) && (
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  {canEditFarm && (
                    <button
                      onClick={() => {
                        setEditingFarm(f);
                        setEditForm({
                          farmName: f.farmName,
                          farmLocation: f.farmLocation,
                          farmProfileImage: f.farmProfileImage || '',
                        });
                        setSelectedImageFile(null);
                        setImagePreviewUrl(f.farmProfileImage || '');
                      }}
                      className="flex items-center gap-1 text-slate-600 hover:text-blue-600 font-medium cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      Edit Profile
                    </button>
                  )}

                  {canToggleFarmStatus && (
                    <button
                      onClick={() => setStatusTargetFarm(f)}
                      className={`font-semibold cursor-pointer ${
                        f.farmStatus === 'Active' ? 'text-amber-600 hover:text-amber-700' : 'text-emerald-600 hover:text-emerald-700'
                      }`}
                    >
                      {f.farmStatus === 'Active' ? 'Inactivate Farm' : 'Activate Farm'}
                    </button>
                  )}

                  {canDeleteFarm && (
                    <button
                      onClick={() => {
                        setDeleteTargetFarm(f);
                        runFarmDependencyCheck(f.farmId);
                      }}
                      className="flex items-center gap-1 text-rose-600 hover:text-rose-700 font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Farm
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
          {farms.length === 0 && (
            <div className="col-span-full py-12 text-center text-slate-400 text-xs">
              No farms configured.
            </div>
          )}
        </div>
      )}

      {/* SUBMODULE 2: ADD NEW FARM */}
      {activeTab === 'add' && canAddFarm && (
        <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-sm">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Plus className="w-4 h-4 text-blue-600" />
            Add New GP Farm
          </h2>
          <p className="text-xs text-slate-500">
            Farm ID is user-customizable (numeric/alphabetic/alphanumeric), unique, and immutable once saved.
          </p>

          <form onSubmit={handleAddFarm} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Farm ID <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={addForm.farmId}
                onChange={(e) => setAddForm({ ...addForm, farmId: e.target.value.toUpperCase() })}
                placeholder="e.g. GP-04 or FARM-NORTH"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Farm Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={addForm.farmName}
                onChange={(e) => setAddForm({ ...addForm, farmName: e.target.value })}
                placeholder="e.g. K&N's GP Farm 04 (Attock)"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Farm Location <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={addForm.farmLocation}
                onChange={(e) => setAddForm({ ...addForm, farmLocation: e.target.value })}
                placeholder="e.g. Fateh Jang Road, District Attock"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Farm Profile Image URL (Optional)
              </label>
              <input
                type="url"
                value={addForm.farmProfileImage}
                onChange={(e) => setAddForm({ ...addForm, farmProfileImage: e.target.value })}
                placeholder="https://..."
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Initial Status</label>
              <select
                value={addForm.farmStatus}
                onChange={(e) => setAddForm({ ...addForm, farmStatus: e.target.value as any })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setActiveTab('view')}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer"
              >
                Create Farm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT FARM MODAL */}
      {editingFarm && canEditFarm && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Edit2 className="w-4 h-4 text-blue-600" />
                Edit Farm Profile
              </h3>
              <button
                onClick={() => {
                  if (!isUploading) {
                    setEditingFarm(null);
                    setSelectedImageFile(null);
                    setImagePreviewUrl('');
                  }
                }}
                disabled={isUploading}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Farm ID is immutable per Master Blueprint. Name, Location, and Profile Image can be updated.
            </p>

            <div>
              <label className="block text-xs text-slate-500 mb-1">Farm ID (Immutable)</label>
              <input
                type="text"
                disabled
                value={editingFarm.farmId}
                className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-600 font-mono cursor-not-allowed"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-700 mb-1">Farm Name</label>
              <input
                type="text"
                value={editForm.farmName}
                onChange={(e) => setEditForm({ ...editForm, farmName: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Farm Location</label>
              <input
                type="text"
                required
                value={editForm.farmLocation}
                onChange={(e) => setEditForm({ ...editForm, farmLocation: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            {/* Upload Profile Image */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Upload Profile Image
              </label>

              {/* Hidden file input supporting JPG, JPEG, PNG, WEBP */}
              <input
                ref={fileInputRef}
                type="file"
                id="farm-profile-image-upload"
                accept="image/jpeg,image/png,image/webp,image/jpg"
                onChange={handleImageFileChange}
                className="hidden"
              />

              {imagePreviewUrl ? (
                /* Existing or newly selected image preview with Replace & Remove options */
                <div className="space-y-2.5">
                  <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 h-36 flex items-center justify-center group shadow-inner">
                    <img
                      src={imagePreviewUrl}
                      alt="Farm Profile Preview"
                      className="w-full h-full object-cover"
                    />
                    {selectedImageFile && (
                      <span className="absolute top-2 left-2 bg-blue-600 text-white text-[10px] font-semibold px-2 py-0.5 rounded-md shadow-sm">
                        New Image Ready
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer border border-slate-200"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
                      <span>{selectedImageFile ? 'Select Different Image' : 'Replace Image'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveSelectedImage}
                      title="Remove image"
                      className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl transition cursor-pointer border border-rose-200"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : (
                /* No image currently set: show click-to-upload area */
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full border-2 border-dashed border-slate-300 hover:border-blue-500 bg-slate-50/70 hover:bg-blue-50/30 rounded-2xl p-5 flex flex-col items-center justify-center text-center transition cursor-pointer group"
                >
                  <div className="w-10 h-10 rounded-full bg-blue-50 group-hover:bg-blue-100 text-blue-600 flex items-center justify-center mb-2 transition">
                    <Upload className="w-5 h-5" />
                  </div>
                  <span className="text-xs font-semibold text-slate-800">
                    Click to select from device
                  </span>
                  <span className="text-[11px] text-slate-400 mt-0.5">
                    Supports JPG, JPEG, PNG, or WEBP
                  </span>
                </button>
              )}
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => {
                  setEditingFarm(null);
                  setSelectedImageFile(null);
                  setImagePreviewUrl('');
                }}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={handleSaveEdit}
                className="flex items-center gap-1.5 px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer transition"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Uploading image...</span>
                  </>
                ) : (
                  <span>Save Farm</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ACTIVATE/INACTIVATE FARM CONFIRMATION MODAL */}
      {statusTargetFarm && canToggleFarmStatus && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              Confirm Farm Status Change
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to change the status of{' '}
              <strong className="text-slate-900">{statusTargetFarm.farmName}</strong> ({statusTargetFarm.farmId}) from{' '}
              <span className="font-semibold text-amber-600">{statusTargetFarm.farmStatus}</span> to{' '}
              <span className="font-semibold text-emerald-600">
                {statusTargetFarm.farmStatus === 'Active' ? 'Inactive' : 'Active'}
              </span>
              ?
            </p>
            <p className="text-[11px] text-slate-500">
              Note: Inactivation does not delete historical records, balances, or leave transactions.
            </p>

            <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStatusTargetFarm(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleToggleStatus}
                className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer"
              >
                Confirm Status Change
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE FARM CONFIRMATION & DEPENDENCY MODAL */}
      {deleteTargetFarm && canDeleteFarm && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-600" />
                Delete Farm Option
              </h3>
              <button
                onClick={() => {
                  setDeleteTargetFarm(null);
                  setDeleteCheckResult(null);
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteCheckLoading ? (
              <div className="py-8 flex flex-col items-center justify-center space-y-3">
                <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
                <p className="text-xs text-slate-500 font-semibold">Running complete safety & dependency checks...</p>
              </div>
            ) : deleteCheckResult ? (
              <div className="space-y-4">
                {deleteCheckResult.error ? (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-900 rounded-xl text-xs flex items-start gap-2 font-medium">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                    <span>{deleteCheckResult.error}</span>
                  </div>
                ) : !deleteCheckResult.canDelete ? (
                  <div className="space-y-3">
                    <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-900 rounded-xl text-xs font-semibold space-y-2">
                      <p className="flex items-center gap-1.5 text-rose-700 font-bold border-b border-rose-100 pb-1.5">
                        <ShieldAlert className="w-4 h-4" />
                        Farm Deletion Blocked
                      </p>
                      
                      {deleteCheckResult.farmManagerCount > 0 && (
                        <p className="leading-relaxed">
                          Farm cannot be deleted. A Farm Manager is currently assigned to this farm. Please transfer the Farm Manager to another farm before deleting this farm.
                        </p>
                      )}
                      
                      {deleteCheckResult.officeClerkCount > 0 && (
                        <p className="leading-relaxed">
                          Farm cannot be deleted. One or more Office Clerks are currently assigned to this farm. Please transfer them to another farm before deleting this farm.
                        </p>
                      )}

                      {deleteCheckResult.employeeCount > 0 && (
                        <p className="leading-relaxed">
                          Farm cannot be deleted. Employees are currently assigned to this farm. Please transfer all employees to another farm before deleting this farm.
                          <br />
                          <span className="font-mono text-xs block mt-1.5 bg-rose-100 text-rose-950 px-2.5 py-1 rounded w-fit border border-rose-200">
                            Employees assigned: {deleteCheckResult.employeeCount}
                          </span>
                        </p>
                      )}
                    </div>
                    
                    <p className="text-[11px] text-slate-500">
                      The administrator must explicitly transfer each person through the existing transfer/assignment functionality before deletion can proceed.
                    </p>

                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTargetFarm(null);
                          setDeleteCheckResult(null);
                        }}
                        className="px-5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl shadow-xs cursor-pointer border border-slate-200 transition"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
                      <div>
                        <span className="text-slate-500 font-medium block">Farm Name:</span>
                        <strong className="text-slate-900 text-sm">{deleteTargetFarm.farmName}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500 font-medium block">Farm ID:</span>
                        <code className="font-mono text-slate-900 font-bold bg-slate-200/60 px-1.5 py-0.5 rounded text-[11px] border border-slate-300/40">
                          {deleteTargetFarm.farmId}
                        </code>
                      </div>
                      <div className="pt-2 border-t border-slate-200 flex items-center gap-1.5 text-emerald-700 font-bold">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>No active employees, Farm Managers, or Office Clerks are assigned.</span>
                      </div>
                    </div>

                    <div className="p-3.5 bg-rose-50/50 border border-rose-200 text-rose-950 rounded-xl text-xs space-y-1.5 font-medium">
                      <p className="font-bold text-rose-950 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-rose-600" />
                        Warning
                      </p>
                      <p className="leading-relaxed">
                        This action will permanently delete this farm and its associated farm-specific data. This action cannot be undone.
                      </p>
                    </div>

                    <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        disabled={isDeletingFarm}
                        onClick={() => {
                          setDeleteTargetFarm(null);
                          setDeleteCheckResult(null);
                        }}
                        className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isDeletingFarm}
                        onClick={handleDeleteFarm}
                        className="px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl shadow-sm cursor-pointer transition flex items-center gap-1.5"
                      >
                        {isDeletingFarm ? 'Deleting...' : 'Delete Farm'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
