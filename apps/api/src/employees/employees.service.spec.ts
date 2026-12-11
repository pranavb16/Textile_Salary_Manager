import { jest } from "@jest/globals";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import { EmployeesService } from "./employees.service.js";

describe("EmployeesService", () => {
  const prisma = { unit: { findUnique: jest.fn() }, employee: { create: jest.fn(), findMany: jest.fn() } };
  let service: EmployeesService;
  beforeEach(() => { jest.clearAllMocks(); service = new EmployeesService(prisma as never); });

  it("refuses to assign an employee to a missing unit", async () => {
    prisma.unit.findUnique.mockResolvedValue(null);
    await expect(service.createEmployeeRecord({ name: "Worker", unitId: 99, employeeCode: null, startingAdvanceBalance: "0" })).rejects.toBeInstanceOf(NotFoundException);
  });

  it("filters active employee records by unit", async () => {
    prisma.employee.findMany.mockResolvedValue([]);
    await service.findEmployeeByUnit(3);
    expect(prisma.employee.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { active: true, unitId: 3 } }));
  });
});

describe("worker changes", () => {
  const tx = {
    employee: {
      findFirst: jest.fn<(...args: any[]) => Promise<any>>(),
      update: jest.fn<(...args: any[]) => Promise<any>>(),
      delete: jest.fn<(...args: any[]) => Promise<any>>(),
    },
    payrollRecord: {
      findMany: jest.fn<(...args: any[]) => Promise<any>>(),
      update: jest.fn<(...args: any[]) => Promise<any>>(),
    },
  };
  const prisma = { $transaction: jest.fn<(...args: any[]) => Promise<any>>() };
  const input = { name: "Updated Worker", employeeCode: "EMP-1", unitId: 3, startingAdvanceBalance: "1000" };
  let service: EmployeesService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((operation: (client: typeof tx) => Promise<unknown>) => operation(tx));
    tx.employee.findFirst.mockResolvedValue({ id: 7, unitId: 3, active: true, startingAdvanceBalance: new Prisma.Decimal(0),
      _count: { payrollRecords: 0, annualLeaveSalaries: 0 } });
    tx.payrollRecord.findMany.mockResolvedValue([]);
    service = new EmployeesService(prisma as never);
  });

  it("recalculates all months after changing the original starting advance", async () => {
    tx.payrollRecord.findMany.mockResolvedValue([
      { id: 10, salaryEarned: new Prisma.Decimal(12000), advanceRequested: new Prisma.Decimal(0), cashPaid: new Prisma.Decimal(15000), bankPaid: new Prisma.Decimal(0) },
      { id: 11, salaryEarned: new Prisma.Decimal(10000), advanceRequested: new Prisma.Decimal(500), cashPaid: new Prisma.Decimal(0), bankPaid: new Prisma.Decimal(8000) },
    ]);
    await service.updateEmployeeRecord(7, input);
    expect(tx.payrollRecord.findMany).toHaveBeenCalledWith({ where: { employeeId: 7 }, orderBy: [{ period: "asc" }, { id: "asc" }] });
    expect(tx.payrollRecord.update).toHaveBeenNthCalledWith(1, { where: { id: 10 }, data: { openingBalance: new Prisma.Decimal(1000), closingBalance: new Prisma.Decimal(4000) } });
    expect(tx.payrollRecord.update).toHaveBeenNthCalledWith(2, { where: { id: 11 }, data: { openingBalance: new Prisma.Decimal(4000), closingBalance: new Prisma.Decimal(2500) } });
    expect(tx.employee.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { name: input.name, employeeCode: "EMP-1", startingAdvanceBalance: new Prisma.Decimal(1000) } });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  });

  it("updates name and code without touching payroll if starting advance is unchanged", async () => {
    await service.updateEmployeeRecord(7, { ...input, startingAdvanceBalance: "0", employeeCode: null });
    expect(tx.payrollRecord.findMany).not.toHaveBeenCalled();
    expect(tx.employee.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { name: input.name, employeeCode: null, startingAdvanceBalance: new Prisma.Decimal(0) } });
  });

  it("allows a negative starting balance and updates a worker with no payroll", async () => {
    await service.updateEmployeeRecord(7, { ...input, startingAdvanceBalance: "-500" });
    expect(tx.employee.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ startingAdvanceBalance: new Prisma.Decimal(-500) }) }));
    expect(tx.payrollRecord.update).not.toHaveBeenCalled();
  });

  it("rejects recalculated balances outside storage limits", async () => {
    tx.payrollRecord.findMany.mockResolvedValue([{ id: 10, salaryEarned: new Prisma.Decimal(0), advanceRequested: new Prisma.Decimal(0), cashPaid: new Prisma.Decimal("999999999999.99"), bankPaid: new Prisma.Decimal(0) }]);
    await expect(service.updateEmployeeRecord(7, input)).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.employee.update).not.toHaveBeenCalled();
  });

  it.each([[0, 0, "deleted"], [2, 0, "deactivated"], [0, 1, "deactivated"]])("removes a worker according to retained history (%s payroll, %s annual)", async (payrollRecords, annualLeaveSalaries, action) => {
    tx.employee.findFirst.mockResolvedValue({ id: 7, _count: { payrollRecords, annualLeaveSalaries } });
    await expect(service.deleteEmployeeRecord(7, 3)).resolves.toEqual({ id: 7, action });
    expect(tx.employee.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 7, unitId: 3, active: true } }));
    if (action === "deleted") {
      expect(tx.employee.delete).toHaveBeenCalledWith({ where: { id: 7 } });
      expect(tx.employee.update).not.toHaveBeenCalled();
    } else {
      expect(tx.employee.update).toHaveBeenCalledWith({ where: { id: 7 }, data: { active: false } });
      expect(tx.employee.delete).not.toHaveBeenCalled();
    }
    expect(tx.payrollRecord.update).not.toHaveBeenCalled();
  });

  it("rejects edits and removal for missing, inactive, or other-unit workers", async () => {
    tx.employee.findFirst.mockResolvedValue(null);
    await expect(service.updateEmployeeRecord(7, input)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.deleteEmployeeRecord(7, 3)).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.employee.delete).not.toHaveBeenCalled();
    expect(tx.employee.update).not.toHaveBeenCalled();
  });

  it.each(["P2002", "P2034", "P2003"])("returns a useful conflict for concurrent or duplicate changes (%s)", async (code) => {
    prisma.$transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("Conflict", { code, clientVersion: "7.10.0", meta: { target: ["unit_id", "name"] } }));
    await expect(service.updateEmployeeRecord(7, input)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.deleteEmployeeRecord(7, 3)).rejects.toBeInstanceOf(ConflictException);
  });
});
