/** 入场动效容器，遵循系统减少动态效果设置。 */
import React from "react";
import { MotiView } from "moti";
import { Easing, useReducedMotion } from "react-native-reanimated";

export function Enter({
  children,
  delay = 0,
}: React.PropsWithChildren<{ delay?: number }>) {
  const reducedMotion = useReducedMotion();
  return (
    <MotiView
      from={{
        opacity: reducedMotion ? 1 : 0,
        translateY: reducedMotion ? 0 : 14,
        scale: reducedMotion ? 1 : 0.98,
      }}
      animate={{ opacity: 1, translateY: 0, scale: 1 }}
      transition={{
        opacity: {
          type: "timing",
          duration: reducedMotion ? 0 : 260,
          delay: reducedMotion ? 0 : delay,
          easing: Easing.out(Easing.cubic),
        },
        translateY: {
          type: "spring",
          damping: 18,
          stiffness: 190,
          mass: 0.7,
          delay: reducedMotion ? 0 : delay,
        },
        scale: {
          type: "spring",
          damping: 17,
          stiffness: 210,
          mass: 0.7,
          delay: reducedMotion ? 0 : delay,
        },
      }}
    >
      {children}
    </MotiView>
  );
}
