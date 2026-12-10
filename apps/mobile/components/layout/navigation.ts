/** 将路由归入导航分区；公开页与全屏相机不展示平板导航。 */
export type NavigationSection =
  "today" | "chat" | "mistakes" | "insights" | "profile";

export function navigationSection(
  pathname: string,
  inTabs: boolean,
): NavigationSection | null {
  if (pathname === "/") {
    return inTabs ? "today" : null;
  }
  if (["/account", "/register", "/chat-camera"].includes(pathname)) {
    return null;
  }
  if (
    /^\/(task|check|materials|dictation)(\/|$)/.test(pathname) ||
    pathname.startsWith("/material-")
  ) {
    return "today";
  }
  if (
    pathname === "/chat" ||
    pathname === "/tutor" ||
    pathname.startsWith("/chat-")
  ) {
    return "chat";
  }
  if (/^\/(mistakes|mistake|review|photo-crop)(\/|$)/.test(pathname)) {
    return "mistakes";
  }
  if (/^\/(insights|report)(\/|$)/.test(pathname)) {
    return "insights";
  }
  if (/^\/(profile|settings)(\/|$)/.test(pathname)) {
    return "profile";
  }
  return null;
}
