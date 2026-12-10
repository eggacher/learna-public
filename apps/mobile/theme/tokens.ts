/** S24 原型的浅色设计 token；迁移页面时按语义使用，不依赖旧色板命名。 */
export const colors = {
  ink: "#1E2A44",
  secondaryText: "#66708A",
  border: "#E3E7EF",
  background: "#F3F5F9",
  card: "#FFFFFF",
  accent: "#FF6B4A",
  accentSoft: "#FFE9E3",
  success: "#1F9D6B",
  successSoft: "#E2F5EC",
  error: "#E0453A",
  errorSoft: "#FDE7E5",
  warning: "#B7791F",
  warningSoft: "#FFF4D6",
  math: "#3358D4",
  mathSoft: "#E4ECFF",
  english: "#B4297F",
  englishSoft: "#FBE4F3",
  chinese: "#8A5A00",
  chineseSoft: "#FCEFD8",
  /* 副科（BUG-001）：道法/历史/地理/物理/化学/生物共用一套色相区分的标签色。 */
  morality: "#2E7D5B",
  moralitySoft: "#E2F3EA",
  history: "#8C5A2B",
  historySoft: "#F6EADC",
  geography: "#1F7A8C",
  geographySoft: "#DDF1F4",
  physics: "#5B4FB5",
  physicsSoft: "#EBE8FA",
  chemistry: "#2F8F6B",
  chemistrySoft: "#E0F3EB",
  biology: "#6B8E23",
  biologySoft: "#EEF5DA",
  other: "#66708A",
  otherSoft: "#E9ECF2",
} as const;

export const radii = { large: 20, medium: 14, small: 10 } as const;
export const spacing = { small: 8, medium: 12, large: 20, page: 28 } as const;
export const typography = {
  title: { fontSize: 26, fontWeight: "800" as const },
  body: { fontSize: 15, fontWeight: "400" as const },
  label: { fontSize: 13, fontWeight: "700" as const },
} as const;
