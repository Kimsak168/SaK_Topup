// The sidebar and Overview mount together. Share only the in-flight read.
let pending: Promise<Response> | undefined;

export async function requestSupplierStatus() {
  pending ??= fetch("/api/admin/suppliers", {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  }).finally(() => { pending = undefined; });
  return (await pending).clone();
}
