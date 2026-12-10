/** 宽屏详情页附带主列表，窄屏只展示详情；路由换选由调用者负责。 */
import React from "react";
import { View } from "react-native";
import { useFormFactor } from "../../theme/FormFactorProvider";

interface MasterDetailProps {
  master: React.ReactNode;
  children: React.ReactNode;
  masterWidth?: number;
  testID?: string;
}

export function MasterDetail({
  master,
  children,
  masterWidth = 400,
  testID,
}: MasterDetailProps) {
  const formFactor = useFormFactor();
  return (
    <View
      testID={testID}
      style={{ flex: 1, flexDirection: "row", minWidth: 0, gap: 20 }}
    >
      {formFactor === "expanded" ? (
        <View style={{ width: masterWidth, minHeight: 0 }}>{master}</View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </View>
  );
}
