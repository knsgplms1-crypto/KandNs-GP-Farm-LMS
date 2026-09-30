import { LeaveType, Designation, WebsiteSystemSettings } from './types';

export const AUTHORITATIVE_DESIGNATIONS: string[] = [
  'Artificial Insemination Supervisor',
  'Artificial Inseminator',
  'Assistant Farm Manager',
  'Bio Man',
  'Cook',
  'Driver',
  'Electrician',
  'Egg Room Attendant',
  'Egg Room Supervisor',
  'Farm Manager',
  'Farm Officer',
  'Flock Man',
  'Foreman',
  'Gardener',
  'Imam',
  'Laundryman',
  'Loader',
  'Office Boy',
  'Office Clerk',
  'Poultry Attendant',
  'Security Guard',
  'Security Incharge',
  'Security Supervisor',
  'Senior Supervisor',
  'Shed Supervisor',
  'Sweeper',
  'Washerman',
  'Welder',
];

export interface InitialLeaveTypeDefinition {
  name: string;
  category: 'Card Leaves' | 'Monthly Off Leaves' | 'Gazetted Leaves' | 'Eid Leaves';
  quotaType: 'Standard' | 'Unlimited';
  defaultQuota: number;
}

export const AUTHORITATIVE_LEAVE_TYPES: InitialLeaveTypeDefinition[] = [
  // 1-4: Card Leaves
  { name: 'AL', category: 'Card Leaves', quotaType: 'Standard', defaultQuota: 26 },
  { name: 'CL', category: 'Card Leaves', quotaType: 'Standard', defaultQuota: 10 },
  { name: 'SL', category: 'Card Leaves', quotaType: 'Standard', defaultQuota: 8 },
  { name: 'LWP', category: 'Card Leaves', quotaType: 'Unlimited', defaultQuota: 999999 },

  // 5-16: Monthly Off Leaves
  { name: 'Jan Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Feb Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Mar Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Apr Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'May Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Jun Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Jul Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Aug Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Sep Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Oct Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Nov Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },
  { name: 'Dec Off', category: 'Monthly Off Leaves', quotaType: 'Standard', defaultQuota: 4 },

  // 17-26: Gazetted Leaves
  { name: '9 Muharram', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '10 Muharram', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '14 Aug', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '26 Aug', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '9 Nov', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '25 Dec', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '5 Feb', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '23 Mar', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '1 May', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: '28 May', category: 'Gazetted Leaves', quotaType: 'Standard', defaultQuota: 1 },

  // 27-34: Eid Leaves
  { name: 'Eid ul Fiter 1st Day', category: 'Eid Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: 'Eid ul Fiter 2nd Day', category: 'Eid Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: 'Eid ul Fiter 3rd Day', category: 'Eid Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: 'Eid ul Fiter 4th Day', category: 'Eid Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: 'Eid ul Azha 1st Day', category: 'Eid Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: 'Eid ul Azha 2nd Day', category: 'Eid Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: 'Eid ul Azha 3rd Day', category: 'Eid Leaves', quotaType: 'Standard', defaultQuota: 1 },
  { name: 'Eid ul Azha 4th Day', category: 'Eid Leaves', quotaType: 'Standard', defaultQuota: 1 },
];

export const INITIAL_SYSTEM_SETTINGS: WebsiteSystemSettings = {
  companyName: "K&N's GP Poultry Farm",
  websiteTitle: "Leave Management System",
  developerName: "Sajjad Ahmad",
  developerEmail: "sajjad.ahmad@knsgp.com",
  developerWhatsApp: "+92 300 0000000",
  mainPageInformation: "Official Employee & Leave Management Portal for K&N's Grand Parent (GP) Poultry Farm operations.",
};
