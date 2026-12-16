import { ExcelExportButton } from "../../components/ExcelExportButton.js";
import { monthlyExcelReport } from "../../lib/export-report.js";
import { FileDown } from "lucide-react";
import type { MonthlyReportRow } from "../../types.js";
import { formatMoney, formatWholeMoney, money } from "../../lib/format-money.js";

export function PayrollReport({ unitSelected, title, records, onPrint, onEdit }: {
  unitSelected: boolean;
  title: string;
  records: MonthlyReportRow[];
  onPrint: () => void;
  onEdit: (record: MonthlyReportRow) => void;
}) {
  // Sum the same rounded earnings shown in each row, including older saved entries.
  const reportTotal = records.reduce((sum, row) => sum + Math.round(money(row.salaryEarned)), 0);

  return <section className="report-section monthly-report-section" aria-labelledby="monthly-report-title"><h2 id="monthly-report-title" className="report-section-title">Monthly report</h2>
    <div className="panel report-panel"><div className="report-head"><div><h2>{unitSelected ? title : "Salary report"}</h2><p>{records.length} worker{records.length === 1 ? "" : "s"} · earned total {formatWholeMoney(reportTotal)}</p></div><div className="report-actions"><ExcelExportButton disabled={!unitSelected} report={monthlyExcelReport(title, records)} /><button className="button button-outline" aria-label="Print / Save PDF" title="Print / Save PDF" disabled={!unitSelected} onClick={onPrint}><FileDown size={17} /> Print / Save PDF</button></div></div>
      <div className="table-wrap"><table><thead><tr><th>Worker name</th><th>Days</th><th>Salary earned</th><th>Cash paid</th><th>Bank paid</th><th>Opening advance</th><th>New advance issued</th><th>Closing advance</th><th className="signature-column">Sign</th><th className="screen-only">Edit</th></tr></thead><tbody>{records.map((row) => <tr key={row.employeeId}><td><strong>{row.employee.name}</strong>{row.employee.employeeCode && <small>{row.employee.employeeCode}</small>}{row.id === null && <small>Advance only</small>}</td><td>{row.isMender ? "–" : <>{row.totalDays}<small>8h {row.shift8Days} · 12h {row.shift12Days}</small></>}</td><td>{formatWholeMoney(row.salaryEarned)}</td><td>{formatMoney(row.cashPaid)}</td><td>{formatMoney(row.bankPaid)}</td><td>{formatMoney(row.openingBalance)}</td><td>{formatMoney(row.advanceRequested)}</td><td className={money(row.closingBalance) < 0 ? "balance-held" : "balance-advance"}>{formatMoney(row.closingBalance)}</td><td className="signature-column"></td><td className="screen-only"><button className="button edit-button" aria-label={`${row.id === null ? "Enter" : "Edit"} payroll for ${row.employee.name}`} onClick={() => onEdit(row)}>{row.id === null ? "Enter payroll" : "Edit"}</button></td></tr>)}{!records.length && <tr><td colSpan={9} className="empty-row">No payroll entries for this unit and month yet.</td></tr>}</tbody></table></div>
    </div>
  </section>;
}
