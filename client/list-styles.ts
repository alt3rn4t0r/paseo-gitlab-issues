import type { Theme } from "./ui-kit";

export function createListStyles(theme: Theme, compact: boolean) {
  const pad = compact ? 12 : 16;
  return {
    root: { flex: 1, backgroundColor: theme.colors.surface0 },
    controls: {
      padding: pad,
      gap: 8,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
    segmentRow: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      columnGap: 16,
      rowGap: 8,
    },
    search: {
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface2,
      color: theme.colors.foreground,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    list: { paddingBottom: pad },
    loginWrap: { padding: pad },
    muted: { color: theme.colors.foregroundMuted, fontSize: 12 },
    error: { color: theme.colors.statusDanger, textAlign: "center" as const },
    center: {
      flex: 1,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      padding: pad,
      gap: 8,
    },
  };
}
