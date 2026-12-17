/**
 * Self-contained HTML dashboard served at the relay root. It renders relay
 * status, pairing state, and the most recently updated threads by polling the
 * JSON endpoint added next to it in app.ts.
 */
export const dashboardThreadLimit = 50;

export type DashboardThreadItem = {
  createdAt: string;
  id: string;
  lastMessagePreview?: string;
  messageCount: number;
  model?: string;
  source?: string;
  state: string;
  title: string;
  updatedAt: string;
};

export function dashboardPageHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DeepSeek Remote 服务面板</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: #0d1117; color: #e6edf3; }
  header { padding: 18px 24px; border-bottom: 1px solid #21262d; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
  header h1 { font-size: 18px; margin: 0; }
  .muted { color: #8b949e; font-size: 13px; }
  main { max-width: 1080px; margin: 0 auto; padding: 20px 24px 60px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 24px; }
  .card { background: #161b22; border: 1px solid #21262d; border-radius: 10px; padding: 14px 16px; }
  .card .label { color: #8b949e; font-size: 12px; margin-bottom: 6px; }
  .card .value { font-size: 16px; font-weight: 600; word-break: break-all; }
  .ok { color: #3fb950; }
  .bad { color: #f85149; }
  .panel { background: #161b22; border: 1px solid #21262d; border-radius: 10px; overflow: hidden; }
  .panel h2 { margin: 0; padding: 14px 16px; font-size: 14px; border-bottom: 1px solid #21262d; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 10px 14px; border-bottom: 1px solid #1c2128; font-size: 13px; vertical-align: top; }
  th { color: #8b949e; font-weight: 500; font-size: 12px; background: #12161c; }
  tr:last-child td { border-bottom: none; }
  td.title { font-weight: 600; max-width: 320px; }
  td.preview { color: #8b949e; max-width: 320px; word-break: break-word; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; background: #21262d; }
  .pill.run { color: #3fb950; background: #12281d; }
  .pill.error { color: #f85149; background: #2d1417; }
  .pill.awaiting { color: #d29922; background: #2d2413; }
  .empty { padding: 24px; text-align: center; }
  .note { margin-top: 16px; color: #6e7681; font-size: 12px; line-height: 1.7; }
  code { background: #21262d; padding: 1px 6px; border-radius: 6px; font-size: 12px; }
  .panel h3 { margin: 0; padding: 12px 16px; font-size: 13px; color: #8b949e; border-top: 1px solid #21262d; }
  .pair-block { margin-bottom: 14px; }
  .pair-block .label { color: #8b949e; font-size: 12px; margin-bottom: 6px; }
  .pair-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  img.qr { background: #000; padding: 10px; border-radius: 8px; display: inline-block; margin: 0; width: 340px; height: auto; }
  .btn { background: #21262d; color: #e6edf3; border: 1px solid #30363d; border-radius: 6px; padding: 5px 12px; font-size: 12px; cursor: pointer; }
  .btn:hover { background: #30363d; }
  .btn.primary { background: #238636; border-color: #2ea043; color: #fff; }
  .btn.primary:hover { background: #2ea043; }
  .btn.danger { background: #2d1417; border-color: #f85149; color: #f85149; }
  .btn.danger:hover { background: #b62324; color: #fff; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  a.btn { text-decoration: none; }
  .actions { padding: 14px 16px; }
  .empty-row { text-align: center; color: #6e7681; }
</style>
</head>
<body>
<header>
  <h1>DeepSeek Remote 服务面板</h1>
  <span class="muted" id="refresh">加载中…</span>
</header>
<main>
  <section class="cards">
    <div class="card"><div class="label">服务状态</div><div class="value" id="svc">—</div></div>
    <div class="card"><div class="label">版本</div><div class="value" id="ver">—</div></div>
    <div class="card"><div class="label">运行时长</div><div class="value" id="uptime">—</div></div>
    <div class="card"><div class="label">已配对设备</div><div class="value" id="paired">—</div></div>
    <div class="card"><div class="label">Codex app-server</div><div class="value" id="appserver">—</div></div>
    <div class="card"><div class="label">远程隧道</div><div class="value" id="tunnel">—</div><div class="muted" id="tunnel-detail"></div></div>
    <div class="card"><div class="label">主机</div><div class="value muted" id="host">—</div></div>
  </section>
  <section class="panel">
    <h2>配对管理</h2>
    <div class="actions">
      <div class="pair-block">
        <div class="label">连接地址</div>
        <div class="pair-line">
          <code id="connect-url">—</code>
          <button class="btn" id="copy-url" type="button">复制</button>
        </div>
      </div>
      <div class="pair-block">
        <div class="label">配对二维码（手机 App 扫码）</div>
        <img class="qr" id="pair-qr" alt="配对二维码" hidden>
        <div class="muted" id="pair-qr-empty">配对未启用</div>
      </div>
    </div>
    <h3>待批准配对（<span id="pending-count">0</span>）</h3>
    <table>
      <thead>
        <tr><th>确认码</th><th>设备名</th><th>过期时间</th><th>操作</th></tr>
      </thead>
      <tbody id="pending-rows"><tr><td colspan="4" class="empty-row muted">暂无待批准请求</td></tr></tbody>
    </table>
    <h3>已配对设备（<span id="session-count">0</span>）</h3>
    <table>
      <thead>
        <tr><th>设备名</th><th>平台</th><th>会话 ID</th><th>更新时间</th><th>操作</th></tr>
      </thead>
      <tbody id="session-rows"><tr><td colspan="5" class="empty-row muted">暂无已配对设备</td></tr></tbody>
    </table>
    <div class="actions">
      <button class="btn danger" id="clear-sessions" type="button">删除所有配对（退出全部手机）</button>
    </div>
  </section>
  <section class="panel">
    <h2>会话列表（<span id="count">0</span>）</h2>
    <table>
      <thead>
        <tr><th>标题</th><th>状态</th><th>模型</th><th>消息</th><th>更新时间</th></tr>
      </thead>
      <tbody id="rows"><tr><td colspan="5" class="empty muted">暂无会话</td></tr></tbody>
    </table>
  </section>
  <p class="note">本面板为本地调试工具，未做身份鉴权，请勿在不可信网络中暴露。工作目录：<code id="workspace">—</code></p>
</main>
<script>
async function load() {
  try {
    var response = await fetch("/dashboard-data");
    if (!response.ok) { throw new Error("HTTP " + response.status); }
    var data = await response.json();
    render(data);
    document.getElementById("refresh").textContent = "更新于 " + new Date().toLocaleTimeString();
  } catch (error) {
    document.getElementById("refresh").textContent = "加载失败：" + error.message;
  }
}
function statePill(state) {
  var label = state || "unknown";
  var klass = "";
  if (label.indexOf("run") === 0 || label === "completed") { klass = " run"; }
  else if (label.indexOf("error") === 0) { klass = " error"; }
  else if (label === "awaiting_input" || label === "requires_action" || label === "queued") { klass = " awaiting"; }
  return '<span class="pill' + klass + '">' + label + "</span>";
}
function formatTime(value) {
  if (!value) { return "—"; }
  var date = new Date(value);
  if (Number.isNaN(date.getTime())) { return value; }
  return date.toLocaleString();
}
function formatUptime(seconds) {
  var s = Number(seconds) || 0;
  var days = Math.floor(s / 86400);
  var hours = Math.floor((s % 86400) / 3600);
  var minutes = Math.floor((s % 3600) / 60);
  if (days > 0) { return days + " 天 " + hours + " 小时"; }
  if (hours > 0) { return hours + " 小时 " + minutes + " 分"; }
  return minutes + " 分 " + (s % 60) + " 秒";
}
function setText(id, text) {
  document.getElementById(id).textContent = text;
}
function renderPairing(pairing) {
  var enabled = pairing.enabled;
  var connectUrl = pairing.connectUrl || "—";
  document.getElementById("connect-url").textContent = connectUrl;
  var qr = document.getElementById("pair-qr");
  var qrEmpty = document.getElementById("pair-qr-empty");
  if (enabled && pairing.qr) {
    qr.src = pairing.qr;
    qr.hidden = false;
    qrEmpty.hidden = true;
  } else {
    qr.hidden = true;
    qr.removeAttribute("src");
    qrEmpty.hidden = false;
  }

  var pending = pairing.pendingPairings || [];
  setText("pending-count", String(pending.length));
  var pendingRows = document.getElementById("pending-rows");
  if (pending.length === 0) {
    pendingRows.innerHTML = '<tr><td colspan="4" class="empty-row muted">暂无待批准请求</td></tr>';
  } else {
    var pendingHtml = "";
    for (var i = 0; i < pending.length; i++) {
      var item = pending[i];
      pendingHtml += "<tr>";
      pendingHtml += "<td><code>" + escapeHtml(item.approvalCode) + "</code></td>";
      pendingHtml += "<td>" + escapeHtml(item.clientName || "未知设备") + "</td>";
      pendingHtml += '<td class="muted">' + formatTime(item.expiresAt) + "</td>";
      pendingHtml +=
        '<td><button class="btn primary" type="button" data-code="' +
        escapeHtml(item.approvalCode) +
        '" onclick="approvePairing(this.dataset.code)">批准</button></td>';
      pendingHtml += "</tr>";
    }
    pendingRows.innerHTML = pendingHtml;
  }

  var sessions = pairing.sessions || [];
  setText("session-count", String(sessions.length));
  var sessionRows = document.getElementById("session-rows");
  if (sessions.length === 0) {
    sessionRows.innerHTML = '<tr><td colspan="5" class="empty-row muted">暂无已配对设备</td></tr>';
  } else {
    var sessionHtml = "";
    for (var j = 0; j < sessions.length; j++) {
      var session = sessions[j];
      sessionHtml += "<tr>";
      sessionHtml += "<td>" + escapeHtml(session.clientName || "未知设备") + "</td>";
      sessionHtml += "<td>" + (session.platform === "ios" ? "iOS" : session.platform === "android" ? "Android" : "—") + "</td>";
      sessionHtml += "<td>" + escapeHtml(session.clientSessionId || "—") + "</td>";
      sessionHtml += '<td class="muted">' + formatTime(session.updatedAt) + "</td>";
      sessionHtml +=
        '<td><button class="btn danger" type="button" data-sid="' +
        escapeHtml(session.clientSessionId || "") +
        '" onclick="deleteSession(this.dataset.sid)">删除</button></td>';
      sessionHtml += "</tr>";
    }
    sessionRows.innerHTML = sessionHtml;
  }
}
function renderTunnel(tunnel) {
  var el = document.getElementById("tunnel");
  var detail = document.getElementById("tunnel-detail");
  if (!tunnel.available) {
    setText("tunnel", "不可用");
    el.className = "value muted";
    detail.textContent = "";
    return;
  }
  if (!tunnel.enabled) {
    setText("tunnel", "已关闭");
    el.className = "value muted";
    detail.textContent = "在「远程隧道」设置中开启";
    return;
  }
  if (tunnel.running) {
    setText("tunnel", "已连接");
    el.className = "value ok";
    detail.textContent = tunnel.publicUrl
      ? tunnel.publicUrl
      : (tunnel.serverAddr || "—") + ":" + (tunnel.remotePort || "—");
    return;
  }
  setText("tunnel", "未连接");
  el.className = "value bad";
  detail.textContent = tunnel.lastError
    ? tunnel.lastError
    : (tunnel.binaryPresent === false ? "缺少 frpc 二进制" : "正在重试…");
}
function render(data) {
  var status = data.status || {};
  var pairing = data.pairing || {};
  setText("svc", status.ok ? "运行中" : "异常");
  document.getElementById("svc").className = "value " + (status.ok ? "ok" : "bad");
  setText("ver", status.packageVersion || "—");
  setText("uptime", formatUptime(status.uptimeSeconds));
  setText("paired", pairing.enabled ? String(pairing.pairedDevices) + " 台" : "未启用");
  setText("appserver", status.appServerAvailable ? "已连接" : "未连接");
  document.getElementById("appserver").className = "value " + (status.appServerAvailable ? "ok" : "bad");
  renderTunnel(data.tunnel || {});
  setText("host", status.machineName || "—");
  setText("workspace", status.workspacePath || "—");
  var threads = data.threads || [];
  setText("count", String(threads.length));
  var rows = document.getElementById("rows");
  if (threads.length === 0) {
    rows.innerHTML = '<tr><td colspan="5" class="empty muted">暂无会话</td></tr>';
  } else {
    var html = "";
    for (var i = 0; i < threads.length; i++) {
      var thread = threads[i];
      html += "<tr>";
      html += '<td class="title">' + escapeHtml(thread.title || thread.id) + "</td>";
      html += "<td>" + statePill(thread.state) + "</td>";
      html += "<td>" + escapeHtml(thread.model || "—") + "</td>";
      html += "<td>" + String(thread.messageCount || 0) + "</td>";
      html += '<td class="muted">' + formatTime(thread.updatedAt) + "</td>";
      html += "</tr>";
      if (thread.lastMessagePreview) {
        html += "<tr>";
        html += '<td class="preview" colspan="5">' + escapeHtml(thread.lastMessagePreview) + "</td>";
        html += "</tr>";
      }
    }
    rows.innerHTML = html;
  }
  renderPairing(pairing);
}
function escapeHtml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
async function approvePairing(approvalCode) {
  try {
    var response = await fetch("/dashboard/pair-approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approvalCode: approvalCode })
    });
    if (!response.ok) {
      var error = await response.json().catch(function () { return {}; });
      throw new Error(error.error || "HTTP " + response.status);
    }
    load();
  } catch (error) {
    alert("批准失败：" + error.message);
  }
}
async function clearSessions() {
  if (!confirm("确定要删除所有配对吗？所有手机都会被退出。")) {
    return;
  }
  try {
    var response = await fetch("/dashboard/clear-sessions", { method: "POST" });
    if (!response.ok) {
      var error = await response.json().catch(function () { return {}; });
      throw new Error(error.error || "HTTP " + response.status);
    }
    load();
  } catch (error) {
    alert("删除失败：" + error.message);
  }
}
async function deleteSession(clientSessionId) {
  if (!confirm("确定要删除这台设备吗？该手机将被退出。" + (clientSessionId ? " 会话 ID：" + clientSessionId : ""))) {
    return;
  }
  try {
    var response = await fetch("/dashboard/delete-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientSessionId: clientSessionId })
    });
    if (!response.ok) {
      var error = await response.json().catch(function () { return {}; });
      throw new Error(error.error || "HTTP " + response.status);
    }
    load();
  } catch (error) {
    alert("删除失败：" + error.message);
  }
}
document.getElementById("copy-url").addEventListener("click", function () {
  var url = document.getElementById("connect-url").textContent;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(function () {
      alert("连接地址已复制");
    }, function () {
      window.prompt("请手动复制：", url);
    });
  } else {
    window.prompt("请手动复制：", url);
  }
});
document.getElementById("clear-sessions").addEventListener("click", clearSessions);
load();
setInterval(load, 3000);
</script>
</body>
</html>`;
}
