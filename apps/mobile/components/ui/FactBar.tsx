/** 并排展示摘要事实；内容与数值由业务层提供。 */
import React from "react";
import { Text, View } from "react-native";
import { colors } from "../../theme/tokens";

interface Fact {
  label: string;
  value: string;
}

export function FactBar({ facts }: { facts: readonly Fact[] }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      {facts.map((fact) => (
        <View
          key={fact.label}
          style={{
            flexGrow: 1,
            minWidth: 90,
            padding: 12,
            borderRadius: 10,
            backgroundColor: colors.background,
          }}
        >
          <Text style={{ color: colors.secondaryText, fontSize: 12 }}>
            {fact.label}
          </Text>
          <Text
            style={{
              color: colors.ink,
              fontSize: 16,
              fontWeight: "700",
              marginTop: 4,
            }}
          >
            {fact.value}
          </Text>
        </View>
      ))}
    </View>
  );
}
