import type { Employee, MonthlyReportRow, RecordRow } from "../types.js";

export function buildMonthlyReportRows(records: RecordRow[], employees: Employee[], period: string): MonthlyReportRow[] {
  const rows: MonthlyReportRow[] = [...records];
  const includedWorkers = new Set(records.map((record) => record.employeeId));

  for (const employee of employees) {
    const openingBalance = employee.openingBalance ?? employee.startingAdvanceBalance;
    if (includedWorkers.has(employee.id) || !Number.isFinite(Number(openingBalance)) || Number(openingBalance) <= 0) continue;

    // Show an outstanding advance without inventing attendance, salary, or a new payment.
    rows.push({
      id: null,
      employeeId: employee.id,
      period: `${period}-01T00:00:00.000Z`,
      isMender: false,
      mendingMetres: null,
      mendingRate: null,
      totalDays: 0,
      shift8Days: 0,
      shift12Days: 0,
      shift8Rate: "0",
      shift12Rate: "0",
      salaryEarned: "0",
      cashPaid: "0",
      bankPaid: "0",
      advanceRequested: "0",
      openingBalance,
      closingBalance: openingBalance,
      employee: { id: employee.id, name: employee.name, employeeCode: employee.employeeCode },
    });
    includedWorkers.add(employee.id);
  }

  return rows.sort((a, b) => a.employee.name.localeCompare(b.employee.name) || a.employeeId - b.employeeId);
}
