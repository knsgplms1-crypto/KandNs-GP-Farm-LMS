import { auth, db } from '../src/firebase';
import { signInWithEmailAndPassword } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  getDoc,
  writeBatch,
} from 'firebase/firestore';
import { isQuotaBasedLeaveType } from '../src/utils/leaveCalculations';
import { Employee, LeaveType } from '../src/types';

async function run() {
  console.log('--- ISOLATING WRITE 3 IN syncAuthoritativeFirestoreLeaveData ---');
  await signInWithEmailAndPassword(auth, 'test_diag_1794579021197@knsgp.com', 'TestPass123!');
  console.log('Signed in. UID:', auth.currentUser?.uid);

  const empDoc = await getDoc(doc(db, 'Employees', '131034'));
  const employee = empDoc.data() as Employee;
  const ltSnap = await getDocs(collection(db, 'LeaveTypes'));
  const leaveTypes = ltSnap.docs.map(d => d.data() as LeaveType);

  const quotaTypes = leaveTypes.filter(isQuotaBasedLeaveType);
  console.log('Quota-based leave types count:', quotaTypes.length);
  quotaTypes.forEach(lt => console.log(' -', lt.leaveTypeId, lt.leaveTypeName, lt.category));

  // Test 3A: EmployeeQuotas for each leave type
  for (const lt of quotaTypes) {
    const quotaDocId = `${employee.employeeId}_FY-2026-27_${lt.leaveTypeId}`;
    console.log(`\nTesting Write to EmployeeQuotas/${quotaDocId}...`);
    try {
      const b = writeBatch(db);
      b.set(
        doc(db, 'EmployeeQuotas', quotaDocId),
        {
          id: quotaDocId,
          employeeId: employee.employeeId,
          employeeName: employee.employeeName,
          farmId: employee.farm,
          designation: employee.designation,
          financialYearId: 'FY-2026-27',
          financialYearName: 'FY 2026 27',
          leaveTypeId: lt.leaveTypeId,
          leaveTypeName: lt.leaveTypeName,
          category: lt.category,
          quotaType: 'Standard',
          originalQuota: 10,
          adjustments: 0,
          revisedQuota: 10,
          carryForward: 0,
          used: 1,
          encashed: 0,
          remaining: 9,
          lastUpdated: new Date().toISOString(),
          lastUpdatedBy: 'Diagnostic PM',
        },
        { merge: true }
      );
      await b.commit();
      console.log(`✓ SUCCESS: EmployeeQuotas/${quotaDocId}`);
    } catch (err: any) {
      console.error(`✕ FAILED: EmployeeQuotas/${quotaDocId}:`, err.message);
    }
  }

  // Test 3B: LeaveBalances for each leave type
  for (const lt of quotaTypes) {
    const balDocId = `${employee.employeeId}_${lt.leaveTypeId}`;
    console.log(`\nTesting Write to LeaveBalances/${balDocId}...`);
    try {
      const b = writeBatch(db);
      b.set(
        doc(db, 'LeaveBalances', balDocId),
        {
          employeeId: employee.employeeId,
          leaveTypeId: lt.leaveTypeId,
          totalQuota: 10,
          used: 1,
          remaining: 9,
        },
        { merge: true }
      );
      await b.commit();
      console.log(`✓ SUCCESS: LeaveBalances/${balDocId}`);
    } catch (err: any) {
      console.error(`✕ FAILED: LeaveBalances/${balDocId}:`, err.message);
    }
  }

  process.exit(0);
}

run().catch(e => {
  console.error('Fatal error:', e);
  process.exit(1);
});
