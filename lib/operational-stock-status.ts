export const OPERATIONAL_STOCK_UNAVAILABLE_MESSAGE = "Stok layanan sedang habis. Kami sedang menyiapkan ketersediaan layanan. Silakan coba kembali beberapa saat lagi.";

export function isOperationalStockError(error: any): boolean {
  const code = String(error?.code || "").toLowerCase();
  const value = [error?.message, error?.reason, error?.error, error?.details, code]
    .map((part) => String(part || ""))
    .join(" ")
    .toLowerCase();
  return code === "kazama_stock_unavailable" ||
    /insufficient[ _-]?balance|not enough balance|balance too low|insufficient credits?|no credits? left|credits? exhausted|wallet balance|quota exhausted|out of credits|saldo (?:provider|operasional) (?:tidak cukup|habis)/i.test(value);
}
