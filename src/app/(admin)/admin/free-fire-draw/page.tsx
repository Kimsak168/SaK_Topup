import { FreeFireDrawManager } from "@/components/admin/FreeFireDrawManager";

export default async function AdminFreeFireDrawPage({
  searchParams,
}: {
  searchParams: Promise<{ boxType?: string | string[] }>;
}) {
  const params = await searchParams;
  const raw = Array.isArray(params.boxType) ? params.boxType[0] : params.boxType;
  const boxType = raw === "vip" ? "vip" : "standard";
  return <FreeFireDrawManager boxType={boxType} />;
}
