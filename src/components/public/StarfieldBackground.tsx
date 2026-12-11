"use client";

import { useEffect, useRef } from "react";

const hubs = [
  { x: 24, y: -42, tips: [[-13, -155], [-90, -80], [100, -82], [63, 48], [-1, 0]] },
  { x: 0, y: 87, tips: [[-125, 50], [-120, 160], [44, 100], [24, 143], [-34, 46], [24, -42]] },
];

export function StarfieldBackground() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const draw = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

      let seed = 731;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      const count = Math.min(460, Math.ceil(width * height / 3500));
      for (let i = 0; i < count; i++) {
        ctx.fillStyle = `rgba(255, 255, 255, ${0.12 + random() * 0.5})`;
        ctx.beginPath();
        ctx.arc(random() * width, random() * height, 0.4 + random() ** 3 * 1.25, 0, Math.PI * 2);
        ctx.fill();
      }

      const scale = Math.min(width / 620, height / 700, 1.6);
      ctx.translate(width * 0.52, height * 0.49);
      ctx.scale(scale, scale);
      ctx.lineWidth = 0.8;
      for (const hub of hubs) {
        for (const [x, y] of hub.tips) {
          const dx = x - hub.x;
          const dy = y - hub.y;
          for (let strand = -3; strand <= 3; strand++) {
            ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
            ctx.beginPath();
            ctx.moveTo(hub.x, hub.y);
            for (let step = 1; step <= 32; step++) {
              const t = step / 32;
              const bend = Math.sin(t * Math.PI) * (strand * 0.019 + 0.04 * Math.sin(t * 13));
              ctx.lineTo(hub.x + dx * t - dy * bend, hub.y + dy * t + dx * bend);
            }
            ctx.stroke();
          }
          ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
          ctx.beginPath();
          ctx.arc(x, y, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 h-full w-full bg-black" />;
}
