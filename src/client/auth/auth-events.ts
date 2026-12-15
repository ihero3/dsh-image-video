/**
 * 跨插件登录态变更通知。
 *
 * 左下账号胶囊（兄弟插件 `dsh-plugin-threevideo`）与本工作台跑在同一个页面里，
 * 共享同一份 threevideo 登录凭证（`threevideo-integration/session`）。任一边登录 /
 * 登出后广播这个 window 事件，另一边立刻重拉自己的登录态，不用等窗口重新获得焦点。
 *
 * 事件名必须与 `dsh-plugin-threevideo/src/client/threevideo-auth-ui.tsx` 中的
 * `AUTH_CHANGED_EVENT` 保持一致；两插件在同一页面，同一个 window 互相听得见。
 */
export const AUTH_CHANGED_EVENT = 'dsh-threevideo-auth-changed'

/** 广播一次登录态变更，通知同页的其它账号界面重拉状态。 */
export function notifyAuthChanged(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(AUTH_CHANGED_EVENT))
}
