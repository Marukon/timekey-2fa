# TimeKey 2FA 安全审计记录（进行中）

本文件是静态审计与回归计划，不代表完成渗透测试或合规认证。禁止将真实 TOTP/HOTP 密钥、主密码或生产数据库上传至 issue/CI。

## 已检查的边界
- `public/api.php`：POST JSON 与 CSRF header 校验；敏感导出重新验证主密码；未解锁不能读取验证码。注意 CSRF 令牌本身由同源 GET 返回，依赖 Cookie 的 SameSite 与浏览器同源策略。
- `app/lib/http.php`：Session ID 在解锁和锁定时更新，Cookie 使用 HttpOnly、SameSite=Strict；会话 15 分钟空闲/12 小时绝对期限。生产反代必须正确设置 HTTPS，且不能让客户端伪造。
- `app/lib/vault.php`：Argon2id + secretbox；数据目录不得暴露于 Web 根目录；服务端解锁后持有密钥，主机失陷不在此方案的保护范围。
- `app/lib/accounts.php`：输入限制、图标格式验证、HOTP 回退防护；后续需对所有算法和参数跑 RFC 向量。
- `app/src/ui.js`：动态文本主要使用 textContent；尚未完成所有前端模块中 HTML 注入点的逐一追踪。

## 待验证与剩余风险
1. 对 `app/src/*.js` 所有 `innerHTML`、URL 解析、图像解码、动态属性进行数据流审计，并运行浏览器 XSS 测试。
2. 对登录/锁定/导出/导入/跨标签页和反向代理环境运行 CSRF、Session 固定与超时测试。
3. 在真实移动设备与屏幕阅读器验证 320px 布局、触摸目标、焦点管理、拖拽的键盘替代路径、错误提示和对比度。
4. 加密备份 CLI 使用独立口令、Argon2id、secretbox 和 SQLite integrity_check；需在测试环境验证备份/恢复、错误口令、损坏文件、并发请求和 HOTP 计数。
5. 明文 JSON 导出仍然存在；操作完成后应立即安全处理导出文件。建议未来增加浏览器端加密导出/导入。
6. 生产部署在 HTTPS 入口统一配置 HSTS；上线前确认域名、子域名和证书策略，避免影响其他站点。

## 备份 CLI
仅在可信服务器的终端执行，输入备份口令（不要放在命令行参数或 shell 历史中）。输入时终端会显示字符，请在私密终端使用。输出文件权限为 0600。备份和恢复均需 `sodium`、`pdo_sqlite` 和 64 位 PHP。

```sh
php app/bin/backup.php create /secure/location/timekey.tkbackup
```

恢复前停止 PHP 请求，将 `XUHUAUTH_DATA_DIR` 指向**新的空目录**（必须已存在且可写），不要覆盖原数据库；然后运行：

```sh
php app/bin/backup.php restore /secure/location/timekey.tkbackup
```

恢复完成后使用原 TimeKey 登录信息解锁；备份口令只保护备份文件，不会更改保险库主密码。若备份时数据库有其他写入，请在测试实例核对恢复结果。丢失任一密码可能导致无法恢复。切勿在生产上直接试验恢复。

## 建议的验证命令
```sh
php -l app/lib/accounts.php
php -l app/lib/http.php
php -l app/bin/backup.php
php app/bin/security-smoke.php
pnpm install --frozen-lockfile && pnpm run build
```

还需要 CI、依赖审计、浏览器端测试和人工复核，才能形成正式审计结论。
