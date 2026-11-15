import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { LeaveType, LeaveCategory, QuotaType } from '../types';
import { hasPermission } from '../utils/permissionUtils';
import { withExponentialBackoff, commitChunkedOperations } from '../utils/firestoreUtils';
import {
  Layers,
  Plus,
  Filter,
  CheckCircle2,
  AlertTriangle,
  X,
  Edit2,
  Trash2,
  Eye,
  Check,
  RefreshCw,
  Info,
  Shield,
} from 'lucide-react';
import { removeUndefinedFields } from '../utils/formUtils';
import { CANONICAL_MONTHLY_OFF_LEAVE_TYPES, MONTHLY_OFF_LEAVE_TYPE_ID } from '../constants';
import { resolveMonthlyOffMetadata, sortMonthlyOffLeaveTypes } from '../utils/monthlyOffUtils';

export const INITIAL_BASE_LEAVE_TYPES: Partial<LeaveType>[] = [
  {
    leaveTypeId: 'LT-001',
    leaveTypeName: 'AL',
    leaveCode: 'AL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 37,
    maxAllowedPerRequest: 37,
    minimumServiceDays: 365,
    allowCarryForward: true,
    maximumCarryForward: 10,
    status: 'Active',
    displayOrder: 1,
  },
  {
    leaveTypeId: 'LT-002',
    leaveTypeName: 'CL',
    leaveCode: 'CL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 10,
    maxAllowedPerRequest: 10,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 2,
  },
  {
    leaveTypeId: 'LT-003',
    leaveTypeName: 'SL',
    leaveCode: 'SL',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    maximumQuota: 8,
    maxAllowedPerRequest: 8,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 3,
  },
  {
    leaveTypeId: 'LT-004',
    leaveTypeName: 'LWP',
    leaveCode: 'LWP',
    category: 'Card Leaves',
    quotaType: 'Unlimited',
    maximumQuota: 0,
    maxAllowedPerRequest: 90,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 4,
  },
  // 12 Authoritative Monthly Off Leave Types (FY Order: July to June)
  ...CANONICAL_MONTHLY_OFF_LEAVE_TYPES,
  // Official Gazetted Leaves
  {
    leaveTypeId: 'LT-GZ-14AUG',
    leaveTypeName: '14 August',
    leaveCode: '14AUG',
    category: 'Gazetted Leaves',
    quotaType: 'Event-Based',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 20,
  },
  {
    leaveTypeId: 'LT-GZ-9NOV',
    leaveTypeName: '9 November',
    leaveCode: '9NOV',
    category: 'Gazetted Leaves',
    quotaType: 'Event-Based',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 21,
  },
  {
    leaveTypeId: 'LT-GZ-25DEC',
    leaveTypeName: '25 December',
    leaveCode: '25DEC',
    category: 'Gazetted Leaves',
    quotaType: 'Event-Based',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 22,
  },
  {
    leaveTypeId: 'LT-GZ-5FEB',
    leaveTypeName: '5 February',
    leaveCode: '5FEB',
    category: 'Gazetted Leaves',
    quotaType: 'Event-Based',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 23,
  },
  {
    leaveTypeId: 'LT-GZ-23MAR',
    leaveTypeName: '23 March',
    leaveCode: '23MAR',
    category: 'Gazetted Leaves',
    quotaType: 'Event-Based',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 24,
  },
  {
    leaveTypeId: 'LT-GZ-1MAY',
    leaveTypeName: '1 May',
    leaveCode: '1MAY',
    category: 'Gazetted Leaves',
    quotaType: 'Event-Based',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 25,
  },
  {
    leaveTypeId: 'LT-GZ-28MAY',
    leaveTypeName: '28 May',
    leaveCode: '28MAY',
    category: 'Gazetted Leaves',
    quotaType: 'Event-Based',
    maximumQuota: 1,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 26,
  },
  // Official Islamic Holidays
  {
    leaveTypeId: 'LT-ISL-EID_UL_FITR',
    leaveTypeName: 'Eid-ul-Fitr',
    leaveCode: 'EUF',
    category: 'Islamic Holidays',
    quotaType: 'Event-Based',
    maximumQuota: 0,
    maxAllowedPerRequest: 5,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 30,
  },
  {
    leaveTypeId: 'LT-ISL-EID_UL_ADHA',
    leaveTypeName: 'Eid-ul-Adha',
    leaveCode: 'EUA',
    category: 'Islamic Holidays',
    quotaType: 'Event-Based',
    maximumQuota: 0,
    maxAllowedPerRequest: 5,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 31,
  },
  {
    leaveTypeId: 'LT-ISL-MUHARRAM',
    leaveTypeName: 'Muharram',
    leaveCode: 'MUH',
    category: 'Islamic Holidays',
    quotaType: 'Event-Based',
    maximumQuota: 0,
    maxAllowedPerRequest: 2,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 32,
  },
  {
    leaveTypeId: 'LT-ISL-RABI_UL_AWWAL',
    leaveTypeName: '12 Rabi-ul-Awwal',
    leaveCode: 'RABI',
    category: 'Islamic Holidays',
    quotaType: 'Event-Based',
    maximumQuota: 0,
    maxAllowedPerRequest: 1,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    status: 'Active',
    displayOrder: 33,
  },
];

export const LeaveTypesModule: React.FC = () => {
  const { userProfile } = useAuth();
  const canManageLeaveTypes = hasPermission(userProfile, 'leave_types', 'manage');
  const canViewLeaveTypes = hasPermission(userProfile, 'leave_types', 'view') || canManageLeaveTypes;
  const isPM = canManageLeaveTypes;

  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [loading, setLoading] = useState(true);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  // Modal State for Add / Edit
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // View Details Modal
  const [viewingLt, setViewingLt] = useState<LeaveType | null>(null);

  // Delete State
  const [deletingLt, setDeletingLt] = useState<LeaveType | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Form State
  const [formData, setFormData] = useState<{
    leaveTypeId: string;
    leaveTypeName: string;
    leaveCode: string;
    category: LeaveCategory;
    quotaType: QuotaType;
    quotaPeriod: string;
    allowedOccurrences: number;
    maximumQuota: number;
    maxAllowedPerRequest: number;
    minimumServiceDays: number;
    allowCarryForward: boolean;
    maximumCarryForward: number;
    displayOrder: number;
    status: 'Active' | 'Inactive';
  }>({
    leaveTypeId: '',
    leaveTypeName: '',
    leaveCode: '',
    category: 'Card Leaves',
    quotaType: 'Fixed Quota',
    quotaPeriod: 'Monthly',
    allowedOccurrences: 1,
    maximumQuota: 10,
    maxAllowedPerRequest: 10,
    minimumServiceDays: 1,
    allowCarryForward: false,
    maximumCarryForward: 0,
    displayOrder: 1,
    status: 'Active',
  });

  // Local state to hold temporary raw text inputs during editing to prevent state sync issues
  const [editingFields, setEditingFields] = useState<Record<string, string>>({});

  const getFieldValue = (fieldName: string, currentNum: number): string | number => {
    return editingFields[fieldName] !== undefined ? editingFields[fieldName] : currentNum;
  };

  const handleFieldChange = (fieldName: string, val: string) => {
    const raw = val.replace(/[^0-9]/g, '');
    let cleaned = raw;
    if (raw.length > 1 && raw.startsWith('0')) {
      cleaned = raw.replace(/^0+/, '');
    }
    setEditingFields(prev => ({ ...prev, [fieldName]: cleaned }));
    
    const parsed = parseInt(cleaned, 10) || 0;
    setFormData(prev => ({ ...prev, [fieldName]: parsed }));
  };

  const handleFieldBlur = (fieldName: string, currentNum: number, minVal = 0) => {
    setEditingFields(prev => {
      const copy = { ...prev };
      delete copy[fieldName];
      return copy;
    });
    if (currentNum < minVal) {
      setFormData(prev => ({ ...prev, [fieldName]: minVal }));
    }
  };

  const handleCategoryChange = (newCat: LeaveCategory) => {
    let validQuotaType: QuotaType = 'Fixed Quota';
    let defaultPeriod = formData.quotaPeriod || 'Monthly';
    let defaultOcc = formData.allowedOccurrences || 1;

    if (newCat === 'Card Leaves') {
      validQuotaType = formData.quotaType === 'Unlimited' ? 'Unlimited' : 'Fixed Quota';
    } else if (newCat === 'Monthly Off Leaves') {
      validQuotaType = 'Periodic Quota';
      defaultPeriod = 'Monthly';
      defaultOcc = 1;
    } else if (newCat === 'Gazetted Leaves' || newCat === 'Islamic Holidays') {
      validQuotaType = 'Event-Based';
    }

    const isCarryForwardEligible = newCat === 'Card Leaves' && validQuotaType === 'Fixed Quota';

    setFormData((prev) => ({
      ...prev,
      category: newCat,
      quotaType: validQuotaType,
      quotaPeriod: defaultPeriod,
      allowedOccurrences: defaultOcc,
      allowCarryForward: isCarryForwardEligible ? prev.allowCarryForward : false,
      maximumCarryForward: isCarryForwardEligible ? prev.maximumCarryForward : 0,
    }));
  };

  const handleQuotaTypeChange = (newType: QuotaType) => {
    const isCarryForwardEligible = formData.category === 'Card Leaves' && newType === 'Fixed Quota';
    setFormData((prev) => ({
      ...prev,
      quotaType: newType,
      allowCarryForward: isCarryForwardEligible ? prev.allowCarryForward : false,
      maximumCarryForward: isCarryForwardEligible ? prev.maximumCarryForward : 0,
    }));
  };

  const loadLeaveTypes = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'LeaveTypes'));
      let list = snap.docs.map((d) => d.data() as LeaveType);

      // Seed base leave types if none exist
      if (list.length === 0) {
        const now = new Date().toISOString();
        const seededList: LeaveType[] = [];
        const ops: Array<(b: any) => void> = [];

        for (const base of INITIAL_BASE_LEAVE_TYPES) {
          const docData: LeaveType = {
            leaveTypeId: base.leaveTypeId!,
            leaveTypeName: base.leaveTypeName!,
            leaveCode: base.leaveCode || base.leaveTypeName!,
            category: base.category as LeaveCategory,
            quotaType: base.quotaType as any,
            maximumQuota: base.maximumQuota || 0,
            totalQuota: base.maximumQuota || 0,
            maxAllowedPerRequest: base.maxAllowedPerRequest || 1,
            minimumServiceDays: base.minimumServiceDays ?? 1,
            allowCarryForward: !!base.allowCarryForward,
            maximumCarryForward: base.maximumCarryForward || 0,
            status: 'Active',
            displayOrder: base.displayOrder || 1,
            createdBy: 'System Seed',
            createdDate: now,
            lastUpdated: now,
          };
          ops.push((b) => b.set(doc(db, 'LeaveTypes', docData.leaveTypeId), removeUndefinedFields(docData)));
          seededList.push(docData);
        }
        if (canManageLeaveTypes && ops.length > 0) {
          await commitChunkedOperations(db, ops, 15, 150);
        }
        list = seededList;
      } else {
        // Ensure the 12 Monthly Off Leave Types exist in Firestore
        const hasIndividualMonthlyOff = list.some(
          (lt) => lt.leaveTypeId !== MONTHLY_OFF_LEAVE_TYPE_ID && resolveMonthlyOffMetadata(lt) !== null
        );
        if (!hasIndividualMonthlyOff) {
          const ops: Array<(b: any) => void> = [];
          for (const canonical of CANONICAL_MONTHLY_OFF_LEAVE_TYPES) {
            const exists = list.some(
              (l) => l.leaveTypeId === canonical.leaveTypeId || l.leaveTypeName.toLowerCase() === canonical.leaveTypeName.toLowerCase()
            );
            if (!exists) {
              ops.push((b) => b.set(doc(db, 'LeaveTypes', canonical.leaveTypeId), canonical, { merge: true }));
              list.push(canonical);
            }
          }
          if (canManageLeaveTypes && ops.length > 0) {
            await commitChunkedOperations(db, ops, 15, 150);
          }
        }
      }

      // Idempotent Migration: Align all existing Leave Types with standard Category vs QuotaType rules
      const migrationOps: Array<(b: any) => void> = [];
      for (let i = 0; i < list.length; i++) {
        const lt = { ...list[i] };
        let changed = false;

        const nameUpper = (lt.leaveTypeName || '').toUpperCase();
        const idUpper = (lt.leaveTypeId || '').toUpperCase();
        let targetCategory: LeaveCategory = lt.category || 'Card Leaves';
        let targetQuotaType: QuotaType = lt.quotaType || 'Fixed Quota';

        if (idUpper === 'LT-001' || nameUpper === 'AL' || nameUpper.includes('ANNUAL')) {
          targetCategory = 'Card Leaves';
          targetQuotaType = 'Fixed Quota';
        } else if (idUpper === 'LT-002' || nameUpper === 'CL' || nameUpper.includes('CASUAL')) {
          targetCategory = 'Card Leaves';
          targetQuotaType = 'Fixed Quota';
        } else if (idUpper === 'LT-003' || nameUpper === 'SL' || nameUpper.includes('SICK')) {
          targetCategory = 'Card Leaves';
          targetQuotaType = 'Fixed Quota';
        } else if (idUpper === 'LT-004' || nameUpper === 'LWP' || nameUpper.includes('WITHOUT PAY')) {
          targetCategory = 'Card Leaves';
          targetQuotaType = 'Unlimited';
          if (lt.maximumQuota !== 0) { lt.maximumQuota = 0; changed = true; }
          if (lt.allowCarryForward !== false) { lt.allowCarryForward = false; changed = true; }
        } else if (targetCategory === 'Monthly Off Leaves' || idUpper.startsWith('LT-MO') || nameUpper.includes('OFF')) {
          targetCategory = 'Monthly Off Leaves';
          targetQuotaType = 'Periodic Quota';
          if (lt.quotaPeriod !== 'Monthly') { lt.quotaPeriod = 'Monthly'; changed = true; }
          if (lt.allowedOccurrences !== 1) { lt.allowedOccurrences = 1; changed = true; }
          if (lt.allowCarryForward !== false) { lt.allowCarryForward = false; changed = true; }
        } else if (targetCategory === 'Gazetted Leaves' || idUpper.startsWith('LT-GZ')) {
          targetCategory = 'Gazetted Leaves';
          targetQuotaType = 'Event-Based';
          if (lt.allowCarryForward !== false) { lt.allowCarryForward = false; changed = true; }
        } else if (targetCategory === 'Islamic Holidays' || idUpper.startsWith('LT-ISL') || nameUpper.includes('EID') || nameUpper.includes('MUHARRAM') || nameUpper.includes('RABI')) {
          targetCategory = 'Islamic Holidays';
          targetQuotaType = 'Event-Based';
          if (lt.allowCarryForward !== false) { lt.allowCarryForward = false; changed = true; }
        } else if (targetCategory === 'Card Leaves') {
          if (targetQuotaType !== 'Fixed Quota' && targetQuotaType !== 'Unlimited') {
            targetQuotaType = 'Fixed Quota';
            changed = true;
          }
        }

        if (lt.category !== targetCategory) {
          lt.category = targetCategory;
          changed = true;
        }
        if (lt.quotaType !== targetQuotaType) {
          lt.quotaType = targetQuotaType;
          changed = true;
        }
        if (targetQuotaType !== 'Fixed Quota' && lt.allowCarryForward) {
          lt.allowCarryForward = false;
          lt.maximumCarryForward = 0;
          changed = true;
        }

        if (changed) {
          list[i] = lt;
          migrationOps.push((b) => b.set(doc(db, 'LeaveTypes', lt.leaveTypeId), removeUndefinedFields(lt), { merge: true }));
        }
      }

      if (canManageLeaveTypes && migrationOps.length > 0) {
        await commitChunkedOperations(db, migrationOps, 15, 150);
      }

      // Deduplicate leave types by leaveTypeId
      const seenIds = new Set<string>();
      const uniqueList: LeaveType[] = [];
      for (const lt of list) {
        const tid = (lt.leaveTypeId || '').trim();
        if (tid && !seenIds.has(tid)) {
          seenIds.add(tid);
          uniqueList.push(lt);
        }
      }

      uniqueList.sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
      setLeaveTypes(uniqueList);
    } catch (err: any) {
      console.error('Failed to load leave types:', err);
      setNotification({ type: 'error', text: 'Failed to load Leave Types: ' + (err.message || '') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLeaveTypes();
  }, [userProfile]);

  const generateNextId = (): string => {
    let max = 0;
    leaveTypes.forEach((lt) => {
      const match = lt.leaveTypeId?.match(/^LT-(\d+)$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > max) max = num;
      }
    });
    return `LT-${String(max + 1).padStart(3, '0')}`;
  };

  const handleOpenAdd = () => {
    const nextId = generateNextId();
    setFormData({
      leaveTypeId: nextId,
      leaveTypeName: '',
      leaveCode: '',
      category: 'Card Leaves',
      quotaType: 'Fixed Quota',
      quotaPeriod: 'Monthly',
      allowedOccurrences: 1,
      maximumQuota: 10,
      maxAllowedPerRequest: 10,
      minimumServiceDays: 1,
      allowCarryForward: false,
      maximumCarryForward: 0,
      displayOrder: leaveTypes.length + 1,
      status: 'Active',
    });
    setIsEditing(false);
    setModalError(null);
    setShowModal(true);
  };

  const handleOpenEdit = (lt: LeaveType) => {
    const cat = lt.category || 'Card Leaves';
    let qType: QuotaType = lt.quotaType || 'Fixed Quota';
    if (qType === ('Standard' as any)) qType = 'Fixed Quota';

    setFormData({
      leaveTypeId: lt.leaveTypeId,
      leaveTypeName: lt.leaveTypeName,
      leaveCode: lt.leaveCode || lt.leaveTypeName,
      category: cat,
      quotaType: qType,
      quotaPeriod: lt.quotaPeriod || 'Monthly',
      allowedOccurrences: lt.allowedOccurrences || 1,
      maximumQuota: lt.maximumQuota ?? lt.totalQuota ?? 0,
      maxAllowedPerRequest: lt.maxAllowedPerRequest ?? (lt.maximumQuota || 1),
      minimumServiceDays: lt.minimumServiceDays ?? 1,
      allowCarryForward: !!lt.allowCarryForward,
      maximumCarryForward: lt.maximumCarryForward ?? 0,
      displayOrder: lt.displayOrder || 1,
      status: lt.status || 'Active',
    });
    setIsEditing(true);
    setModalError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPM) {
      setModalError('Only the Production Manager can configure Leave Types.');
      return;
    }

    const cleanName = formData.leaveTypeName.trim();
    const cleanCode = formData.leaveCode.trim() || cleanName;

    if (!cleanName) {
      setModalError('Leave Type Name is required.');
      return;
    }
    if (!formData.leaveTypeId.trim()) {
      setModalError('Leave Type ID is required.');
      return;
    }

    // Backend validation for Category vs QuotaType
    if (formData.category === 'Card Leaves' && !['Fixed Quota', 'Unlimited'].includes(formData.quotaType)) {
      setModalError('Card Leaves must use either Fixed Quota or Unlimited.');
      return;
    }
    if (formData.category === 'Monthly Off Leaves' && formData.quotaType !== 'Periodic Quota') {
      setModalError('Monthly Off Leaves must use Periodic Quota.');
      return;
    }
    if ((formData.category === 'Gazetted Leaves' || formData.category === 'Islamic Holidays') && formData.quotaType !== 'Event-Based') {
      setModalError(`${formData.category} must use Event-Based Quota Type.`);
      return;
    }

    // Check duplicate name or code (excluding current editing item)
    const duplicate = leaveTypes.some((lt) => {
      if (isEditing && lt.leaveTypeId === formData.leaveTypeId) return false;
      return (
        lt.leaveTypeName.toLowerCase().trim() === cleanName.toLowerCase() ||
        (lt.leaveCode && lt.leaveCode.toLowerCase().trim() === cleanCode.toLowerCase())
      );
    });

    if (duplicate) {
      setModalError('A Leave Type with the same name or code already exists.');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      const now = new Date().toISOString();
      const moMeta = formData.category === 'Monthly Off Leaves' ? resolveMonthlyOffMetadata(cleanName || formData.leaveTypeId) : null;

      const isFixedQuota = formData.quotaType === 'Fixed Quota';
      const isUnlimited = formData.quotaType === 'Unlimited';

      const payload: LeaveType = {
        leaveTypeId: formData.leaveTypeId.trim(),
        leaveTypeName: cleanName,
        leaveCode: cleanCode,
        category: formData.category,
        quotaType: formData.quotaType,
        quotaPeriod: formData.quotaType === 'Periodic Quota' ? formData.quotaPeriod : undefined,
        allowedOccurrences: formData.quotaType === 'Periodic Quota' ? Number(formData.allowedOccurrences || 1) : undefined,
        maximumQuota: isUnlimited || formData.quotaType === 'Event-Based' || formData.quotaType === 'Periodic Quota' ? 0 : Number(formData.maximumQuota || 0),
        totalQuota: isUnlimited || formData.quotaType === 'Event-Based' || formData.quotaType === 'Periodic Quota' ? 0 : Number(formData.maximumQuota || 0),
        maxAllowedPerRequest: Number(formData.maxAllowedPerRequest || 1),
        minimumServiceDays: Number(formData.minimumServiceDays || 0),
        allowCarryForward: isFixedQuota ? formData.allowCarryForward : false,
        maximumCarryForward: isFixedQuota && formData.allowCarryForward ? Number(formData.maximumCarryForward || 0) : 0,
        displayOrder: Number(formData.displayOrder || 1),
        status: formData.status,
        ...(moMeta ? { monthNumber: moMeta.monthNumber, monthToken: moMeta.monthToken, fyMonthOrder: moMeta.fyMonthOrder } : {}),
        createdDate: isEditing ? (leaveTypes.find((l) => l.leaveTypeId === formData.leaveTypeId)?.createdDate || now) : now,
        createdBy: userProfile?.fullName || 'Production Manager',
        lastUpdated: now,
        lastUpdatedBy: userProfile?.fullName || 'Production Manager',
      };

      await setDoc(doc(db, 'LeaveTypes', payload.leaveTypeId), removeUndefinedFields(payload), { merge: true });

      setNotification({
        type: 'success',
        text: `Leave Type "${payload.leaveTypeName}" (${payload.leaveTypeId}) saved successfully.`,
      });
      setShowModal(false);
      await loadLeaveTypes();
    } catch (err: any) {
      console.error('Failed to save leave type:', err);
      setModalError('Failed to save leave type: ' + (err.message || ''));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (lt: LeaveType) => {
    if (!isPM) return;
    const nextStatus = lt.status === 'Active' ? 'Inactive' : 'Active';
    try {
      await updateDoc(doc(db, 'LeaveTypes', lt.leaveTypeId), {
        status: nextStatus,
        lastUpdated: new Date().toISOString(),
        lastUpdatedBy: userProfile?.fullName || 'Production Manager',
      });
      setNotification({
        type: 'success',
        text: `Leave Type "${lt.leaveTypeName}" status set to ${nextStatus}.`,
      });
      await loadLeaveTypes();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to update status: ' + (err.message || '') });
    }
  };

  const handleDelete = async () => {
    if (!isPM || !deletingLt) return;
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'LeaveTypes', deletingLt.leaveTypeId));
      setNotification({
        type: 'success',
        text: `Leave Type "${deletingLt.leaveTypeName}" (${deletingLt.leaveTypeId}) deleted successfully.`,
      });
      setDeletingLt(null);
      await loadLeaveTypes();
    } catch (err: any) {
      setNotification({ type: 'error', text: 'Failed to delete leave type: ' + (err.message || '') });
    } finally {
      setIsDeleting(false);
    }
  };

  // Filtered leave types
  const filteredList = useMemo(() => {
    return leaveTypes.filter((lt) => {
      if (categoryFilter !== 'ALL' && lt.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = lt.leaveTypeName.toLowerCase().includes(q);
        const matchCode = (lt.leaveCode || '').toLowerCase().includes(q);
        const matchId = lt.leaveTypeId.toLowerCase().includes(q);
        if (!matchName && !matchCode && !matchId) return false;
      }
      return true;
    });
  }, [leaveTypes, categoryFilter, searchQuery]);

  if (!canViewLeaveTypes) {
    return (
      <div className="p-8 text-center bg-white border border-slate-200 rounded-2xl max-w-md mx-auto space-y-3 shadow-sm my-8">
        <Shield className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Access Denied</h2>
        <p className="text-xs text-slate-500">
          You do not have permission to access Leave Types.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600" />
            Leave Types Master
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage company leave definitions, quotas, maximum request limits, service requirements, and carry-forward rules.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadLeaveTypes}
            className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          {isPM && (
            <button
              type="button"
              onClick={handleOpenAdd}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add New Leave Type</span>
            </button>
          )}
        </div>
      </div>

      {notification && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between gap-3 ${
            notification.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-800'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>{notification.text}</span>
          </div>
          <button onClick={() => setNotification(null)} className="cursor-pointer text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="p-4 bg-white border border-slate-200 rounded-2xl flex flex-col md:flex-row items-center justify-between gap-3 shadow-xs">
        <div className="relative w-full md:w-80">
          <input
            type="text"
            data-search-box="true"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, code, or ID..."
            className="w-full pl-3 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0">
          {[
            { id: 'ALL', label: 'All Categories' },
            { id: 'Card Leaves', label: 'Card Leaves' },
            { id: 'Monthly Off Leaves', label: 'Monthly Off' },
            { id: 'Gazetted Leaves', label: 'Gazetted Leaves' },
            { id: 'Islamic Holidays', label: 'Islamic Holidays' },
          ].map((cat) => (
            <button
              key={cat.id}
              onClick={() => setCategoryFilter(cat.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                categoryFilter === cat.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Leave Types Master Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[800px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 w-12 text-center">#</th>
                <th className="py-3 px-4">Leave Type</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Quota Type</th>
                <th className="py-3 px-4 text-center">Maximum Quota</th>
                <th className="py-3 px-4 text-center">Max / Request</th>
                <th className="py-3 px-4 text-center">Min Service</th>
                <th className="py-3 px-4 text-center">Carry Forward</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredList.map((lt, idx) => (
                <tr key={`${lt.leaveTypeId}-${idx}`} className="hover:bg-slate-50/80 transition">
                  <td className="py-3 px-4 text-slate-400 font-mono text-[11px] text-center">
                    {lt.displayOrder || idx + 1}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{lt.leaveTypeName}</span>
                      {lt.leaveCode && (
                        <span className="text-[10px] font-mono bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded border border-slate-200">
                          {lt.leaveCode}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-slate-400">{lt.leaveTypeId}</span>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border ${
                        lt.category === 'Monthly Off Leaves'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : lt.category === 'Gazetted Leaves'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : lt.category === 'Islamic Holidays'
                          ? 'bg-purple-50 text-purple-700 border-purple-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {lt.category}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                        lt.quotaType === 'Unlimited' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {lt.quotaType || 'Standard'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-center font-bold text-slate-800">
                    {lt.quotaType === 'Unlimited' ? (
                      <span className="text-amber-600">Unlimited</span>
                    ) : (
                      <span>{lt.maximumQuota ?? lt.totalQuota ?? 0} days</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-center font-semibold text-slate-700">
                    {lt.maxAllowedPerRequest ?? lt.maximumQuota ?? 1} days
                  </td>
                  <td className="py-3 px-4 text-center text-slate-600">
                    {lt.minimumServiceDays ?? 1} days
                  </td>
                  <td className="py-3 px-4 text-center">
                    {lt.allowCarryForward ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 text-[11px] font-semibold">
                        <Check className="w-3 h-3 text-emerald-600" />
                        Max {lt.maximumCarryForward ?? 0}d
                      </span>
                    ) : (
                      <span className="text-slate-400 text-[11px]">No</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-center">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        lt.status === 'Active'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-500 border border-slate-200'
                      }`}
                    >
                      {lt.status || 'Active'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setViewingLt(lt)}
                        className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                        title="View Details"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {isPM && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(lt)}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                            title="Edit Configuration"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(lt)}
                            className={`p-1.5 rounded-lg transition cursor-pointer text-xs font-semibold ${
                              lt.status === 'Active'
                                ? 'text-amber-600 hover:bg-amber-50'
                                : 'text-emerald-600 hover:bg-emerald-50'
                            }`}
                            title={lt.status === 'Active' ? 'Set Inactive' : 'Set Active'}
                          >
                            {lt.status === 'Active' ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingLt(lt)}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                            title="Delete Leave Type"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {filteredList.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    No leave types found matching the criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-xl border border-slate-200 space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-5 h-5 text-blue-600" />
                <span>{isEditing ? 'Edit Leave Type' : 'Add New Leave Type'}</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Leave Type ID <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    disabled={isEditing}
                    value={formData.leaveTypeId}
                    onChange={(e) => setFormData({ ...formData, leaveTypeId: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono disabled:opacity-60"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Leave Type Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.leaveTypeName}
                    onChange={(e) => setFormData({ ...formData, leaveTypeName: e.target.value })}
                    placeholder="e.g. Annual Leave, Paternity Leave"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Leave Code (Short Name)
                  </label>
                  <input
                    type="text"
                    value={formData.leaveCode}
                    onChange={(e) => setFormData({ ...formData, leaveCode: e.target.value })}
                    placeholder="e.g. AL, PL"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono uppercase"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Category <span className="text-rose-500">*</span></label>
                  <select
                    value={formData.category}
                    onChange={(e) => handleCategoryChange(e.target.value as LeaveCategory)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    <option value="Card Leaves">Card Leaves</option>
                    <option value="Monthly Off Leaves">Monthly Off Leaves</option>
                    <option value="Gazetted Leaves">Gazetted Leaves</option>
                    <option value="Islamic Holidays">Islamic Holidays</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Quota Type <span className="text-rose-500">*</span></label>
                  <select
                    value={formData.quotaType}
                    onChange={(e) => handleQuotaTypeChange(e.target.value as QuotaType)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  >
                    {formData.category === 'Card Leaves' && (
                      <>
                        <option value="Fixed Quota">Fixed Quota</option>
                        <option value="Unlimited">Unlimited</option>
                      </>
                    )}
                    {formData.category === 'Monthly Off Leaves' && (
                      <option value="Periodic Quota">Periodic Quota</option>
                    )}
                    {(formData.category === 'Gazetted Leaves' || formData.category === 'Islamic Holidays') && (
                      <option value="Event-Based">Event-Based</option>
                    )}
                  </select>
                </div>

                {formData.quotaType === 'Fixed Quota' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Maximum Quota (Entitlement Cap) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={getFieldValue('maximumQuota', formData.maximumQuota)}
                      onChange={(e) => handleFieldChange('maximumQuota', e.target.value)}
                      onBlur={() => handleFieldBlur('maximumQuota', formData.maximumQuota)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                    />
                    <p className="text-[10px] text-slate-400 mt-0.5">Maximum annual entitlement assignable in Quota Setup.</p>
                  </div>
                )}

                {formData.quotaType === 'Periodic Quota' && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Quota Period</label>
                      <input
                        type="text"
                        disabled
                        value={formData.quotaPeriod || 'Monthly'}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700"
                      />
                      <p className="text-[10px] text-slate-400 mt-0.5">Fixed period for Monthly Off leaves.</p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Allowed Occurrences</label>
                      <input
                        type="text"
                        disabled
                        value={formData.allowedOccurrences || 1}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-700"
                      />
                      <p className="text-[10px] text-slate-400 mt-0.5">Max 1 occurrence per month.</p>
                    </div>
                  </>
                )}

                {formData.quotaType === 'Event-Based' && (
                  <div className="sm:col-span-2 p-3 bg-blue-50/70 border border-blue-200 rounded-xl flex items-start gap-2 text-xs text-blue-800">
                    <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold block">Event-Based Entitlement</span>
                      <p className="text-[11px] text-blue-700">
                        Leave days and calendar dates for this type are configured per Financial Year under <strong>Gazetted / Islamic Holiday Events</strong>.
                      </p>
                    </div>
                  </div>
                )}

                {formData.quotaType === 'Unlimited' && (
                  <div className="sm:col-span-2 p-3 bg-amber-50/70 border border-amber-200 rounded-xl flex items-start gap-2 text-xs text-amber-800">
                    <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold block">Unlimited Entitlement</span>
                      <p className="text-[11px] text-amber-700">
                        Used for Leave Without Pay (LWP). Requests are bound only by maximum per request limit.
                      </p>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Maximum Allowed Per Request
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={getFieldValue('maxAllowedPerRequest', formData.maxAllowedPerRequest)}
                    onChange={(e) => handleFieldChange('maxAllowedPerRequest', e.target.value)}
                    onBlur={() => handleFieldBlur('maxAllowedPerRequest', formData.maxAllowedPerRequest, 1)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono"
                    required
                  />
                  <p className="text-[10px] text-slate-400 mt-0.5">Max days requested in a single leave transaction.</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Minimum Service Required (Days)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={getFieldValue('minimumServiceDays', formData.minimumServiceDays)}
                    onChange={(e) => handleFieldChange('minimumServiceDays', e.target.value)}
                    onBlur={() => handleFieldBlur('minimumServiceDays', formData.minimumServiceDays)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono"
                  />
                  <p className="text-[10px] text-slate-400 mt-0.5">e.g. 365 days for AL, 1 day for CL/SL.</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Display Order</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={getFieldValue('displayOrder', formData.displayOrder)}
                    onChange={(e) => handleFieldChange('displayOrder', e.target.value)}
                    onBlur={() => handleFieldBlur('displayOrder', formData.displayOrder, 1)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              {/* Carry Forward Section - Only for Card Leaves with Fixed Quota */}
              {formData.category === 'Card Leaves' && formData.quotaType === 'Fixed Quota' && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-semibold text-slate-800">Allow Carry Forward</span>
                      <p className="text-[10px] text-slate-400">Can unused balance carry over to next Financial Year?</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={formData.allowCarryForward}
                      onChange={(e) => setFormData({ ...formData, allowCarryForward: e.target.checked })}
                      className="w-4 h-4 text-blue-600 rounded cursor-pointer"
                    />
                  </div>

                  {formData.allowCarryForward && (
                    <div className="pt-2 border-t border-slate-200">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Maximum Carry Forward Days
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={getFieldValue('maximumCarryForward', formData.maximumCarryForward)}
                        onChange={(e) => handleFieldChange('maximumCarryForward', e.target.value)}
                        onBlur={() => handleFieldBlur('maximumCarryForward', formData.maximumCarryForward)}
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : isEditing ? 'Update Leave Type' : 'Create Leave Type'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Details Modal */}
      {viewingLt && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Info className="w-5 h-5 text-blue-600" />
                <span>Leave Type Details</span>
              </h2>
              <button
                type="button"
                onClick={() => setViewingLt(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Name:</span>
                <span className="font-bold text-slate-900">{viewingLt.leaveTypeName}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Code:</span>
                <span className="font-mono font-bold text-slate-700">{viewingLt.leaveCode || 'N/A'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">ID:</span>
                <span className="font-mono text-slate-700">{viewingLt.leaveTypeId}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Category:</span>
                <span className="font-semibold text-slate-800">{viewingLt.category}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Maximum Quota:</span>
                <span className="font-bold text-slate-900">
                  {viewingLt.quotaType === 'Unlimited' ? 'Unlimited' : `${viewingLt.maximumQuota ?? viewingLt.totalQuota ?? 0} days`}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Maximum Allowed Per Request:</span>
                <span className="font-semibold text-slate-800">{viewingLt.maxAllowedPerRequest ?? 1} days</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Minimum Service Required:</span>
                <span className="font-semibold text-slate-800">{viewingLt.minimumServiceDays ?? 1} days</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Carry Forward Allowed:</span>
                <span className="font-semibold text-slate-800">
                  {viewingLt.allowCarryForward ? `Yes (Max ${viewingLt.maximumCarryForward ?? 0} days)` : 'No'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100">
                <span className="text-slate-500 font-medium">Combined Leave Permitted:</span>
                <span className="font-semibold text-slate-800">{viewingLt.allowCombinedLeave !== false ? 'Yes' : 'No'}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-slate-500 font-medium">Status:</span>
                <span className={`font-bold ${viewingLt.status === 'Active' ? 'text-emerald-600' : 'text-slate-500'}`}>
                  {viewingLt.status}
                </span>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setViewingLt(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingLt && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="p-2.5 bg-rose-50 rounded-xl">
                <Trash2 className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Delete Leave Type</h3>
                <p className="text-xs text-slate-500">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Are you sure you want to delete <span className="font-bold text-slate-900">"{deletingLt.leaveTypeName}"</span> ({deletingLt.leaveTypeId})?
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingLt(null)}
                className="px-3.5 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={isDeleting}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
