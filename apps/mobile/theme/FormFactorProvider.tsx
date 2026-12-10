/** 将实时窗口形态提供给布局原语；旋转或窗口缩放后自动更新。 */
import React, { createContext, useContext } from "react";
import { useWindowDimensions } from "react-native";
import { classifyFormFactor, type FormFactor } from "./form-factor";

const FormFactorContext = createContext<FormFactor>("compact");

export function FormFactorProvider({ children }: React.PropsWithChildren) {
  const { width, height } = useWindowDimensions();
  return (
    <FormFactorContext.Provider value={classifyFormFactor(width, height)}>
      {children}
    </FormFactorContext.Provider>
  );
}

export function useFormFactor(): FormFactor {
  return useContext(FormFactorContext);
}
