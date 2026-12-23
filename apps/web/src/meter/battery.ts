import { useEffect, useState } from 'react';

export interface Battery {
  charging: boolean;
  /** 0 to 1. */
  level: number;
}

type BatteryManager = Battery & EventTarget;

/** The phone's battery, where the browser tells (Chrome on Android does, Safari and Firefox do not). Null when unknown. */
export function useBattery(): Battery | null {
  const [battery, setBattery] = useState<Battery | null>(null);
  useEffect(() => {
    const ask = (navigator as Navigator & { getBattery?: () => Promise<BatteryManager> }).getBattery;
    if (!ask) return;
    let manager: BatteryManager | null = null;
    const read = (): void => void (manager && setBattery({ charging: manager.charging, level: manager.level }));
    void ask
      .call(navigator)
      .then((found) => {
        manager = found;
        read();
        for (const event of ['chargingchange', 'levelchange']) found.addEventListener(event, read);
      })
      .catch(() => undefined);
    return () => {
      for (const event of ['chargingchange', 'levelchange']) manager?.removeEventListener(event, read);
    };
  }, []);
  return battery;
}
