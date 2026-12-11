-- Preserve existing whole-day values while allowing hundredths of a day.
ALTER TABLE "payroll_records"
    ALTER COLUMN "total_days" TYPE DECIMAL(12,2),
    ALTER COLUMN "shift_8_days" TYPE DECIMAL(12,2),
    ALTER COLUMN "shift_12_days" TYPE DECIMAL(12,2);
