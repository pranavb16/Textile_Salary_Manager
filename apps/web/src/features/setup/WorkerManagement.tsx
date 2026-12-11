import { useRef, useState, type FormEvent } from "react";
import { createEmployeeSchema, type CreateEmployeeInput } from "@salary/contracts";
import type { Employee } from "../../types.js";
import { formatMoney } from "../../lib/format-money.js";

export function WorkerManagement({ employees, loading, onSave, onDelete }: {
  employees: Employee[];
  loading: boolean;
  onSave: (id: number, input: CreateEmployeeInput) => Promise<void>;
  onDelete: (employee: Employee) => Promise<void>;
}) {
  const [editing, setEditing] = useState<Employee | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [balance, setBalance] = useState("0");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const validation = createEmployeeSchema.safeParse({ name, employeeCode: code, startingAdvanceBalance: balance, unitId: editing?.unitId ?? 0 });
  const errors = submitted && !validation.success ? validation.error.flatten().fieldErrors : {};

  function edit(employee: Employee) {
    setEditing(employee); setName(employee.name); setCode(employee.employeeCode ?? "");
    setBalance(employee.startingAdvanceBalance); setSubmitted(false); setError("");
  }

  async function save(event: FormEvent) {
    event.preventDefault(); setSubmitted(true); setError("");
    if (!editing || !validation.success || inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try { await onSave(editing.id, validation.data); setEditing(null); setSubmitted(false); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update the worker."); }
    finally { inFlight.current = false; setBusy(false); }
  }

  async function remove(employee: Employee) {
    if (inFlight.current) return;
    if (!window.confirm(`Delete ${employee.name} from this unit? Workers with payroll history will become inactive and their records will remain available for reports. Workers without records will be permanently deleted.`)) return;
    inFlight.current = true; setBusy(true); setError("");
    try { await onDelete(employee); if (editing?.id === employee.id) setEditing(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete the worker."); }
    finally { inFlight.current = false; setBusy(false); }
  }

  return <section className="manage-form" aria-labelledby="manage-workers-title">
    <h3 id="manage-workers-title">Workers in selected unit</h3>
    {error && <p className="field-error" role="alert">{error}</p>}
    {loading ? <p role="status">Loading workers…</p> : <div className="worker-list">{employees.map((employee) =>
      <div className="worker-option managed-worker" key={employee.id}>
        <div><strong>{employee.name}</strong>{employee.employeeCode && <small>{employee.employeeCode}</small>}
          <small>Starting advance {formatMoney(employee.startingAdvanceBalance)}</small></div>
        <div className="worker-actions">
          <button type="button" className="button button-outline" disabled={busy} onClick={() => edit(employee)} aria-label={`Edit ${employee.name}`}>Edit</button>
          <button type="button" className="button worker-delete" disabled={busy} onClick={() => void remove(employee)} aria-label={`Delete ${employee.name}`}>Delete</button>
        </div>
      </div>)}{!employees.length && <p>No active workers in this unit.</p>}</div>}
    {editing && <form onSubmit={save} noValidate className="worker-edit-form">
      <h3>Edit {editing.name}</h3>
      <label>Worker name<input value={name} onChange={(event) => setName(event.target.value)} disabled={busy} aria-invalid={Boolean(errors.name)} /></label>
      {errors.name && <small className="field-error">{errors.name[0]}</small>}
      <label>Employee code (optional)<input value={code} onChange={(event) => setCode(event.target.value)} disabled={busy} aria-invalid={Boolean(errors.employeeCode)} /></label>
      {errors.employeeCode && <small className="field-error">{errors.employeeCode[0]}</small>}
      <label>Original starting advance<input type="number" step="1" value={balance} onChange={(event) => setBalance(event.target.value)} disabled={busy} aria-invalid={Boolean(errors.startingAdvanceBalance)} /></label>
      {errors.startingAdvanceBalance && <small className="field-error">{errors.startingAdvanceBalance[0]}</small>}
      <p>Changing this advance recalculates opening and closing balances for each payroll month.</p>
      <div className="worker-actions"><button type="submit" className="button button-primary" disabled={busy || loading}>{busy ? "Saving…" : "Save worker"}</button>
        <button type="button" className="button button-outline" disabled={busy} onClick={() => { setEditing(null); setError(""); }}>Cancel</button></div>
    </form>}
  </section>;
}
