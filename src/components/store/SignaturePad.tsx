import { useEffect, useImperativeHandle, useRef, forwardRef, useState } from 'react';

export interface SignaturePadHandle {
  /** PNG data URL; imza çox qısadırsa null */
  toDataUrl: () => string | null;
  clear: () => void;
}

/**
 * Barmaq / siçan ilə imza (Pointer Events). Ağ fon üzərinə tünd xətt —
 * serverə PNG (base64) kimi gedir (store_order_confirm_delivery).
 */
export const SignaturePad = forwardRef<SignaturePadHandle, { height?: number; onChange?: (hasInk: boolean) => void }>(
  function SignaturePad({ height = 200, onChange }, ref) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const drawing = useRef(false);
    const points = useRef(0);
    const [, force] = useState(0);

    const ctx = () => canvas.current?.getContext('2d') ?? null;

    const reset = () => {
      const c = canvas.current;
      const g = ctx();
      if (!c || !g) return;
      const ratio = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      c.width = w * ratio;
      c.height = height * ratio;
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, w, height);
      g.lineWidth = 2.4;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.strokeStyle = '#111827';
      points.current = 0;
      onChange?.(false);
      force((n) => n + 1);
    };

    useEffect(() => {
      reset();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [height]);

    useImperativeHandle(ref, () => ({
      toDataUrl: () => (points.current >= 12 && canvas.current ? canvas.current.toDataURL('image/png') : null),
      clear: reset,
    }));

    const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    return (
      <canvas
        ref={canvas}
        className="w-full rounded-2xl border-2 border-dashed border-border bg-white touch-none cursor-crosshair"
        style={{ height }}
        onPointerDown={(e) => {
          const g = ctx();
          if (!g) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          const p = pos(e);
          g.beginPath();
          g.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const g = ctx();
          if (!g) return;
          const p = pos(e);
          g.lineTo(p.x, p.y);
          g.stroke();
          points.current += 1;
          if (points.current === 12) onChange?.(true);
        }}
        onPointerUp={() => {
          drawing.current = false;
        }}
        onPointerLeave={() => {
          drawing.current = false;
        }}
      />
    );
  },
);
