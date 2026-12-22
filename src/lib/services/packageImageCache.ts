import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

// Reserve most MongoDB connections for checkout and status polling.
const waiting: Array<() => void> = [];
let active = 0;
export async function limitImageReads<T>(read: () => Promise<T>): Promise<T> {
  if (active >= 2) await new Promise<void>(resolve => waiting.push(resolve));
  else active++;
  try {
    return await read();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

// Keep immutable public uploads across local dev server reloads.
export function localPackageCache(id: string, version: string | null) {
  if (process.env.NODE_ENV !== "development" || !version || !/^[a-f0-9-]{36}$/i.test(version)
      || !/^[a-f0-9]{24}$/i.test(id)) return null;
  const dir = join(process.cwd(), ".next", "cache", "package-art");
  const file = join(dir, id + "-" + version);
  const imageUrl = `/api/packages/${id}/image?v=${version}`;
  const supported = /^image\/(webp|png|jpeg)$/;
  return {
    async read() {
      const data = await readFile(file).catch(() => null);
      if (!data) return null;
      const split = data.indexOf(10);
      if (split < 1 || split > 20 || split >= data.length - 1) return null;
      const contentType = data.toString("utf8", 0, split);
      return supported.test(contentType)
        ? { contentType, bytes: data.subarray(split + 1), imageUrl, updatedAt: undefined }
        : null;
    },
    async write(data: { contentType: string; bytes: Uint8Array; imageUrl?: string }) {
      if (data.imageUrl !== imageUrl || !supported.test(data.contentType)) return;
      await mkdir(dir, { recursive: true });
      const temp = file + "." + randomUUID();
      await writeFile(temp, Buffer.concat([Buffer.from(data.contentType + "\n"), data.bytes]));
      await rename(temp, file);
    },
  };
}
