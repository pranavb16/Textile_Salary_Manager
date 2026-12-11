import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type { CreateEmployeeDto } from "./dto/create-employee.dto.js";
import { calculateClosingBalance } from "../payroll/payroll-calculation.js";

@Injectable()
export class EmployeesService {
  constructor(private readonly prisma: PrismaService) {}

  private mutationError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        const target = String(error.meta?.target ?? "").toLowerCase();
        throw new ConflictException(target.includes("name")
          ? "A worker with this name already exists in this unit."
          : "That employee code is already used in this unit.");
      }
      if (["P2034", "P2003", "P2025"].includes(error.code)) {
        throw new ConflictException("This worker's records changed at the same time. Reload the worker list and try again.");
      }
    }
    throw error;
  }

  async updateEmployeeRecord(id: number, input: CreateEmployeeDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const employee = await tx.employee.findFirst({ where: { id, unitId: input.unitId, active: true } });
        if (!employee) throw new NotFoundException("Select an active worker in this unit.");
        const startingAdvanceBalance = new Prisma.Decimal(input.startingAdvanceBalance);

        // Rebuild the complete balance chain in the same transaction as the worker edit.
        if (!startingAdvanceBalance.equals(employee.startingAdvanceBalance)) {
          const records = await tx.payrollRecord.findMany({ where: { employeeId: id }, orderBy: [{ period: "asc" }, { id: "asc" }] });
          let openingBalance = startingAdvanceBalance;
          for (const record of records) {
            const closingBalance = calculateClosingBalance({ openingBalance, newAdvance: record.advanceRequested,
              salaryEarned: record.salaryEarned, cashPaid: record.cashPaid, bankPaid: record.bankPaid });
            await tx.payrollRecord.update({ where: { id: record.id }, data: { openingBalance, closingBalance } });
            openingBalance = closingBalance;
          }
        }
        return tx.employee.update({ where: { id }, data: { name: input.name, employeeCode: input.employeeCode || null, startingAdvanceBalance } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) { this.mutationError(error); }
  }

  async deleteEmployeeRecord(id: number, unitId: number) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const employee = await tx.employee.findFirst({ where: { id, unitId, active: true },
          include: { _count: { select: { payrollRecords: true, annualLeaveSalaries: true } } } });
        if (!employee) throw new NotFoundException("Select an active worker in this unit.");
        // Preserve every worker who has financial history, including saved annual data.
        const retained = employee._count.payrollRecords > 0 || employee._count.annualLeaveSalaries > 0;
        if (retained) await tx.employee.update({ where: { id }, data: { active: false } });
        else await tx.employee.delete({ where: { id } });
        return { id, action: retained ? "deactivated" as const : "deleted" as const };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) { this.mutationError(error); }
  }

  // Helps to find the employees of a given unit and their opening balance for the next payroll period
  async findEmployeeByUnit(unitId?: number, period?: string) {
    let periodStart: Date | undefined;
    if (period) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new BadRequestException("Choose a valid payroll month.");
      periodStart = new Date(`${period}-01T00:00:00.000Z`);
    }
    const employees = await this.prisma.employee.findMany({
      where: { active: true, ...(unitId ? { unitId } : {}) },
      include: {
        unit: { select: { id: true, name: true } },
        ...(periodStart ? { payrollRecords: {
          where: { period: { lt: periodStart } },
          orderBy: { period: "desc" as const },
          take: 1,
          select: { closingBalance: true },
        } } : {}),
      },
      orderBy: { name: "asc" },
    });
    if (!period) return employees;
    return employees.map(({ payrollRecords, ...employee }) => ({
      ...employee,
      openingBalance: payrollRecords?.[0]?.closingBalance ?? employee.startingAdvanceBalance,
    }));
  }

  // Creates a new employee record in the table and return that data
  async createEmployeeRecord(input: CreateEmployeeDto) {
    const unit = await this.prisma.unit.findUnique({ where: { id: input.unitId } });
    if (!unit || !unit.active) throw new NotFoundException("Select an active manufacturing unit.");
    
    const existingEmployee = await this.prisma.employee.findFirst({ where: { unitId: input.unitId, name: input.name }, select: { id: true } });
    if (existingEmployee) throw new ConflictException("A worker with this name already exists in this unit.");
    
    try {
      return await this.prisma.employee.create({ data: {
        name: input.name,
        employeeCode: input.employeeCode || null,
        unitId: input.unitId,
        startingAdvanceBalance: new Prisma.Decimal(input.startingAdvanceBalance),
      }, include: { unit: { select: { id: true, name: true } } } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const target = error.meta?.target;
        const targetName = Array.isArray(target) ? target.join(" ") : String(target ?? "");
        if (targetName.toLowerCase().includes("name")) throw new ConflictException("A worker with this name already exists in this unit.");
        throw new ConflictException("That employee code is already used in this unit.");
      }
      throw error;
    }
  }
}
