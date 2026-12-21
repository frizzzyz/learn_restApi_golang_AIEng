const idr = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function formatRupiah(value: number): string {
  return idr.format(value);
}

/**
 * Format nominal string dari server tanpa mengubah presisi lewat Number.
 * Contoh: "100000.50" -> "Rp100.000,50"; "-2500.00" -> "-Rp2.500".
 */
export function formatRupiahExact(value: string): string {
  const trimmed = value.trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    return value;
  }
  const [, sign, integer, rawFraction = ""] = match;
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const fraction =
    rawFraction.length < 2 ? rawFraction.padEnd(2, "0") : rawFraction;
  const hasFraction = /[1-9]/.test(fraction);
  const isZero = !/[1-9]/.test(integer) && !hasFraction;
  const prefix = isZero ? "" : sign;
  return `${prefix}Rp${grouped}${hasFraction ? `,${fraction}` : ""}`;
}

export function formatDateTime(value: Date): string {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

export function formatTime(value: Date): string {
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}

export function formatDayLabel(date: string): string {
  return new Intl.DateTimeFormat("id-ID", { weekday: "short" }).format(
    new Date(`${date}T00:00:00`),
  );
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

const tints = [
  "#efe3d8",
  "#ecdccd",
  "#e8d5c2",
  "#e2cbb6",
  "#dfe8d5",
  "#e6dbd0",
  "#efe3c8",
  "#f0e2c4",
  "#efdcc0",
  "#e9dcc6",
  "#f2e6c9",
  "#f3e7c2",
];

export function tintFor(index: number): string {
  return tints[index % tints.length];
}
