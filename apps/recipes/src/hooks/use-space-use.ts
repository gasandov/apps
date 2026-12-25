import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';

import { getSpaceUse } from '@/lib/device-space';
import type { SpaceUse } from '@/lib/space-use';

/**
 * How much space the app uses, or undefined if unknown (always, on phones).
 * Read again on every change of screen, which also happens after saving or
 * deleting a recipe.
 */
export function useSpaceUse(): SpaceUse | undefined {
  const pathname = usePathname();
  const [spaceUse, setSpaceUse] = useState<SpaceUse>();
  useEffect(() => {
    let current = true;
    void getSpaceUse().then((latest) => {
      if (current) {
        setSpaceUse(latest);
      }
    });
    return () => {
      current = false;
    };
  }, [pathname]);
  return spaceUse;
}
