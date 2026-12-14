import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { annualExcelReport, createReportWorkbook, monthlyExcelReport } from "../apps/web/src/lib/export-report.ts";
import { formatWholeMoney } from "../apps/web/src/lib/format-money.ts";

function report(rates, totalRate) {
  const amounts = { salaryEarned: "8100.00", diwaliBonus: "891.00", earnedLeaveSalary: "0.00", closingAdvance: "0.00", finalBonus: "891" };
  return annualExcelReport({
    unit: { id: 1, name: "Test Unit 1" }, startPeriod: "2025-10", endPeriod: "2026-11",
    rows: rates.map((bonusRate, index) => ({ employeeId: index, name: `Worker ${index}`, employeeCode: null, ...amounts, bonusRate })),
    totals: { ...amounts, bonusRate: totalRate },
  });
}

test("monthly export keeps Decimal attendance as numeric Excel values", async () => {
  const data = monthlyExcelReport("Test Unit", [{
    employee: { name: "Worker", employeeCode: null }, isMender: false,
    totalDays: "12.5", shift8Days: "9.5", shift12Days: "3", salaryEarned: "7152.68",
    cashPaid: "0", bankPaid: "0", openingBalance: "0", advanceRequested: "0", closingBalance: "-7152.68",
  }]);
  assert.deepEqual(data.rows[0].slice(2, 5), [12.5, 9.5, 3]);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Payroll");
  sheet.addRows([data.headers, ...data.rows]);
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(await workbook.xlsx.writeBuffer());
  assert.equal(restored.worksheets[0].getCell("C2").value, 12.5);
  assert.equal(restored.worksheets[0].getCell("D2").value, 9.5);
});

test("monthly salary is rounded in screen formatting and the actual exported workbook", async () => {
  const salaries = ["12000.49", "12000.50", "12000.51", "12000.00", "0.49", "0.50"];
  const expected = [12000, 12001, 12001, 12000, 0, 1];
  const data = monthlyExcelReport("Rounded salary", salaries.map((salaryEarned, index) => ({
    employee: { name: `Worker ${index}`, employeeCode: null }, isMender: index % 2 === 1,
    totalDays: "12.5", shift8Days: "9.5", shift12Days: "3", salaryEarned,
    cashPaid: "1.25", bankPaid: "2.75", openingBalance: "0", advanceRequested: "0", closingBalance: "-100.25",
  })));
  assert.equal(data.headers.includes("Sign"), false);
  assert.equal(data.headers.length, 11);
  assert.ok(data.rows.every((row) => row.length === 11));
  assert.deepEqual(data.rows.map((row) => row[5]), expected);
  assert.equal(formatWholeMoney("12000.49"), "₹12,000");
  assert.equal(formatWholeMoney("12000.50"), "₹12,001");
  assert.equal(formatWholeMoney("12000.00"), "₹12,000");

  const workbook = await createReportWorkbook(data);
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(await workbook.xlsx.writeBuffer());
  const sheet = restored.worksheets[0];
  assert.equal(sheet.columnCount, 11);
  expected.forEach((value, index) => {
    assert.equal(sheet.getCell(`F${index + 4}`).value, value);
    assert.equal(sheet.getCell(`F${index + 4}`).numFmt, '#,##0;[Red]-#,##0');
  });
  assert.equal(sheet.getCell("C4").value, 12.5);
  assert.equal(sheet.getCell("G4").value, 1.25);
  assert.equal(sheet.getCell("G4").numFmt, '#,##0.00;[Red]-#,##0.00');
});

test("annual export converts API percentage strings and preserves mixed-rate totals", async () => {
  const data = report(["11.00%", "8.33%"], "Varies");
  assert.equal(data.headers.includes("Sign"), false);
  assert.equal(data.headers.length, 8);
  assert.ok(data.rows.every((row) => row.length === 8));
  assert.equal(data.totals.length, 8);
  assert.deepEqual(data.rows.map((row) => row[3]), [11, 8.33]);
  assert.equal(data.totals[3], "Varies");
  // Read the serialized workbook back to verify Excel receives numeric cells.
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Report");
  sheet.addRows([data.headers, ...data.rows, data.totals]);
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(await workbook.xlsx.writeBuffer());
  assert.equal(restored.worksheets[0].columnCount, 8);
  assert.equal(restored.worksheets[0].getCell("D2").value, 11);
  assert.equal(restored.worksheets[0].getCell("D3").value, 8.33);
  assert.equal(restored.worksheets[0].getCell("D4").value, "Varies");
});

test("annual export handles uniform totals, plain rates, zero and unavailable rates", () => {
  assert.equal(report(["8.33%"], "8.33%").totals[3], 8.33);
  const data = report(["8.33", "0.00%", " 11.00% ", "—", "", "invalid"], "—");
  assert.deepEqual(data.rows.map((row) => row[3]), [8.33, 0, 11, "—", "", "invalid"]);
  assert.equal(data.totals[3], "—");
  assert.equal(report([], "—").rows.length, 0);
});
