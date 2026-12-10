/** 迁移期浅色主题：旧组件继续读取兼容色板，新组件使用原型语义 token。 */
import React, { createContext, useContext } from "react";
import { palettes } from "../constants/tokens";

const ThemeContext = createContext({ colors: palettes.light, dark: false });

export function ThemeProvider({ children }: React.PropsWithChildren) {
  return (
    <ThemeContext.Provider value={{ colors: palettes.light, dark: false }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
