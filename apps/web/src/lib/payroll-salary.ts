import type { Form } from "../types.js";

function hundredths(value: string) {
  if (!/^(?:\d{1,12}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return 0n;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole || "0") * 100n + BigInt((fraction + "00").slice(0, 2));
}

export function menderSalary(metres: string, rate: string) {
  // Metres and the paise rate each have two decimals; round directly to whole rupees.
  return Number((hundredths(metres) * hundredths(rate) + 500000n) / 1000000n);
}

export function shiftSalary(form: Pick<Form, "shift8Days" | "shift8Rate" | "shift12Days" | "shift12Rate">) {
  // Integer arithmetic keeps the preview aligned with the API, including half-rupee ties.
  return Number((hundredths(form.shift8Days) * hundredths(form.shift8Rate)
    + hundredths(form.shift12Days) * hundredths(form.shift12Rate) + 5000n) / 10000n);
}
