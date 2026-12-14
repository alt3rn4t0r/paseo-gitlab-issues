import type { ReactNode } from "react";
import { View } from "react-native";

/** Mount each visited view once. Hiding it keeps filters and its native scroll container. */
export function KeptViews({
  active,
  issues,
  epics,
  epicsVisited,
}: {
  active: "issues" | "epics";
  issues: ReactNode;
  epics: ReactNode;
  epicsVisited: boolean;
}) {
  return (
    <View style={{ flex: 1 }}>
      <View style={active === "issues" ? { flex: 1 } : { display: "none" }}>
        {issues}
      </View>
      {epicsVisited ? (
        <View style={active === "epics" ? { flex: 1 } : { display: "none" }}>
          {epics}
        </View>
      ) : null}
    </View>
  );
}
