/** 环形进度：原型学情达成率用的仪表盘，按比例画弧并保留中心文字位置。 */
import Svg, { Circle } from "react-native-svg";
import { View } from "react-native";
import { colors } from "../../theme/tokens";

interface RingGaugeProps {
  /** 0–1，超出范围按边界截断。 */
  value: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  trackColor?: string;
  children?: React.ReactNode;
}

export function RingGauge({
  value,
  size = 120,
  strokeWidth = 14,
  color = colors.success,
  trackColor = "#EEF1F6",
  children,
}: RingGaugeProps) {
  const clamped = Math.min(1, Math.max(0, value));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <View style={{ width: size, height: size }}>
      {/* 从 12 点方向顺时针起画：旋转 -90° 让 SVG 的起点回到顶部。 */}
      <Svg width={size} height={size} style={{ transform: [{ rotate: "-90deg" }] }}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={trackColor}
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${circumference}`}
          strokeDashoffset={circumference * (1 - clamped)}
          fill="none"
        />
      </Svg>
      <View
        style={{
          position: "absolute",
          inset: 0,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {children}
      </View>
    </View>
  );
}
