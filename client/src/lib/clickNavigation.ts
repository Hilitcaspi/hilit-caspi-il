export type ClickWorkspaceSection = "candidates" | "sent" | "service";
export type ClickWorkspaceState = { open: boolean; section: ClickWorkspaceSection };
export type ClickNavigationContext = {
  ownerId: number;
  page: number;
  search: string;
  sort: "longest" | "shortest";
  workspace: ClickWorkspaceState;
  expanded: boolean;
};

/** IDs are canonical positive database IDs, never numeric prefixes or coerced text. */
export function clickNavigationId(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^[1-9]\d*$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
}

export function readClickNavigation(search: string, expectedOwnerId?: number): ClickNavigationContext | null {
  const params = new URLSearchParams(search);
  const keys = ["clickOwner", "clickPage", "clickSearch", "clickSort", "clickSection", "clickOpen", "clickExpanded"];
  if (keys.some(key => params.getAll(key).length > 1)) return null;
  const ownerId = clickNavigationId(params.get("clickOwner"));
  if (ownerId === null || (expectedOwnerId !== undefined && ownerId !== expectedOwnerId)) return null;
  const page = clickNavigationId(params.get("clickPage")) ?? 1;
  const section = params.get("clickSection");
  return {
    ownerId, page, search: (params.get("clickSearch") ?? "").slice(0, 100),
    sort: params.get("clickSort") === "shortest" ? "shortest" : "longest",
    workspace: { open: params.get("clickOpen") === "1", section: section === "sent" || section === "service" ? section : "candidates" },
    expanded: params.get("clickExpanded") === "1",
  };
}

function contextQuery(context: ClickNavigationContext): URLSearchParams {
  if (clickNavigationId(context.ownerId) === null) throw new Error("Invalid Click owner");
  return new URLSearchParams({
    clickOwner: String(context.ownerId), clickPage: String(clickNavigationId(context.page) ?? 1),
    clickSearch: context.search.slice(0, 100), clickSort: context.sort,
    clickSection: context.workspace.section, clickOpen: context.workspace.open ? "1" : "0",
    clickExpanded: context.expanded ? "1" : "0",
  });
}

export function clickMemberHref(context: ClickNavigationContext): string {
  const params = contextQuery(context);
  params.set("tab", "unmatched");
  return `/crm/matchmaking?${params.toString()}`;
}

export function clickMapEditorHref(context: ClickNavigationContext): string {
  return `/crm/click-map/${context.ownerId}?${contextQuery(context).toString()}`;
}

/** Never accept an arbitrary return URL or an owner different from the map route. */
export function clickMapReturnHref(ownerId: number | null, search: string): string {
  if (ownerId === null || clickNavigationId(ownerId) === null) return "/crm/matchmaking?tab=unmatched";
  const context = readClickNavigation(search, ownerId) ?? {
    ownerId, page: 1, search: "", sort: "longest" as const,
    workspace: { open: true, section: "service" as const }, expanded: false,
  };
  return clickMemberHref(context);
}
