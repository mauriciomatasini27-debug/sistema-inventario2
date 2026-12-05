import { useEffect, useState } from "react";
import { Toaster as SonnerToaster } from "sonner";
import {
  CSS_TOASTER,
  MEDIA_DESKTOP_TOASTER,
  posicionToaster,
  type ToastPosition,
} from "../../lib/toaster-config.js";

export function Toaster() {
  const [position, setPosition] = useState<ToastPosition>("bottom-center");

  useEffect(() => {
    const mq = window.matchMedia(MEDIA_DESKTOP_TOASTER);
    const sync = () => setPosition(posicionToaster(mq.matches));
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  return (
    <>
      <SonnerToaster
        position={position}
        richColors={false}
        gap={8}
        toastOptions={{
          style: {
            background: "var(--tema-superficie, var(--color-star-white))",
            color: "var(--tema-texto, var(--color-void))",
            border: "1px solid var(--tema-linea, var(--color-linen))",
            borderRadius: "16px",
            fontSize: "14px",
          } as React.CSSProperties,
        }}
      />
      <style>{CSS_TOASTER}</style>
    </>
  );
}

export default Toaster;
