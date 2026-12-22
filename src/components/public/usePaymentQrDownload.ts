import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";

async function preparePng(payload: string | null | undefined, source: string, name: string) {
  const canvas = document.createElement("canvas");
  if (payload) {
    // Encode the payment text directly so a remote image cannot taint the canvas.
    await QRCode.toCanvas(canvas, payload, { width: 768, margin: 4, errorCorrectionLevel: "M" });
    // Keep the logo outside the QR modules and quiet zone.
    const mark = new Image();
    mark.src = "/payments/bakong-round.svg";
    if (await mark.decode().then(() => true, () => false)) {
      const context = canvas.getContext("2d");
      if (context) {
        const qr = context.getImageData(0, 0, canvas.width, canvas.height);
        canvas.height += 96;
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.putImageData(qr, 0, 0);
        context.drawImage(mark, (canvas.width - 80) / 2, qr.height, 80, 80);
      }
    }
  } else {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = source;
    await image.decode();
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(image, 0, 0);
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG unavailable");
  return new File([blob], name, { type: "image/png" });
}

export function usePaymentQrDownload(payload: string | null | undefined, source: string | null, id: string) {
  const [prepared, setPrepared] = useState<{
    payload: typeof payload;
    source: string;
    id: string;
    file: File | null;
  } | null>(null);

  // Mobile share sheets need the original tap, so prepare the file before it.
  useEffect(() => {
    if (!source) return;
    let active = true;
    void preparePng(payload, source, `KHQR-${id}.png`).catch(() => null).then(file => {
      if (active) setPrepared({ payload, source, id, file });
    });
    return () => { active = false; };
  }, [payload, source, id]);

  const ready = prepared !== null && prepared.payload === payload && prepared.source === source && prepared.id === id;
  async function saveQr() {
    if (!ready) {
      toast.info("Preparing QR image. Please tap again in a moment.");
      return;
    }
    const { file } = prepared;
    if (!file) {
      toast.info("Press and hold the QR image or right-click it to save it.");
      return;
    }
    const mobile = navigator.maxTouchPoints > 0 || Boolean(window.Telegram?.WebApp?.initData);
    try {
      if (mobile && navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    try {
      link.click();
      toast.info("Check Downloads. If no file appears, press and hold the QR image to save it.");
    } finally {
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  }
  return { ready, saveQr };
}
