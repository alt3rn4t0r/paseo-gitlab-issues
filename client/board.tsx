import {
  openExternalUrl,
  useAgent,
  useAgents,
  type PluginHostNavigationActions,
} from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  PanResponder,
  Platform,
  Pressable,
  ScrollView as NativeScrollView,
  Text,
  View,
} from "react-native";
import type { DimensionId, Issue, IssuePatch, Label } from "../shared/gitlab";
import {
  buildColumns,
  CLOSED,
  labelScope,
  mergePatch,
  patchFor,
  priorityOf,
  relativeTime,
  valueOf,
  type BoardColumn,
  type Priority,
} from "./logic";
import { LabelPill, type Theme } from "./ui-kit";

const COLUMN_WIDTH = 280;
const COMPACT_COLUMN_WIDTH = 256;
const COLLAPSED_WIDTH = 44;
const GAP = 12;
/** Pointer travel before a press becomes a drag on desktop. */
const DRAG_THRESHOLD = 6;
/** Distance from the board edge that scrolls it while dragging. */
const EDGE = 56;
const IS_WEB = Platform.OS === "web";

export interface BoardMove {
  issue: Issue;
  patch: IssuePatch;
  /** Where it went, for the undo bar: "In review", "@eva". */
  destination: string;
}

interface BoardProps {
  theme: Theme;
  compact: boolean;
  issues: Issue[];
  /** Every label known for these issues, with colors and priorities. */
  labels: Label[];
  columns: DimensionId;
  lanes: DimensionId;
  /** "My issues" spans projects: cards show the project. */
  multiProject: boolean;
  selectedId: string | null;
  hostId: string;
  navigation?: PluginHostNavigationActions;
  onOpen: (issue: Issue) => void;
  onMove: (move: BoardMove) => void;
  onLabel: (name: string) => void;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Zone {
  column: BoardColumn;
  lane: BoardColumn | null;
  view: View | null;
}

/** Fills the parts of the move that the lane changes, e.g. the assignee. */
function movePatch(
  columns: DimensionId,
  lanes: DimensionId,
  issue: Issue,
  column: string,
  lane: string | null,
): IssuePatch | null {
  const byColumn = patchFor(columns, issue, column);
  if (lane === null || lanes === "none") return byColumn;
  // The column decides open or closed; the lane only changes its own value.
  const byLane = patchFor(lanes, { ...issue, state: "opened" }, lane);
  return mergePatch(byColumn, byLane);
}

function zoneKey(column: string, lane: string | null) {
  return `${column}\u0000${lane ?? ""}`;
}

/** Kanban board: columns from one dimension, optional swimlanes from another, cards drag between. */
export function Board(props: BoardProps) {
  const { theme, compact, issues, labels, columns: columnsBy, lanes: lanesBy } = props;
  const colors = theme.colors;
  const width = compact ? COMPACT_COLUMN_WIDTH : COLUMN_WIDTH;

  const columns = useMemo(
    () => buildColumns(columnsBy, issues, labels, true),
    [columnsBy, issues, labels],
  );
  const lanes = useMemo(
    () => (lanesBy === "none" ? null : buildColumns(lanesBy, issues, labels, false)),
    [lanesBy, issues, labels],
  );
  const [closedOpen, setClosedOpen] = useState(false);
  const [collapsedLanes, setCollapsedLanes] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<Issue | null>(null);

  // ---- drag and drop ---------------------------------------------------------------------
  const root = useRef<View | null>(null);
  const scroller = useRef<NativeScrollView | null>(null);
  const scrollX = useRef(0);
  const origin = useRef<Rect>({ x: 0, y: 0, width: 0, height: 0 });
  const zones = useRef(new Map<string, Zone>());
  const rects = useRef(new Map<string, Rect>());
  const grab = useRef({ x: 0, y: 0 });
  const position = useRef(new Animated.ValueXY()).current;
  const hoverRef = useRef<string | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const remeasure = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dragging, setDragging] = useState<{ issue: Issue; width: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [height, setHeight] = useState(0);

  const measureZones = useCallback(() => {
    root.current?.measureInWindow((x, y, w, h) => {
      origin.current = { x, y, width: w, height: h };
    });
    for (const [key, zone] of zones.current) {
      zone.view?.measureInWindow((x, y, w, h) => rects.current.set(key, { x, y, width: w, height: h }));
    }
  }, []);

  // Window positions are measured ahead of a drag (they are asynchronous on web), and again
  // whenever the board lays out or scrolls.
  const measureSoon = useCallback(() => {
    if (remeasure.current) clearTimeout(remeasure.current);
    remeasure.current = setTimeout(measureZones, 80);
  }, [measureZones]);
  useEffect(() => {
    measureSoon();
  }, [measureSoon, columns, lanes, closedOpen, collapsedLanes, height]);
  useEffect(
    () => () => {
      if (remeasure.current) clearTimeout(remeasure.current);
    },
    [],
  );

  const registerZone = useCallback(
    (key: string, column: BoardColumn, lane: BoardColumn | null) => (view: View | null) => {
      if (view) zones.current.set(key, { column, lane, view });
      else zones.current.delete(key);
    },
    [],
  );

  const hitTest = (x: number, y: number): string | null => {
    // Columns scrolled out of view still have rects; only the visible board takes drops.
    const board = origin.current;
    if (x < board.x || x > board.x + board.width || y < board.y || y > board.y + board.height) {
      return null;
    }
    for (const [key, rect] of rects.current) {
      if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height) {
        return key;
      }
    }
    return null;
  };

  const drag = useMemo(
    () => ({
      start(issue: Issue, card: View | null, pageX: number, pageY: number) {
        pointer.current = { x: pageX, y: pageY };
        measureZones();
        card?.measureInWindow((x, y, w) => {
          grab.current = { x: pageX - x, y: pageY - y };
          position.setValue({ x: x - origin.current.x, y: y - origin.current.y });
          setDragging({ issue, width: w });
        });
      },
      move(pageX: number, pageY: number) {
        pointer.current = { x: pageX, y: pageY };
        position.setValue({
          x: pageX - origin.current.x - grab.current.x,
          y: pageY - origin.current.y - grab.current.y,
        });
        const key = hitTest(pageX, pageY);
        if (key !== hoverRef.current) {
          hoverRef.current = key;
          setHover(key);
        }
        // Near an edge, scroll the board so far columns can take the card.
        const { x, width: boardWidth } = origin.current;
        const inside = pageY >= origin.current.y && pageY <= origin.current.y + origin.current.height;
        const step = !boardWidth || !inside || pageX < x || pageX > x + boardWidth
          ? 0
          : pageX < x + EDGE
            ? -24
            : pageX > x + boardWidth - EDGE
              ? 24
              : 0;
        if (step) {
          scrollX.current = Math.max(0, scrollX.current + step);
          scroller.current?.scrollTo({ x: scrollX.current, animated: false });
          measureZones();
        }
      },
      end(issue: Issue, cancelled: boolean) {
        const key = hitTest(pointer.current.x, pointer.current.y) ?? hoverRef.current;
        hoverRef.current = null;
        setHover(null);
        setDragging(null);
        if (cancelled || !key) return;
        const zone = zones.current.get(key);
        if (!zone) return;
        const patch = movePatch(
          columnsBy,
          lanesBy,
          issue,
          zone.column.key,
          zone.lane ? zone.lane.key : null,
        );
        if (!patch) return;
        props.onMove({ issue, patch, destination: destinationOf(issue, zone.column, zone.lane) });
      },
    }),
    [columnsBy, lanesBy, measureZones, props.onMove],
  );

  /** "In review", or "In review · @eva" when the lane changes too. */
  const destinationOf = (issue: Issue, column: BoardColumn, lane: BoardColumn | null) => {
    const sameColumn = valueOf(columnsBy, issue) === column.key && issue.state !== "closed";
    const laneChanged = lane !== null && valueOf(lanesBy, issue) !== lane.key;
    if (!laneChanged) return column.title;
    return sameColumn ? lane.title : `${column.title} · ${lane.title}`;
  };

  const moveTo = (issue: Issue, column: BoardColumn, lane: BoardColumn | null) => {
    setMenuFor(null);
    const patch = movePatch(columnsBy, lanesBy, issue, column.key, lane ? lane.key : null);
    if (patch) {
      props.onMove({ issue, patch, destination: destinationOf(issue, column, lane) });
    }
  };

  const hidden = useMemo(() => {
    // Labels already told by the column, lane or priority icon stay off the cards.
    const scopes = new Set<string>();
    for (const id of [columnsBy, lanesBy]) if (id.startsWith("scope:")) scopes.add(id.slice(6));
    scopes.add("priority");
    scopes.add("severity");
    return scopes;
  }, [columnsBy, lanesBy]);

  const renderCards = (list: Issue[], dense: boolean) =>
    list.map((issue) => (
      <DraggableCard
        key={issue.id}
        theme={theme}
        issue={issue}
        hidden={hidden}
        dense={dense}
        multiProject={props.multiProject}
        touch={compact}
        selected={issue.id === props.selectedId}
        ghost={dragging?.issue.id === issue.id}
        hostId={props.hostId}
        navigation={props.navigation}
        drag={drag}
        onOpen={props.onOpen}
        onMenu={setMenuFor}
        onLabel={props.onLabel}
      />
    ));

  const columnHeight = Math.max(0, height - GAP * 2);
  const columnWidth = (column: BoardColumn) =>
    column.key === CLOSED && !closedOpen && !lanes ? COLLAPSED_WIDTH : width;

  const header = (column: BoardColumn) => (
    <ColumnHeader
      theme={theme}
      column={column}
      columnsBy={columnsBy}
      collapsed={column.key === CLOSED && !closedOpen && !lanes}
      onToggle={column.key === CLOSED && !lanes ? () => setClosedOpen((open) => !open) : undefined}
    />
  );

  let body: ReactNode;
  if (!lanes) {
    body = columns.map((column) => {
      const key = zoneKey(column.key, null);
      const collapsed = column.key === CLOSED && !closedOpen;
      return (
        <View
          key={key}
          ref={registerZone(key, column, null)}
          style={{
            width: columnWidth(column),
            height: columnHeight,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: hover === key ? colors.accent : colors.border,
            backgroundColor: hover === key ? colors.surface2 : colors.surface1,
            overflow: "hidden",
          }}
        >
          {header(column)}
          {collapsed ? null : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 8, paddingTop: 0, gap: 8 }}>
              {column.issues.length ? (
                renderCards(column.issues, false)
              ) : (
                <EmptyZone theme={theme} text={column.key === CLOSED ? "Drop here to close" : "No issues"} />
              )}
            </ScrollView>
          )}
        </View>
      );
    });
  } else {
    body = (
      <View style={{ height: columnHeight }}>
        <View style={{ flexDirection: "row", gap: GAP, paddingBottom: 6 }}>
          {columns.map((column) => (
            <View key={column.key} style={{ width }}>
              {header(column)}
            </View>
          ))}
        </View>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 8 }}
          scrollEventThrottle={50}
          onScroll={measureSoon}
        >
          {lanes.map((lane) => {
            const collapsed = collapsedLanes.has(lane.key);
            const count = lane.issues.length;
            return (
              <View
                key={lane.key || "none"}
                style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 8 }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: !collapsed }}
                  accessibilityLabel={`${lane.title}, ${count} issues`}
                  onPress={() =>
                    setCollapsedLanes((set) => {
                      const next = new Set(set);
                      if (next.has(lane.key)) next.delete(lane.key);
                      else next.add(lane.key);
                      return next;
                    })
                  }
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 8 }}
                >
                  <Icon
                    name={collapsed ? "ChevronRight" : "ChevronDown"}
                    size={13}
                    color={colors.foregroundMuted}
                  />
                  {lanesBy === "assignee" && lane.key ? <Avatar name={lane.key} size={18} /> : null}
                  <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }} selectable={false}>
                    {lane.title}
                  </Text>
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{count}</Text>
                </Pressable>
                {collapsed ? null : (
                  <View style={{ flexDirection: "row", gap: GAP, alignItems: "stretch" }}>
                    {columns.map((column) => {
                      const key = zoneKey(column.key, lane.key);
                      const cell = column.issues.filter((issue) => lane.issues.includes(issue));
                      return (
                        <View
                          key={key}
                          ref={registerZone(key, column, lane)}
                          style={{
                            width,
                            minHeight: 60,
                            padding: 6,
                            gap: 6,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderStyle: cell.length || hover === key ? "solid" : "dashed",
                            borderColor: hover === key ? colors.accent : colors.border,
                            backgroundColor: hover === key ? colors.surface2 : cell.length ? colors.surface1 : "transparent",
                          }}
                        >
                          {renderCards(cell, true)}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  return (
    <View
      ref={root}
      style={{ flex: 1, minHeight: 0 }}
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
    >
      <ScrollView
        ref={scroller}
        horizontal
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: GAP, gap: GAP, alignItems: "flex-start" }}
        scrollEventThrottle={16}
        onScroll={(event) => {
          scrollX.current = event.nativeEvent.contentOffset.x;
          measureSoon();
        }}
        scrollEnabled={!dragging}
      >
        {height ? body : null}
      </ScrollView>
      {dragging ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: dragging.width,
            transform: [...position.getTranslateTransform(), { rotate: "2deg" }],
            opacity: 0.96,
            shadowColor: "#000",
            shadowOpacity: 0.45,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 10 },
            elevation: 12,
          }}
        >
          <CardBody
            theme={theme}
            issue={dragging.issue}
            hidden={hidden}
            dense={!!lanes}
            multiProject={props.multiProject}
            selected
            hostId={props.hostId}
          />
        </Animated.View>
      ) : null}
      {menuFor ? (
        <MoveMenu
          theme={theme}
          issue={menuFor}
          columns={columns}
          lanes={lanes}
          columnsBy={columnsBy}
          lanesBy={lanesBy}
          onMove={moveTo}
          onClose={() => setMenuFor(null)}
        />
      ) : null}
    </View>
  );
}

function ColumnHeader({
  theme,
  column,
  columnsBy,
  collapsed,
  onToggle,
}: {
  theme: Theme;
  column: BoardColumn;
  columnsBy: DimensionId;
  collapsed: boolean;
  onToggle?: () => void;
}) {
  const colors = theme.colors;
  const dot = column.key === CLOSED ? colors.foregroundMuted : (column.color ?? colors.border);
  const caption =
    column.key === CLOSED
      ? "closed issues"
      : columnsBy.startsWith("scope:")
        ? column.key || `open · no ${columnsBy.slice(6)}:: label`
        : null;
  if (collapsed) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Show ${column.issues.length} closed issues`}
        onPress={onToggle}
        style={{ alignItems: "center", paddingTop: 12, gap: 10, flex: 1 }}
      >
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{column.issues.length}</Text>
        <Text
          selectable={false}
          style={{
            color: colors.foregroundMuted,
            fontSize: 12,
            fontWeight: "600",
            width: 80,
            textAlign: "center",
            marginTop: 30,
            transform: [{ rotate: "-90deg" }],
          }}
        >
          Closed
        </Text>
      </Pressable>
    );
  }
  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8, gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
        <Text
          style={{ color: colors.foreground, fontSize: 13, fontWeight: "600", flexShrink: 1 }}
          numberOfLines={1}
          selectable={false}
        >
          {column.title}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{column.issues.length}</Text>
        <View style={{ flex: 1 }} />
        {onToggle ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Collapse closed issues" onPress={onToggle}>
            <Icon name="ChevronsLeft" size={14} color={colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
      {caption ? (
        <Text
          style={{ color: colors.foregroundMuted, fontSize: 11, fontFamily: MONO }}
          numberOfLines={1}
          selectable={false}
        >
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, monospace" });

function EmptyZone({ theme, text }: { theme: Theme; text: string }) {
  return (
    <View
      style={{
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: theme.colors.border,
        borderRadius: 8,
        paddingVertical: 18,
        alignItems: "center",
      }}
    >
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} selectable={false}>
        {text}
      </Text>
    </View>
  );
}

interface DragApi {
  start: (issue: Issue, card: View | null, pageX: number, pageY: number) => void;
  move: (pageX: number, pageY: number) => void;
  end: (issue: Issue, cancelled: boolean) => void;
}

interface CardProps {
  theme: Theme;
  issue: Issue;
  hidden: Set<string>;
  dense: boolean;
  multiProject: boolean;
  selected: boolean;
  hostId: string;
  navigation?: PluginHostNavigationActions;
  onLabel?: (name: string) => void;
  /** Compact layout: likely a touch screen. */
  touch?: boolean;
}

/**
 * A card that opens on press and drags on move. Desktop starts a drag after a few pixels; touch
 * needs a long press first, so scrolling a column still works.
 */
const DraggableCard = memo(function DraggableCard({
  ghost,
  drag,
  onOpen,
  onMenu,
  ...card
}: CardProps & {
  ghost: boolean;
  drag: DragApi;
  onOpen: (issue: Issue) => void;
  onMenu: (issue: Issue) => void;
}) {
  const view = useRef<View | null>(null);
  const armed = useRef(false);
  const active = useRef(false);
  const latest = useRef({ drag, issue: card.issue });
  latest.current = { drag, issue: card.issue };
  const [hovered, setHovered] = useState(false);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) =>
          IS_WEB ? Math.hypot(g.dx, g.dy) > DRAG_THRESHOLD : armed.current,
        onPanResponderGrant: (event) => {
          active.current = true;
          latest.current.drag.start(
            latest.current.issue,
            view.current,
            event.nativeEvent.pageX,
            event.nativeEvent.pageY,
          );
        },
        onPanResponderMove: (event) =>
          latest.current.drag.move(event.nativeEvent.pageX, event.nativeEvent.pageY),
        onPanResponderRelease: () => {
          armed.current = false;
          active.current = false;
          latest.current.drag.end(latest.current.issue, false);
        },
        onPanResponderTerminate: () => {
          armed.current = false;
          active.current = false;
          latest.current.drag.end(latest.current.issue, true);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [],
  );

  return (
    <View ref={view} {...responder.panHandlers} style={{ opacity: ghost ? 0.35 : 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${card.issue.reference} ${card.issue.title}`}
        accessibilityHint="Opens the issue. Drag to move it."
        accessibilityState={{ selected: card.selected }}
        onPress={() => onOpen(card.issue)}
        onLongPress={() => {
          if (!IS_WEB) armed.current = true;
        }}
        delayLongPress={250}
        onPressOut={() => {
          if (!active.current) armed.current = false;
        }}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
      >
        <CardBody {...card} hovered={hovered} onMenu={() => onMenu(card.issue)} />
      </Pressable>
    </View>
  );
});

const PRIORITY_ICON: Record<Priority, { icon: string; color: (theme: Theme) => string; label: string }> = {
  critical: { icon: "OctagonAlert", color: (t) => t.colors.statusDanger, label: "Critical priority" },
  high: { icon: "ChevronsUp", color: (t) => t.colors.statusWarning, label: "High priority" },
  medium: { icon: "Equal", color: (t) => t.colors.foregroundMuted, label: "Medium priority" },
  low: { icon: "ChevronDown", color: (t) => t.colors.foregroundMuted, label: "Low priority" },
};

function CardBody({
  theme,
  issue,
  hidden,
  dense,
  multiProject,
  selected,
  hovered,
  hostId,
  navigation,
  onMenu,
  onLabel,
  touch,
}: CardProps & { hovered?: boolean; onMenu?: () => void }) {
  const colors = theme.colors;
  const priority = priorityOf(issue);
  const shown = issue.labels.filter((label) => {
    const scope = labelScope(label.name);
    return scope === null || !hidden.has(scope);
  });
  const project = issue.projectPath.split("/").pop();
  // Touch screens have no hover: the move button stays visible there.
  const showMenu = !!onMenu && (hovered || !IS_WEB || touch);
  return (
    <View
      style={{
        gap: dense ? 5 : 7,
        paddingHorizontal: dense ? 9 : 11,
        paddingVertical: dense ? 8 : 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? colors.accent : hovered ? colors.foregroundMuted : colors.border,
        backgroundColor: colors.surface2,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 18 }}>
        <Text
          style={{ color: colors.foregroundMuted, fontSize: 11.5, fontFamily: MONO, flexShrink: 1 }}
          numberOfLines={1}
          selectable={false}
        >
          {multiProject && project ? `${project}#${issue.iid}` : `#${issue.iid}`}
        </Text>
        {issue.state === "closed" ? (
          <Icon name="CircleCheck" size={12} color={colors.foregroundMuted} />
        ) : null}
        <View style={{ flex: 1 }} />
        {priority ? (
          <View accessibilityLabel={PRIORITY_ICON[priority].label}>
            <Icon
              name={PRIORITY_ICON[priority].icon}
              size={14}
              color={PRIORITY_ICON[priority].color(theme)}
            />
          </View>
        ) : null}
        {onMenu ? (
          // Always in the tree so keyboards and screen readers reach it; shown on hover.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Move ${issue.reference}`}
            hitSlop={6}
            onPress={onMenu}
            style={({ hovered: over, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
              borderRadius: 4,
              paddingHorizontal: 3,
              opacity: showMenu || over || focused ? 1 : 0,
              backgroundColor: over ? colors.surface1 : "transparent",
            })}
          >
            <Icon name="Ellipsis" size={14} color={colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
      <Text
        style={{ color: colors.foreground, fontSize: 13, lineHeight: 18 }}
        numberOfLines={2}
        selectable={false}
      >
        {issue.title}
      </Text>
      {!dense && shown.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {shown.slice(0, 3).map((label) => (
            <LabelPill
              key={label.name}
              theme={theme}
              label={label}
              onPress={onLabel ? () => onLabel(label.name) : undefined}
            />
          ))}
          {shown.length > 3 ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>+{shown.length - 3}</Text>
          ) : null}
        </View>
      ) : null}
      {navigation ? <AgentBadge theme={theme} issue={issue} hostId={hostId} navigation={navigation} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        {issue.milestone ? (
          <Meta theme={theme} icon="Milestone" text={issue.milestone} />
        ) : null}
        {issue.comments ? <Meta theme={theme} icon="MessageSquare" text={String(issue.comments)} /> : null}
        <Text style={{ color: colors.foregroundMuted, fontSize: 11.5 }} selectable={false}>
          {relativeTime(issue.updatedAt)}
        </Text>
        <View style={{ flex: 1 }} />
        <View style={{ flexDirection: "row" }}>
          {issue.assignees.slice(0, 3).map((name, index) => (
            <View key={name} style={{ marginLeft: index ? -6 : 0 }}>
              <Avatar name={name} size={20} ring={colors.surface2} />
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

function Meta({ theme, icon, text }: { theme: Theme; icon: string; text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 1 }}>
      <Icon name={icon} size={12} color={theme.colors.foregroundMuted} />
      <Text
        style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}
        numberOfLines={1}
        selectable={false}
      >
        {text}
      </Text>
    </View>
  );
}

/** Person colors: stable per username, readable with white text in both themes. */
const AVATAR_COLORS = ["#2f8a57", "#4c6fff", "#c2537b", "#c98a1d", "#7b5cd6", "#1f8fa3", "#b5523b"];

function Avatar({ name, size, ring }: { name: string; size: number; ring?: string }) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (
    <View
      accessibilityLabel={`@${name}`}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: AVATAR_COLORS[hash % AVATAR_COLORS.length],
        alignItems: "center",
        justifyContent: "center",
        borderWidth: ring ? 2 : 0,
        borderColor: ring,
      }}
    >
      <Text style={{ color: "#fff", fontSize: size * 0.45, fontWeight: "700" }} selectable={false}>
        {name.charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

/**
 * The newest agent started on this issue from the send dialog, which titles agents
 * "<reference>: <title>". Pressing it opens the chat.
 */
function AgentBadge({
  theme,
  issue,
  hostId,
  navigation,
}: {
  theme: Theme;
  issue: Issue;
  hostId: string;
  navigation: PluginHostNavigationActions;
}) {
  const prefix = `${issue.reference}:`;
  const refs = useAgents({
    hosts: [hostId],
    where: (agent) => !agent.background && agent.status !== "closed" && !!agent.title?.startsWith(prefix),
    orderBy: ["updatedAt", "desc"],
  });
  const ref = refs[0];
  if (!ref) return null;
  return <AgentBadgeRow theme={theme} agentRef={ref} navigation={navigation} hostId={hostId} />;
}

function AgentBadgeRow({
  theme,
  agentRef,
  navigation,
  hostId,
}: {
  theme: Theme;
  agentRef: Parameters<typeof useAgent>[0];
  navigation: PluginHostNavigationActions;
  hostId: string;
}) {
  const summary = useAgent(
    agentRef,
    (agent) => `${agent.id}|${agent.status}|${agent.attentionReason ?? ""}|${agent.provider}`,
  );
  if (!summary) return null;
  const [id, status, reason, provider] = summary.split("|");
  const colors = theme.colors;
  const providerName = provider.split("/")[0].replace(/^\w/, (c) => c.toUpperCase());
  const look =
    reason === "permission"
      ? { tone: colors.statusWarning, icon: "Hand", text: "needs approval" }
      : status === "running" || status === "initializing"
        ? { tone: colors.accent, icon: "Loader", text: "working" }
        : status === "error" || reason === "error"
          ? { tone: colors.statusDanger, icon: "CircleAlert", text: "failed" }
          : { tone: colors.statusSuccess, icon: "Check", text: "finished" };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open the agent working on this issue, ${look.text}`}
      onPress={() => navigation.openAgent({ agentId: id, serverId: hostId })}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 7,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: `${look.tone}55`,
        backgroundColor: hovered ? `${look.tone}30` : `${look.tone}1a`,
      })}
    >
      <Icon name={look.icon} size={12} color={look.tone} />
      <Text style={{ color: look.tone, fontSize: 11.5 }} numberOfLines={1} selectable={false}>
        {providerName} · {look.text}
      </Text>
    </Pressable>
  );
}

/** Moving without dragging: touch, keyboard and screen readers. */
function MoveMenu({
  theme,
  issue,
  columns,
  lanes,
  columnsBy,
  lanesBy,
  onMove,
  onClose,
}: {
  theme: Theme;
  issue: Issue;
  columns: BoardColumn[];
  lanes: BoardColumn[] | null;
  columnsBy: DimensionId;
  lanesBy: DimensionId;
  onMove: (issue: Issue, column: BoardColumn, lane: BoardColumn | null) => void;
  onClose: () => void;
}) {
  const colors = theme.colors;
  const currentColumn = columns.find((column) => column.issues.some((entry) => entry.id === issue.id));
  const currentLane = lanes?.find((lane) => lane.issues.some((entry) => entry.id === issue.id)) ?? null;
  const row = (key: string, title: string, color: string | null, current: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ checked: current }}
      accessibilityLabel={title}
      onPress={onPress}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 6,
        backgroundColor: current ? colors.surface2 : hovered ? colors.surface1 : "transparent",
      })}
    >
      <View style={{ width: 14 }}>
        {current ? <Icon name="Check" size={13} color={colors.accent} /> : null}
      </View>
      {color !== undefined ? (
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color ?? colors.border }} />
      ) : null}
      <Text style={{ color: colors.foreground, fontSize: 13 }}>{title}</Text>
    </Pressable>
  );
  const writableLanes = lanes && lanesBy !== "project";
  return (
    <Modal title={`Move #${issue.iid}`} open onOpenChange={(open) => !open && onClose()}>
      <Modal.Content contentContainerStyle={{ padding: 12, gap: 4 }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, paddingHorizontal: 10, paddingBottom: 4 }} numberOfLines={2}>
          {issue.title}
        </Text>
        {columnsBy === "project" ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, paddingHorizontal: 10 }}>
            Issues cannot change project from the board.
          </Text>
        ) : (
          columns.map((column) =>
            row(
              `c${column.key}`,
              column.title,
              column.key === CLOSED ? colors.foregroundMuted : column.color,
              column === currentColumn,
              () => onMove(issue, column, null),
            ),
          )
        )}
        {writableLanes ? (
          <>
            <Text style={{ color: colors.foregroundMuted, fontSize: 11, paddingHorizontal: 10, paddingTop: 10 }}>
              {lanesBy === "assignee" ? "ASSIGNEE" : lanesBy === "milestone" ? "MILESTONE" : lanesBy.replace(/^scope:/, "").toUpperCase()}
            </Text>
            {lanes.map((lane) =>
              row(`l${lane.key}`, lane.title, null, lane === currentLane, () =>
                onMove(issue, currentColumn ?? columns[0], lane),
              ),
            )}
          </>
        ) : null}
        <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />
        <Pressable
          accessibilityRole="link"
          onPress={() => {
            onClose();
            void openExternalUrl(issue.webUrl);
          }}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 8 }}
        >
          <Icon name="ExternalLink" size={13} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foreground, fontSize: 13 }}>Open in GitLab</Text>
        </Pressable>
      </Modal.Content>
    </Modal>
  );
}

