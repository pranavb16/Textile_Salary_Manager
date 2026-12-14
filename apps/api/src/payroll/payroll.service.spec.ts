import { jest } from "@jest/globals";
import { BadRequestException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { payrollFormSchema } from "@salary/contracts";
import { Prisma } from "../generated/prisma/client.js";
import { PayrollEntryDto } from "./dto/payroll-entry.dto.js";
import { PayrollService } from "./payroll.service.js";
import { calculateClosingBalance, calculateEarnedSalary, calculateMenderEarnedSalary } from "./payroll-calculation.js";
import { menderSalary, shiftSalary } from "../../../web/src/lib/payroll-salary.js";

const tx = {
  employee: { findUnique: jest.fn<(...args: any[]) => Promise<any>>() },
  payrollRecord: {
    findUnique: jest.fn<(...args: any[]) => Promise<any>>(),
    findFirst: jest.fn<(...args: any[]) => Promise<any>>(),
    findMany: jest.fn<(...args: any[]) => Promise<any>>(),
    create: jest.fn<(...args: any[]) => Promise<any>>(),
    update: jest.fn<(...args: any[]) => Promise<any>>(),
    findFirstOrThrow: jest.fn<(...args: any[]) => Promise<any>>(),
  },
};

const prisma = {
  $transaction: jest.fn<(...args: any[]) => Promise<any>>(),
};

function makeInput(overrides: Partial<PayrollEntryDto> = {}) {
  return Object.assign(new PayrollEntryDto(), {
    employeeId: 1,
    period: "2026-10",
    totalDays: 1,
    shift8Days: 1,
    shift12Days: 0,
    shift8Rate: "100",
    shift12Rate: "0",
    cashPaid: "100",
    bankPaid: "0",
    advanceRequested: "0",
    ...overrides,
  });
}

function makeExistingRecord() {
  return {
    id: 10,
    employeeId: 1,
    period: new Date("2026-10-01T00:00:00.000Z"),
    isMender: false,
    mendingMetres: null,
    mendingRate: null,
    totalDays: 1,
    shift8Days: 1,
    shift12Days: 0,
    shift8Rate: new Prisma.Decimal("100"),
    shift12Rate: new Prisma.Decimal("0"),
    salaryEarned: new Prisma.Decimal("100"),
    cashPaid: new Prisma.Decimal("100"),
    bankPaid: new Prisma.Decimal("0"),
    advanceRequested: new Prisma.Decimal("0"),
    openingBalance: new Prisma.Decimal("0"),
    closingBalance: new Prisma.Decimal("0"),
  };
}

describe("PayrollService", () => {
  let service: PayrollService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PayrollService(prisma as never);
    prisma.$transaction.mockImplementation((operation: (client: typeof tx) => Promise<unknown>) => operation(tx));
    tx.employee.findUnique.mockResolvedValue({
      id: 1,
      active: true,
      startingAdvanceBalance: new Prisma.Decimal("0"),
    });
    tx.payrollRecord.findFirst.mockResolvedValue(null);
    tx.payrollRecord.findMany.mockResolvedValue([]);
  });

  it("creates a payroll record through createPayrollRecord", async () => {
    const input = makeInput();
    const result = { id: 11, ...input };
    tx.payrollRecord.create.mockResolvedValue(result);
    tx.payrollRecord.findFirstOrThrow.mockResolvedValue(result);

    await expect(service.createPayrollRecord(input)).resolves.toBe(result);

    expect(tx.payrollRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        employeeId: 1,
        totalDays: 1,
        salaryEarned: expect.any(Prisma.Decimal),
        openingBalance: expect.any(Prisma.Decimal),
        closingBalance: expect.any(Prisma.Decimal),
      }),
    });
    expect(tx.payrollRecord.findMany).toHaveBeenCalledWith({
      where: { employeeId: 1, period: { gte: new Date("2026-10-01T00:00:00.000Z") } },
      orderBy: [{ period: "asc" }, { id: "asc" }],
    });
  });

  it("updates an existing record through updatePayrollRecord", async () => {
    const input = makeInput({ shift8Rate: "200" });
    const result = { id: 10, ...input };
    const existingRecord = makeExistingRecord();
    tx.payrollRecord.findUnique.mockResolvedValue(existingRecord);
    tx.payrollRecord.findMany.mockResolvedValue([existingRecord]);
    tx.payrollRecord.update.mockResolvedValue(result);
    tx.payrollRecord.findFirstOrThrow.mockResolvedValue(result);

    await expect(service.updatePayrollRecord(10, input)).resolves.toBe(result);

    expect(tx.payrollRecord.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: expect.objectContaining({
        shift8Rate: expect.any(Prisma.Decimal),
        salaryEarned: expect.any(Prisma.Decimal),
        openingBalance: expect.any(Prisma.Decimal),
        closingBalance: expect.any(Prisma.Decimal),
      }),
    });
    expect(tx.payrollRecord.create).not.toHaveBeenCalled();
  });

  it("saves fractional days and a rounded salary without rounding away attendance", async () => {
    await service.createPayrollRecord(makeInput({ totalDays: 12.5, shift8Days: 9.5, shift12Days: 3, shift8Rate: "500.25", shift12Rate: "800.10", cashPaid: "0" }));
    expect(tx.payrollRecord.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      totalDays: 12.5, shift8Days: 9.5, shift12Days: 3,
      salaryEarned: new Prisma.Decimal("7153"), closingBalance: new Prisma.Decimal("-7153"),
    }) });
  });

  it("preserves Decimal attendance when editing an unchanged stored payroll", async () => {
    const existing = { ...makeExistingRecord(), totalDays: new Prisma.Decimal("0.3"), shift8Days: new Prisma.Decimal("0.1"),
      shift12Days: new Prisma.Decimal("0.2"), shift12Rate: new Prisma.Decimal(100), salaryEarned: new Prisma.Decimal(30), cashPaid: new Prisma.Decimal(30) };
    tx.payrollRecord.findUnique.mockResolvedValue(existing);
    tx.payrollRecord.findMany.mockResolvedValue([existing]);
    await service.updatePayrollRecord(10, makeInput({ totalDays: 0.3, shift8Days: 0.1, shift12Days: 0.2, shift12Rate: "100", cashPaid: "30" }));
    expect(tx.payrollRecord.update).not.toHaveBeenCalled();
  });

  it("applies whole-rupee rounding when resaving an old entry and carries its balance forward", async () => {
    const existing = { ...makeExistingRecord(), shift8Rate: new Prisma.Decimal("100.50"), salaryEarned: new Prisma.Decimal("100.50"), closingBalance: new Prisma.Decimal("-0.50") };
    const later = { ...makeExistingRecord(), id: 12, period: new Date("2026-11-01T00:00:00.000Z"), openingBalance: new Prisma.Decimal("-0.50"), closingBalance: new Prisma.Decimal("-0.50") };
    tx.payrollRecord.findUnique.mockResolvedValue(existing);
    tx.payrollRecord.findMany.mockResolvedValue([existing, later]);
    await service.updatePayrollRecord(10, makeInput({ shift8Rate: "100.50" }));
    expect(tx.payrollRecord.update).toHaveBeenCalledWith({ where: { id: 10 }, data: expect.objectContaining({ salaryEarned: new Prisma.Decimal(101), closingBalance: new Prisma.Decimal(-1) }) });
    expect(tx.payrollRecord.update).toHaveBeenCalledWith({ where: { id: 12 }, data: expect.objectContaining({ openingBalance: new Prisma.Decimal(-1), closingBalance: new Prisma.Decimal(-1) }) });
  });

  it.each([false, true])("saves excess payout and carries the advance into later payroll (Mender: %s)", async (isMender) => {
    const later = { ...makeExistingRecord(), id: 12, period: new Date("2026-11-01T00:00:00.000Z") };
    tx.payrollRecord.findMany.mockResolvedValue([later]);

    await service.createPayrollRecord(makeInput({ isMender, mendingMetres: "12000", mendingRate: "100", shift8Rate: "12000", cashPaid: "5000", bankPaid: "10000" }));

    expect(tx.payrollRecord.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      salaryEarned: new Prisma.Decimal(12000), closingBalance: new Prisma.Decimal(3000),
    }) });
    expect(tx.payrollRecord.update).toHaveBeenCalledWith({ where: { id: 12 }, data: expect.objectContaining({
      openingBalance: new Prisma.Decimal(3000), closingBalance: new Prisma.Decimal(3000),
    }) });
  });

  it("allows an existing payroll to be edited to an excess payout", async () => {
    const existing = makeExistingRecord();
    tx.payrollRecord.findUnique.mockResolvedValue(existing);
    tx.payrollRecord.findMany.mockResolvedValue([existing]);

    await service.updatePayrollRecord(10, makeInput({ shift8Rate: "12000", cashPaid: "5000", bankPaid: "10000" }));

    expect(tx.payrollRecord.update).toHaveBeenCalledWith({ where: { id: 10 }, data: expect.objectContaining({
      salaryEarned: new Prisma.Decimal(12000), closingBalance: new Prisma.Decimal(3000),
    }) });
  });

  it("saves Mender inputs and calculates salary in rupees", async () => {
    const input = makeInput({ isMender: true, mendingMetres: "1000.50", mendingRate: "25.10", cashPaid: "0" });
    tx.payrollRecord.findFirstOrThrow.mockResolvedValue({ id: 11 });

    await service.createPayrollRecord(input);

    expect(tx.payrollRecord.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      isMender: true, mendingMetres: new Prisma.Decimal("1000.50"), mendingRate: new Prisma.Decimal("25.10"),
      totalDays: 0, shift8Days: 0, shift12Days: 0, salaryEarned: new Prisma.Decimal("251"),
      closingBalance: new Prisma.Decimal("-251"),
    }) });
  });

  it("updates Mender inputs even when their combined salary stays the same", async () => {
    const existing = { ...makeExistingRecord(), isMender: true, mendingMetres: new Prisma.Decimal(1000), mendingRate: new Prisma.Decimal(25),
      totalDays: 0, shift8Days: 0, shift12Days: 0, shift8Rate: new Prisma.Decimal(0), shift12Rate: new Prisma.Decimal(0),
      salaryEarned: new Prisma.Decimal(250), cashPaid: new Prisma.Decimal(0), closingBalance: new Prisma.Decimal(-250) };
    tx.payrollRecord.findUnique.mockResolvedValue(existing);
    tx.payrollRecord.findMany.mockResolvedValue([existing]);
    tx.payrollRecord.findFirstOrThrow.mockResolvedValue({ id: 10 });

    await service.updatePayrollRecord(10, makeInput({ isMender: true, mendingMetres: "500", mendingRate: "50", cashPaid: "0" }));

    expect(tx.payrollRecord.update).toHaveBeenCalledWith({ where: { id: 10 }, data: expect.objectContaining({
      isMender: true, mendingMetres: new Prisma.Decimal(500), mendingRate: new Prisma.Decimal(50), salaryEarned: new Prisma.Decimal(250),
    }) });
  });

  it("preserves a later Mender entry when an earlier balance is recalculated", async () => {
    const later = { ...makeExistingRecord(), id: 12, period: new Date("2026-11-01T00:00:00.000Z"), isMender: true,
      mendingMetres: new Prisma.Decimal("1000"), mendingRate: new Prisma.Decimal("25"),
      totalDays: 0, shift8Days: 0, shift12Days: 0, shift8Rate: new Prisma.Decimal(0), shift12Rate: new Prisma.Decimal(0),
      salaryEarned: new Prisma.Decimal(250), cashPaid: new Prisma.Decimal(0), openingBalance: new Prisma.Decimal(0), closingBalance: new Prisma.Decimal(-250) };
    tx.payrollRecord.findMany.mockResolvedValue([later]);
    tx.payrollRecord.findFirstOrThrow.mockResolvedValue({ id: 11 });

    await service.createPayrollRecord(makeInput({ shift8Rate: "200", cashPaid: "0" }));

    expect(tx.payrollRecord.update).toHaveBeenCalledWith({ where: { id: 12 }, data: expect.objectContaining({
      isMender: true, mendingMetres: new Prisma.Decimal(1000), mendingRate: new Prisma.Decimal(25),
      salaryEarned: new Prisma.Decimal(250), closingBalance: new Prisma.Decimal(-450),
    }) });
  });
});

describe("payroll calculations", () => {
  it("calculates fractional shifts and rounds the combined salary to whole rupees", () => {
    expect(calculateEarnedSalary(9.5, new Prisma.Decimal("500.25"), 3, new Prisma.Decimal("800.10")).toString()).toBe("7153");
    expect(calculateEarnedSalary(0.5, new Prisma.Decimal("0.01"), 0, new Prisma.Decimal(0)).toString()).toBe("0");
    expect(calculateEarnedSalary(0.5, new Prisma.Decimal("0.01"), 0.5, new Prisma.Decimal("0.01")).toString()).toBe("0");
  });
  it("allows more than 30 shift days and multiplies both rates correctly", () => {
    const earned = calculateEarnedSalary(8, new Prisma.Decimal("500"), 30, new Prisma.Decimal("800"));
    expect(earned.toString()).toBe("28000");
  });

  it("rounds Mender salary to whole rupees and rejects amounts outside storage range", () => {
    expect(calculateMenderEarnedSalary(new Prisma.Decimal("1"), new Prisma.Decimal("50")).toString()).toBe("1");
    expect(() => calculateMenderEarnedSalary(new Prisma.Decimal("999999999999"), new Prisma.Decimal("101"))).toThrow(BadRequestException);
  });

  it.each([
    ["1", "12000.49", "0", "0", 12000],
    ["1", "12000.50", "0", "0", 12001],
    ["1", "12000.51", "0", "0", 12001],
    ["1", "12000", "0", "0", 12000],
    ["0.5", "0.99", "0", "0", 0],
    [".5", "1", "0", "0", 1],
    ["0.3", "1", "0.3", "1", 1],
    ["9.5", "500.25", "3", "800.10", 7153],
  ])("keeps the shift preview and saved salary identical (%s × %s + %s × %s)", (days8, rate8, days12, rate12, expected) => {
    expect(calculateEarnedSalary(Number(days8), new Prisma.Decimal(rate8), Number(days12), new Prisma.Decimal(rate12)).toNumber()).toBe(expected);
    expect(shiftSalary({ shift8Days: days8, shift8Rate: rate8, shift12Days: days12, shift12Rate: rate12 })).toBe(expected);
  });

  it.each([
    ["100", "12000.49", 12000], ["100", "12000.50", 12001], ["100", "12000.51", 12001],
    ["1.01", "49.50", 0], ["1.01", "49.51", 1], ["1000.50", "25.10", 251],
  ])("keeps the Mender preview and saved salary identical (%s metres × %s paise)", (metres, rate, expected) => {
    expect(calculateMenderEarnedSalary(new Prisma.Decimal(metres), new Prisma.Decimal(rate)).toNumber()).toBe(expected);
    expect(menderSalary(metres, rate)).toBe(expected);
  });

  it("rejects a rounded salary that exceeds the stored amount limit", () => {
    expect(() => calculateEarnedSalary(1, new Prisma.Decimal("999999999999.50"), 0, new Prisma.Decimal(0))).toThrow(BadRequestException);
    expect(() => calculateMenderEarnedSalary(new Prisma.Decimal(100), new Prisma.Decimal("999999999999.50"))).toThrow(BadRequestException);
  });

  it("carries held salary forward and permits it to be paid in a later month", () => {
    const held = calculateClosingBalance({ openingBalance: new Prisma.Decimal(0), newAdvance: new Prisma.Decimal(5000), salaryEarned: new Prisma.Decimal(28000), cashPaid: new Prisma.Decimal(1000), bankPaid: new Prisma.Decimal(18000) });
    expect(held.toString()).toBe("-4000");
    const settled = calculateClosingBalance({ openingBalance: held, newAdvance: new Prisma.Decimal(0), salaryEarned: new Prisma.Decimal(28000), cashPaid: new Prisma.Decimal(4000), bankPaid: new Prisma.Decimal(28000) });
    expect(settled.toString()).toBe("0");
  });

  it.each([
    ["0", "0", "15000", "0", "3000"],
    ["0", "0", "0", "15000", "3000"],
    ["0", "0", "5000", "10000", "3000"],
    ["2000", "500", "5000", "10000", "5500"],
    ["-4000", "0", "5000", "12000", "1000"],
    ["0", "0", "12000", "0.01", "0.01"],
  ])("carries excess payout into the advance balance (%s, %s, %s, %s)", (opening, advance, cash, bank, expected) => {
    const closing = calculateClosingBalance({ openingBalance: new Prisma.Decimal(opening), newAdvance: new Prisma.Decimal(advance), salaryEarned: new Prisma.Decimal(12000), cashPaid: new Prisma.Decimal(cash), bankPaid: new Prisma.Decimal(bank) });
    expect(closing.toString()).toBe(expected);
  });

  it("still rejects a closing advance outside the storage range", () => {
    expect(() => calculateClosingBalance({ openingBalance: new Prisma.Decimal("999999999999.99"), newAdvance: new Prisma.Decimal(0), salaryEarned: new Prisma.Decimal(12000), cashPaid: new Prisma.Decimal(15000), bankPaid: new Prisma.Decimal(0) })).toThrow(BadRequestException);
  });
});

describe("fractional payroll day validation", () => {
  const form = { employeeId: "1", period: "2026-10", isMender: false, mendingMetres: "", mendingRate: "",
    totalDays: "12.5", shift8Days: "9.5", shift12Days: "3", shift8Rate: "500", shift12Rate: "800", cashPaid: "0", bankPaid: "0", advanceRequested: "0" };

  it.each([["12.5", "9.5", "3"], ["22", "12.5", "9.5"], [".5", ".5", ""], ["0.3", "0.1", "0.2"], ["10.75", "9.5", "1.25"]])("accepts matching fractional days in the form and API (%s = %s + %s)", (totalDays, shift8Days, shift12Days) => {
    const parsed = payrollFormSchema.parse({ ...form, totalDays, shift8Days, shift12Days });
    expect(parsed.totalDays).toBe(Number(totalDays));
    expect(validateSync(plainToInstance(PayrollEntryDto, parsed))).toHaveLength(0);
  });

  it.each([
    ["totalDays", "0"], ["totalDays", "-0.5"], ["totalDays", "12.555"], ["totalDays", "2147483647.01"],
    ["shift8Days", "-0.5"], ["shift8Days", "9.555"], ["shift12Days", "-1"], ["shift12Days", "3.001"],
    ["totalDays", "NaN"], ["totalDays", "Infinity"], ["totalDays", "12.6"],
  ])("rejects invalid days and mismatched totals (%s: %s)", (field, value) => {
    expect(payrollFormSchema.safeParse({ ...form, [field]: value }).success).toBe(false);
    const input = makeInput({ totalDays: 12.5, shift8Days: 9.5, shift12Days: 3, shift12Rate: "800", [field]: Number(value) });
    expect(validateSync(plainToInstance(PayrollEntryDto, input)).length).toBeGreaterThan(0);
  });
});

describe("Mender payroll validation", () => {
  const form = { employeeId: "1", period: "2026-10", isMender: true, mendingMetres: "1000.50", mendingRate: "25.10",
    totalDays: "", shift8Days: "", shift12Days: "", shift8Rate: "", shift12Rate: "", cashPaid: "0", bankPaid: "0", advanceRequested: "0" };

  it("accepts Mender inputs without shift details on the form and API", () => {
    const parsed = payrollFormSchema.parse(form);
    expect(parsed).toMatchObject({ isMender: true, totalDays: 0, mendingMetres: "1000.50", mendingRate: "25.10" });
    expect(validateSync(plainToInstance(PayrollEntryDto, parsed))).toHaveLength(0);
    expect(validateSync(plainToInstance(PayrollEntryDto, {
      employeeId: 1, period: "2026-10", isMender: true, mendingMetres: "1000.50", mendingRate: "25.10",
      cashPaid: "0", bankPaid: "0", advanceRequested: "0",
    }))).toHaveLength(0);
  });

  it("rejects zero, missing, and overly precise Mender inputs", () => {
    expect(payrollFormSchema.safeParse({ ...form, mendingMetres: "0" }).success).toBe(false);
    expect(payrollFormSchema.safeParse({ ...form, mendingMetres: "-1" }).success).toBe(false);
    expect(payrollFormSchema.safeParse({ ...form, mendingRate: "0" }).success).toBe(false);
    expect(payrollFormSchema.safeParse({ ...form, mendingRate: "-1" }).success).toBe(false);
    expect(payrollFormSchema.safeParse({ ...form, mendingRate: "" }).success).toBe(false);
    expect(validateSync(plainToInstance(PayrollEntryDto, { ...makeInput(), isMender: true, mendingMetres: "10", mendingRate: "0.001" })).some((error) => error.property === "mendingRate")).toBe(true);
    expect(validateSync(plainToInstance(PayrollEntryDto, { ...makeInput(), isMender: true, mendingMetres: "-1", mendingRate: "0" })).map((error) => error.property)).toEqual(expect.arrayContaining(["mendingMetres", "mendingRate"]));
  });
});
