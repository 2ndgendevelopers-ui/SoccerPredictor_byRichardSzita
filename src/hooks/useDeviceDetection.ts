import { useState, useEffect } from 'react';

function checkIsMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const width = window.innerWidth;
  const isSmallViewport = width < 768;
  const isCoarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches &&
    width < 1024;
  const uaMobile =
    typeof navigator !== 'undefined' &&
    /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) &&
    width < 1024;
  return isSmallViewport || isCoarsePointer || uaMobile;
}

export function useDeviceDetection() {
  const [isMobile, setIsMobile] = useState<boolean>(() => checkIsMobileDevice());

  useEffect(() => {
    const handleUpdate = () => {
      setIsMobile(checkIsMobileDevice());
    };

    handleUpdate();
    window.addEventListener('resize', handleUpdate);
    window.addEventListener('orientationchange', handleUpdate);

    return () => {
      window.removeEventListener('resize', handleUpdate);
      window.removeEventListener('orientationchange', handleUpdate);
    };
  }, []);

  return { isMobile };
}
