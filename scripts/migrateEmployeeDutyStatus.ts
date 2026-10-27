import { initializeFirebaseAdmin } from '../server/firebaseAdmin';
import dotenv from 'dotenv';
dotenv.config();

export interface MigrationSummary {
  totalProcessed: number;
  totalUpdated: number;
  totalSkipped: number;
  totalFailed: number;
  failedEmployeeIds: string[];
}

export async function migrateEmployees(): Promise<MigrationSummary> {
  const { db, error } = initializeFirebaseAdmin();
  if (error || !db) {
    throw new Error('Firebase Admin database initialization failed: ' + (error || 'Database is null'));
  }

  console.log('--- Starting Employee Status & Duty Status Migration ---');
  const snap = await db.collection('Employees').get();
  const totalEmployees = snap.size;
  console.log(`Discovered ${totalEmployees} total employee records in database.`);

  const summary: MigrationSummary = {
    totalProcessed: totalEmployees,
    totalUpdated: 0,
    totalSkipped: 0,
    totalFailed: 0,
    failedEmployeeIds: [],
  };

  const BATCH_SIZE = 50;
  let currentBatch = db.batch();
  let batchOpsCount = 0;

  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    const empId = docSnap.id;

    // Check if the record already has the target values
    const alreadyMigrated =
      data.employeeStatus === 'Active' &&
      data.employmentStatus === 'Active' &&
      data.dutyStatus === 'Present / On Duty';

    if (alreadyMigrated) {
      summary.totalSkipped++;
      continue;
    }

    try {
      currentBatch.update(docSnap.ref, {
        employeeStatus: 'Active',
        employmentStatus: 'Active',
        dutyStatus: 'Present / On Duty',
        lastUpdated: new Date().toISOString(),
      });
      batchOpsCount++;
      summary.totalUpdated++;

      if (batchOpsCount >= BATCH_SIZE) {
        await currentBatch.commit();
        currentBatch = db.batch();
        batchOpsCount = 0;
      }
    } catch (err: any) {
      console.error(`Failed to stage update for employee ${empId}:`, err);
      summary.totalFailed++;
      summary.failedEmployeeIds.push(empId);
    }
  }

  if (batchOpsCount > 0) {
    try {
      await currentBatch.commit();
    } catch (err: any) {
      console.error('Failed to commit remaining migration batch:', err);
      summary.totalFailed += batchOpsCount;
      summary.totalUpdated -= batchOpsCount;
    }
  }

  console.log('--- Migration Execution Summary ---');
  console.log(`Total Records Processed : ${summary.totalProcessed}`);
  console.log(`Total Records Updated   : ${summary.totalUpdated}`);
  console.log(`Total Records Skipped   : ${summary.totalSkipped} (already had target values)`);
  console.log(`Total Records Failed    : ${summary.totalFailed}`);
  if (summary.failedEmployeeIds.length > 0) {
    console.log(`Failed IDs              : ${summary.failedEmployeeIds.join(', ')}`);
  }

  return summary;
}

// Allow direct CLI execution
if (process.argv[1]?.endsWith('migrateEmployeeDutyStatus.ts')) {
  migrateEmployees()
    .then((summary) => {
      console.log('Migration finished successfully!');
      process.exit(summary.totalFailed > 0 ? 1 : 0);
    })
    .catch((err) => {
      console.error('Fatal migration error:', err);
      process.exit(1);
    });
}
