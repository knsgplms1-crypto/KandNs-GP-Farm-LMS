import React from 'react';
import {
  Employee,
  Farm,
  LeaveType,
  LeaveRecord,
  LeaveExtension,
  LeaveClosure,
} from '../../types';
import { LeaveBalancesModule } from './LeaveBalancesModule';

interface LeaveBalanceTableProps {
  employees: Employee[];
  farms: Farm[];
  leaveTypes: LeaveType[];
  leaveRecords: LeaveRecord[];
  allExtensions: LeaveExtension[];
  allClosures: LeaveClosure[];
  isPM: boolean;
  isGuest: boolean;
  userFarmId: string;
  onAssignLeave?: (employeeId: string, farmId: string) => void;
}

export const LeaveBalanceTable: React.FC<LeaveBalanceTableProps> = ({
  employees,
  farms,
  leaveTypes,
  leaveRecords,
  allExtensions,
  allClosures,
  isPM,
  isGuest,
  userFarmId,
  onAssignLeave,
}) => {
  return (
    <LeaveBalancesModule
      employees={employees}
      farms={farms}
      leaveTypes={leaveTypes}
      leaveRecords={leaveRecords}
      allExtensions={allExtensions}
      allClosures={allClosures}
      isPM={isPM}
      isGuest={isGuest}
      userFarmId={userFarmId}
      onAssignLeave={onAssignLeave || (() => {})}
    />
  );
};
