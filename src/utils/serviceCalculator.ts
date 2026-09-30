export const calculateTotalService = (joiningDateStr?: string, targetDateStr?: string): string => {
  if (!joiningDateStr || typeof joiningDateStr !== 'string') return '0 Years, 0 Months, 0 Days';

  const cleanStr = joiningDateStr.trim();
  const parts = cleanStr.split('-');
  if (parts.length !== 3) return '0 Years, 0 Months, 0 Days';

  const startY = parseInt(parts[0], 10);
  const startM = parseInt(parts[1], 10) - 1; // 0-indexed month
  const startD = parseInt(parts[2], 10);

  if (isNaN(startY) || isNaN(startM) || isNaN(startD)) return '0 Years, 0 Months, 0 Days';

  const endDate = targetDateStr ? new Date(targetDateStr) : new Date();
  const endY = endDate.getFullYear();
  const endM = endDate.getMonth();
  const endD = endDate.getDate();

  let years = endY - startY;
  let months = endM - startM;
  let days = endD - startD;

  if (days < 0) {
    months -= 1;
    // Get last day of previous month relative to end date
    const prevMonthDate = new Date(endY, endM, 0);
    days += prevMonthDate.getDate();
  }

  if (months < 0) {
    years -= 1;
    months += 12;
  }

  if (years < 0) return '0 Years, 0 Months, 0 Days';

  const yLabel = years === 1 ? 'Year' : 'Years';
  const mLabel = months === 1 ? 'Month' : 'Months';
  const dLabel = days === 1 ? 'Day' : 'Days';

  return `${years} ${yLabel}, ${months} ${mLabel}, ${days} ${dLabel}`;
};
