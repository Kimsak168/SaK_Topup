"use client";

import { useEffect, useRef } from "react";
import styles from "./SplashCursor.module.css";

type Drop = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
};

export default function SplashCursor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const drops: Drop[] = [];
    let pointer: { x: number; y: number } | undefined;
    let frame = 0;
    let lastTime = 0;
    let width = 0;
    let height = 0;

    function resize() {
      if (!canvas || !ctx) return;
      const scale = Math.min(window.devicePixelRatio || 1, 1.5);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    }

    function draw(time: number) {
      frame = 0;
      if (!ctx) return;
      const dt = lastTime ? Math.min((time - lastTime) / 1000, 0.04) : 0;
      lastTime = time;
      ctx.clearRect(0, 0, width, height);
      for (const drop of drops) {
        drop.age += dt;
        const opacity = Math.max(0, 1 - drop.age / 1.65) ** 2;
        if (!opacity) continue;
        drop.x += drop.vx * dt;
        drop.y += drop.vy * dt;
        const turn = dt * 2.4;
        const vx = drop.vx;
        drop.vx = (vx * Math.cos(turn) - drop.vy * Math.sin(turn)) * Math.exp(-dt);
        drop.vy = (vx * Math.sin(turn) + drop.vy * Math.cos(turn)) * Math.exp(-dt);
        const radius = drop.radius + drop.age * 36;
        const paint = ctx.createRadialGradient(drop.x, drop.y, 0, drop.x, drop.y, radius);
        paint.addColorStop(0, `rgba(255, 220, 137, ${opacity * 0.58})`);
        paint.addColorStop(0.48, `rgba(239, 160, 47, ${opacity * 0.33})`);
        paint.addColorStop(1, "rgba(145, 64, 12, 0)");
        ctx.fillStyle = paint;
        ctx.fillRect(drop.x - radius, drop.y - radius, radius * 2, radius * 2);
      }
      while (drops[0]?.age >= 1.65) drops.shift();
      if (drops.length) {
        frame = window.requestAnimationFrame(draw);
      } else {
        lastTime = 0;
      }
    }

    function addDrop(x: number, y: number, vx: number, vy: number, radius: number) {
      if (drops.length >= 48) drops.shift();
      drops.push({ x, y, vx, vy, radius, age: 0 });
      if (!frame) frame = window.requestAnimationFrame(draw);
    }

    function splash(x: number, y: number) {
      for (let i = 0; i < 10; i++) {
        const angle = i * Math.PI / 5;
        const speed = 100 + (i % 3) * 42;
        addDrop(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, 34 + (i % 3) * 9);
      }
    }

    function move(event: PointerEvent) {
      if (motion.matches || !event.isPrimary || (event.pointerType === "touch" && event.buttons === 0)) return;
      const { clientX: x, clientY: y } = event;
      if (!pointer) {
        pointer = { x, y };
        addDrop(x, y, 0, 0, 52);
        return;
      }
      const dx = x - pointer.x;
      const dy = y - pointer.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 10) return;
      const steps = Math.min(5, Math.ceil(distance / 25));
      const speed = Math.min(180, distance * 7);
      for (let i = 1; i <= steps; i++) {
        const progress = i / steps;
        addDrop(pointer.x + dx * progress, pointer.y + dy * progress, dx / distance * speed, dy / distance * speed, 45);
      }
      pointer = { x, y };
    }

    function press(event: PointerEvent) {
      if (!motion.matches && event.isPrimary && event.button === 0) {
        pointer = { x: event.clientX, y: event.clientY };
        splash(event.clientX, event.clientY);
      }
    }

    function resetPointer() {
      pointer = undefined;
    }

    function clear() {
      resetPointer();
      window.cancelAnimationFrame(frame);
      frame = 0;
      lastTime = 0;
      drops.length = 0;
      ctx?.clearRect(0, 0, width, height);
    }

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    if (!motion.matches) splash(width * 0.52, height * 0.42);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerdown", press, { passive: true });
    window.addEventListener("pointercancel", resetPointer);
    window.addEventListener("blur", clear);
    motion.addEventListener("change", clear);
    return () => {
      observer.disconnect();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", press);
      window.removeEventListener("pointercancel", resetPointer);
      window.removeEventListener("blur", clear);
      motion.removeEventListener("change", clear);
      clear();
    };
  }, []);

  return (
    <>
      <div aria-hidden="true" className={styles.background}>
        <canvas ref={canvasRef} className={styles.canvas} />
      </div>
      <div aria-hidden="true" className={styles.snow} />
    </>
  );
}
