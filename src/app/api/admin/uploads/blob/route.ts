import { BannerInputError, readBannerImage } from "@/lib/bannerUpload";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/auth";
import {
  uploadToBlob,
  safeDeleteBlobIfOrphaned,
  validateImageFile,
  BlobFolder,
} from "@/lib/services/blobService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VALID_FOLDERS: BlobFolder[] = ["banners", "games", "packages", "branding"];

export async function POST(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const formData = await req.formData();
    const file = formData.get("file");
    const folder = String(formData.get("folder") || "banners").toLowerCase() as BlobFolder;

    if (!VALID_FOLDERS.includes(folder)) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid folder. Allowed folders: ${VALID_FOLDERS.join(", ")}`,
        },
        { status: 400 }
      );
    }

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { success: false, error: "Please select an image file to upload." },
        { status: 400 }
      );
    }

    const validation = validateImageFile(file, false);
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: validation.error },
        { status: 400 }
      );
    }

    const { imageData, imageContentType } = await readBannerImage(file);
    const result = await uploadToBlob({
      file: imageData,
      filename: file.name.replace(/\.[^.]*$/, "") + ".webp",
      folder,
      contentType: imageContentType,
    });

    // A successful upload does not mean the owning resource has saved its URL.
    // Replacement cleanup belongs to that resource's save endpoint.
    return NextResponse.json({
      success: true,
      url: result.url,
      pathname: result.pathname,
      message: "Image uploaded to Vercel Blob successfully",
    });
  } catch (error) {
    if (error instanceof BannerInputError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error("Vercel Blob admin upload error:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to upload image to Vercel Blob",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdminAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const body = req.headers.get("content-type")?.includes("application/json")
      ? await req.json().catch(() => ({}))
      : {};

    const urlToDelete = String(searchParams.get("url") || body.url || "").trim();

    if (!urlToDelete) {
      return NextResponse.json(
        { success: false, error: "Missing image URL to delete" },
        { status: 400 }
      );
    }

    const result = await safeDeleteBlobIfOrphaned(urlToDelete);

    return NextResponse.json({
      success: true,
      deleted: result.deleted,
      message: result.deleted
        ? "Blob deleted successfully"
        : `Blob not deleted: ${result.reason || "Skipped"}`,
    });
  } catch (error) {
    console.error("Vercel Blob admin delete error:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Failed to delete blob",
      },
      { status: 500 }
    );
  }
}
