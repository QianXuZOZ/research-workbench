"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, ArchiveRestore, CalendarDays, Camera, Check, Copy, Database, Download, HardDrive, KeyRound, LoaderCircle, Palette, RefreshCw, Save, Server, ShieldCheck, Trash2, Upload, UserRound } from "lucide-react";
import { apiFetch, formatDate } from "@/lib/client-api";
import { PageHeader } from "@/components/page-header";
import { ThemeCenter } from "@/components/theme-center";
import { normalizeThemeConfig, type ThemeConfig } from "@/lib/theme-presets";

type OAuthConnection = {
  id: string;
  clientId: string;
  resource: string;
  scopes: string[];
  accessExpiresAt: string;
  refreshExpiresAt: string;
  createdAt: string;
  updatedAt: string;
};

export function SettingsView() {
  const router = useRouter();
  const [profile, setProfile] = useState({ workbenchName: "电研工作台", displayName: "", institution: "", researchDirection: "", timezone: "Asia/Hong_Kong" }); const [theme, setTheme] = useState<ThemeConfig>(normalizeThemeConfig(null)); const [email, setEmail] = useState(""); const [mustChangePassword, setMustChangePassword] = useState(false); const [oauthConnections, setOauthConnections] = useState<OAuthConnection[]>([]); const [saved, setSaved] = useState("");
  const [password, setPassword] = useState({ currentPassword: "", nextPassword: "", confirm: "" }); const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [avatarVersion, setAvatarVersion] = useState(Date.now()); const [avatarMissing, setAvatarMissing] = useState(false); const [calendarToken, setCalendarToken] = useState<string | null>(null); const restoreRef = useRef<HTMLInputElement>(null); const avatarRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    apiFetch<{ settings: typeof profile & { themePreset?: string; themeMode?: string; themeOverrides?: string }; user: { email: string; mustChangePassword?: boolean } }>("/api/settings")
      .then((data) => {
        setProfile({ workbenchName:data.settings.workbenchName || "电研工作台", displayName:data.settings.displayName, institution:data.settings.institution, researchDirection:data.settings.researchDirection, timezone:data.settings.timezone });
        let overrides={}; try { overrides=JSON.parse(data.settings.themeOverrides ?? "{}"); } catch {}
        setTheme(normalizeThemeConfig({ preset:data.settings.themePreset as never, mode:data.settings.themeMode as never, overrides }));
        setEmail(data.user.email);
        setMustChangePassword(Boolean(data.user.mustChangePassword));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "设置加载失败"));
    apiFetch<{ token: string | null }>("/api/calendar/token").then((res) => setCalendarToken(res.token)).catch(() => {});
    apiFetch<{ items: OAuthConnection[] }>("/api/oauth/tokens").then((res) => setOauthConnections(res.items ?? [])).catch(() => {});
  }, []);
  async function revokeOAuth(tokenId?: string) {
    const prompt = tokenId ? "确定断开并吊销这条外部 OAuth MCP 连接？" : "确定吊销全部外部 OAuth MCP 连接？吊销后 ChatGPT 需要重新登录授权。";
    if (!confirm(prompt)) return;
    setBusy(true); setError("");
    try {
      await apiFetch(tokenId ? `/api/oauth/tokens?id=${encodeURIComponent(tokenId)}` : "/api/oauth/tokens", { method: "DELETE" });
      const res = await apiFetch<{ items: OAuthConnection[] }>("/api/oauth/tokens");
      setOauthConnections(res.items ?? []);
      setSaved(tokenId ? "已吊销该 OAuth 连接" : "已吊销全部 OAuth 连接");
      setTimeout(() => setSaved(""), 2200);
    } catch (e) { setError(e instanceof Error ? e.message : "吊销 OAuth 连接失败"); } finally { setBusy(false); }
  }
  async function saveProfile(event: React.FormEvent) { event.preventDefault(); setBusy(true); setError(""); try { await apiFetch("/api/settings", { method: "PATCH", body: JSON.stringify(profile) }); router.refresh(); setSaved("工作台与个人信息已保存"); setTimeout(() => setSaved(""), 2200); } catch (e) { setError(e instanceof Error ? e.message : "保存失败"); } finally { setBusy(false); } }
  async function saveTheme() { setBusy(true); setError(""); try { await apiFetch("/api/settings", { method:"PATCH", body:JSON.stringify({ themePreset:theme.preset, themeMode:theme.mode, themeOverrides:JSON.stringify(theme.overrides) }) }); setSaved("主题设置已保存"); setTimeout(()=>setSaved(""),2200); } catch(e) { setError(e instanceof Error ? e.message : "主题保存失败"); } finally { setBusy(false); } }
  async function uploadAvatar(file?: File) { if (!file) return; setBusy(true); setError(""); try { const form = new FormData(); form.set("file", file); await apiFetch("/api/profile/avatar", { method: "POST", body: form }); const version = Date.now(); setAvatarMissing(false); setAvatarVersion(version); window.dispatchEvent(new CustomEvent("profile-avatar-changed", { detail: { url: `/api/profile/avatar?v=${version}` } })); setSaved("头像已更新"); setTimeout(() => setSaved(""), 2200); } catch (e) { setError(e instanceof Error ? e.message : "头像上传失败"); } finally { setBusy(false); if (avatarRef.current) avatarRef.current.value = ""; } }
  async function removeAvatar() { setBusy(true); setError(""); try { await apiFetch("/api/profile/avatar", { method: "DELETE" }); setAvatarMissing(true); window.dispatchEvent(new CustomEvent("profile-avatar-changed", { detail: { url: null } })); setSaved("头像已移除"); setTimeout(() => setSaved(""), 2200); } catch (e) { setError(e instanceof Error ? e.message : "头像删除失败"); } finally { setBusy(false); } }
  async function changePassword(event: React.FormEvent) { event.preventDefault(); setError(""); if (password.nextPassword !== password.confirm) { setError("两次输入的新密码不一致"); return; } setBusy(true); try { await apiFetch("/api/auth/password", { method: "POST", body: JSON.stringify({ currentPassword: password.currentPassword, nextPassword: password.nextPassword }) }); setSaved("密码已更新，即将跳转登录页…"); setTimeout(() => { window.location.href = "/login"; }, 700); } catch (e) { setError(e instanceof Error ? e.message : "密码更新失败"); setBusy(false); } }
  async function restore(file?: File) { if (!file) return; if (!confirm("恢复仅适用于空白实例。确定校验并尝试恢复这个备份？")) return; setBusy(true); setError(""); try { const form = new FormData(); form.set("file", file); await apiFetch("/api/backup/restore", { method: "POST", body: form }); setSaved("恢复完成，即将重新载入工作台…"); setTimeout(() => { window.location.reload(); }, 800); } catch (e) { setError(e instanceof Error ? e.message : "恢复失败"); } finally { setBusy(false); if (restoreRef.current) restoreRef.current.value = ""; } }
  async function rotateCalendar() { setBusy(true); setError(""); try { const res = await apiFetch<{ token: string | null }>("/api/calendar/token", { method: "POST" }); setCalendarToken(res.token); setSaved("日历订阅链接已生成"); setTimeout(() => setSaved(""), 2200); } catch (e) { setError(e instanceof Error ? e.message : "生成日历链接失败"); } finally { setBusy(false); } }
  async function revokeCalendar() { if (!confirm("确定吊销当前订阅链接？吊销后已订阅的外部日历将无法继续同步。")) return; setBusy(true); setError(""); try { await apiFetch("/api/calendar/token", { method: "DELETE" }); setCalendarToken(null); setSaved("日历订阅链接已吊销"); setTimeout(() => setSaved(""), 2200); } catch (e) { setError(e instanceof Error ? e.message : "吊销失败"); } finally { setBusy(false); } }
  async function copyCalendarUrl(url: string) { try { await navigator.clipboard.writeText(url); setSaved("已复制日历订阅地址"); setTimeout(() => setSaved(""), 2200); } catch { setError("复制失败，请手动选中文本框复制"); } }
  const calendarUrl = calendarToken ? `${typeof window !== "undefined" ? window.location.origin : ""}/api/calendar/ics?token=${calendarToken}` : "";
  return <div className="settings-page"><PageHeader title="系统设置" description="管理主题外观、个人信息、登录安全、备份和部署状态。" />
    {error && <p className="form-error settings-error" role="alert">{error}</p>}{saved && <p className="save-toast"><Check size={15} />{saved}</p>}
    <div className="settings-layout"><nav className="settings-index"><a href="#appearance"><Palette size={17} />主题中心</a><a href="#profile"><UserRound size={17} />个人信息</a><a href="#security"><ShieldCheck size={17} />登录安全</a><a href="#backup"><Database size={17} />数据备份</a><a href="#calendar"><CalendarDays size={17} />日历订阅</a><a href="#deployment"><Server size={17} />部署状态</a></nav><main>
      <ThemeCenter value={theme} onChange={setTheme} onSave={saveTheme} saving={busy} />
      <section id="profile" className="settings-section"><header><span><UserRound size={19} /></span><div><h2>个人信息</h2><p>用于工作台中的称呼与科研语境。</p></div></header><div className="avatar-settings"><div className="avatar-preview">{avatarMissing ? <span>{(profile.displayName || email || "研").slice(0,1).toUpperCase()}</span> : <img src={`/api/profile/avatar?v=${avatarVersion}`} alt="头像" onError={() => setAvatarMissing(true)} />}</div><div><strong>个人头像</strong><p>支持 JPG、PNG、WebP，最大 2 MB。头像会随完整备份一起保存。</p><div className="avatar-actions"><button type="button" className="button secondary" onClick={() => avatarRef.current?.click()} disabled={busy}><Camera size={16} />上传头像</button><button type="button" className="button ghost" onClick={removeAvatar} disabled={busy || avatarMissing}><Trash2 size={15} />移除头像</button></div><input ref={avatarRef} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => uploadAvatar(e.target.files?.[0])} /></div></div><form onSubmit={saveProfile}><div className="form-grid"><label className="wide"><span>工作台名称</span><input value={profile.workbenchName} onChange={(e) => setProfile({ ...profile, workbenchName: e.target.value })} maxLength={80} required placeholder="例如：电研工作台" /></label><label><span>显示名称</span><input value={profile.displayName} onChange={(e) => setProfile({ ...profile, displayName: e.target.value })} /></label><label><span>登录邮箱</span><input value={email} disabled /></label><label><span>机构</span><input value={profile.institution} onChange={(e) => setProfile({ ...profile, institution: e.target.value })} placeholder="可留空" /></label><label><span>研究方向</span><input value={profile.researchDirection} onChange={(e) => setProfile({ ...profile, researchDirection: e.target.value })} /></label><label><span>时区</span><select value={profile.timezone} onChange={(e) => setProfile({ ...profile, timezone: e.target.value })}><option value="Asia/Hong_Kong">Asia/Hong_Kong</option><option value="Asia/Shanghai">Asia/Shanghai</option><option value="UTC">UTC</option></select></label></div><div className="settings-actions"><button className="button primary" disabled={busy}><Save size={16} />保存信息</button></div></form></section>
      <section id="security" className="settings-section">
        <header><span><ShieldCheck size={19} /></span><div><h2>登录安全</h2><p>密码至少 12 位；修改后会撤销所有现有会话与外部 OAuth 授权令牌。</p></div></header>
        {mustChangePassword && (
          <p className="form-error" role="alert">首次登录必须先修改初始管理员密码。完成修改后将重新登录并解锁全部工作台功能。</p>
        )}
        <form onSubmit={changePassword}><div className="form-grid"><label className="wide"><span>当前密码</span><input type="password" autoComplete="current-password" value={password.currentPassword} onChange={(e) => setPassword({ ...password, currentPassword: e.target.value })} required /></label><label><span>新密码</span><input type="password" autoComplete="new-password" minLength={12} value={password.nextPassword} onChange={(e) => setPassword({ ...password, nextPassword: e.target.value })} required /></label><label><span>确认新密码</span><input type="password" autoComplete="new-password" minLength={12} value={password.confirm} onChange={(e) => setPassword({ ...password, confirm: e.target.value })} required /></label></div><div className="settings-actions"><button className="button secondary" disabled={busy}><KeyRound size={16} />修改密码</button></div></form>
        <div className="oauth-connections-box">
          <div className="oauth-connections-head">
            <div>
              <strong>OAuth 远程连接 (ChatGPT / MCP)</strong>
              <p>管理已通过 OAuth 2.1 授权访问本工作台 MCP 接口的外部客户端。</p>
            </div>
            {oauthConnections.length > 0 && (
              <button type="button" className="button danger-subtle" disabled={busy || mustChangePassword} onClick={() => void revokeOAuth()}>
                <Trash2 size={14} />吊销全部 ({oauthConnections.length})
              </button>
            )}
          </div>
          {oauthConnections.length > 0 ? (
            <div className="oauth-connection-list">
              {oauthConnections.map((conn) => (
                <div key={conn.id} className="oauth-connection-row">
                  <div>
                    <strong>{conn.clientId}</strong>
                    <small>权限：{conn.scopes.join(" · ")} ｜ 授权于 {formatDate(conn.createdAt, true)} ｜ 刷新有效至 {formatDate(conn.refreshExpiresAt)}</small>
                  </div>
                  <button type="button" className="button ghost" disabled={busy || mustChangePassword} onClick={() => void revokeOAuth(conn.id)}>
                    断开连接
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="subtle-empty">当前暂无活动的外部 OAuth MCP 连接。</p>
          )}
        </div>
      </section>
      <section id="backup" className="settings-section"><header><span><Database size={19} /></span><div><h2>数据备份</h2><p>导出数据库、附件与校验清单，供迁移或灾难恢复使用。</p></div></header><div className="backup-actions"><a className="backup-option" href="/api/backup/export"><span><Download size={20} /></span><div><strong>下载完整备份</strong><p>生成 ZIP，包含结构化数据、附件与 SHA-256 校验值。</p></div></a><button className="backup-option" onClick={() => restoreRef.current?.click()} disabled={busy}><span>{busy ? <LoaderCircle className="spin" size={20} /> : <Upload size={20} />}</span><div><strong>恢复到空白实例</strong><p>当前实例存在业务数据时会拒绝恢复，防止覆盖。</p></div></button><input ref={restoreRef} type="file" hidden accept=".zip" onChange={(e) => restore(e.target.files?.[0])} /></div></section>
      <section id="calendar" className="settings-section">
        <header><span><CalendarDays size={19} /></span><div><h2>日历订阅 (ICS)</h2><p>将未完成任务截止期、项目结题、专利缴费、晋升与成长节点同步到系统日历。</p></div></header>
        <div className="calendar-box">
          {calendarToken ? (
            <>
              <div className="calendar-url-row">
                <input type="text" value={calendarUrl} readOnly aria-label="ICS 日历订阅链接" onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="button secondary" onClick={() => void copyCalendarUrl(calendarUrl)}><Copy size={15} />复制链接</button>
              </div>
              <div className="detail-actions">
                <button type="button" className="button secondary" onClick={() => void rotateCalendar()} disabled={busy}><RefreshCw size={15} />重置订阅令牌</button>
                <button type="button" className="button danger-subtle" onClick={() => void revokeCalendar()} disabled={busy}><Trash2 size={15} />吊销链接</button>
                <a className="button ghost" href="/api/calendar/ics"><Download size={15} />立即下载 .ics</a>
              </div>
            </>
          ) : (
            <div className="detail-actions">
              <button type="button" className="button primary" onClick={() => void rotateCalendar()} disabled={busy}><CalendarDays size={15} />生成日历订阅链接</button>
              <a className="button secondary" href="/api/calendar/ics"><Download size={15} />立即下载 .ics</a>
            </div>
          )}
        </div>
      </section>
      <section id="deployment" className="settings-section"><header><span><Server size={19} /></span><div><h2>部署状态</h2><p>当前应用的持久化与运行约束。</p></div></header><dl className="deployment-grid"><div><dt><Activity size={16} />运行模式</dt><dd>单管理员 · 私有部署</dd></div><div><dt><HardDrive size={16} />数据库</dt><dd>SQLite WAL</dd></div><div><dt><ArchiveRestore size={16} />附件存储</dt><dd>服务器私有卷</dd></div><div><dt><ShieldCheck size={16} />会话</dt><dd>HttpOnly · SameSite</dd></div></dl></section>
    </main></div>
  </div>;
}
