import { formatUnits } from "viem";
import { parseUnits } from "viem";

export function parseAmount(value: string, decimals: number): bigint {
  try {
    return parseUnits(value, decimals);
  } catch {
    return 0n;
  }
}

// formatUnits with thousands separators: 20425.5 -> "20,425.5".
export function formatAmount(value: bigint, decimals: number): string {
  const [integer, fraction] = formatUnits(value, decimals).split(".");
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}
